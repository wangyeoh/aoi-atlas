"use strict";
importScripts("core.js", "libs/typecode_map.js");
const C = AOICore;
const DB_NAME = "aoi_collector";
const DB_VERSION = 3;
const LDH_BASE = "http://127.0.0.1:8765";
let dbPromise;
const typeReady = (async () => {
  try {
    importScripts("libs/xlsx.full.min.js");
    const r = await fetch(chrome.runtime.getURL("excel/gaode_typecode.xlsx"));
    if (!r.ok) return;
    const wb = XLSX.read(await r.arrayBuffer(), { type: "array" });
    for (const row of XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]])) {
      const key = String(row.NEW_TYPE || "");
      if (key) TYPECODE_MAP[key] = { big: row["大类"], mid: row["中类"], sub: row["小类"] };
    }
  } catch {}
})();
function openDB() {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const d = req.result, tx = req.transaction;
      const target = d.objectStoreNames.contains("records")
        ? tx.objectStore("records") : d.createObjectStore("records", { keyPath: "id" });
      if (!d.objectStoreNames.contains("meta")) d.createObjectStore("meta", { keyPath: "key" });
      if (!d.objectStoreNames.contains("outbox")) d.createObjectStore("outbox", { keyPath: "submission_id" });
      if (d.objectStoreNames.contains("aois")) {
        const failures = [], cursor = tx.objectStore("aois").openCursor();
        cursor.onsuccess = () => {
          const c = cursor.result;
          if (!c) {
            tx.objectStore("meta").put({ key: "migration", failures, legacyPreserved: true });
            return;
          }
          try { target.put(C.legacy(c.value)); }
          catch (e) { failures.push({ poiid: c.value.poiid, name: c.value.name, error: e.message }); }
          c.continue();
        };
      }
    };
    req.onsuccess = () => {
      const d = req.result;
      d.onversionchange = () => { d.close(); dbPromise = null; };
      resolve(d);
    };
    req.onerror = () => { dbPromise = null; reject(req.error); };
    req.onblocked = () => { dbPromise = null; reject(Error("数据库升级被其他窗口占用，请关闭旧管理页后重试")); };
  });
  return dbPromise;
}
async function query(mode, action, store = "records") {
  const d = await openDB();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(store, mode);
    let result;
    const r = action(tx.objectStore(store));
    if (r) r.onsuccess = () => { result = r.result; };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || Error("数据库操作失败"));
    tx.onabort = () => reject(tx.error || Error("数据库操作中止"));
  });
}
async function metaGet(key) { return query("readonly", s => s.get(key), "meta"); }
async function metaPut(key, value) { return query("readwrite", s => s.put({ key, value }), "meta"); }
async function getToken() {
  const stored = await chrome.storage.local.get("ldh_access_token");
  return stored.ldh_access_token || "";
}
async function ldhFetch(path, options = {}, token = "") {
  const headers = { ...(options.headers || {}) };
  if (token) headers.Authorization = "Bearer " + token;
  if (options.body) headers["Content-Type"] = "application/json";
  const response = await fetch(LDH_BASE + path, { ...options, headers, cache: "no-store" });
  let data = {};
  try { data = await response.json(); } catch {}
  if (!response.ok) {
    const detail = data.detail;
    const message = typeof detail === "string" ? detail : detail?.code || data.error || ("HTTP " + response.status);
    const error = Error(message); error.status = response.status; throw error;
  }
  return data;
}
async function makeSubmission(record, datasetKey) {
  if (record.kind !== "aoi" || !["Polygon", "MultiPolygon"].includes(record.geometry?.type))
    throw Error("只有 Polygon / MultiPolygon AOI 可以写入 GPKG");
  const feature = C.feature(record);
  const recordKey = record.id;
  const properties = { ...feature.properties, record_key: recordKey };
  const payload = {
    operation: "feature_create",
    record_key: recordKey,
    data: {
      format: "geojson-feature",
      coordinate_reference: "EPSG:4326",
      geometry: feature.geometry,
      properties
    }
  };
  const payloadJson = JSON.stringify(payload);
  const payloadDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payloadJson));
  const payloadHash = Array.from(new Uint8Array(payloadDigest), b => b.toString(16).padStart(2, "0")).join("");
  const identityDigest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(datasetKey + "\\n" + recordKey));
  const identityHash = Array.from(new Uint8Array(identityDigest), b => b.toString(16).padStart(2, "0")).join("");
  const submissionId = "aoi-" + identityHash;
  return {
    protocol_version: "1", plugin_id: "com.cloudcollection.aoi-atlas", dataset_key: datasetKey,
    submission_id: submissionId, payload,
    metadata: { source_record_id: record.id, provider: record.provider, poiid: record.poiid, payload_sha256: payloadHash }
  };
}
async function enqueueRecord(record, force = false) {
  const settings = await metaGet("ldh_settings");
  if (!force && !settings?.value?.auto_send) return { queued: false };
  const token = await getToken();
  if (!token || !settings.value.dataset_key) return { queued: false };
  const envelope = await makeSubmission(record, settings.value.dataset_key);
  if (new TextEncoder().encode(JSON.stringify(envelope)).byteLength > 2 * 1024 * 1024)
    throw Error("该 AOI 超过 LDH 单次接收上限 2 MiB，已保留本地记录，暂不能自动发送");
  // Read/modify/write in one IndexedDB transaction. Separate readonly and
  // readwrite transactions can race when two tabs save revisions of one AOI.
  const db = await openDB();
  const result = await new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    const store = tx.objectStore("outbox");
    let outcome;
    const request = store.get(envelope.submission_id);
    request.onsuccess = () => {
      const existing = request.result;
      if (!existing) {
        store.put({
          ...envelope, source_record_id: record.id, state: "queued",
          created_at: new Date().toISOString(), attempts: 0, next_attempt_at: 0
        });
        outcome = { queued: true, submission_id: envelope.submission_id };
        return;
      }
      const samePayload = JSON.stringify(existing.payload) === JSON.stringify(envelope.payload);
      if (samePayload) {
        if (existing.pending_revision) {
          // The user reverted the local geometry to the already-submitted
          // version; the pending replacement is no longer current.
          existing.pending_revision = null;
          existing.last_error = "";
          existing.state = existing.task_status === "committed" ? "completed"
            : existing.task_id ? "writing" : existing.state;
          store.put(existing);
        }
        outcome = { queued: true, existing: true, submission_id: envelope.submission_id };
        return;
      }
      if (existing.state === "queued" && !existing.task_id && !(existing.attempts || 0)) {
        // Nothing has been sent to LDH yet, so replacing the queued payload
        // is safe and avoids a false manual-conflict state.
        store.put({
          ...existing, ...envelope, source_record_id: record.id,
          state: "queued", pending_revision: null, last_error: "",
          updated_at: new Date().toISOString()
        });
        outcome = { queued: true, existing: true, submission_id: envelope.submission_id, replaced_unsent: true };
        return;
      }
      existing.state = "attention";
      existing.pending_revision = envelope.payload;
      existing.pending_revision_metadata = envelope.metadata;
      existing.last_error = "该 AOI 已有提交记录，但本次内容发生变化。原提交可能已发送或写入；当前 LDH feature_create 不支持覆盖已有 record_key，请人工处理后再提交。";
      store.put(existing);
      outcome = { queued: false, error: existing.last_error };
    };
    tx.oncomplete = () => resolve(outcome);
    tx.onerror = () => reject(tx.error || Error("Outbox 更新失败"));
    tx.onabort = () => reject(tx.error || Error("Outbox 更新已中止"));
  });
  if (!result.queued) return result;
  chrome.alarms.create("ldh-sync", { periodInMinutes: 1 });
  syncOutbox().catch(console.error);
  return result;
}
async function updateOutbox(submissionId, mutate) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("outbox", "readwrite");
    const store = tx.objectStore("outbox");
    let result = null;
    const request = store.get(submissionId);
    request.onsuccess = () => {
      const current = request.result;
      if (!current) return;
      mutate(current);
      store.put(current);
      result = current;
    };
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error || Error("Outbox 状态更新失败"));
    tx.onabort = () => reject(tx.error || Error("Outbox 状态更新已中止"));
  });
}
let syncPromise = null;
function syncOutbox() {
  if (syncPromise) return syncPromise;
  syncPromise = syncOutboxInternal().finally(() => { syncPromise = null; });
  return syncPromise;
}
async function syncOutboxInternal() {
  const token = await getToken();
  if (!token) return;
  const rows = (await query("readonly", s => s.getAll(), "outbox")) || [];
  const now = Date.now();
  for (const snapshot of rows) {
    let item = snapshot;
    try {
      if (["queued", "retry", "sending"].includes(item.state)) {
        if ((item.next_attempt_at || 0) > now) continue;
        // Claim the row before sending. A concurrent save then knows that the
        // original payload may already be in flight and must not replace it.
        const claimToken = crypto.randomUUID();
        item = await updateOutbox(item.submission_id, current => {
          if (!(["queued", "retry"].includes(current.state) || (current.state === "sending" && Date.now() - Date.parse(current.sending_at || 0) > 60000)) || (current.next_attempt_at || 0) > now) return;
          current.state = "sending";
          current.sending_at = new Date().toISOString();
          current.sync_claim_token = claimToken;
        });
        if (!item || item.sync_claim_token !== claimToken) continue;
        const envelope = {
          protocol_version: item.protocol_version,
          plugin_id: item.plugin_id,
          dataset_key: item.dataset_key,
          submission_id: item.submission_id,
          payload: item.payload,
          metadata: item.metadata
        };
        const ack = await ldhFetch("/api/v1/ingest", { method: "POST", body: JSON.stringify(envelope) }, token);
        item = await updateOutbox(item.submission_id, current => {
          current.task_id = ack.task_id;
          current.state = current.pending_revision ? "attention" : "accepted";
          current.last_error = current.pending_revision
            ? "原提交正在写入；检测到更新版本待人工处理"
            : "";
          current.accepted_at = new Date().toISOString();
          current.sync_claim_token = null;
        });
      }
      if (item?.task_id && ["accepted", "sending", "writing", "retry", "attention"].includes(item.state)) {
        const task = await ldhFetch("/api/v1/tasks/" + encodeURIComponent(item.task_id), {}, token);
        const taskStatus = task.status || task.task?.status || "";
        const receiptValue = task.receipt || task.receipt_id || task.task?.receipt || task.task?.receipt_id;
        const receiptId = typeof receiptValue === "string" ? receiptValue : receiptValue?.receipt_id || receiptValue?.id;
        let receipt = null;
        if (taskStatus === "committed" && receiptId) {
          const receiptResponse = await ldhFetch("/api/v1/receipts/" + encodeURIComponent(receiptId), {}, token);
          receipt = receiptResponse.receipt_json || receiptResponse;
        }
        item = await updateOutbox(item.submission_id, current => {
          current.task_status = taskStatus;
          if (receipt) {
            current.receipt = receipt;
            current.receipt_id = receiptId;
            current.state = current.pending_revision ? "attention" : "completed";
            current.completed_at = new Date().toISOString();
            current.last_error = current.pending_revision
              ? "原提交已写入，但该 AOI 有更新版本待人工处理；当前 LDH feature_create 不支持覆盖"
              : "";
          } else if (["failed", "uncertain", "reconciliation_required", "needs_reconciliation", "needs_attention"].includes(taskStatus)) {
            current.state = "attention";
            current.last_error = task.error || task.task?.error || ("LDH 状态：" + taskStatus);
          } else {
            current.state = current.pending_revision ? "attention" : "writing";
          }
        });
      }
    } catch (e) {
      await updateOutbox(snapshot.submission_id, current => {
        current.sync_claim_token = null;
        if (e.status === 404) {
          current.state = "attention";
          current.last_error = "LDH 未找到对应任务，已保留本地提交记录，请人工核对";
        } else if (e.status === 401 || e.status === 403) {
          current.state = "attention";
          current.last_error = "连接凭据失效或本机服务拒绝请求，请重新配对";
        } else if (e.status === 400 || e.status === 409 || e.status === 422) {
          current.state = "attention";
          current.last_error = e.message;
        } else {
          current.state = "retry";
          current.attempts = (current.attempts || 0) + 1;
          current.next_attempt_at = Date.now() + Math.min(15 * 60 * 1000, 5000 * (2 ** Math.min(current.attempts, 8)));
          current.last_error = e.message;
        }
      });
    }
  }
}
async function save(candidate) {
  const r = C.normalize(candidate);
  await typeReady;
  if (r.provider === "gaode" && typeof TYPECODE_MAP !== "undefined")
    r.categories = TYPECODE_MAP[r.typecode] || TYPECODE_MAP[String(Number(r.typecode))] || null;
  await query("readwrite", s => s.put(r));
  const delivery = r.kind === "aoi"
    ? await enqueueRecord(r).catch(e => ({ queued: false, error: e.message }))
    : { queued: false, skipped: true };
  return { ok: true, id: r.id, warnings: r.warnings, delivery };
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (sender.id !== chrome.runtime.id) return;
  const internal = sender.url?.startsWith(chrome.runtime.getURL(""));
  const provider = C.providerFor(sender.tab?.url || "");
  const work = async () => {
    if (msg.type === "SAVE_CANDIDATE") {
      if (!provider || provider !== msg.candidate?.provider) throw Error("地图来源不匹配");
      return save(msg.candidate);
    }
    if (msg.type === "GET_COUNT" && provider)
      return { ok: true, count: await query("readonly", s => s.count()) };
    if (msg.type === "GET_OVERLAY_DATA" && ["gaode", "baidu"].includes(provider)) {
      const bbox = Array.isArray(msg.bbox) ? msg.bbox.map(Number) : [];
      if (bbox.length !== 4 || !bbox.every(Number.isFinite) ||
          bbox[0] < -180 || bbox[2] > 180 || bbox[1] < -90 || bbox[3] > 90 ||
          bbox[0] >= bbox[2] || bbox[1] >= bbox[3]) throw Error("地图视野范围无效");
      const token = await getToken();
      const settings = (await metaGet("ldh_settings"))?.value || {};
      const datasetKey = settings.dataset_key || "";
      if (!token || !datasetKey) throw Error("请先连接 LDH 并选择 GPKG 数据集");
      if (!(settings.datasets || []).some(item => item.dataset_key === datasetKey))
        throw Error("当前数据集不在 LDH 授权列表中，请重新配对或刷新连接设置");
      const records = [];
      let offset = 0, truncated = false, pageLimit = 100;
      while (records.length < 3000) {
        const params = new URLSearchParams({
          bbox: bbox.join(","),
          limit: String(pageLimit),
          offset: String(offset)
        });
        let page;
        try {
          page = await ldhFetch(
            "/api/v1/datasets/" + encodeURIComponent(datasetKey) + "/features?" + params.toString(),
            {},
            token
          );
        } catch (error) {
          if (error.status === 413 && pageLimit > 10) {
            pageLimit = Math.max(10, Math.floor(pageLimit / 2));
            continue;
          }
          throw error;
        }
        if (!Array.isArray(page.features)) throw Error("LDH 返回的要素数据格式无效");
        let consumedPageFeatures = 0;
        for (const feature of page.features) {
          consumedPageFeatures++;
          const properties = feature?.properties || {};
          if (!["Polygon", "MultiPolygon"].includes(feature?.geometry?.type)) continue;
          const id = String(properties.record_key ?? feature.id ?? "");
          if (!id) continue;
          records.push({
            id,
            name: String(properties.NAME ?? properties.name ?? properties.NAME_1 ?? id),
            geometry: feature.geometry
          });
          if (records.length >= 3000) break;
        }
        if (records.length >= 3000) {
          // The cap may be reached in the middle of a response page. In that
          // case page.has_more alone is insufficient: remaining features in
          // this already-fetched page would otherwise be silently omitted.
          truncated = consumedPageFeatures < page.features.length || !!page.has_more;
          break;
        }
        if (!page.has_more) break;
        if (!Number.isInteger(page.next_offset) || page.next_offset <= offset)
          throw Error("LDH 分页游标无效，已停止读取以避免静默漏页");
        offset = page.next_offset;
      }
      return {
        ok: true,
        total_count: records.length,
        truncated,
        record_ids: records.map(record => record.id),
        records
      };
    }
    if (!internal) throw Error("此操作仅允许在扩展管理页使用");
    if (msg.type === "GET_ALL")
      return {
        ok: true, data: await query("readonly", s => s.getAll()),
        migration: await query("readonly", s => s.get("migration"), "meta")
      };
    if (msg.type === "DELETE_RECORD") {
      if (typeof msg.id !== "string") throw Error("缺少记录ID");
      const d = await openDB();
      const deletion = await new Promise((resolve, reject) => {
        const tx = d.transaction(["records", "outbox"], "readwrite");
        const outbox = tx.objectStore("outbox");
        let removedUnsent = 0, retainedSubmissions = 0;
        tx.objectStore("records").delete(msg.id);
        const req = outbox.getAll();
        req.onsuccess = () => {
          for (const item of req.result || []) {
            if (item.source_record_id !== msg.id) continue;
            if (item.state === "queued" && !item.task_id && !(item.attempts || 0)) {
              outbox.delete(item.submission_id);
              removedUnsent++;
            } else {
              // A sent or ambiguous submission cannot be cancelled safely.
              // Keep its durable record so eventual writes remain traceable.
              retainedSubmissions++;
            }
          }
        };
        tx.oncomplete = () => resolve({ removed_unsent: removedUnsent, retained_submissions: retainedSubmissions });
        tx.onerror = () => reject(tx.error || Error("删除记录失败"));
        tx.onabort = () => reject(tx.error || Error("删除记录事务中止"));
      });
      return { ok: true, ...deletion };
    }
    if (msg.type === "RESTORE") {
      if (!Array.isArray(msg.records) || msg.records.length > 500) throw Error("每次最多恢复500条记录");
      const records = msg.records.map(r => {
        const n = C.normalize(r);
        if (typeof r.created_at === "string" && !Number.isNaN(Date.parse(r.created_at))) n.created_at = r.created_at;
        if (n.provider === "gaode") n.categories = TYPECODE_MAP[n.typecode] || TYPECODE_MAP[String(Number(n.typecode))] || null;
        return n;
      });
      await typeReady;
      await query("readwrite", s => { for (const r of records) s.put(r); });
      return { ok: true, count: records.length };
    }
    if (msg.type === "LDH_PAIR") {
      const code = String(msg.pairing_code || "").trim();
      if (code.length < 20) throw Error("配对码格式不正确");
      const paired = await ldhFetch("/api/v1/pair", {
        method: "POST",
        body: JSON.stringify({ plugin_id: "com.cloudcollection.aoi-atlas", pairing_code: code, client_name: "AOI Atlas on this browser" })
      });
      await chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" });
      await chrome.storage.local.set({ ldh_access_token: paired.access_token, ldh_client_id: paired.client_id });
      const config = await ldhFetch("/api/v1/plugin-config", {}, paired.access_token);
      const pluginConfig = (Array.isArray(config.plugins) ? config.plugins : [])
        .find(item => item?.plugin_id === "com.cloudcollection.aoi-atlas");
      if (!pluginConfig || !Array.isArray(pluginConfig.datasets))
        throw Error("LDH 未返回 AOI Atlas 对应的数据集授权，请检查插件登记和配对配置");
      const datasets = pluginConfig.datasets;
      await metaPut("ldh_settings", {
        auto_send: false,
        dataset_key: datasets[0]?.dataset_key || "",
        datasets
      });
      chrome.alarms.create("ldh-sync", { periodInMinutes: 1 });
      return { ok: true, client_id: paired.client_id, datasets };
    }
    if (msg.type === "LDH_GET_STATUS") {
      const token = await getToken();
      const settings = await metaGet("ldh_settings");
      const outbox = (await query("readonly", s => s.getAll(), "outbox")) || [];
      return { ok: true, connected: !!token, settings: settings?.value || { auto_send: false, dataset_key: "", datasets: [] },
        counts: { queued: outbox.filter(x => ["queued","retry","sending","accepted","writing"].includes(x.state)).length,
          completed: outbox.filter(x => x.state === "completed").length,
          attention: outbox.filter(x => x.state === "attention").length } };
    }
    if (msg.type === "LDH_UPDATE_SETTINGS") {
      const current = (await metaGet("ldh_settings"))?.value || {};
      const datasetKey = String(msg.dataset_key || "");
      if (datasetKey && !(current.datasets || []).some(x => x.dataset_key === datasetKey)) throw Error("目标数据集不在 LDH 已启用列表中");
      const next = { ...current, dataset_key: datasetKey, auto_send: !!msg.auto_send };
      await metaPut("ldh_settings", next);
      if (next.auto_send) chrome.alarms.create("ldh-sync", { periodInMinutes: 1 });
      return { ok: true, settings: next };
    }
    if (msg.type === "LDH_RETRY_ATTENTION") {
      const rows = (await query("readonly", s => s.getAll(), "outbox")) || [];
      let reset = 0;
      for (const item of rows) {
        if (item.state === "attention" && !item.task_id && !item.pending_revision && item.last_error !== "idempotency_conflict") {
          item.state = "queued";
          item.next_attempt_at = 0;
          item.last_error = "";
          await query("readwrite", s => s.put(item), "outbox");
          reset++;
        }
      }
      await syncOutbox();
      return { ok: true, reset };
    }
    if (msg.type === "LDH_QUEUE_EXISTING") {
      const settings = (await metaGet("ldh_settings"))?.value || {};
      if (!settings.dataset_key) throw Error("请先选择 LDH 写入目标");
      if (!await getToken()) throw Error("尚未连接 LDH");
      const rows = (await query("readonly", s => s.getAll())) || [];
      const candidates = rows.filter(r => ["gaode", "baidu"].includes(r.provider) && r.kind === "aoi" && ["Polygon", "MultiPolygon"].includes(r.geometry?.type));
      let queued = 0, unchanged = 0, attention = 0, failed = 0;
      for (const record of candidates) {
        try {
          const result = await enqueueRecord(record, true);
          if (result.error) attention++;
          else if (result.existing) unchanged++;
          else if (result.queued) queued++;
          else unchanged++;
        } catch (e) { failed++; }
      }
      await syncOutbox();
      return { ok: true, total: candidates.length, queued, unchanged, attention, failed };
    }
    if (msg.type === "LDH_SYNC_NOW") { await syncOutbox(); return { ok: true }; }
    if (msg.type === "LDH_UNPAIR") {
      await chrome.storage.local.remove(["ldh_access_token", "ldh_client_id"]);
      await metaPut("ldh_settings", { auto_send: false, dataset_key: "", datasets: [] });
      return { ok: true };
    }
    throw Error("未知操作");
  };
  work().then(respond).catch(e => respond({ ok: false, error: e.message }));
  return true;
});
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === "ldh-sync") syncOutbox().catch(console.error); });
chrome.runtime.onInstalled.addListener(() => {
  chrome.storage.local.setAccessLevel({ accessLevel: "TRUSTED_CONTEXTS" }).catch(console.error);
  openDB().catch(console.error);
  chrome.alarms.create("ldh-sync", { periodInMinutes: 1 });
});
