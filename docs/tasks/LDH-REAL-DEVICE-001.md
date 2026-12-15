LDH-REAL-DEVICE-001

请先拉取指定仓库的最新代码和任务文档，按本任务完成一次真实 Windows 首次使用确认；只操作运行环境和浏览器，不编写测试代码、不修改产品代码。整理证据和报告，提交并推送报告，最终给出报告提交 SHA。

## 仓库

- `wangyeoh/Local_Data_Hub`
- `wangyeoh/aoi-atlas`

## 目标分支

- LDH：`feat/ldh-write-lifecycle-001`
- AOI Atlas：`feat/ldh-integration-001`

## 任务文档

- `docs/tasks/LDH-REAL-DEVICE-001.md`（本文件）
- LDH 首次使用说明：`docs/TESTING_FIRST_RUN.md`
- AOI Atlas 浏览器确认说明：`docs/LOCAL_BROWSER_VALIDATION.md`

## 本任务边界

- 这是一次真实环境首次使用确认，不是自动化测试任务。
- 不写测试脚本、不改产品代码、不调整数据库结构。
- 不要在用户原始 GPKG 上做破坏性操作。优先复制一份专用 GPKG 用于验证。
- 不要猜测 PASS。遇到缺少文件、地图网页不可用、GDAL 环境异常或地图 API 无法捕获时，记录具体阻塞证据。
- 高德采集能力只记录真实网页实际结果，不研究或猜测网站内部接口。

## 执行顺序

1. `git fetch` 拉取两个仓库指定分支最新代码，记录各自 HEAD SHA。
2. 同步指定分支，检查 worktree 和基线；不得覆盖用户未提交改动。
3. 阅读本任务文档、LDH 首次使用说明及 AOI Atlas 浏览器确认说明。
4. 确认 Windows Python/Conda 环境；按文档启动 LDH，确认管理页可打开、GPKG Handler/GDAL 可用。
5. 使用专用 GPKG 副本，确认图层为 EPSG:4326 Polygon/MultiPolygon 且有唯一文本字段 `record_key`；其中至少保留一条非 AOI Atlas 来源的现有要素。
6. 在 LDH 配置 GPKG 目标、处理器、数据集和插件配对；在 Edge/Chrome 加载指定 AOI Atlas 分支并完成配对。
7. 打开百度地图，确认当前视野内 GPKG 已有 AOI 可见；拖动、缩放后确认覆盖层重新查询。
8. 在高德地图重复覆盖层确认；如采集功能实际返回有效边界，再采集一条 AOI，确认最终回执完成后该要素出现在 GPKG 并显示在地图上。若高德采集失败，只记录现象，不自行修复。
9. 重点确认 GPKG 中由其他来源写入的 Polygon/MultiPolygon 是否显示。若没有外部来源要素，明确标记该项未验证。
10. 保存必要证据：启动输出、GDAL/Handler 状态、脱敏后的数据集配置、配对状态、百度/高德页面截图、GPKG 写入前后记录数或要素核验结果、错误日志。不得记录配对码或 Bearer token。
11. 在 AOI Atlas 仓库新增 `docs/testing/reports/LDH-REAL-DEVICE-001_REPORT.md`，按项目现有报告风格记录结果、环境、证据、阻塞项和最终结论。
12. 检查 diff，只允许新增本任务报告和必要证据文件；不要提交用户 GPKG、token、密钥、浏览器个人数据或临时文件。
13. 提交并推送报告到当前目标分支；不得修改产品代码，不得合并 Draft PR。
14. 最终报告给出两个仓库 HEAD SHA、报告提交 SHA、逐项 PASS/FAIL/BLOCKED/NOT VERIFIED 和下一步唯一阻塞项。

## 完成标准

只有在 LDH 启动、GPKG 双向读写、百度与高德覆盖层刷新、其他来源要素显示均有真实证据时，才可以给出“首期可用”的结论。部分通过必须明确写明剩余限制。
