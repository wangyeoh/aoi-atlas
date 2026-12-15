# AOI-ATLAS-REAL-DUAL-SOURCE-LANDING-001 高德 + 百度真实 AOI 落盘测试报告

## 结论：PASS

已在真实 Edge 浏览器 + AOI Atlas 2.3.0 扩展 + 本机 LDH/GDAL 3.13.3 环境中，分别从**高德地图**与**百度地图**搜索并采集真实来源边界，经插件 Outbox 自动写入 LDH，并由 worker 写入两个独立 GeoPackage 文件。两笔任务均取得 `committed` 回执，GPKG 文件中均实际出现对应要素。

本轮还发现并修复了两个真实接口格式问题：

1. 高德 `getPoiInfo` 当前返回 `{code, data:{base, spec.mining_shape.shape}}`，旧解析器只识别 `domain_list[aoi]` / `data.poi`，导致捕获到 159 点边界但插件显示“尚未捕获地点信息”。
2. 百度 `profile_geo` 的真实外环编码末尾带空段（`...;`），旧解析器把空段当成多环并拒绝，导致所有百度候选显示“无边界”。

修复后，高德“解放公园”解析为 159 点边界，百度“湖北省博物馆”解析为 81 点边界，二者均完成真实落盘。

## 环境

| 项目 | 值 |
|---|---|
| 浏览器 | Microsoft Edge，通过 playwright-cli 驱动，带未打包 AOI Atlas 扩展 |
| 扩展目录 | `D:\GitHub\aoi-atlas\aoiCollectorJs` |
| 扩展版本 | 2.3.0 |
| LDH 服务 | 用户现有服务 `http://127.0.0.1:8765`，PID 53100 |
| LDH 代码 | 含 `fe0a981` worker 队列自愈修复 |
| GDAL/OGR | GDAL 3.13.3 "Iowa City"，GPKG driver 可用 |
| 测试目录 | `C:\Users\wy\AppData\Local\Temp\LDH-REAL-AOI-001` |

说明：自动化环境的扩展主机权限气泡无法可靠确认，因此配对凭据通过扩展页写入 `chrome.storage.local` 与 IndexedDB `ldh_settings`，随后所有 ingest / worker / receipt / GPKG 写入均使用真实插件代码和真实 LDH 链路完成。GPKG 目标文件均为临时文件，未改动用户原始 GPKG。

## 真实来源与目标

| 来源 | 地点 | 记录键 | 点数 | LDH dataset | LDH target | GPKG |
|---|---|---|---:|---|---|---|
| 高德地图 | 解放公园 | `gaode:B001B0IZT0` | 159 | `aoi-amap-real` | `real-amap-gpkg` | `C:\Users\wy\AppData\Local\Temp\LDH-REAL-AOI-001\amap_real.gpkg` |
| 百度地图 | 湖北省博物馆 | `baidu:6d6c8b1c98b09a1d4c6d464d` | 81 | `aoi-baidu-real` | `real-baidu-gpkg` | `C:\Users\wy\AppData\Local\Temp\LDH-REAL-AOI-001\baidu_real.gpkg` |

两个 GPKG 均使用图层 `aoi_features`、几何类型 `POLYGON`、坐标系 `EPSG:4326`、唯一文本字段 `record_key`，字段结构与插件提交载荷一致。

## 执行过程与结果

### 1. 高德地图真实采集

- 在管理工作台选择 `aoi-amap-real → real-amap-gpkg`，开启“新采集 AOI 自动写入”。
- 在高德地图真实搜索“解放公园”，点击搜索建议中的“解放公园 湖北省武汉市江岸区”。
- 修复解析前：接口响应已包含 159 点边界，但面板显示“尚未捕获地点信息”。
- 修复解析并重载扩展后：面板显示“已捕获来源边界 · 159 个点”。
- 点击“采集当前边界”，面板最终显示“该地点已采集过 · 159 个点”。
- LDH 任务：`66aac2fca7c645f182ce81a11ddeb7a2`，状态 `committed`。
- 回执：`b8c79303454a42d6898cb2ffb250ade4`，状态 `committed`，`verification_level=gpkg-transaction-ledger`。

### 2. 百度地图真实采集

- 在管理工作台切换 `aoi-baidu-real → real-baidu-gpkg`。
- 在百度地图真实搜索“湖北省博物馆”。
- 修复解析前：所有候选均显示“无边界”；真实 `qt=s` 响应中 `profile_geo` 包含 81 点外环，但末尾为空段。
- 修复解析并重载扩展后：面板显示“已捕获来源边界 · 81 个点”。
- 点击“采集当前边界”，面板显示“该地点已采集过 · 81 个点”及“地图已绘制 2 个绿色边界片段”。
- LDH 任务：`60b85905caea4f2999b54d2a66b49c9f`，状态 `committed`。
- 回执：`93ddab64faed475e9ecf79e07036545f`，状态 `committed`，`verification_level=gpkg-transaction-ledger`。

### 3. GPKG 文件复核

使用 GDAL/OGR 重新打开文件复核：

| 文件 | SHA-256 | 要素数 | 记录 | 几何 | 点数 | SRS |
|---|---|---:|---|---|---:|---|
| `amap_real.gpkg` | `97f123054f60f6ab0b30cc09dd0574e2880c6a1c5d063a396c3e19957aadfccb` | 1 | `gaode:B001B0IZT0` / 解放公园 | `POLYGON` | 159 | EPSG:4326 |
| `baidu_real.gpkg` | `5d9043572a4dfd42be9606cee5d1214728eeaec917c63cc6ba17d32a1d7c05de` | 1 | `baidu:6d6c8b1c98b09a1d4c6d464d` / 湖北省博物馆 | `POLYGON` | 81 | EPSG:4326 |

两份 GPKG 内均有 `ldh_write_ledger` 事务账本记录，回执中的 `feature_id=1`、`result_action=inserted`、`revision=1` 与文件一致。

## 修复内容

- `aoiCollectorJs/core.js`
  - `gaodeCandidate()` 支持高德真实 `spec.mining_shape.shape` 编码（分号分隔、闭合环补齐），并保留旧 `domain_list[aoi]` 解析路径。
  - `parseResponse()` 的 `getPoiInfo` 分支支持 `{code, data:{base, spec}}` 单 POI 响应。
  - `parseBaiduProfile()` 忽略空环尾段，支持带序号前缀的多环编码。
- `tests/core.test.cjs`
  - 新增高德真实响应 159 点回归测试。
  - 新增百度真实响应 81 点回归测试。
- `tests/fixtures/amap_getPoiInfo_real.json`
  - 由本次高德真实 `getPoiInfo` 响应裁剪生成。
- `tests/fixtures/baidu_profile_real.json`
  - 由本次百度真实 `qt=s` 响应裁剪生成。

## 自动化检查

- `node --check aoiCollectorJs/core.js`：通过。
- `node --test tests/core.test.cjs`：`14 pass / 0 fail`。新增两项真实响应测试通过；原有多环测试期望已同步更新为“支持多环”。
- `node --test tests/extension-storage.test.cjs`：`fake-indexeddb` 未安装，环境性失败，既有问题。

## 证据

证据目录：`docs/testing/reports/evidence/AOI-ATLAS-REAL-DUAL-SOURCE-LANDING-001/`

- `amap_saved.png`：高德采集面板保存后状态。
- `baidu_saved.png`：百度采集面板保存后状态。
- `manager_final.png`：管理工作台显示两条真实来源记录。

调试快照与原始响应另存于临时目录 `C:\Users\wy\AppData\Local\Temp\LDH-REAL-AOI-001\`，未提交浏览器个人数据或 token。

## 限制与后续

- 本轮聚焦“真实来源边界 → LDH → GPKG → receipt”落盘主链；地图覆盖层绘制仅从面板提示确认“地图已绘制 2 个绿色边界片段”，未做逐像素视觉比对。
- 百度多环编码已支持通用序号前缀解析，但本轮真实样本只有单外环 + 空尾段；若后续取得含孔洞的真实样本，应补一条对应回归夹具。
- 用户现有 8765 服务上新增了两个测试用 dataset/target/profile，便于复查；它们是临时测试配置，可在验收后按需要删除。

## 附录：日常浏览器恢复正常可用

测试后发现用户日常 Edge 里存在两条未打包扩展注册：

- `imgpdbdooegmfocakkoblceflfmghcic`：AOI Atlas 2.2.0，来自同一本地目录，已被 Edge 阻止（`ERR_BLOCKED_BY_CLIENT`），其工作台页面没有数据。
- `oojpjeafikdhdacphodhecbpifkabbel`：AOI Atlas 2.3.0，当前有效扩展。

处理与复核：

- 关闭旧版 2.2.0 的阻止页面；扩展管理器中只保留 2.3.0。
- 重新配对当前 LDH，默认写入目标设为 `aoi-polygon → test-gpkg-aoi`，开启自动写入。
- 在日常浏览器重新采集高德“湖北省博物馆”24 点和百度“湖北省博物馆”81 点。
- LDH 任务 `21ac8c18…` 与 `3108449c…` 均为 `committed`；`baseline_aoi.gpkg` 要素数由 4 增至 6，新增 `gaode:B001B0JYXS`（24 点）与 `baidu:6d6c8b1c98b09a1d4c6d464d`（81 点）。
- 日常插件“我的采集”刷新后显示 3 条记录：原“解放公园”、新高德“湖北省博物馆”、新百度“湖北省博物馆”；LDH 面板显示 2 条已写入、0 待处理、0 需处理。

同时修复了一个状态显示隐患：`LDH_GET_STATUS` 过去只判断 token 是否存在，失效 token 也会显示“已连接本机 LDH”；现在会实际请求 LDH 的 `/api/v1/plugin-config` 验证凭据并刷新授权数据集列表。
