# 销售快速示例

**一句话**：用一张销售事实表和一张产品维表，生成一页带 3 个 KPI 卡、品类营收柱状图和营收趋势折线图的可编辑 Power BI 项目。

数据全部内联在 [`spec.json`](spec.json) 里，不需要任何外部文件。

## 运行

在仓库根目录执行（Node.js 20 或更新版本）：

```powershell
node bin/pbip-forge.mjs build examples/quickstart/sales/spec.json --output out/sales --json
```

## 预期产物

`out/sales/` 下会生成：

- `Quickstart Sales.pbip` —— 用 Power BI Desktop 打开这个文件
- `Quickstart Sales.SemanticModel/` —— 2 张表（`Sales`、`Product`）、1 条关系、3 个度量值（`Total Sales`、`Units Sold`、`Average Order Value`）
- `Quickstart Sales.Report/` —— 1 页、6 个视觉对象（3 张卡片 + 品类柱状图 + 日期折线图）

命令返回的 JSON 里 `"ok": true`，`validation.tmdl.status` 为 `passed` 或 `skipped`（取决于本机是否安装可加载的 Power BI TMDL 组件）。

要换成自己的数据，把 `Sales` 表的 `rows` 替换成导出数据，或改用 `csv` 字段指向 CSV 文件。字段说明见 [`docs/SPEC.md`](../../../docs/SPEC.md)。
