# 项目工时快速示例

**一句话**：用一张按项目、月份和阶段汇总的工时表，生成一页带计划工时、实际工时、工时差异三张 KPI 卡，以及项目计划/实际对比图和项目差异排行的可编辑 Power BI 项目。

数据全部内联在 [`spec.json`](spec.json) 里，不需要任何外部文件。`Variance Hours = 实际工时 − 计划工时`，正数表示超出计划；`Variance %` 用同一分母计算，方便跨项目比较。

## 运行

在仓库根目录执行（Node.js 20 或更新版本）：

```powershell
node bin/pbip-forge.mjs build examples/quickstart/project/spec.json --output out/project --json
```

## 预期产物

`out/project/` 下会生成：

- `Quickstart Project.pbip` —— 用 Power BI Desktop 打开这个文件
- `Quickstart Project.SemanticModel/` —— 1 张表（`ProjectHours`）、4 个度量值（`Planned Hours`、`Actual Hours`、`Variance Hours`、`Variance %`）
- `Quickstart Project.Report/` —— 1 页、6 个视觉对象（3 张卡片 + 项目计划/实际簇状柱形图 + 项目差异条形图，含页面标题）

命令返回的 JSON 里 `"ok": true`，`validation.tmdl.status` 为 `passed` 或 `skipped`（取决于本机是否安装可加载的 Power BI TMDL 组件）。本次发布验收在安装了 Microsoft.AnalysisServices 19.118.3 的环境里实跑，结果为 `passed`。

换成自己的数据时替换 `ProjectHours` 表的 `rows`，或改用 `csv` 字段指向 CSV 文件；每行保持“项目 × 月份 × 阶段”的粒度。字段说明见 [`docs/SPEC.md`](../../../docs/SPEC.md)。
