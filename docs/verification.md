# 验证与限制

[← 返回 README](../README.md)

## 已验证

- 生成 2 页、9 个视觉对象的示例报表
- TMDL 通过 Power BI Tabular 引擎解析（2 张表、1 条关系）
- PBIR 的 `report.json`、`pages.json`、`page.json`、每个 `visual.json` 均通过微软官方 Schema
- 在 Power BI Desktop 2.159 中实际打开，卡片显示 `$23K` / `54` / `$1.52K`，柱状图与折线图正常出数
- CSV、Excel（openpyxl）、原生 Power Query M、RLS、含空格/中文的表名和列名均已测试

## 校验

每次生成都会检查：

- 表、列、度量值、关系端点是否存在
- 关系两端类型是否兼容
- 视觉对象字段是否能解析
- 页面坐标是否越界

生成时会尝试用本机可加载的 Power BI Tabular 组件解析 TMDL。解析失败会返回错误，组件不可用则标记为 `skipped`。也可以安装微软的独立 Analysis Services 组件，运行时只读模型文件。适合 Power BI Desktop 未安装或 Store 版组件无法从终端加载的环境。[独立 TMDL 校验与严格模式](SPEC.md#独立-tmdl-校验)

## 限制

- `.pbip` 是源格式；要 `.pbix` 单文件，请在 Power BI Desktop 中另存为，或发布到 Fabric
- Power BI Desktop 本身仅支持 Windows；生成 PBIP、MCP、CLI 在 macOS/Linux 也可用（TMDL 引擎校验和自动打开会跳过）
- 视觉对象格式化目前覆盖标题、图例、数据标签、切片器模式；复杂主题/条件格式请用 `theme` 或直接改 PBIR
- 不负责数据刷新；打开后如需刷新，在 Desktop 点一次“刷新”即可
- 自定义视觉对象（AppSource）只写入 visualType，不负责安装

无窗口（headless）行为的说明见 [CLI 参考](cli.md#无窗口headless)。
