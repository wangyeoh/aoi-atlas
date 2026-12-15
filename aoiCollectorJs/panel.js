(() => {
  "use strict";
  if (window.__aoiPanelV2) return;
  window.__aoiPanelV2 = true;
  const C = globalThis.AOICore,
    provider = C.providerFor(location.href);
  if (!provider) return;
  const web = !!window.__AOI_WEB_CONFIG,
    pending = new Map();
  let items = [],
    selected = "",
    saving = false,
    savedIds = new Set(),
    currentBbox = null,
    viewportTimer = null,
    overlayRequest = 0,
    adoptionTarget = null;
  const host = document.createElement("div");
  host.id = "aoi-collector-panel";
  host.style.cssText = "position:fixed;right:22px;top:90px;z-index:2147483647;";
  const shadow = host.attachShadow({ mode: "open" });
  const logo = web
    ? window.__AOI_WEB_CONFIG.logo
    : chrome.runtime.getURL("images/aoi-logo.svg");
  shadow.innerHTML = `<style>
    :host{all:initial;font-family:Georgia,"Noto Serif SC","Source Han Serif SC","Songti SC","STSong","SimSun",serif;color:#302e2a}
    *{box-sizing:border-box}
    .panel{width:320px;background:#fcfbf8;border:1px solid #e4dfd6;border-radius:16px;box-shadow:0 16px 60px #47352624;overflow:hidden}
    .head{padding:16px 18px;background:#f3eee5;border-bottom:1px solid #e4dfd6;display:flex;justify-content:space-between;align-items:center;gap:10px}
    .head img{width:36px;height:36px;flex:none}.heading{flex:1}
    .head b{font-size:15px;font-weight:600}.head small{display:block;color:#716b63;margin-top:4px;font-size:11px}
    .fold{border:0;background:none;color:#716b63;font-size:20px;cursor:pointer}
    .body{padding:18px}.label{font-size:11px;letter-spacing:1px;color:#716b63;margin:0 0 8px}
    .status{font-size:13px;line-height:1.7;padding:11px 12px;background:#f2ede3;border-radius:8px;margin:12px 0;color:#735840}
    .warning{background:#fff3df;color:#885b16}
    select{font:inherit;font-size:13px;width:100%;padding:10px 8px;border:1px solid #ded7cb;background:#fff;border-radius:8px}
    .name{font-size:18px;font-weight:600;line-height:1.6;margin:14px 0 5px}
    .address{font-size:12px;line-height:1.7;color:#716b63;overflow-wrap:anywhere}
    button.save{width:100%;padding:11px;margin-top:16px;border:0;border-radius:8px;background:#a65339;color:#fff;font:inherit;font-size:14px;cursor:pointer}
    button.save:hover{background:#8e422e}button:disabled{opacity:.45;cursor:default}
    button:focus-visible,select:focus-visible{outline:2px solid #a65339;outline-offset:3px}
    .foot{margin-top:12px;color:#716b63;font-size:11px;line-height:1.7}
    .overlay-status{margin-top:8px;padding-top:8px;border-top:1px solid #e4dfd6;color:#26734d;font-size:11px;line-height:1.6}
    .overlay-status button{border:0;background:none;padding:0;margin-left:6px;color:#8e422e;text-decoration:underline;font:inherit;cursor:pointer}
    .adopt-box{display:none;margin-top:10px;padding:10px 12px;border:1px solid #d8cbbb;border-radius:8px;background:#f7f2e9;font-size:12px;line-height:1.6}
    .adopt-box button{width:100%;margin-top:8px;padding:9px;border:0;border-radius:7px;background:#526d58;color:#fff;font:inherit;cursor:pointer}
    .adopt-box button:disabled{opacity:.5;cursor:default}
    .adopt-note{color:#716b63}
  </style><section class="panel"><div class="head"><img alt="AOI" width="36" height="36"><div class="heading"><b>AOI Atlas · 多地图采集</b><small></small></div><button class="fold" title="收起">−</button></div><div class="body"><p class="label">当前地点</p><select aria-label="选择地图捕获地点"></select><div class="name">等待地图地点</div><div class="address">请使用百度/高德地图原生搜索或直接点击地点；插件会自动识别。</div><div class="status" role="status">等待页面返回地点信息</div><button class="save" disabled>采集当前边界</button><div class="foot"></div><div class="overlay-status" role="status">正在读取已采集 AOI… <button type="button">刷新覆盖</button></div><div class="adopt-box" role="group" aria-label="历史 AOI 管理"><div class="adopt-note"></div><button type="button">纳入 AOI Atlas 管理</button></div></div></section>`;
  shadow.querySelector(".head img").src = logo;
  const $ = (s) => shadow.querySelector(s);
  $(".head small").textContent =
    C.PROVIDERS[provider].name +
    (provider === "tencent" ? " · 实验支持" : " · AOI 边界");
  $(".foot").textContent = web
    ? "数据保存在本地 Web 工具。仅捕获正常页面操作返回的信息。"
    : "数据保存在扩展本地。请在管理页导出备份。";
  async function refreshOverlay() {
    if (web || !["gaode", "baidu"].includes(provider)) return;
    const label = $(".overlay-status");
    if (!currentBbox) {
      window.postMessage({ channel: "AOI_ATLAS_REQUEST_VIEWPORT", provider }, location.origin);
      if (label) label.firstChild.textContent = "正在获取地图视野范围… ";
      return;
    }
    const requestId = ++overlayRequest;
    if (label) label.firstChild.textContent = "正在读取本地采集记录和 GPKG… ";
    let localRecords = [];
    let localError = "";
    let gpkgRecords = [];
    let gpkgError = "";
    try {
      const local = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: "GET_LOCAL_OVERLAY_DATA", bbox: currentBbox }, result => {
          if (chrome.runtime.lastError) reject(Error(chrome.runtime.lastError.message));
          else resolve(result);
        });
      });
      if (!local?.ok || !Array.isArray(local.records))
        throw Error(local?.error || "读取插件本地记录失败");
      localRecords = local.records;
    } catch (error) {
      localError = error.message;
    }
    try {
      const response = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: "GET_OVERLAY_DATA", bbox: currentBbox }, result => {
          if (chrome.runtime.lastError) reject(Error(chrome.runtime.lastError.message));
          else resolve(result);
        });
      });
      if (!response?.ok || !Array.isArray(response.records))
        throw Error(response?.error || "本地 GPKG 读取失败");
      gpkgRecords = response.records;
      savedIds = new Set(Array.isArray(response.record_ids) ? response.record_ids : gpkgRecords.map(record => record.id));
      var gpkgTruncated = !!response.truncated;
    } catch (error) {
      gpkgError = error.message;
      savedIds = new Set();
    }
    if (requestId !== overlayRequest) return;

    // GPKG is authoritative. Local IndexedDB records fill the gap until
    // their corresponding write is confirmed; exact stable IDs prevent duplicates.
    const merged = new Map();
    for (const record of gpkgRecords) merged.set(record.id, { ...record, local_pending: false });
    for (const record of localRecords) {
      if (!merged.has(record.id))
        merged.set(record.id, { ...record, local_pending: true });
    }

    let totalPoints = 0;
    let skippedPointLimit = 0;
    let skippedInvalid = 0;
    const records = [];
    for (const record of merged.values()) {
      const geometry = record.geometry;
      const polys = geometry?.type === "Polygon"
        ? [geometry.coordinates]
        : geometry?.type === "MultiPolygon" ? geometry.coordinates : [];
      const count = polys.reduce((n, poly) => n + (poly || []).reduce((m, ring) => m + (ring?.length || 0), 0), 0);
      if (!count) {
        skippedInvalid++;
        continue;
      }
      if (totalPoints + count > 150000) {
        skippedPointLimit++;
        continue;
      }
      totalPoints += count;
      records.push({ id: record.id, name: record.name, geometry, local_pending: !!record.local_pending });
    }
    window.postMessage({
      channel: "AOI_ATLAS_OVERLAY_DATA",
      provider,
      records,
      total: merged.size,
      displayed: records.length,
      truncated: !!gpkgTruncated,
      skippedPointLimit,
      skippedInvalid
    }, location.origin);
    const localOnlyCount = localRecords.filter(record => !savedIds.has(record.id)).length;
    const parts = [
      "当前视野显示 " + records.length + " 条 AOI",
      "GPKG " + gpkgRecords.length + " 条",
      "插件本地待写入 " + localOnlyCount + " 条"
    ];
    if (gpkgError) parts.push("GPKG读取失败：" + gpkgError);
    if (localError) parts.push("本地记录读取失败：" + localError);
    if (skippedPointLimit) parts.push("点数上限跳过 " + skippedPointLimit + " 条");
    if (skippedInvalid) parts.push("无有效面几何 " + skippedInvalid + " 条");
    if (gpkgTruncated) parts.push("GPKG读取结果已截断");
    if (label) label.firstChild.textContent = parts.join("；") + "。";
    render();
  }
  async function refreshOverlayUntilSaved(recordId, remaining = 12) {
    await refreshOverlay();
    if (savedIds.has(recordId)) return;
    const label = $(".overlay-status");
    if (remaining <= 0) {
      if (label) label.firstChild.textContent = "LDH 尚未确认该 AOI 已写入 GPKG；稍后可手动刷新。";
      return;
    }
    if (label) label.firstChild.textContent = "AOI 已进入 LDH 队列，等待写入 GPKG… ";
    setTimeout(() => refreshOverlayUntilSaved(recordId, remaining - 1), 1500);
  }
  $(".overlay-status button").onclick = refreshOverlay;
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (event.data?.channel !== "AOI_ATLAS_VIEWPORT" || event.data.provider !== provider) return;
    const bbox = event.data.bbox;
    if (!Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(Number.isFinite)) return;
    currentBbox = bbox;
    overlayRequest++;
    if (viewportTimer) clearTimeout(viewportTimer);
    viewportTimer = setTimeout(() => {
      viewportTimer = null;
      refreshOverlay();
    }, 250);
  });
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (event.data?.channel !== "AOI_ATLAS_OVERLAY_STATUS" || event.data.provider !== provider) return;
    const label = $(".overlay-status");
    if (label) label.firstChild.textContent = event.data.message;
  });
  async function inspectAdoption(recordKey, name) {
    const box = $(".adopt-box");
    const note = $(".adopt-note");
    const button = $(".adopt-box button");
    adoptionTarget = null;
    box.style.display = "block";
    button.disabled = true;
    button.style.display = "block";
    note.textContent = "正在核对本地 GPKG 中的 AOI 版本…";
    try {
      const result = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: "GET_FEATURE_VERSION", record_key: recordKey }, response => {
          if (chrome.runtime.lastError) reject(Error(chrome.runtime.lastError.message));
          else if (!response?.ok) reject(Error(response?.error || "读取 AOI 版本失败"));
          else resolve(response);
        });
      });
      const version = result.feature_version;
      if (version.managed === true) {
        note.textContent = version.owned_by_current_client === false
          ? name + " 已由其他配对客户端纳入管理，当前客户端不能认领或覆盖。"
          : name + " 已纳入当前 LDH 管理，可通过正常采集流程更新。";
        button.style.display = "none";
        return;
      }
      const hash = version.feature_content_hash;
      if (!/^[0-9a-f]{64}$/i.test(hash || "")) throw Error("LDH 未提供可核验的 AOI 内容摘要，不能认领");
      adoptionTarget = { record_key: recordKey, expected_content_hash: hash };
      note.textContent = "已找到未纳入管理的本地 AOI：" + name + "。认领只建立版本账本，不修改 GPKG 原始几何和属性。";
      button.style.display = "block";
      button.disabled = false;
    } catch (error) {
      note.textContent = "无法认领：" + error.message;
      button.style.display = "none";
    }
  }
  window.addEventListener("message", event => {
    if (event.source !== window || event.origin !== location.origin) return;
    const data = event.data;
    if (data?.channel !== "AOI_ATLAS_FEATURE_CLICK" || data.provider !== provider) return;
    if (typeof data.record_key !== "string" || !data.record_key) return;
    inspectAdoption(data.record_key, String(data.name || data.record_key));
  });
  $(".adopt-box button").onclick = async () => {
    if (!adoptionTarget) return;
    const target = adoptionTarget;
    if (!window.confirm("确认将此 GPKG AOI 纳入当前 AOI Atlas 配对客户端管理？原始几何和属性不会修改。")) return;
    const button = $(".adopt-box button");
    const note = $(".adopt-note");
    button.disabled = true;
    note.textContent = "正在将认领请求加入 LDH 队列…";
    try {
      const result = await new Promise((resolve, reject) => {
        chrome.runtime.sendMessage({ type: "ADOPT_FEATURE", ...target }, response => {
          if (chrome.runtime.lastError) reject(Error(chrome.runtime.lastError.message));
          else if (!response?.ok) reject(Error(response?.error || "认领请求失败"));
          else resolve(response);
        });
      });
      note.textContent = result.queued
        ? "认领请求已进入 LDH 队列，等待本地服务确认；确认前不会显示为已管理。"
        : "认领请求未进入队列。";
    } catch (error) {
      note.textContent = "认领失败：" + error.message;
      button.disabled = false;
    }
  };
  function mount() {
    if (host.isConnected) return;
    const parent = document.body || document.documentElement;
    if (parent) parent.appendChild(host);
    else document.addEventListener("DOMContentLoaded", mount, { once: true });
  }
  mount();
  $(".fold").onclick = () => {
    const body = $(".body");
    body.hidden = !body.hidden;
    $(".fold").textContent = body.hidden ? "+" : "−";
  };
  function status(message, warn = false) {
    $(".status").textContent = message;
    $(".status").className = "status" + (warn ? " warning" : "");
  }
  function render() {
    const option = $("select");
    option.replaceChildren();
    for (const c of items) {
      const el = document.createElement("option");
      el.value = c.poiid;
      el.textContent =
        c.name +
        (c.source_geometry?.type === "Point"
          ? " · 仅地点"
          : c.source_geometry
            ? " · 有边界"
            : " · 无边界");
      option.appendChild(el);
    }
    option.value = selected;
    const c = items.find((x) => x.poiid === selected);
    $(".save").disabled = saving || !c?.source_geometry;
    $(".save").textContent = saving
      ? "正在保存…"
      : provider === "tencent"
        ? "保存地点（无边界）"
        : "采集当前边界";
    if (!c) {
      status("尚未捕获地点信息，请在地图原生页面搜索或点击地点");
      $(".name").textContent = "等待地图搜索";
      $(".address").textContent = "在地图上搜索名称，再点击具体地点。";
      return;
    }
    $(".name").textContent = c.name;
    $(".address").textContent = c.address_detail || c.address || "暂无地址";
    if (c.error) status(c.error, true);
    else if (provider === "tencent")
      status("实验支持：仅保存地点信息，包围框不会作为AOI。", true);
    else if (!c.source_geometry)
      status(
        "此地点未返回可用边界；请在地图原生页面查看其他地点。不会自动替换目标。",
        true
      );
    else {
      const n = c.source_geometry.coordinates[0]?.length || 0;
      const alreadySaved = savedIds.has(provider + ":" + c.poiid);
      status(
        (alreadySaved ? "该地点已采集过 · " : "已捕获来源边界 · ") +
          n +
          " 个点" +
          (c.source_quality?.is_precise === 0
            ? " · 来源标记非精确，请核实"
            : ""),
        alreadySaved || c.source_quality?.is_precise === 0
      );
      if (alreadySaved) $(".save").textContent = "已采集 · 重新核对边界";
    }
  }
  $("select").onchange = (e) => {
    selected = e.target.value;
    render();
  };
  window.addEventListener("message", (e) => {
    if (
      e.source !== window ||
      e.origin !== location.origin ||
      e.data?.channel !== "AOI_COLLECTOR_V2" ||
      e.data.provider !== provider
    )
      return;
    const d = e.data;
    if (d.status === "diagnostic") {
      status(d.message || "已捕获地图请求，但尚未识别 AOI 数据。", true);
      return;
    }
    if (d.status === "verification") {
      items = [];
      selected = "";
      render();
      status(d.message || "请在地图页面完成人工验证", true);
      return;
    }
    if (!Array.isArray(d.candidates) || d.candidates.length > 20) return;
    const incoming = d.candidates.filter(
      (c) =>
        c &&
        c.provider === provider &&
        typeof c.poiid === "string" &&
        c.poiid &&
        typeof c.name === "string"
    );
    if (d.mode === "search") {
      // A later search response must not discard a boundary already obtained
      // from a detail response for the same POI. Also collapse duplicate IDs.
      const previous = new Map(items.map((item) => [item.poiid, item]));
      const unique = new Map();
      for (const c of incoming) {
        const old = unique.get(c.poiid) || previous.get(c.poiid);
        unique.set(c.poiid, {
          ...old,
          ...c,
          source_geometry: c.source_geometry || old?.source_geometry,
          raw_boundary: c.raw_boundary || old?.raw_boundary,
          source_field: c.source_geometry ? c.source_field : old?.source_field,
          source_quality: c.source_geometry
            ? c.source_quality
            : old?.source_quality || c.source_quality,
          address: c.address || old?.address,
          city: c.city || old?.city,
          typecode: c.typecode || old?.typecode,
          source_attributes: {
            category: c.source_attributes?.category || old?.source_attributes?.category || "",
            phone: c.source_attributes?.phone || old?.source_attributes?.phone || ""
          }
        });
      }
      items = [...unique.values()].slice(0, 20);
      selected = items[0]?.poiid || "";
    } else if (d.mode === "detail") {
      for (const c of incoming) {
        const old = items.find((x) => x.poiid === c.poiid);
        const merged = {
          ...old,
          ...c,
          source_geometry: c.source_geometry || old?.source_geometry,
          raw_boundary: c.raw_boundary || old?.raw_boundary,
          source_field: c.source_geometry ? c.source_field : old?.source_field,
          source_quality: c.source_geometry
            ? c.source_quality
            : old?.source_quality || c.source_quality,
          address: c.address || old?.address,
          city: c.city || old?.city,
          typecode: c.typecode || old?.typecode,
          source_attributes: {
            category:
              c.source_attributes?.category ||
              old?.source_attributes?.category ||
              "",
            phone:
              c.source_attributes?.phone || old?.source_attributes?.phone || ""
          }
        };
        items = [merged, ...items.filter((x) => x.poiid !== c.poiid)].slice(
          0,
          20
        );
        selected = c.poiid;
      }
    }
    render();
  });
  window.addEventListener("__aoiSaveResult", (e) => {
    const p = pending.get(e.detail?.jobId);
    if (p) {
      pending.delete(e.detail.jobId);
      clearTimeout(p.timer);
      p.resolve(e.detail.result);
    }
  });
  function save(c) {
    if (web)
      return new Promise((resolve, reject) => {
        const jobId = crypto.randomUUID();
        const timer = setTimeout(() => {
          pending.delete(jobId);
          reject(Error("本地工具未响应，请确认服务和采集窗口仍打开"));
        }, 30000);
        pending.set(jobId, { resolve, timer });
        const box = window.__aoiWebOutbox || (window.__aoiWebOutbox = []);
        if (box.length >= 20) {
          clearTimeout(timer);
          pending.delete(jobId);
          reject(Error("待保存请求过多"));
          return;
        }
        box.push({ jobId, candidate: c });
      });
    return new Promise((resolve, reject) =>
      chrome.runtime.sendMessage(
        { type: "SAVE_CANDIDATE", candidate: c },
        (r) => {
          if (chrome.runtime.lastError)
            reject(Error(chrome.runtime.lastError.message));
          else resolve(r);
        }
      )
    );
  }
  $(".save").onclick = async () => {
    const c = items.find((x) => x.poiid === selected);
    if (!c || saving) return;
    try {
      C.normalize(c);
      saving = true;
      render();
      const r = await save(c);
      if (!r?.ok) throw Error(r?.error || "保存失败");
      const deliveryText = r.delivery?.queued
        ? " · 已加入 LDH 写入队列"
        : r.delivery?.error
          ? " · 本地已保存，LDH 队列暂不可用：" + r.delivery.error
          : " · 仅保存在本地";
      status(
        "已保存「" +
          c.name +
          "」" +
          deliveryText +
          (r.warnings?.length ? " · " + r.warnings.join("；") : ""),
        !!r.warnings?.length || !!r.delivery?.error
      );
      if (r.delivery?.queued && r.delivery?.submission_id)
        refreshOverlayUntilSaved(r.id).catch(error => console.debug("[AOI Atlas] overlay refresh after write failed", error));
      else
        refreshOverlay();
    } catch (e) {
      status("未保存：" + e.message, true);
    } finally {
      saving = false;
      $(".save").disabled = !c.source_geometry;
      $(".save").textContent =
        provider === "tencent" ? "保存地点（无边界）" : "采集当前边界";
    }
  };
  window.postMessage({ channel: "AOI_COLLECTOR_V2_READY" }, location.origin);
  render();
  // Load locally saved AOIs as soon as the map panel is initialized.
  refreshOverlay();
})();
