# 人力资源快速示例

**一句话**：用一张按月、按部门汇总的人力表，生成一页带在职人数、离职人数、离职率三张 KPI 卡，以及部门在职人数、离职率趋势和部门离职人数排行的可编辑 Power BI 项目。

数据全部内联在 [`spec.json`](spec.json) 里，不需要任何外部文件。离职率口径是 `当月离职人数 ÷ 月平均在职人数`，表中同时保留月末在职人数和月平均人数两列，避免用错分母。

## 运行

在仓库根目录执行（Node.js 20 或更新版本）：

```powershell
node bin/pbip-forge.mjs build examples/quickstart/hr/spec.json --output out/hr --json
```

## 预期产物

`out/hr/` 下会生成：

- `Quickstart HR.pbip` —— 用 Power BI Desktop 打开这个文件
- `Quickstart HR.SemanticModel/` —— 1 张表（`HR`）、3 个度量值（`Headcount`、`Separations`、`Attrition Rate`）
- `Quickstart HR.Report/` —— 1 页、7 个视觉对象（3 张卡片 + 部门在职人数柱形图 + 离职率趋势折线图 + 部门离职人数条形图，含页面标题）

命令返回的 JSON 里 `"ok": true`，`validation.tmdl.status` 为 `passed` 或 `skipped`（取决于本机是否安装可加载的 Power BI TMDL 组件）。本次发布验收在安装了 Microsoft.AnalysisServices 19.118.3 的环境里实跑，结果为 `passed`。

换成自己的数据时替换 `HR` 表的 `rows`，或改用 `csv` 字段指向 CSV 文件；保持每行是“月份 × 部门”的粒度。字段说明见 [`docs/SPEC.md`](../../../docs/SPEC.md)。
