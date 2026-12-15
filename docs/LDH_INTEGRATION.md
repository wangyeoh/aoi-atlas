# AOI Atlas → Local Data Hub 自动写入

本说明对应 AOI Atlas 2.3.0 的 LDH 集成分支（HEAD `6e647df`）。集成只负责把 AOI Atlas 已经整理好的 WGS-84 Polygon / MultiPolygon 交给 LDH；采集、坐标处理和 AOI 业务逻辑仍由 AOI Atlas 负责，文件路由和写盘由 LDH 负责。面向日常使用的快速说明见 `docs/LDH_USER_GUIDE.zh-CN.md`。

## 目前支持范围

- 高德、百度采集并保存的 Polygon / MultiPolygon AOI。
- 使用 LDH v1 插件协议，目标是 LDH 已配置的数据集和 GPKG 图层。
- 配对令牌只存放在扩展后台可访问的 `chrome.storage.local`，不进入页面脚本、GeoJSON、CSV 或备份文件。
- 先写入扩展 IndexedDB 持久 outbox，再发送给 LDH；浏览器重启后仍可恢复待处理项。
- 每次逻辑提交使用由 record_key 与 payload 摘要生成的稳定 submission ID；网络超时重试时保持相同请求内容。AOI 已写入后发生变化时，使用 `feature_update` 和最新回执版本摘要生成新的 submission ID。
- 只有 LDH task 为 `committed` 且成功读取最终 receipt 后，才计入“已写入”。
- 腾讯地点、Point 几何不进入首期 GPKG 写入流程。
- 单条请求遵循 LDH 当前 2 MiB 上限；超限记录仍保留在 AOI Atlas 本地，不会被标成已发送。

## LDH 端需要先配置一次

在 LDH 管理界面完成以下配置：

1. 启用插件 ID：`com.cloudcollection.aoi-atlas`。必须与扩展声明及发送请求中的 plugin_id 完全一致。
2. 建立一个 GPKG 目标，指向已经存在且可用的 GeoPackage 文件。
3. 建立写入配置：Handler ID 为 `geopackage-feature`（版本 `1`），写入配置沿用 `feature_create` 默认值；Handler 能力声明同时支持 `feature_create` 与 `feature_update`，实际操作由每条 payload 的 `operation` 字段决定。更新仅允许修改当前配对客户端通过 LDH 账本创建的记录，并要求携带最新回执版本摘要。不要把界面显示名称“GeoPackage 要素写入”误当作 Handler ID。
4. 配置目标图层为 Polygon 或 MultiPolygon，坐标系为 EPSG:4326。
5. 配置唯一键：属性字段 `record_key`，目标字段 `record_key`，目标字段类型为文本。
6. 目标图层必须有以下属性字段，并在 LDH 的 field_mapping 中按同名映射（`record_key` 是唯一键，不作为普通字段映射）：

```text
NAME, PROVIDER, POIID, ADDRESS, ADDRESS_POIINFO, TYPECODE,
CATEGORY, PHONE, BIG_CATEGORY, MID_CATEGORY, SUB_CATEGORY,
ADDRESS_DETAIL, CITY_NAME, LONGITUDE, LATITUDE, KIND,
SOURCE_CRS, SOURCE_PRECISE, WARNINGS, CREATED_AT
```

7. 建立并启用一个插件数据集，例如 `aoi-polygon`，将它绑定到上述 GPKG 写入配置和目标。首期按一个插件、一个数据集、一个 GPKG 文件/图层配置；不要额外创建多个数据集来分流同一插件的 AOI。
8. 在 LDH 管理页面为 `aoi-atlas` 生成一次性配对码。配对码有效期为 10 分钟。

注意：LDH GPKG Handler 不负责坐标转换。AOI Atlas 发送的几何已由插件整理为 WGS-84，因此目标图层必须是 EPSG:4326。不要把 GCJ-02 或 BD-09 图层配置成目标。

## 浏览器端连接

1. 在 Chrome 或 Edge 打开扩展管理页，开启开发者模式，选择“加载已解压的扩展程序”，目录选择仓库中的 `aoiCollectorJs`。
2. 打开扩展的“管理采集”页面。
3. 在“自动写入本机 GPKG”区域粘贴 LDH 一次性配对码，点击“连接 LDH”。
4. 浏览器询问是否允许访问本机服务时，授予 `127.0.0.1` / `localhost` 权限。
5. 选择唯一配置的数据集。若页面出现多个数据集，说明 LDH 侧配置偏离首期简化方案，应先回到 LDH 管理页面整理配置。
6. 确认目标正确后，勾选“新采集 AOI 自动写入”。

LDH 默认地址为 `http://127.0.0.1:8765`。本版本按 LDH 默认端口连接；如果 LDH 被配置为其他端口，需要在后续版本中增加端口设置，不能直接修改为远程地址。

## 状态含义

- 本地保存：AOI 已保存在扩展 IndexedDB，但未启用自动发送或当前没有可用连接。
- 待处理：已进入本地持久 outbox，等待发送或重试。
- LDH 已接收 / 写入中：LDH 已返回 task ID，但还没有最终写入回执。
- 已写入：task 为 `committed`，并且已读取到最终 receipt。
- 需处理：认证失效、数据集/字段配置错误、幂等冲突或 LDH 要求人工处理。此类项目不会被自动标成成功。

“立即同步”会触发当前 outbox 的发送和状态查询。对于认证恢复或配置修正后可继续的失败项，可点击“重试可恢复项”；幂等冲突、未知任务和内容变更项不会被盲目重发。扩展后台也会定期恢复和处理队列。

## 地图上的已采集 AOI 覆盖

地图覆盖层以**当前绑定的本地 GPKG 图层**为唯一正式数据源，不再从插件 IndexedDB 读取正式覆盖数据。这样，GPKG 中由 AOI Atlas 或其他工具/来源写入的 AOI，只要位于当前地图视野内，都会参与显示。

- 插件使用已配对的 LDH token 请求当前 dataset 的 features；请求只发送 dataset key、WGS-84 bbox 和分页参数，不发送物理路径或 SQL。
- LDH 从管理员批准的 dataset/target binding 解析文件和图层，核验目标文件身份后只读查询。
- 高德地图拖动/缩放事件会触发新的视野查询；百度地图同样监听移动和缩放。过期请求结果会被丢弃。
- 高德地图视野从 GCJ-02 转回 WGS-84；百度地图视野从 BD-09 转回 WGS-84。查询结果中的 GPKG 几何仍是 WGS-84；绘制前再分别转换为 GCJ-02 / BD-09。
- 页面主世界脚本使用地图原生 Polygon API 绘制绿色边界，只清理插件自己创建的覆盖物。
- 单页最多读取 500 条，单次最多加载 3000 条、总计最多 150000 个边界点；达到上限时面板会提示。复杂几何或超大响应可能被 LDH 拒绝，需要缩小地图视野。
- 需要先启动 LDH、完成插件配对、选择 GPKG dataset，并确保 GPKG Handler/GDAL 可用。若连接、权限或读取失败，面板显示错误；不会回退到 IndexedDB 假装展示了正式文件内容。
- 同一地图来源、同一 POI ID 的重复提示仅基于当前 GPKG 视野查询结果。超出当前视野的记录不会参与本次重复提示；用户可以移动地图或刷新后再次确认。
- 当前只显示 GPKG 中实际存在的 AOI，不判断漏采、不计算覆盖率，也不推测未采集区域。跨平台 POI ID 的自动去重仍不在首期范围内。

坐标转换只用于地图视野查询和地图显示，不会改写 GPKG 中的 WGS-84 数据，也不会改变发送给 LDH 的 GeoJSON。

## 导入已有 AOI

历史记录默认不会因开启“新采集 AOI 自动写入”而自动发送。用户确认 LDH 目标配置正确后，可在管理页点击“导入已有 AOI”，将扩展 IndexedDB 中已有的高德/百度 Polygon、MultiPolygon 记录加入当前数据集的持久 outbox。

- 这是一次明确的手动操作，不会在配对或开启自动写入时自动触发。
- 已存在且内容相同的 outbox 提交会跳过；已有 committed 回执且包含可信版本摘要的记录，内容变化时走 `feature_update`。旧回执缺少摘要、目标记录不属于当前客户端或目标被外部修改时，进入“需处理”，不会盲目覆盖。
- 只处理扩展本地已有记录，不会导入腾讯 Point。
- 导入后仍按普通 outbox 生命周期发送；HTTP 202 不代表写入成功，最终以 committed 状态和 receipt 为准。
- 导入操作不会删除或修改 AOI Atlas 本地原始记录。
 
## 历史 AOI 版本兼容

当旧版 committed 回执没有 `handler_metadata.feature_content_hash` 时，扩展会通过现有受控读取接口精确查询：
`GET /api/v1/datasets/{dataset_key}/features?record_key={record_key}`。

LDH 只会为当前配对客户端通过自身账本管理的记录返回可信版本。若旧账本缺少历史内容摘要，LDH 会在核对客户端归属、要素 FID 和当前 GPKG 实际内容后，补齐最新账本版本摘要；该过程不改变 AOI 几何或属性。由于旧账本无法证明升级前是否发生过外部修改，插件在首次补齐摘要时会暂停本次更新并提示用户核对 GPKG；用户确认后再次触发提交才会使用新基准。若记录没有 LDH 账本、归属不匹配或内容与已有账本不一致，扩展停止更新，不会把普通 GPKG 要素自动认领为插件数据。

## AOI 更新规则

- 首次提交使用 `feature_create`。
- 同一 AOI 后续变化使用新的 submission ID 和 `feature_update`，payload 必须携带最近一次 committed 回执 `result.handler_metadata.feature_content_hash`。
- 更新后 LDH 在 GPKG 同一原生事务内更新要素并追加版本账本，回执返回新的 `feature_content_hash` 和 `revision`。
- 版本摘要不匹配、记录不属于当前配对客户端、GPKG 要素被外部修改或记录没有可信 LDH 账本时，拒绝覆盖并要求重新核对。
- 旧版回执缺少版本摘要时，扩展不会猜测版本，也不会直接覆盖；该记录暂不能自动更新。

## 当前边界与后续工作

- 本版本自动发送的是开启功能后新采集并保存的 AOI；不会擅自批量发送历史记录。
- 目前界面显示汇总数量，不提供逐条 outbox 管理、历史 AOI 批量补发或单条人工重试入口。LDH 支持 `feature_create` 和带版本校验的 `feature_update`：只更新当前客户端拥有且账本摘要匹配的记录；外部修改、旧版本冲突或无可信账本时拒绝覆盖。
- 当前 LDH 地址使用默认端口 8765；自定义端口支持待补。
- 2 MiB 以上的大 AOI 需要未来明确的分块协议；当前不会擅自拆分几何。
- 2.3.0 已完成真实浏览器到 GPKG 的端到端验证：高德“解放公园”159 点、百度“湖北省博物馆”81 点均取得 `committed` receipt 并在 GPKG 中复核到要素。证据见 `docs/testing/reports/AOI-ATLAS-REAL-DUAL-SOURCE-LANDING-001_REPORT.md`。

## 历史 GPKG AOI 显式认领（首版代码已接通，待实机核验）

当前地图已经可以读取并显示绑定 GPKG 中的 AOI，但“能显示”不等于“已由 AOI Atlas 管理”。没有 LDH 账本的历史要素目前不能安全执行 `feature_update`。

目标交互不是新增 POI 搜索：用户仍使用百度/高德原生地图浏览；在 GPKG 覆盖层点击某个 AOI 后，详情面板显示其 record_key 和管理状态。只有未被 LDH 管理的记录才显示“纳入 AOI Atlas 管理”。用户确认后，插件把当前 Feature 的内容摘要与 record_key 发送给 LDH。LDH 必须重新读取同一条记录、核对摘要、检查唯一性，并且只建立当前配对客户端的版本账本，不改写 GPKG 原要素。认领成功后该 AOI 才能使用 feature_update。

实现路径：用户点击地图覆盖层中的 AOI，插件通过受控 record_key API 查询版本；未被管理的记录显示“纳入 AOI Atlas 管理”，用户二次确认后生成 `feature_adopt` Outbox 项。LDH 在 GPKG 事务中重新核验唯一键和用户确认时的内容摘要，只写入账本，不修改原 Feature。只有收到 LDH committed receipt 后，才视为认领成功。\n\n协议细节见 LDH 仓库 `docs/specs/S-009_EXISTING_GPKG_FEATURE_ADOPTION.md`。认领链路已有实现，但仍需单独实机验收；不得把“已入队”误报为“已认领”。
