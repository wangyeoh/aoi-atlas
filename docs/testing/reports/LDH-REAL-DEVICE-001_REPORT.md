# LDH-REAL-DEVICE-001 真实 Windows 首次使用确认报告

## 结论：部分通过（首期不可用）

LDH 启动、GPKG Handler/GDAL、专用 GPKG 准备、LDH 管理配置、插件配对、GPKG 只读查询链路均取得真实证据；但百度地图和高德地图网页均被站点的验证/登录机制拦截，地图实例无法捕获，覆盖层绘制、拖动缩放刷新、真实采集写入与最终回执**没有真实页面证据**，不能标记为通过。按任务书完成标准，首期不可判定为“可用”。

唯一阻塞项：**高德/百度地图网页要求真人验证或登录，扩展无法捕获地图实例并获取视野 bbox**。该问题在地图站点侧，不修改产品代码、不绕过站点验证。

## 基本信息

| 项目 | 值 |
|------|-----|
| 任务编号 | LDH-REAL-DEVICE-001 |
| 执行日期 | 2026-12-14（本地时间） |
| 操作系统 | Windows 11 专业版（10.0.26300） |
| 浏览器 | Microsoft Edge 140.0.3485.66 |
| LDH 仓库 | `wangyeoh/Local_Data_Hub` |
| LDH 目标分支 | `feat/ldh-write-lifecycle-001` |
| LDH HEAD SHA | `5cdb41b085d093cbc1ad92c830b8c08a5feca688` |
| AOI Atlas 仓库 | `wangyeoh/aoi-atlas` |
| AOI Atlas 目标分支 | `feat/ldh-integration-001` |
| AOI Atlas HEAD SHA | `c39f00e4b95cb8bc3520d52cb8954dac2884419a` |
| 扩展版本 | AOI Atlas 2.2.0（`chrome-extension://oojpjeafikdhdacphodhecbpifkabbel`） |
| 本地扩展目录 | `D:\GitHub\aoi-atlas\aoiCollectorJs` |
| 配对码 / Token | 未记录（配对码用后即清空，Bearer token 仅在浏览器扩展 storage 中） |

## 运行环境与隔离措施

| 项目 | 值 |
|------|-----|
| Conda | `C:\ProgramData\anaconda3`；新建 `ldh-gpkg` 环境（Python 3.12.16, GDAL 3.13.3, conda-forge） |
| LDH 启动命令 | `conda run -n ldh-gpkg python -m ldh.main`，环境变量 `LDH_DATA_ROOT=D:\待处理\LDH-REAL-DEVICE-001\data_root` |
| 隔离原因 | 用户默认 `%LOCALAPPDATA%\LocalDataHub\metadata\ldh.sqlite3` 是 2026-12-11 的半成品（表已建但 `alembic_version` 为空），直接启动报 `table clients already exists`。按首次使用说明“不要删除 metadata 目录”，改用独立 `LDH_DATA_ROOT`，未改动用户原目录。 |
| 专用 GPKG 副本 | `D:\待处理\LDH-REAL-DEVICE-001\ldh_real_device_001.gpkg`（复制自 `D:\待处理\gd_aoi_gcj02.gpkg`，原文件未改动） |
| 目标图层 | `ldh_aoi`，EPSG:4326，MultiPolygon，`record_key`（OFTString）唯一文本字段 |
| 其他来源要素 | 从副本内原图层 `gd_aoigcj02_geom` 复制 2691 条 Polygon → MultiPolygon，`PROVIDER=other-tool`，`record_key=other:<fid>`；原图层 5503 条保持完整 |
| 数据目录 | `D:\待处理\LDH-REAL-DEVICE-001\`（含 `evidence/`、`data_root/`、`*.py` 验证脚本） |

证据文件均位于本地 `D:\待处理\LDH-REAL-DEVICE-001\evidence\`；按任务要求只把报告提交进 AOI Atlas 仓库，不提交 GPKG、token、浏览器个人数据或临时脚本。

## 逐项结果

| # | 项目 | 结果 | 证据 / 说明 |
|---|------|------|-------------|
| 1 | git fetch 两仓库并记录 HEAD | **PASS** | `git fetch origin`（LDH）与 `git fetch wangyeoh`（AOI Atlas）均成功；HEAD SHA 见基本信息表 |
| 2 | 同步目标分支、检查 worktree、不覆盖未提交改动 | **PASS** | 两仓库均从干净基线切到目标分支；LDH 主工作树原有未跟踪截图保留未动；未发现与目标分支冲突的 worktree |
| 3 | 阅读任务书与相关说明 | **PASS** | 已读 `docs/tasks/LDH-REAL-DEVICE-001.md`、`docs/TESTING_FIRST_RUN.md`、`docs/LOCAL_BROWSER_VALIDATION.md`、`docs/LDH_INTEGRATION.md` |
| 4 | 确认 Windows Python/Conda 环境 | **PASS** | 新建 `ldh-gpkg` 环境；`conda run -n ldh-gpkg python` 报告 `GDAL 3.13.3 "Iowa City", released 2026/08/13`，`GPKG driver: True` |
| 5 | 启动 LDH，管理页可打开 | **PASS** | `GET /api/v1/health` → `{"status":"ok","database":{"ok":true},"accepting":true}`；`GET /` → HTTP 200；截图 `evidence/ldh-admin-page.png`；日志 `data_root/logs/ldh.log` 记录 `Application startup complete` 与 `Uvicorn running on http://127.0.0.1:8765` |
| 6 | GPKG Handler / GDAL 可用 | **PASS（有已知兼容问题）** | `GET /api/v1/capabilities` 列出 `geopackage-feature:feature_create` 与 `geopackage-feature:feature_read`；`describe()` runtime available=true。**发现**：`GET /api/v1/admin/targets/{id}/geopackage/layers` 返回 400 `gpkg_inspection_failed`，日志显示 `src/ldh/app.py:579` 使用 GDAL 3.13 已移除的 `ogr.wkbFlatten`（应为 `ogr.GT_Flatten`）。按任务边界未改产品代码。 |
| 7 | 专用 GPKG 副本、EPSG:4326 Polygon/MultiPolygon、`record_key` | **PASS** | `verify_layer.py` 输出：`ldh_aoi count: 2691`、`srs EPSG 4326`、`geom type Multi Polygon`、`sample record_key: other:43`、`source layer intact: gd_aoigcj02_geom 5503` |
| 8 | 至少一条非 AOI Atlas 来源要素 | **PASS** | `ldh_aoi` 全量 2691 条均为 `PROVIDER=other-tool`；样例：泰华阳光海、万庭大厦、玉湖湾、共乐派出所 |
| 9 | LDH 登记插件、数据集、GPKG 目标、写入配置、绑定 | **PASS** | 插件 `com.cloudcollection.aoi-atlas`；数据集 `aoi-polygon`；目标 `aoi-dedicated-001` 指向专用副本；profile `geopackage-feature`/v1、`MULTIPOLYGON`/`EPSG:4326`/`record_key`；绑定 status=enabled。管理页截图 `evidence/ldh-admin-page.png` |
| 10 | 插件授权与配对 | **PASS** | 扩展 `LDH_PAIR` 返回 `ok:true`、`datasets:[{dataset_key:"aoi-polygon", read_operations:["features"]}]`；`LDH_GET_STATUS` 返回 `connected:true`、`auto_send:true`；截图 `evidence/extension-manager-paired.png`。配对码仅存于临时文件并在用后清空，报告未记录。 |
| 11 | LDH → 浏览器插件 GPKG 只读查询链路 | **PASS** | `check_read_path.py` 用扩展 storage 中的 token 调 `GET /api/v1/datasets/aoi-polygon/features?bbox=113.85,22.45,114.20,22.75&limit=5`：返回 `coordinate_reference=EPSG:4326`、`number_returned=5`、`has_more=true`，要素 `PROVIDER=other-tool` |
| 12 | 扩展后台 `GET_OVERLAY_DATA` 从 GPKG 读取视野要素 | **PASS** | 在高德页面 isolated world 发送 `GET_OVERLAY_DATA`（bbox 同上）→ `ok:true`、`total_count:2522`，样例 `other:1325 泰华阳光海 MultiPolygon` 等；证明其他来源 AOI 已进入绘制前的正式数据链路 |
| 13 | 百度地图：面板出现 | **PASS** | 分支扩展面板出现，`logo=chrome-extension://oojpjeafikdhdacphodhecbpifkabbel/...`，覆盖层状态初始为“正在获取地图视野范围…”；截图 `evidence/baidu-blocked-recaptcha.png` |
| 14 | 百度地图：地图实例捕获、GPKG 覆盖层绘制 | **BLOCKED** | 页面正文为反爬响应：`{"anti_session":{"need_recaptcha":true},...}`；`canvas=0`、无 `BMap`/`BMapGL`、无 map 全局变量；`AOI_ATLAS_REQUEST_VIEWPORT` 后无 `AOI_ATLAS_VIEWPORT` 回传，状态保持“正在获取地图视野范围…” |
| 15 | 百度地图：拖动/缩放刷新、重复提示、新 AOI 保存刷新 | **NOT VERIFIED** | 依赖 #14，页面未加载地图，未执行；不以高德结果代替 |
| 16 | 高德地图：面板出现 | **PASS** | 搜索页与首页均出现分支扩展面板（logo 同 #13）；截图 `evidence/amap-panel.png` |
| 17 | 高德地图：地图实例捕获、GPKG 覆盖层绘制 | **BLOCKED** | 页面有 `AMap` 对象与 1 个 canvas，但正文仅 333 字符且含登录弹窗，面板状态“地图请求受限，请在原页面完成验证”；`AMap.Map.__aoiWrapped=true` 但未捕获实例，`AOI_ATLAS_VIEWPORT` 监听无 bbox；首页同样“正在获取地图视野范围…” |
| 18 | 高德地图：拖动/缩放刷新 | **NOT VERIFIED** | 依赖 #17，地图实例未捕获，未执行 |
| 19 | 高德采集是否返回有效边界 | **NOT VERIFIED** | 页面状态“此地点未返回边界，请搜索并点击具体地点。不会自动换成其他地点。”；未取得 AOI Polygon/MultiPolygon，按任务书“不研究或猜测网站内部接口” |
| 20 | 采集写入 GPKG 与最终回执 | **NOT VERIFIED** | 因 #19 未取得有效边界，没有触发真实采集；`GET /api/v1/admin/tasks` 返回 `{"items":[]}`，GPKG `ldh_aoi` 计数写入前后均为 2691，无写入证据，不计 PASS |
| 21 | 其他来源 AOI 显示 | **PARTIAL（数据链路 PASS，绘制 BLOCKED）** | #12 证明 `other:*` 要素经扩展后台进入覆盖数据；#14/#17 证明地图绘制受站点限制，无法在页面上肉眼确认绿色边界 |
| 22 | 截图、启动信息、脱敏配置、读写证据 | **PASS** | 证据目录见下；所有配置截图来自 LDH 管理页与扩展管理页，不含配对码或 Bearer token |

## 证据清单

| 文件 | 内容 |
|------|------|
| `D:\待处理\LDH-REAL-DEVICE-001\evidence\ldh-admin-page.png` | LDH 管理页（插件/数据集/目标/配置/绑定） |
| `D:\待处理\LDH-REAL-DEVICE-001\evidence\extension-manager-paired.png` | 扩展管理页配对后的连接与数据集状态 |
| `D:\待处理\LDH-REAL-DEVICE-001\evidence\baidu-blocked-recaptcha.png` | 百度地图反爬验证页（`need_recaptcha`） |
| `D:\待处理\LDH-REAL-DEVICE-001\evidence\amap-panel.png` | 高德搜索页分支扩展面板与受限状态 |
| `D:\待处理\LDH-REAL-DEVICE-001\evidence\amap-blocked-login.png` | 高德搜索页登录/受限状态 |
| `D:\待处理\LDH-REAL-DEVICE-001\evidence\edge-extensions-detail.png` | Edge 扩展详情页（扩展加载排查过程） |
| `D:\待处理\LDH-REAL-DEVICE-001\data_root\logs\ldh.log` | LDH 启动、迁移与运行日志（含 `gpkg_inspection_failed` 错误堆栈） |
| `D:\待处理\LDH-REAL-DEVICE-001\verify_layer.py` | GPKG 图层/要素数/SRS/几何类型只读核验脚本（输出见 #7） |
| `D:\待处理\LDH-REAL-DEVICE-001\check_read_path.py` | LDH 只读查询链路核验脚本（输出见 #11） |
| `D:\待处理\LDH-REAL-DEVICE-001\pair_extension.py` | 扩展配对脚本（配对码用后清空，不打印） |

## 阻塞详情

1. **百度地图（#14/#15）**：`map.baidu.com` 返回 `anti_session.need_recaptcha=true`，页面无地图容器与 canvas，未加载 `BMap`/`BMapGL`。无真人验证则无法捕获地图实例，覆盖层绘制与刷新无法验证。
2. **高德地图（#17/#18/#19/#20）**：页面有 `AMap` API 与单个 canvas，但显示登录弹窗与“地图请求受限，请在原页面完成验证”，地图实例未被 overlay 脚本捕获，视野 bbox 未产生；搜索结果状态为“此地点未返回边界”。因此无法完成采集写入与回执验证。
3. **产品兼容问题（#6，非阻塞）**：`src/ldh/app.py:579` 在 GDAL 3.13 下调用已移除的 `ogr.wkbFlatten`，导致图层检查端点 400。本次未修改产品代码，留给 owner 决定。

## 未做事项与边界遵守

- 未编写测试代码，未修改产品代码，未调整数据库结构。
- 未修改用户原始 GPKG（`D:\待处理\gd_aoi_gcj02.gpkg`），只使用专用副本。
- 未删除或重置用户默认 `%LOCALAPPDATA%\LocalDataHub` 目录。
- 未记录配对码或 Bearer token；配对码文件用后清空。
- 未绕过地图站点验证、未猜测网站内部接口、未合并 Draft PR。
- 未提交 GPKG、token、浏览器个人数据或临时脚本进仓库。

## 下一步

唯一阻塞项是地图站点要求真人验证/登录，导致地图实例无法捕获。建议由项目 owner 在可正常打开高德/百度地图的真实浏览器环境中，按 `docs/LOCAL_BROWSER_VALIDATION.md` 逐项完成 #14–#20 的页面确认，并单独评估 GDAL 3.13 兼容问题（`ogr.wkbFlatten` → `ogr.GT_Flatten`）。本报告不修改产品代码、不合并 PR。
