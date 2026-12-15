# AOI Atlas 代码审计进度（2026-12-15）

本文记录当前集成分支的代码审计结论，不替代产品需求文档，也不把未执行的真实网页验证描述为通过。

## 本轮已修复

### 1. 地图搜索职责纠偏
- 产品要求已写入 `docs/PRODUCT_REQUIREMENTS.zh-CN.md`。
- 百度/高德原生地图负责 POI 搜索和地点浏览；插件只监听页面实际请求/响应。
- 当前采集浮窗的地点选择器是已捕获候选列表，不是独立搜索框。
- 不新增插件自建 POI 搜索服务或搜索输入框。

### 2. 地图覆盖坐标重复转换
- 原先 `panel.js` 把 WGS-84 几何提前转换，`overlay-main.js` 绘制时又转换一次。
- 现在 panel 传递 LDH/GPKG 原始 WGS-84 几何，地图适配层只在绘制时转换一次。
- 对应提交：`e0316f3`。

### 3. 覆盖层跳过数据不再静默
- 超过 150000 个几何点时，panel 统计并提示跳过数量。
- LDH 返回截断状态继续传给地图覆盖层。
- 地图绘制异常、无效外环等也纳入覆盖状态提示。
- 对应提交：`e0316f3`、`f6daf59`。

### 4. Polygon 孔洞绘制支持
- 原绘制逻辑只绘制 Polygon 外环，忽略内环，会把孔洞错误填成 AOI；随后采用保守跳过策略。
- 查阅百度地图 JSAPI 4.0 Polygon 文档和高德 Maps JSAPI Polygon 文档，二者均明确支持一个外环加多个内环的路径数组。
- 现在插件按 Polygon/MultiPolygon 的每个独立面分别绘制，并将该面的所有环一并传给地图 API；百度/高德坐标转换仍对每个点只执行一次。
- 无效环结构仍明确跳过并计入状态提示。
- 官方依据：百度 JSAPI 4.0 多边形孔洞说明（https://lbs.baidu.com/docs/jsapi?title=jsapi4/guide/overlaypolygon/polygon）；高德 Polygon Reference（https://lbs.amap.com/api/maps-javascript-api/reference/vector/polygon）。
- 这是依据官方接口文档实施的代码修复；尚未在真实百度/高德网页上目视验证渲染效果。若实际加载的百度旧版 JSAPI 不支持嵌套路径，需要针对该版本单独降级或提示，不能假设所有历史版本都支持。
- 对应提交：`e429bcf`。

### 5. LDH 配置按插件身份匹配
- LDH 的 `/api/v1/plugin-config` 返回 `plugins[]`。
- 旧代码直接读取 `plugins[0]`，多插件/多身份场景可能误选其他插件的数据集。
- 现在按固定 `plugin_id=com.cloudcollection.aoi-atlas` 查找配置；缺少匹配配置时明确报错，不再静默取第一项。
- 对应提交：`a85a6f2`。

### 6. 边界编码空片段校验
- 高德边界编码原先使用 `filter(Boolean)`，会忽略连续分隔符或尾部空坐标段。
- 百度环编码同样忽略空环片段。
- 现在拒绝空坐标段/空环，不把畸形输入悄悄变成看似有效的多边形。
- 对应提交：`5813806`。

### 7. 写入后回读确认使用规范化记录 ID
- 采集候选对象本身只有 provider/poiid，不含最终 GPKG record_key。
- 原代码在写入后用候选对象的 `c.id` 轮询 GPKG，值为 undefined，可能导致实际写入成功后仍持续等待并提示未确认。
- 现在改为使用后台规范化保存结果返回的 `r.id`，与 GPKG 中的 `record_key` 一致。
- 对应提交：`3a02a14`。

### 10. Outbox 同一 AOI 更新版本处理
- 旧版 committed 回执缺少摘要时，插件通过 LDH 精确 record_key 查询当前 GPKG 版本；LDH 仅为当前客户端账本管理的记录补齐旧摘要。首次补齐会暂停本次更新并要求用户核对，避免把升级前未知的外部修改当作可直接覆盖的基线；无账本记录不会被自动认领。
- Outbox 以每次逻辑提交的 submission_id 分别留档；submission_id 由数据集、record_key 和 payload 摘要生成，网络重试复用同一 ID。
- 同一 AOI 已有提交正在发送时，新版本先进入 pending_revision；当前版本收到 committed 回执后，再从本地最新 AOI 生成下一次提交。
- 已有 committed 回执时，后续边界/属性变化生成新的 feature_update 请求，并携带上次回执中的 `result.handler_metadata.feature_content_hash` 作为乐观并发版本。
- 如果新内容与最新已提交内容完全相同，不创建多余更新任务。
- 旧版回执若缺少可信 feature_content_hash，插件拒绝自动更新，避免覆盖无法确认的 GPKG 状态。
- 同步发送前原子领取队列项并标记 sending；同一扩展后台同步任务串行执行，发送结果和任务状态基于最新 IndexedDB 记录合并写回。
- 浏览器后台中断后，超过 60 秒仍停留在 sending 的记录可使用原 submission_id 幂等重发。
- 该逻辑已接入 LDH feature_update 协议；尚未在浏览器和 Windows/GDAL 实机验证。

## 当前实现判断

| 能力 | 当前代码判断 | 说明 |
|---|---|---|
| 百度原生搜索/详情监听 | 已有代码 | 通过页面网络响应旁路捕获，不自建搜索 |
| 高德原生搜索/详情监听 | 已有代码 | URL 捕获范围已扩展，真实响应结构仍需实页确认 |
| 百度 AOI 边界解析 | 部分支持 | 当前只接受已识别的单环编码；多环/未知编码拒绝 |
| 高德 AOI 边界解析 | 结构依赖明确 | 依赖 `domain_list[name=aoi].value`；字段和编码必须以真实页面响应为准 |
| 插件→LDH→GPKG | 已有代码 | 持久 Outbox、任务轮询、最终 receipt 核验 |
| GPKG AOI 更新 | 已实现代码 | 使用回执内容摘要做乐观并发校验；待 Windows/GDAL 实机确认 |
| LDH→插件→地图覆盖 | 已有代码 | bbox 分页读取 GPKG，插件转换坐标并绘制 |
| 含孔洞 AOI 显示 | 已实现代码 | 按百度/高德嵌套路径传递内环，待实页确认 |
| 百度/高德真实网页全链路 | 未确认 | 本轮没有进行真实网页操作，不宣称通过 |

### 8. 地图实例重建后的视野监听生命周期
- 原先地图实例发现定时器在首次找到地图后立即停止；网页后续重建地图时，新实例不会自动绑定视野事件。
- 旧地图的 moveend/zoomend 监听没有可靠销毁入口，可能继续向面板发送过期 bbox。
- 现在持续发现当前地图实例；新实例出现时自动绑定并立即发送视野。旧实例监听保留但会校验实例身份，只有当前实例能发送 bbox。
- 地图实例切换时清理旧实例上的覆盖层，避免残留覆盖。
- 该修改属于代码审计修复，尚未在百度/高德真实页面验证实例重建行为。

### 9. GPKG 分页到 3000 条上限时的截断判断
- 原逻辑只依据 LDH 的 `has_more` 判断是否截断，但插件可能在一页响应的中途达到 3000 条上限。
- 如果这一页恰好是服务端最后一页，`has_more=false`，旧逻辑会丢弃当前页剩余要素且不提示截断。
- 现在同时检查当前响应页是否仍有未处理要素；只要页内有剩余或服务端还有下一页，就明确标记截断。
- 当服务端声明还有下一页但 `next_offset` 缺失、非整数或没有前进时，停止并报错，不再静默结束。
- LDH 的 `next_offset=offset+scanned` 与 GDAL `SetNextByIndex` 的定义一致：索引相对于当前结果集，包含空间/属性过滤后的顺序；GDAL 文档说明默认实现会从头重置并顺序跳过索引数。该语义支持当前分页设计。参考：GDAL OGRLayer `SetNextByIndex` 官方文档。
- 对应修改提交：见本轮最新分支提交。
- 尚未进行 Windows/GDAL 实机验证。

### 11. Outbox 发送窗口与后台中断恢复
- 同步发送之前先原子领取队列项并标记 sending；避免用户保存新版本时误以为尚未发送，可以覆盖正在请求中的旧版本。
- 同一后台实例的同步任务串行执行；提交回执、失败状态和轮询状态都基于最新 IndexedDB 记录合并写回，避免覆盖并发产生的 pending_revision。
- 浏览器后台中断后，超过 60 秒的 sending 项可使用原 submission_id 重新领取和幂等重发。
- 对应修改提交：见本轮最新分支提交。
- 未进行浏览器多标签/后台挂起实测；这是代码层的并发保护，不宣称真实运行验证通过。

## 下一轮审计重点

1. 在真实百度/高德页面确认地图实例重建后自动重新绑定视野事件；当前仅完成代码修复，未实页验证。
2. 在 Windows/GDAL 环境确认分页游标与外部程序并发修改 GPKG 时的表现；常规过滤后 offset 语义已由 GDAL 文档确认。
3. 在真实百度/高德页面目视确认含孔洞 Polygon 的渲染和孔洞透明效果；代码已按官方嵌套路径接口实现。
4. 继续审查百度、高德采集解析与实际网络响应的对应关系，未验证的数据格式不猜测。
5. 在真实 Windows/GDAL 环境确认 feature_update 的版本冲突、事务回滚、回执摘要和重试行为；LDH 与插件代码已完成首版衔接。

## 验证边界

本轮属于代码审计和代码修改。没有执行百度/高德真实页面采集，也没有执行 Windows 本机 GPKG 全链路验证；feature_update 仅完成代码实现和协议衔接，不能标记为真实环境 PASS。

## 2026-12-15：历史 GPKG AOI 显式认领首版实现

本轮代码已接通以下链路：

1. 用户点击百度/高德地图上的本地 GPKG 覆盖面，覆盖层将其稳定 `record_key` 发送给插件面板。
2. 插件通过受控的 LDH 单条 Feature 查询读取当前要素和 `feature_version`。
3. 对未被任何客户端管理的要素，LDH 只读计算当前 Feature 内容摘要，供用户确认。
4. 用户二次确认后，插件生成确定性 `submission_id`，写入持久 Outbox。
5. LDH 的 `feature_adopt` 在 GPKG 事务中重新查找唯一 `record_key`、重新计算内容摘要、检查是否已有任意客户端账本记录；仅新增账本，不修改 Feature。
6. 已由其他配对客户端管理的要素不提供认领按钮；内容变化、重复键或账本冲突均拒绝。

代码位置：
- `aoiCollectorJs/overlay-main.js`：可点击本地 AOI 覆盖层。
- `aoiCollectorJs/panel.js`：版本核验与用户二次确认。
- `aoiCollectorJs/background.js`：受控查询、确定性认领提交和 Outbox。
- LDH `src/ldh/handlers/geopackage.py`：只读基线摘要与事务认领。
- LDH `src/ldh/app.py`：能力声明 `geopackage-feature:feature_adopt`。
- LDH `docs/specs/S-009_EXISTING_GPKG_FEATURE_ADOPTION.md`：协议。

**审计结论：首版代码路径已接通，不能标记为实机通过。** 尚未在 Windows GDAL/OGR 环境运行认领事务，也未在真实百度/高德页面确认多边形点击事件。插件提示“已进入队列”只代表请求已排队；只有 LDH committed receipt 才代表认领成功。