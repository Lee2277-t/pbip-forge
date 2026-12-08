# 交付校验

[← 返回 README](../README.md)

用随包的合成销售数据，可以在一个新目录里跑完预审、交付、接收方复验和超限拦截。

```powershell
node examples/refresh/walkthrough.mjs refresh-demo
```

输出两版可编辑 PBIP、通过和被拦截的 Markdown 复核报告，以及接收方复验结果。 [查看样例产物](WORKFLOW-VERIFICATION.md#完整交付样例)

已有 PBIP 也可作为批次母版。用 `projectPath` 指向工程，Forge 会复制报表和模型后替换一个符合 CSV 合同的导入分区。 [接入条件与示例](WORKFLOW-VERIFICATION.md#接入已有-pbip)

例行报表更新可用 `refresh`，支持批量 CSV 和事件留存。任务可锁定已验收的上一版回执摘要，只有回执、数据范围及配置的业务键和总额检查通过后，才写出交付目录。Codex 与 DSH 可调用 `powerbi_refresh`。 [更新任务配置与验收示例](WORKFLOW-VERIFICATION.md#通过检查后再交付)

需要先人工复核时，设置 `reviewOnly: true`，正式交付时用 `reviewSha256` 锁定已复核的回执、规则和严格校验设置。 [先复核再交付](WORKFLOW-VERIFICATION.md#先复核再交付)

接收方可用 `verify-review` 读取保存的复核记录，对两份交付复验文件完整性和原定业务规则。 [交付后复验](WORKFLOW-VERIFICATION.md#交付后复验)

需要验收多期历史时，`verify-review-chain` 会检查各期回执是否衔接并逐期复验。提供上次验收的摘要和期数可只复验新增期次，用 `--markdown` 可导出汇报结果。 [多期交付复验](WORKFLOW-VERIFICATION.md#多期交付复验)

`batch` 和 `retention` 的输出随附 `build-receipt.json`，记录输入与交付文件的 SHA-256。复制、解压或传输整个输出目录后，运行 `verify-output` 可定位新增、缺失和被修改的文件，包括换绑到另一个有效指标的图表。Codex 与 DSH 可调用 `powerbi_verify_output`。

```powershell
node bin/pbip-forge.mjs verify-output retention-from-events --json
```

## 版本对比与变更门槛

例行更新时，可以比较上一版与新交付。`compare-output` 先校验双方回执，再列出内嵌数据的保留、新增和移除行数，以及度量值和报表属性的变化。只允许数据变化的任务可以加 `--expect-data-only`，再用 `--max-removed-row-percent` 限制每张表可移除的旧记录比例。Codex 和 DSH 可调用 `powerbi_compare_output`。

```powershell
node bin/pbip-forge.mjs compare-output reports-previous reports-current --expect-data-only --json
```

将 `--json` 换成 `--markdown` 可导出供人工或 GitHub Actions 查看的一份复核报告，带双方回执摘要和门槛结果。 [报告与 CI 用法](WORKFLOW-VERIFICATION.md#可分享的复核报告)

对历史数据更正频繁的流程，可通过 `--row-keys` 指定复合业务键，区分同一记录的值更新和业务键消失。模板目录返回 `input.keyColumns`，便于 Agent 配置。 [按业务键核对更新](WORKFLOW-VERIFICATION.md#按业务键核对更新)

同一份配置也可为关键数值列设置 `numericTotals`，同时核对总计变化、每个业务键的变动上限，以及已有观测是否被清空。复核结果汇总影响行数。 [数值总计与门槛](WORKFLOW-VERIFICATION.md#数值总计与变化门槛)

本地排错时可加 `--row-locations` 查看两版 TMDL 的具体行号，定位超限数值、消失的业务键和重复键。 [行定位示例](WORKFLOW-VERIFICATION.md#按-tmdl-文件行定位)

[验收场景与 GitHub 同类对照](WORKFLOW-VERIFICATION.md)
