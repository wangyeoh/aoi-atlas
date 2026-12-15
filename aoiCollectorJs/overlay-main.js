(() => {
  "use strict";
  if (window.__aoiNativeOverlayV1) return;
  window.__aoiNativeOverlayV1 = true;
  const C = window.AOICore;
  const provider = /(^|\.)(gaode|amap)\.com$/i.test(location.hostname)
    ? "gaode"
    : location.hostname === "map.baidu.com"
      ? "baidu"
      : null;
  if (!provider) return;
  const MAP_KEYS = ["map", "_map", "amap", "baiduMap", "bdMap", "mapInstance", "mapObj", "gMap", "AMapMap", "BMapMap"];
  let activeMap = null;
  let overlays = [];
  let lastData = null;
  let attempts = 0;
  let retryTimer = null;
  // Capture map instances at construction time. Official map APIs are often
  // loaded asynchronously, and production map sites rarely expose their
  // private instance as window.map.
  const capturedMaps = { gaode: [], baidu: [] };
  const patchedApis = new WeakSet();
  const watchedViewportMaps = new WeakSet();
  function rememberMap(map) {
    if (!map || typeof map !== "object") return;
    const list = capturedMaps[provider];
    if (!list.includes(map)) list.push(map);
    if (list.length > 8) list.shift();
  }
  function patchApi(api) {
    if (!api || (typeof api !== "object" && typeof api !== "function") || patchedApis.has(api)) return;
    patchedApis.add(api);
    const original = api.Map;
    if (typeof original !== "function" || original.__aoiWrapped) return;
    let wrapped;
    wrapped = new Proxy(original, {
      construct(target, args, newTarget) {
        const instance = Reflect.construct(target, args, newTarget === wrapped ? target : newTarget);
        rememberMap(instance);
        return instance;
      },
      apply(target, thisArg, args) {
        return Reflect.apply(target, thisArg, args);
      }
    });
    try {
      Object.defineProperty(wrapped, "__aoiWrapped", { value: true });
      api.Map = wrapped;
    } catch (error) {
      console.debug("[AOI Atlas] map constructor hook unavailable", error);
    }
  }
  function watchApi(name) {
    let current;
    try {
      const descriptor = Object.getOwnPropertyDescriptor(window, name);
      if (descriptor && !descriptor.configurable) {
        patchApi(window[name]);
        return;
      }
      current = window[name];
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: descriptor?.enumerable ?? true,
        get() { return current; },
        set(value) { current = value; patchApi(value); }
      });
      patchApi(current);
    } catch (error) {
      console.debug("[AOI Atlas] API watcher unavailable", name, error);
    }
  }
  if (provider === "gaode") watchApi("AMap");
  else { watchApi("BMap"); watchApi("BMapGL"); }
  function sendStatus(message, count = 0) {
    window.postMessage({
      channel: "AOI_ATLAS_OVERLAY_STATUS",
      provider,
      message,
      count
    }, location.origin);
  }
  function readCoordinate(point) {
    if (!point) return null;
    const lng = typeof point.getLng === "function" ? point.getLng() : point.lng;
    const lat = typeof point.getLat === "function" ? point.getLat() : point.lat;
    return Number.isFinite(Number(lng)) && Number.isFinite(Number(lat))
      ? [Number(lng), Number(lat)] : null;
  }
  function sendViewport(map) {
    try {
      if (!map || typeof map.getBounds !== "function" || !C || typeof C.toWgs !== "function") return;
      const bounds = map.getBounds();
      const southwest = readCoordinate(bounds && bounds.getSouthWest && bounds.getSouthWest());
      const northeast = readCoordinate(bounds && bounds.getNorthEast && bounds.getNorthEast());
      if (!southwest || !northeast) return;
      // Baidu's getBounds() corner points carry Baidu Mercator (BD09MC)
      // coordinates, not BD09LL degrees. Feeding raw Mercator values into
      // bdToGcj throws "经纬度超出范围" and the whole viewport message is
      // dropped. Detect the projected range and convert through BD09MC so
      // both the old (degree) and new (Mercator) Baidu behaviours work.
      const mercatorLike =
        Math.abs(southwest[0]) > 180 || Math.abs(southwest[1]) > 90 ||
        Math.abs(northeast[0]) > 180 || Math.abs(northeast[1]) > 90;
      const baiduCrs = mercatorLike ? "BD09MC" : "BD09LL";
      const corners = [
        southwest,
        [northeast[0], southwest[1]],
        [southwest[0], northeast[1]],
        northeast
      ].map(point => C.toWgs(point, provider === "gaode" ? "GCJ02" : baiduCrs));
      const bbox = [
        Math.min(...corners.map(point => point[0])),
        Math.min(...corners.map(point => point[1])),
        Math.max(...corners.map(point => point[0])),
        Math.max(...corners.map(point => point[1]))
      ];
      window.postMessage({ channel: "AOI_ATLAS_VIEWPORT", provider, bbox }, location.origin);
    } catch (error) {
      console.debug("[AOI Atlas] viewport read unavailable", error);
    }
  }
  let currentViewportMap = null;
  function watchViewport(map) {
    if (!map) return;
    currentViewportMap = map;
    if (watchedViewportMaps.has(map)) {
      sendViewport(map);
      return;
    }
    watchedViewportMaps.add(map);
    // Old map instances may not expose a reliable destroy event. Keep their
    // handlers harmless by allowing only the currently discovered instance
    // to publish viewport changes.
    const update = () => {
      if (currentViewportMap !== map || findMap() !== map) return;
      sendViewport(map);
    };
    try {
      if (typeof map.on === "function") {
        map.on("moveend", update);
        map.on("zoomend", update);
      } else if (typeof map.addEventListener === "function") {
        map.addEventListener("moveend", update);
        map.addEventListener("zoomend", update);
      }
      setTimeout(update, 0);
    } catch (error) {
      console.debug("[AOI Atlas] viewport event binding unavailable", error);
    }
  }

  function findMap() {
    const captured = capturedMaps[provider];
    for (let i = captured.length - 1; i >= 0; i--) {
      const value = captured[i];
      if (provider === "gaode" && typeof value.add === "function" && typeof value.remove === "function" && typeof value.getZoom === "function")
        return value;
      if (provider === "baidu" && typeof value.addOverlay === "function" && typeof value.removeOverlay === "function" && typeof value.getZoom === "function")
        return value;
    }
    for (const key of MAP_KEYS) {
      let value;
      try { value = window[key]; } catch { continue; }
      if (!value || typeof value !== "object") continue;
      if (provider === "gaode" && typeof value.add === "function" && typeof value.remove === "function" && typeof value.getZoom === "function")
        return value;
      if (provider === "baidu" && typeof value.addOverlay === "function" && typeof value.removeOverlay === "function" && typeof value.getZoom === "function")
        return value;
    }
    return null;
  }
  function clear() {
    if (!activeMap) { overlays = []; return; }
    for (const item of overlays) {
      try {
        if (provider === "gaode") activeMap.remove(item);
        else activeMap.removeOverlay(item);
      } catch {}
    }
    overlays = [];
  }
  function polygonParts(geometry) {
    const polygons = geometry?.type === "Polygon"
      ? [geometry.coordinates]
      : geometry?.type === "MultiPolygon" ? geometry.coordinates || [] : [];
    return polygons.map(rings => ({
      rings: Array.isArray(rings) ? rings : []
    }));
  }
  function toMapCoordinate(point) {
    if (!Array.isArray(point) || point.length < 2 ||
        !Number.isFinite(Number(point[0])) || !Number.isFinite(Number(point[1]))) {
      throw Error("本地 AOI 坐标无效");
    }
    const wgs84 = [Number(point[0]), Number(point[1])];
    if (provider === "gaode") return C.wgsToGcj(wgs84);
    return C.gcjToBd(C.wgsToGcj(wgs84));
  }
  function draw(data) {
    const map = findMap();
    if (!map) {
      sendStatus("已读取本地 AOI，但暂未找到" + (provider === "gaode" ? "高德" : "百度") + "地图实例；当前页面可能未暴露原生地图对象。", 0);
      return false;
    }
    watchViewport(map);
    const api = provider === "gaode" ? window.AMap : (window.BMap || window.BMapGL);
    const Polygon = api?.Polygon;
    const Point = api?.LngLat || api?.Point;
    if (typeof Polygon !== "function" || typeof Point !== "function") {
      sendStatus("已找到地图实例，但地图绘图 API 尚不可用；请稍后刷新地图页面。", 0);
      return false;
    }
    if (activeMap !== map) {
      clear();
      activeMap = map;
    } else {
      clear();
    }
    let drawn = 0;
    let skippedInvalid = 0;
    let skippedDrawErrors = 0;
    for (const record of (data.records || [])) {
      for (const part of polygonParts(record.geometry)) {
        if (!part.rings.length || part.rings.some(ring => !Array.isArray(ring) || ring.length < 4)) {
          skippedInvalid++;
          continue;
        }
        try {
          const paths = part.rings.map(ring =>
            ring.map(point => {
              const coordinate = toMapCoordinate(point);
              return new Point(coordinate[0], coordinate[1]);
            })
          );
          let polygon;
          if (provider === "gaode") {
            polygon = new Polygon({
              path: paths.length === 1 ? paths[0] : paths,
              strokeColor: "#168653",
              strokeWeight: 2,
              strokeOpacity: 0.9,
              fillColor: "#35ad72",
              fillOpacity: 0.08,
              zIndex: 50,
              bubble: false,
              clickable: true
            });
            map.add(polygon);
          } else {
            // BMap Polygon accepts a flat path for ordinary polygons and a
            // nested path array for an exterior ring plus interior holes.
            polygon = new Polygon(paths.length === 1 ? paths[0] : paths, {
              strokeColor: "#168653",
              strokeWeight: 2,
              strokeOpacity: 0.9,
              fillColor: "#35ad72",
              fillOpacity: 0.08,
              enableClicking: true
            });
            map.addOverlay(polygon);
          }
          const onFeatureClick = () => {
            window.postMessage({
              channel: "AOI_ATLAS_FEATURE_CLICK",
              provider,
              record_key: record.id,
              name: record.name || record.id
            }, location.origin);
          };
          if (provider === "gaode" && typeof polygon.on === "function")
            polygon.on("click", onFeatureClick);
          else if (provider === "baidu" && typeof polygon.addEventListener === "function")
            polygon.addEventListener("click", onFeatureClick);
          overlays.push(polygon);
          drawn++;
        } catch (error) {
          skippedDrawErrors++;
          console.debug("[AOI Atlas] overlay skipped", error);
        }
      }
    }
    const truncationNotice = data.truncated
      ? "；LDH 查询结果已截断，请放大地图范围查看其余区域"
      : "";
    const skippedTotal = (data.skippedPointLimit || 0) +
      (data.skippedInvalid || 0) + skippedInvalid + skippedDrawErrors;
    const skippedNotice = skippedTotal
      ? "；未绘制 " + skippedTotal + " 个几何部分（读取点数上限 " +
        (data.skippedPointLimit || 0) + " 条，无效记录 " +
        (data.skippedInvalid || 0) + " 条，环结构无效 " + skippedInvalid +
        " 个，绘制异常 " + skippedDrawErrors + " 个）"
      : "";
    sendStatus(drawn
      ? "地图已绘制 " + drawn + " 个绿色边界片段" + truncationNotice + skippedNotice + "。"
      : "本地没有可显示的 AOI 边界" + truncationNotice + skippedNotice + "。", drawn);
    return true;
  }
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (event.data?.channel !== "AOI_ATLAS_REQUEST_VIEWPORT" || event.data.provider !== provider) return;
    const map = findMap();
    if (map) {
      watchViewport(map);
      sendViewport(map);
    }
  });
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (data?.channel !== "AOI_ATLAS_OVERLAY_DATA" || data.provider !== provider) return;
    if (!Array.isArray(data.records) || data.records.length > 3000) return;
    lastData = data;
    attempts = 0;
    if (draw(data)) return;
    // The map site may create its map instance after document_idle. Retry
    // from the moment data arrives, rather than spending the retry window
    // before the extension has loaded its local AOI records.
    if (!retryTimer) {
      retryTimer = window.setInterval(() => {
        if (lastData && draw(lastData)) {
          window.clearInterval(retryTimer);
          retryTimer = null;
          return;
        }
        if (++attempts >= 120) {
          window.clearInterval(retryTimer);
          retryTimer = null;
          sendStatus("暂未连接到地图实例；可稍后点击“刷新覆盖”重试。", 0);
        }
      }, 1000);
    }
  });
  // Map sites can replace their map instance during route changes or
  // internal reinitialization. Keep discovering so the replacement receives
  // viewport listeners without requiring a manual "refresh overlay" click.
  const viewportDiscoveryTimer = setInterval(() => {
    const map = findMap();
    if (!map || map === currentViewportMap) return;
    if (activeMap && activeMap !== map) clear();
    watchViewport(map);
  }, 500);
  sendStatus("正在连接地图并读取本地 GPKG…", 0);
})();