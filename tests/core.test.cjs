const test = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm"),
  path = require("node:path");
const C = require("../aoiCollectorJs/core.js");
const fixtures = require("./fixtures/baidu.json");
const gaode = {
  provider: "gaode",
  poiid: "synthetic-a",
  name: "同名医院",
  address: "测试地址",
  city: "北京",
  source_crs: "GCJ02",
  source_geometry: {
    type: "Polygon",
    coordinates: [
      [
        [116.32, 40],
        [116.34, 40],
        [116.34, 40.02],
        [116.32, 40.02]
      ]
    ]
  },
  source_center: [116.33, 40.01]
};
test("real Baidu source polygons convert, close, retain IDs and source quality", () => {
  for (const f of fixtures) {
    const r = C.normalize(f.candidate);
    assert.equal(r.id, "baidu:" + f.candidate.poiid);
    assert.equal(C.countPoints(r), f.expected_point_count);
    assert.deepEqual(
      r.geometry.coordinates[0][0],
      r.geometry.coordinates[0].at(-1)
    );
    const bd = C.mcToBd(f.candidate.source_geometry.coordinates[0][0]);
    assert.ok(
      bd.every((v, i) => Math.abs(v - f.expected_bd09ll_first[i]) < 1e-9)
    );
    assert.equal(
      r.warnings.length,
      f.candidate.source_quality.is_precise === 0 ? 1 : 0
    );
    assert.ok(r.center.every((v) => Number.isFinite(v)));
  }
});
test("Baidu adapter takes profile_geo, not aoi place name or building geometry", () => {
  const f = fixtures[0].candidate;
  const out = C.parseResponse("baidu", "https://map.baidu.com/?qt=s", {
    content: [
      {
        name: f.name,
        uid: f.poiid,
        profile_geo: f.raw_boundary,
        geo: "1|0;0|" + f.source_center.join(",") + ";",
        ext: {
          detail_info: {
            guoke_geo: { geo: f.raw_boundary, is_precise: 1 },
            guoke_geo_bud: { bud_geom: "not the AOI" }
          }
        }
      }
    ]
  });
  assert.equal(out.candidates.length, 1);
  assert.equal(
    C.normalize(out.candidates[0]).geometry.coordinates[0].length,
    855
  );
  const multi = C.parseBaiduProfile("4|a|1-1,2,3,4,5,6;2-7,8,9,10,11,12;");
  assert.equal(multi.coordinates.length, 2);
});
test("Baidu detail selects its UID and verification cannot be saved as a boundary", () => {
  const out = C.parseResponse(
    "baidu",
    "https://map.baidu.com/?qt=detailConInfo",
    {
      content: { name: "点击的地点", uid: "b", geo: "1|0;0|12612350,2631132;" }
    }
  );
  assert.equal(out.mode, "detail");
  assert.equal(out.candidates[0].poiid, "b");
  assert.equal(out.candidates[0].source_geometry, null);
  assert.equal(
    C.parseResponse("baidu", "https://map.baidu.com/?qt=s", {
      result: { anti_session: { need_recaptcha: true } }
    }).status,
    "verification"
  );
});
test("GCJ roundtrip and common native/WGS center are consistent", () => {
  for (const p of [
    [116.33, 40.01],
    [113.29, 23.12],
    [0, 0]
  ]) {
    const q = C.gcjToWgs(C.wgsToGcj(p));
    assert.ok(q.every((v, i) => Math.abs(v - p[i]) < 1e-8));
  }
  const r = C.normalize(gaode);
  assert.deepEqual(r.center, C.gcjToWgs(gaode.source_center));
  assert.notEqual(r.center[0], gaode.source_center[0]);
});
test("invalid coordinates, self intersections and out-of-shell holes are rejected", () => {
  assert.throws(() => C.normalize({ ...gaode, source_center: [NaN, 40] }));
  assert.throws(() =>
    C.normalize({
      ...gaode,
      source_geometry: {
        type: "Polygon",
        coordinates: [
          [
            [116, 40],
            [117, 41],
            [116, 41],
            [117, 40]
          ]
        ]
      }
    })
  );
  assert.throws(() =>
    C.normalize({
      ...gaode,
      source_geometry: {
        type: "Polygon",
        coordinates: [
          gaode.source_geometry.coordinates[0],
          [
            [118, 42],
            [118.1, 42],
            [118.1, 42.1]
          ]
        ]
      }
    })
  );
  assert.throws(
    () => C.normalize({ ...gaode, source_geometry: null }),
    /未返回边界/
  );
});
test("holes, multiple polygons and GeoJSON retain topology and closure", () => {
  const g = {
    type: "MultiPolygon",
    coordinates: [
      [
        [
          [0, 0],
          [4, 0],
          [4, 4],
          [0, 4]
        ],
        [
          [1, 1],
          [1, 2],
          [2, 2],
          [2, 1]
        ]
      ],
      [
        [
          [8, 0],
          [9, 0],
          [9, 1],
          [8, 1]
        ]
      ]
    ]
  };
  const r = C.normalize({
    ...gaode,
    source_crs: "WGS84",
    source_center: [0.5, 0.5],
    source_geometry: g
  });
  assert.equal(r.geometry.coordinates.length, 2);
  assert.equal(r.geometry.coordinates[0].length, 2);
  assert.equal(C.feature(r).geometry.type, "MultiPolygon");
  assert.equal(r.geometry.coordinates[0][1].length, 5);
});
test("Tencent bbox never becomes AOI; same raw ID is namespaced by provider", () => {
  const p = C.parseResponse(
    "tencent",
    "https://mmapgwpc.map.qq.com/mapsearch",
    {
      detail: {
        city: { cname: "北京" },
        pois: [
          {
            uid: "synthetic-a",
            name: "同名医院",
            pointx: 116.33,
            pointy: 40.01,
            richInfo: { rich: [{ famous_bounds: "1,2;3,4" }] }
          }
        ]
      }
    }
  ).candidates[0];
  const r = C.normalize(p);
  assert.equal(r.geometry.type, "Point");
  assert.equal(r.id, "tencent:synthetic-a");
  assert.notEqual(r.id, C.normalize(gaode).id);
  assert.throws(
    () => C.normalize({ ...p, source_geometry: gaode.source_geometry }),
    /尚未验证/
  );
  assert.throws(
    () => C.normalize({ ...p, source_center: [116, 40] }),
    /不一致/
  );
});
test("fetch hook reads resolved Response, preserves original promise and original body", async () => {
  const events = [],
    listeners = {};
  let resolve;
  const original = new Promise((r) => (resolve = r));
  const fakeXHR = function () {};
  fakeXHR.prototype.open = function () {};
  fakeXHR.prototype.send = function () {};
  const ctx = {
    AOICore: C,
    location: { href: "https://www.amap.com/", origin: "https://www.amap.com" },
    XMLHttpRequest: fakeXHR,
    URL,
    console,
    fetch: () => original,
    postMessage: (m) => events.push(m),
    addEventListener: (n, f) => (listeners[n] = f)
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, "../aoiCollectorJs/hook.js"), "utf8"),
    ctx
  );
  const result = ctx.fetch("https://www.amap.com/service/poiInfo");
  assert.equal(result, original);
  resolve(
    new Response(
      JSON.stringify({
        data: {
          poi_list: [{ id: "a", name: "地点", longitude: 116, latitude: 40 }]
        }
      })
    )
  );
  const response = await result;
  assert.ok(await response.json());
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(events.length, 1);
  assert.equal(events[0].candidates[0].poiid, "a");
  listeners.message({
    source: vm.runInContext("window", ctx),
    origin: "https://www.amap.com",
    data: { channel: "AOI_COLLECTOR_V2_READY" }
  });
  assert.equal(events.length, 2);
});
module.exports = { gaode };

test("live Gaode hospital source parses with 44 points and ignores non-POI responses", () => {
  const f = require("./fixtures/gaode.json");
  const parsed = C.parseResponse("gaode", "https://www.amap.com" + f.path, {
    data: { poi_list: [f.poi] }
  });
  const r = C.normalize(parsed.candidates[0]);
  assert.equal(r.id, "gaode:B00140226E");
  assert.equal(C.countPoints(r), f.expected_point_count);
  assert.equal(r.source_crs, "GCJ02");
  assert.equal(r.typecode, "090101");
  assert.deepEqual(r.warnings, []);
  assert.deepEqual(r.source_geometry.coordinates[0][0], [113.290749, 23.12653]);
  assert.equal(
    C.parseResponse("gaode", "https://www.amap.com/api/getPoiInfo", {
      data: {}
    }),
    null
  );
});

test("real Tencent landmark search and independent detail preserve source IDs and attributes", () => {
  const f = require("./fixtures/tencent.json");
  for (const [key, mode] of [
    ["search", "search"],
    ["detail", "detail"]
  ]) {
    const sample = f[key],
      parsed = C.parseResponse("tencent", sample.url, sample.data);
    assert.equal(parsed.mode, mode);
    const r = C.normalize(parsed.candidates[0]);
    assert.equal(r.id, "tencent:13178396489244734153");
    assert.equal(r.name, "深圳人才公园");
    assert.equal(r.geometry.type, "Point");
    assert.deepEqual(r.source_center, [113.9486, 22.510111]);
    assert.equal(C.feature(r).properties.CATEGORY, "旅游景点:公园");
    assert.equal(r.source_attributes.phone, "");
  }
  assert.equal(
    C.parseResponse(
      "tencent",
      f.detail.url.replace(/&pid=.*/, ""),
      f.detail.data
    ),
    null
  );
  assert.equal(
    C.parseResponse("tencent", f.detail.url, {
      ...f.detail.data,
      info: { error: 1 }
    }),
    null
  );
});

test("LDH connection state requires a usable dataset, not just a token", () => {
  assert.deepEqual(C.ldhConnectionState("", { datasets: [{ dataset_key: "aoi" }], dataset_key: "aoi" }), {
    connected: false,
    reason: "missing_token"
  });
  assert.deepEqual(C.ldhConnectionState("token", null), {
    connected: false,
    reason: "missing_datasets"
  });
  assert.deepEqual(C.ldhConnectionState("token", {
    datasets: [{ dataset_key: "aoi" }],
    dataset_key: "another"
  }), { connected: false, reason: "missing_dataset_selection" });
  assert.deepEqual(C.ldhConnectionState("token", {
    datasets: [{ dataset_key: "aoi" }],
    dataset_key: "aoi"
  }), { connected: true, reason: "ok" });
});

test("stale empty-collection notice clears once local records are loaded", () => {
  const notice = {
    hidden: false,
    textContent: "当前扩展的本地采集记录为 0 条。请先采集。",
    className: ""
  };
  assert.equal(C.clearStaleEmptyNotice(notice, []), false);
  assert.equal(notice.hidden, false);
  assert.equal(C.clearStaleEmptyNotice(notice, [{ id: "gaode:1" }]), true);
  assert.equal(notice.hidden, true);
  assert.equal(notice.textContent, "");
  assert.equal(notice.className, "");

  const unrelated = { hidden: false, textContent: "已恢复 1 条记录。", className: "success" };
  assert.equal(C.clearStaleEmptyNotice(unrelated, [{ id: "gaode:1" }]), false);
  assert.equal(unrelated.textContent, "已恢复 1 条记录。");
});

test("real Amap getPoiInfo detail response yields its native 159-point boundary", () => {
  const f = require("./fixtures/amap_getPoiInfo_real.json");
  const parsed = C.parseResponse(
    "gaode",
    "https://www.amap.com/ssr/api/getPoiInfo?id=B001B0IZT0",
    f
  );
  assert.equal(parsed.mode, "detail");
  const record = C.normalize(parsed.candidates[0]);
  assert.equal(record.id, "gaode:B001B0IZT0");
  assert.equal(record.name, "解放公园");
  assert.equal(record.geometry.type, "Polygon");
  assert.equal(C.countPoints(record), 159);
  assert.equal(record.source_field, "data.spec.mining_shape.shape");
  const ring = record.geometry.coordinates[0];
  assert.deepEqual(ring[0], ring[ring.length - 1]);
});

test("real Baidu profile with empty trailing ring yields its native boundary", () => {
  const f = require("./fixtures/baidu_profile_real.json");
  const url = "https://map.baidu.com/?qt=s&wd=" + encodeURIComponent("湖北省博物馆");
  const parsed = C.parseResponse("baidu", url, f);
  assert.equal(parsed.mode, "search");
  assert.equal(parsed.candidates.length, 1);
  const record = C.normalize(parsed.candidates[0]);
  assert.equal(record.id, "baidu:6d6c8b1c98b09a1d4c6d464d");
  assert.equal(record.name, "湖北省博物馆");
  assert.equal(record.geometry.type, "Polygon");
  assert.equal(C.countPoints(record), 81);
  assert.equal(record.source_field, "content.profile_geo");
  assert.deepEqual(record.geometry.coordinates[0][0], record.geometry.coordinates[0][record.geometry.coordinates[0].length - 1]);
});
