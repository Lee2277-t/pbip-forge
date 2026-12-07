# 财务快速示例

**一句话**：按部门和月份对比预算与实际，生成一页带实际支出、差异额、差异率三张 KPI 卡，以及部门预算/实际对比图和差异排行的可编辑 Power BI 项目。

数据全部内联在 [`spec.json`](spec.json) 里，不需要任何外部文件。

## 运行

在仓库根目录执行（Node.js 20 或更新版本）：

```powershell
node bin/pbip-forge.mjs build examples/quickstart/finance/spec.json --output out/finance --json
```

## 预期产物

`out/finance/` 下会生成：

- `Quickstart Finance.pbip` —— 用 Power BI Desktop 打开这个文件
- `Quickstart Finance.SemanticModel/` —— 1 张表（`Budget`）、4 个度量值（`Total Budget`、`Total Actual`、`Variance`、`Variance %`）
- `Quickstart Finance.Report/` —— 1 页、6 个视觉对象（3 张卡片 + 部门预算/实际簇状柱形图 + 差异条形图）

命令返回的 JSON 里 `"ok": true`，`validation.tmdl.status` 为 `passed` 或 `skipped`（取决于本机是否安装可加载的 Power BI TMDL 组件）。

`Variance` 为正表示超支、为负表示节余。换成自己的数据时替换 `Budget` 表的 `rows`，或改用 `csv` 字段指向 CSV 文件。
