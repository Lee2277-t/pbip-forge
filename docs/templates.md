# 内置报表模板

[← 返回 README](../README.md)

可以先用示例数据看完整工程，再把自己的 CSV 接入同一模板。每套都带有两页可编辑的 Power BI 报表、主题、DAX 指标和字段说明。

| 模板 ID | 场景 | 数据接入示例 |
| --- | --- | --- |
| `sales-executive` | 先看营收与目标走势，再按地区和渠道定位差额 | [CSV](../examples/sales-template-data.csv) · [清单](../examples/sales-template-batch.json) |
| `budget-variance` | 按正负差额看部门超支或节余，再展开到成本中心和期间 | [CSV](../examples/template-inputs/budget-variance.csv) · [清单](../examples/template-inputs/budget-variance.json) |
| `service-sla` | 对照同一日期的加权达成率和工单量，再按队列和优先级复盘 | [CSV](../examples/template-inputs/service-sla.csv) · [清单](../examples/template-inputs/service-sla.json) |
| `error-triage` | 按系统自身基线比较故障恶化幅度和影响量，决定先排查哪里 | [CSV](../examples/template-inputs/error-triage.csv) · [清单](../examples/template-inputs/error-triage.json) |
| `conversion-funnel` | 查看从访问到付费的逐步流失，并对照不同获客渠道 | [CSV](../examples/template-inputs/conversion-funnel.csv) · [清单](../examples/template-inputs/conversion-funnel.json) |
| `cohort-retention` | 按入组日期筛选热力图，对照逐周可观察队列与固定队列的留存 | [CSV](../examples/template-inputs/cohort-retention.csv) · [清单](../examples/template-inputs/cohort-retention.json) |
| `supplier-quality` | 对照供应商缺陷和停机影响，结合分母覆盖比较每千件缺陷数 | [CSV](../examples/template-inputs/supplier-quality.csv) · [清单](../examples/template-inputs/supplier-quality.json) |

![三个报表模板基于内置数据的首页预览](template-layouts.png)

预览图根据生成的 PBIR 布局和内置虚构数据绘制。模板的叙事和探索路径参考了 2025 Power BI DataViz World Championships 的两件获奖作品，由各模板自己的业务问题决定图表、指标和筛选项。[Javier Gómez 的索诺拉州婚姻与离婚报告](https://community.fabric.microsoft.com/t5/Contests-Gallery/Winner-of-Week-1-A-Data-Story-Marriages-and-Divorces-in-Sonora/m-p/4730400) · [Jon Sandmann 的美国国家公园报告](https://community.fabric.microsoft.com/discussions/pbi_contestsgallery/winner-of-week-2--visit-the-us-national-parks-%F0%9F%A6%85/4589091)

[故障排查模板预览](error-triage-preview.png) · [转化漏斗与分群留存预览](growth-template-preview.png) · [供应商质量预览](supplier-quality-preview.png) · [获奖作品设计笔记](report-design-references.md)

```powershell
node bin/pbip-forge.mjs templates cohort-retention
node bin/pbip-forge.mjs batch examples/template-inputs/cohort-retention.json --dry-run --json
node bin/pbip-forge.mjs batch examples/template-inputs/cohort-retention.json --output from-csv --require-tmdl --json
```

先运行预检，再生成工程。接入自己的数据时，把表里的 CSV 和清单复制到同一目录，按 `templates <ID>` 给出的表头、每行粒度和口径填写 CSV。使用自己的文件名时，同时修改清单中的 `variants[].csv`，路径相对于清单。严格模式需要安装独立 TMDL 校验组件或可加载的 Power BI Tabular 组件。[模板字段、Agent 调用和校验范围](SPEC.md#内置报表模板)

源 CSV 表头与模板不同时，可在每个变体里设置 `columnMap`，直接选择并映射需要的导出列。 [列映射用法](SPEC.md#直接接入导出列)

七套模板各附一份 DAX 验收查询。用 `input.batchExample` 生成样例工程，加载模型后在 DAX 查询视图运行 `input.metricCheck` 指向的文件。结果逐项显示实际值、预期值和是否通过。[样例指标验收](WORKFLOW-VERIFICATION.md#样例指标验收)

## 事件留存

如果手上是事件明细，可以用 `retention` 直接生成留存报表。为已筛选的活跃事件提供 `UserId,EventDate,Channel`，事件日期用业务时区下的日历日期。

```powershell
node bin/pbip-forge.mjs retention examples/retention-events.csv --cohort-from 2026-02-02 --observed-before 2026-03-10 --dry-run --json
node bin/pbip-forge.mjs retention examples/retention-events.csv --cohort-from 2026-02-02 --observed-before 2026-03-10 --output retention-from-events --json
```

输出包含 `cohorts.csv`、`batch.json` 和 `.pbip`。Codex 与 DSH 可调用 `powerbi_retention`。[事件口径与边界](SPEC.md#从事件明细生成留存报表)

事件导出也支持 [列映射示例](../examples/retention-export-map.json)，可直接使用不同表头和额外列的 [示例事件文件](../examples/retention-event-export.csv)。

## 同一模板批量生成报表

Codex 和 DSH 都可以直接调用 `powerbi_batch`。传入清单的绝对路径 `manifestPath`，或通过 `manifest` 直接指定内置模板和各份 CSV。先用 `dryRun: true` 定位数据问题，再指定新 `outputDir` 生成。完成后用 `powerbi_verify_output` 核对交付文件。[Agent 调用示例](SPEC.md#agent-直接调用)

从仓库根目录运行示例，生成北区、南区和西区三个独立的 Power BI 工程。

```powershell
node bin/pbip-forge.mjs batch examples/regional-sales-batch.json --dry-run --json
node bin/pbip-forge.mjs batch examples/regional-sales-batch.json --output regional-sales --json
```

`--dry-run` 会一次检查所有地区的 CSV，并给出行号、列名和原因。这个命令只读取输入。生成命令也会先做同样的检查，全部通过后才开始写工程。每份工程在自己的地区目录下，例如 `regional-sales/north/Sales Performance.pbip`。地区 CSV 替换模板的 `Sales` 表，产品维表、关系、DAX 和报表布局沿用模板。同一份输入重建时，每个工程的文件内容和 ID 一致。[批量清单与 CSV 规则](SPEC.md#批量清单)
