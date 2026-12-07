# 库存快速示例

**一句话**：按 SKU 和仓库管理库存，生成一页带库存价值、在库数量、补货预警三张 KPI 卡，以及仓库库存价值排行和品类占比的可编辑 Power BI 项目。

数据全部内联在 [`spec.json`](spec.json) 里，不需要任何外部文件。

## 运行

在仓库根目录执行（Node.js 20 或更新版本）：

```powershell
node bin/pbip-forge.mjs build examples/quickstart/inventory/spec.json --output out/inventory --json
```

## 预期产物

`out/inventory/` 下会生成：

- `Quickstart Inventory.pbip` —— 用 Power BI Desktop 打开这个文件
- `Quickstart Inventory.SemanticModel/` —— 1 张表（`Inventory`）、3 个度量值（`Inventory Value`、`Units On Hand`、`Reorder Alerts`）
- `Quickstart Inventory.Report/` —— 1 页、6 个视觉对象（3 张卡片 + 仓库库存价值柱状图 + 品类库存价值环形图）

命令返回的 JSON 里 `"ok": true`，`validation.tmdl.status` 为 `passed` 或 `skipped`（取决于本机是否安装可加载的 Power BI TMDL 组件）。

`Reorder Alerts` 统计 `OnHand` 低于 `ReorderPoint` 的 SKU 数。换成自己的数据时替换 `Inventory` 表的 `rows`，或改用 `csv` 字段指向 CSV 文件。
