# PBIP Forge

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Lee2277-t/pbip-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/Lee2277-t/pbip-forge/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Lee2277-t/pbip-forge)](https://github.com/Lee2277-t/pbip-forge/releases/latest)

**从 CSV 生成可编辑的 Power BI 项目（`.pbip`），并在每次交付前检查数据、模型和报表的变化。**

**[案例 gallery](https://lee2277-t.github.io/pbip-forge/) — 5 个实跑示例与真实产物截图。**

[GitHub Releases](https://github.com/Lee2277-t/pbip-forge/releases) · [English](README.en.md) · [Codex 安装](platforms/codex.md) · [DSH 安装](platforms/dsh.md)

**[下载销售仪表板示例 ZIP](https://github.com/Lee2277-t/pbip-forge/releases/download/demo-v1/pbip-forge-sales-sample.zip)** · [示例说明](https://github.com/Lee2277-t/pbip-forge/releases/tag/demo-v1)

解压整个示例包，在 Power BI Desktop 中打开 `Sales Performance.pbip`。示例有两页报表、九个视觉对象，销售数据已经内嵌。图中是用同一份示例数据绘制的月度营收预览。

![示例销售数据的月度营收预览](docs/sales-sample-preview.png)

要自行生成同一个工程，在仓库根目录用 Node.js 20 或更新版本运行以下命令。

```powershell
node bin/pbip-forge.mjs build examples/sales-dashboard.json --output sample-out
```

## 内置报表模板

可以先用示例数据看完整工程，再把自己的 CSV 接入同一模板。每套都带有两页可编辑的 Power BI 报表、主题、DAX 指标和字段说明。

| 模板 ID | 场景 | 数据接入示例 |
| --- | --- | --- |
| `sales-executive` | 先看营收与目标走势，再按地区和渠道定位差额 | [CSV](examples/sales-template-data.csv) · [清单](examples/sales-template-batch.json) |
| `budget-variance` | 按正负差额看部门超支或节余，再展开到成本中心和期间 | [CSV](examples/template-inputs/budget-variance.csv) · [清单](examples/template-inputs/budget-variance.json) |
| `service-sla` | 对照同一日期的加权达成率和工单量，再按队列和优先级复盘 | [CSV](examples/template-inputs/service-sla.csv) · [清单](examples/template-inputs/service-sla.json) |
| `error-triage` | 按系统自身基线比较故障恶化幅度和影响量，决定先排查哪里 | [CSV](examples/template-inputs/error-triage.csv) · [清单](examples/template-inputs/error-triage.json) |
| `conversion-funnel` | 查看从访问到付费的逐步流失，并对照不同获客渠道 | [CSV](examples/template-inputs/conversion-funnel.csv) · [清单](examples/template-inputs/conversion-funnel.json) |
| `cohort-retention` | 按入组日期筛选热力图，对照逐周可观察队列与固定队列的留存 | [CSV](examples/template-inputs/cohort-retention.csv) · [清单](examples/template-inputs/cohort-retention.json) |
| `supplier-quality` | 对照供应商缺陷和停机影响，结合分母覆盖比较每千件缺陷数 | [CSV](examples/template-inputs/supplier-quality.csv) · [清单](examples/template-inputs/supplier-quality.json) |

![三个报表模板基于内置数据的首页预览](docs/template-layouts.png)

预览图根据生成的 PBIR 布局和内置虚构数据绘制。模板的叙事和探索路径参考了 2025 Power BI DataViz World Championships 的两件获奖作品，由各模板自己的业务问题决定图表、指标和筛选项。[Javier Gómez 的索诺拉州婚姻与离婚报告](https://community.fabric.microsoft.com/t5/Contests-Gallery/Winner-of-Week-1-A-Data-Story-Marriages-and-Divorces-in-Sonora/m-p/4730400) · [Jon Sandmann 的美国国家公园报告](https://community.fabric.microsoft.com/discussions/pbi_contestsgallery/winner-of-week-2--visit-the-us-national-parks-%F0%9F%A6%85/4589091)

[故障排查模板预览](docs/error-triage-preview.png) · [转化漏斗与分群留存预览](docs/growth-template-preview.png) · [供应商质量预览](docs/supplier-quality-preview.png) · [获奖作品设计笔记](docs/report-design-references.md)

```powershell
node bin/pbip-forge.mjs templates cohort-retention
node bin/pbip-forge.mjs batch examples/template-inputs/cohort-retention.json --dry-run --json
node bin/pbip-forge.mjs batch examples/template-inputs/cohort-retention.json --output from-csv --require-tmdl --json
```

先运行预检，再生成工程。接入自己的数据时，把表里的 CSV 和清单复制到同一目录，按 `templates <ID>` 给出的表头、每行粒度和口径填写 CSV。使用自己的文件名时，同时修改清单中的 `variants[].csv`，路径相对于清单。严格模式需要安装独立 TMDL 校验组件或可加载的 Power BI Tabular 组件。[模板字段、Agent 调用和校验范围](docs/SPEC.md#内置报表模板)

源 CSV 表头与模板不同时，可在每个变体里设置 `columnMap`，直接选择并映射需要的导出列。 [列映射用法](docs/SPEC.md#直接接入导出列)

七套模板各附一份 DAX 验收查询。用 `input.batchExample` 生成样例工程，加载模型后在 DAX 查询视图运行 `input.metricCheck` 指向的文件。结果逐项显示实际值、预期值和是否通过。[样例指标验收](docs/WORKFLOW-VERIFICATION.md#样例指标验收)

如果手上是事件明细，可以用 `retention` 直接生成留存报表。为已筛选的活跃事件提供 `UserId,EventDate,Channel`，事件日期用业务时区下的日历日期。

```powershell
node bin/pbip-forge.mjs retention examples/retention-events.csv --cohort-from 2026-02-02 --observed-before 2026-03-10 --dry-run --json
node bin/pbip-forge.mjs retention examples/retention-events.csv --cohort-from 2026-02-02 --observed-before 2026-03-10 --output retention-from-events --json
```

输出包含 `cohorts.csv`、`batch.json` 和 `.pbip`。Codex 与 DSH 可调用 `powerbi_retention`。[事件口径与边界](docs/SPEC.md#从事件明细生成留存报表)

事件导出也支持 [列映射示例](examples/retention-export-map.json)，可直接使用不同表头和额外列的 [示例事件文件](examples/retention-event-export.csv)。

## 交付校验

用随包的合成销售数据，可以在一个新目录里跑完预审、交付、接收方复验和超限拦截。

```powershell
node examples/refresh/walkthrough.mjs refresh-demo
```

输出两版可编辑 PBIP、通过和被拦截的 Markdown 复核报告，以及接收方复验结果。 [查看样例产物](docs/WORKFLOW-VERIFICATION.md#完整交付样例)

已有 PBIP 也可作为批次母版。用 `projectPath` 指向工程，Forge 会复制报表和模型后替换一个符合 CSV 合同的导入分区。 [接入条件与示例](docs/WORKFLOW-VERIFICATION.md#接入已有-pbip)

例行报表更新可用 `refresh`，支持批量 CSV 和事件留存。任务可锁定已验收的上一版回执摘要，只有回执、数据范围及配置的业务键和总额检查通过后，才写出交付目录。Codex 与 DSH 可调用 `powerbi_refresh`。 [更新任务配置与验收示例](docs/WORKFLOW-VERIFICATION.md#通过检查后再交付)

需要先人工复核时，设置 `reviewOnly: true`，正式交付时用 `reviewSha256` 锁定已复核的回执、规则和严格校验设置。 [先复核再交付](docs/WORKFLOW-VERIFICATION.md#先复核再交付)

接收方可用 `verify-review` 读取保存的复核记录，对两份交付复验文件完整性和原定业务规则。 [交付后复验](docs/WORKFLOW-VERIFICATION.md#交付后复验)

需要验收多期历史时，`verify-review-chain` 会检查各期回执是否衔接并逐期复验。提供上次验收的摘要和期数可只复验新增期次，用 `--markdown` 可导出汇报结果。 [多期交付复验](docs/WORKFLOW-VERIFICATION.md#多期交付复验)

`batch` 和 `retention` 的输出随附 `build-receipt.json`，记录输入与交付文件的 SHA-256。复制、解压或传输整个输出目录后，运行 `verify-output` 可定位新增、缺失和被修改的文件，包括换绑到另一个有效指标的图表。Codex 与 DSH 可调用 `powerbi_verify_output`。

```powershell
node bin/pbip-forge.mjs verify-output retention-from-events --json
```

例行更新时，可以比较上一版与新交付。`compare-output` 先校验双方回执，再列出内嵌数据的保留、新增和移除行数，以及度量值和报表属性的变化。只允许数据变化的任务可以加 `--expect-data-only`，再用 `--max-removed-row-percent` 限制每张表可移除的旧记录比例。Codex 和 DSH 可调用 `powerbi_compare_output`。

```powershell
node bin/pbip-forge.mjs compare-output reports-previous reports-current --expect-data-only --json
```

将 `--json` 换成 `--markdown` 可导出供人工或 GitHub Actions 查看的一份复核报告，带双方回执摘要和门槛结果。 [报告与 CI 用法](docs/WORKFLOW-VERIFICATION.md#可分享的复核报告)

对历史数据更正频繁的流程，可通过 `--row-keys` 指定复合业务键，区分同一记录的值更新和业务键消失。模板目录返回 `input.keyColumns`，便于 Agent 配置。 [按业务键核对更新](docs/WORKFLOW-VERIFICATION.md#按业务键核对更新)

同一份配置也可为关键数值列设置 `numericTotals`，同时核对总计变化、每个业务键的变动上限，以及已有观测是否被清空。复核结果汇总影响行数。 [数值总计与门槛](docs/WORKFLOW-VERIFICATION.md#数值总计与变化门槛)

本地排错时可加 `--row-locations` 查看两版 TMDL 的具体行号，定位超限数值、消失的业务键和重复键。 [行定位示例](docs/WORKFLOW-VERIFICATION.md#按-tmdl-文件行定位)

[验收场景与 GitHub 同类对照](docs/WORKFLOW-VERIFICATION.md)

生成内容同时包含：

- **语义模型**：TMDL 表、列、DAX 度量值、计算列、关系、层级、RLS 角色
- **报表**：PBIR 页面、文本框、卡片、柱状图/条形图、折线图、面积图、饼图/环形图、表格、矩阵、切片器、散点图、仪表、KPI
- **可验证**：PBIR 支持结构检查。检测到可加载的 Power BI Tabular 组件时，也会用它解析 TMDL。
- **跨平台入口**：MCP、CLI、DSH 原生插件

生成后直接用 Power BI Desktop 打开 `.pbip` 即可；需要单文件时在 Desktop 里 `File > Save as` 保存为 `.pbix`，或直接发布到 Fabric。

> 非微软官方项目。PBIP/TMDL/PBIR 均为微软公开格式。

---

## 已验证

- 生成 2 页、9 个视觉对象的示例报表
- TMDL 通过 Power BI Tabular 引擎解析（2 张表、1 条关系）
- PBIR 的 `report.json`、`pages.json`、`page.json`、每个 `visual.json` 均通过微软官方 Schema
- 在 Power BI Desktop 2.159 中实际打开，卡片显示 `$23K` / `54` / `$1.52K`，柱状图与折线图正常出数
- CSV、Excel（openpyxl）、原生 Power Query M、RLS、含空格/中文的表名和列名均已测试

---

## 无窗口（headless）

生成和校验**全程不启动 Power BI Desktop，不弹任何窗口**：

- `powerbi_create` 只写 TMDL/PBIR 文件并做文件级校验
- `powerbi_validate` 只读取文件做结构/TMDL 校验
- `--headless` 是默认行为；即使传了 `--open` 也会被 `--headless` 覆盖

只有显式调用 `powerbi_open`（或 CLI `pbip-forge open`）才会打开可见的 Power BI 窗口。

---

## 快速开始

### 方式一：DSH 原生插件

```bash
dsh plugin --profile web add /path/to/pbip-forge
# 或者：dsh plugin add /path/to/pbip-forge
```

Desktop 应用管自己的 profile，那边用应用内 **Settings → Plugins** 装。
装好后直接对 Agent 说：

> 用 powerbi_create 做一个销售分析报表，数据用这个 CSV，包含……
> 输出到 `C:\work\sales`

Agent 会调用 4 个原生工具：

- `powerbi_create` — 生成项目（不打开窗口）
- `powerbi_help` — 返回完整 spec 参考
- `powerbi_validate` — 校验已有 `.pbip`（不打开窗口）
- `powerbi_open` — 仅在你明确要求时，用 Power BI Desktop 打开（会弹窗）

### 方式二：CLI（所有能跑终端的平台）

```bash
node bin/pbip-forge.mjs build examples/sales-dashboard.json \
  --output "C:\work\sales" --overwrite
```

需要查看时，再单独执行：

```bash
node bin/pbip-forge.mjs open "C:\work\sales\Sales Performance.pbip"
```

常用命令：

```bash
node bin/pbip-forge.mjs help
node bin/pbip-forge.mjs validate "C:\work\sales\Sales Performance.pbip"
node bin/pbip-forge.mjs config codex
node bin/pbip-forge.mjs install --target "C:\tools\pbip-forge"
```

### 方式三：MCP（Codex / Qoder / Claude Code / Cursor / Windsurf / VS Code / WorkBuddy / DSH）

```bash
node mcp/server.mjs
```

MCP 工具：`powerbi_create`、`powerbi_help`、`powerbi_validate`、`powerbi_open`。

各平台配置见 [`platforms/`](platforms/)：

| 平台 | 配置 |
|---|---|
| Codex CLI | [`platforms/codex.md`](platforms/codex.md) |
| Qoder | [`platforms/qoder.md`](platforms/qoder.md) |
| Claude Code | [`platforms/claude-code.md`](platforms/claude-code.md) |
| Cursor | [`platforms/cursor.md`](platforms/cursor.md) |
| Windsurf | [`platforms/windsurf.md`](platforms/windsurf.md) |
| VS Code / Copilot | [`platforms/vscode.md`](platforms/vscode.md) |
| WorkBuddy | [`platforms/workbuddy.md`](platforms/workbuddy.md) |
| 其他 MCP 客户端 | [`platforms/generic.md`](platforms/generic.md) |

没有 MCP 的 Agent 也能用：让它读取 [`AGENTS.md`](AGENTS.md) 并调用 CLI。

---

## 五个最小可跑示例

每个示例都是一份自包含的 `spec.json`（数据内联，零外部依赖），一条命令即可生成可编辑的 `.pbip` 项目。配置、运行命令和预期产物见各示例目录的说明；带真实产物截图的案例页见 [案例 gallery](https://lee2277-t.github.io/pbip-forge/)。

| 示例 | 场景 | 配置文件 | 预期产物 |
| --- | --- | --- | --- |
| 销售 | 品类营收、营收趋势、客单价 | [`spec.json`](examples/quickstart/sales/spec.json) · [说明](examples/quickstart/sales/README.md) | 1 页 · 6 视觉对象 · 2 表 1 关系 3 度量 |
| 财务 | 部门预算 vs 实际、超支差异 | [`spec.json`](examples/quickstart/finance/spec.json) · [说明](examples/quickstart/finance/README.md) | 1 页 · 6 视觉对象 · 1 表 4 度量 |
| 库存 | 仓库库存价值、补货预警 | [`spec.json`](examples/quickstart/inventory/spec.json) · [说明](examples/quickstart/inventory/README.md) | 1 页 · 6 视觉对象 · 1 表 3 度量 |
| 人力资源 | 在职人数、离职率与部门趋势 | [`spec.json`](examples/quickstart/hr/spec.json) · [说明](examples/quickstart/hr/README.md) | 1 页 · 7 视觉对象 · 1 表 3 度量 |
| 项目工时 | 计划 vs 实际、工时差异 | [`spec.json`](examples/quickstart/project/spec.json) · [说明](examples/quickstart/project/README.md) | 1 页 · 6 视觉对象 · 1 表 4 度量 |

```powershell
node bin/pbip-forge.mjs build examples/quickstart/sales/spec.json --output out/sales --json
node bin/pbip-forge.mjs build examples/quickstart/hr/spec.json --output out/hr --json
```

五个示例都已实际生成并通过 PBIR 结构校验；本机装有可加载的 Power BI TMDL 组件时还会通过 TMDL 解析。全量索引见 [`examples/quickstart/README.md`](examples/quickstart/README.md)。

---

## 最小示例

```json
{
  "name": "Sales Overview",
  "model": {
    "tables": [
      {
        "name": "Sales",
        "columns": [
          { "name": "Date", "type": "date" },
          { "name": "Product", "type": "string" },
          { "name": "Amount", "type": "double", "format": "#,##0" }
        ],
        "rows": [
          ["2024-01-01", "Alpha", 1200],
          ["2024-01-02", "Beta", 1850],
          ["2024-01-03", "Alpha", 990]
        ],
        "measures": [
          { "name": "Total Sales", "expression": "SUM('Sales'[Amount])", "format": "#,##0" }
        ]
      }
    ]
  },
  "pages": [
    {
      "title": "Sales Overview",
      "visuals": [
        {
          "type": "bar",
          "title": "Sales by product",
          "category": "Sales[Product]",
          "values": ["Sales[Total Sales]"]
        }
      ]
    }
  ]
}
```

```bash
node bin/pbip-forge.mjs build spec.json --output ./out
```

完整字段说明：

- 在 Agent 里调用 `powerbi_help`
- 或看 [`docs/SPEC.md`](docs/SPEC.md)
- 可运行示例：[`examples/sales-dashboard.json`](examples/sales-dashboard.json)

---

## 同一模板批量生成报表

Codex 和 DSH 都可以直接调用 `powerbi_batch`。传入清单的绝对路径 `manifestPath`，或通过 `manifest` 直接指定内置模板和各份 CSV。先用 `dryRun: true` 定位数据问题，再指定新 `outputDir` 生成。完成后用 `powerbi_verify_output` 核对交付文件。[Agent 调用示例](docs/SPEC.md#agent-直接调用)

从仓库根目录运行示例，生成北区、南区和西区三个独立的 Power BI 工程。

```powershell
node bin/pbip-forge.mjs batch examples/regional-sales-batch.json --dry-run --json
node bin/pbip-forge.mjs batch examples/regional-sales-batch.json --output regional-sales --json
```

`--dry-run` 会一次检查所有地区的 CSV，并给出行号、列名和原因。这个命令只读取输入。生成命令也会先做同样的检查，全部通过后才开始写工程。每份工程在自己的地区目录下，例如 `regional-sales/north/Sales Performance.pbip`。地区 CSV 替换模板的 `Sales` 表，产品维表、关系、DAX 和报表布局沿用模板。同一份输入重建时，每个工程的文件内容和 ID 一致。[批量清单与 CSV 规则](docs/SPEC.md#批量清单)

## 支持的视觉对象

| `type` | PBIR visualType | 默认字段 |
|---|---|---|
| `bar` / `column` | barChart / columnChart | `category` → Category，`values` → Y |
| `line` / `area` | lineChart / areaChart | `category` → Category，`values` → Y |
| `pie` / `donut` | pieChart / donutChart | `category` → Category，`values` → Y |
| `card` | cardVisual | `values` → Data |
| `table` | tableEx | `values` → Values |
| `matrix` | pivotTable | `rows` / `columns` / `values` |
| `slicer` | slicer | `field` 或 `values` → Values |
| `scatter` | scatterChart | `xField` / `yField` / `series` / `size` |
| `gauge` | gauge | `values` / `min` / `max` / `target` |
| `kpi` | kpi | `values` / `trend` / `goal` |
| `textbox` | textbox | `text` 或 `runs` |

任意 PBIR 视觉对象都可以用 `visualType` + `roles` 直接指定：

```json
{
  "visualType": "funnel",
  "roles": {
    "Category": ["Sales[Stage]"],
    "Y": ["Sales[Total Sales]"]
  }
}
```

---

## 数据源

- `rows`：内联数组（数组或对象），适合中小数据/演示
- `csv`：读取 UTF-8 或带 BOM 的 UTF-16 分隔文本。指定 `header: true` 后按表头匹配模型列，可用 `sourceName` 接入不同的源表头。
- `excel`：读取 `.xlsx/.xlsm`（需要 Python + openpyxl）
- `expression`：原生 Power Query M，适合 SQL/API/大数据
- `mode: "directQuery"`：生成 DirectQuery 分区

内联数据会写进 M 的 `#table(...)`，所以模型是自包含的；大表建议用 `expression` 或 CSV。

---

## 校验

每次生成都会检查：

- 表、列、度量值、关系端点是否存在
- 关系两端类型是否兼容
- 视觉对象字段是否能解析
- 页面坐标是否越界

生成时会尝试用本机可加载的 Power BI Tabular 组件解析 TMDL。解析失败会返回错误，组件不可用则标记为 `skipped`。也可以安装微软的独立 Analysis Services 组件，运行时只读模型文件。适合 Power BI Desktop 未安装或 Store 版组件无法从终端加载的环境。[独立 TMDL 校验与严格模式](docs/SPEC.md#独立-tmdl-校验)

---

## 项目结构

```text
<Name>.pbip
<Name>.SemanticModel/
  .platform
  definition.pbism
  definition/
    database.tmdl
    model.tmdl
    relationships.tmdl
    tables/*.tmdl
    roles/*.tmdl
<Name>.Report/
  .platform
  definition.pbir
  definition/
    report.json
    version.json
    pages/pages.json
    pages/<pageId>/page.json
    pages/<pageId>/visuals/<visualId>/visual.json
  StaticResources/RegisteredResources/<Theme>.json
```

![生成的 .pbip 项目结构：TMDL 语义模型、PBIR 报表页与视觉对象、主题资源](docs/images/pbip-project-structure.png)

全部是文本文件，适合 Git 版本管理和 Agent 修改。

---

## 安装为本地命令

```bash
node bin/pbip-forge.mjs install --target "C:\tools\pbip-forge"
```

会复制运行时文件，并生成 `pbip-forge.cmd` / `pbip-forge.sh`。之后任何 Agent 都可以调用：

```bash
C:\tools\pbip-forge\pbip-forge.cmd build spec.json --output C:\work\sales
```

## 自测

```bash
npm test
```

在临时目录生成和检查工程，覆盖批量预检、字段绑定、留存汇总、回执和版本复核。基础测试离线运行。Windows 可以安装独立 TMDL 序列化组件并启用严格测试。 [严格校验](docs/SPEC.md#独立-tmdl-校验)

---

## 限制

- `.pbip` 是源格式；要 `.pbix` 单文件，请在 Power BI Desktop 中另存为，或发布到 Fabric
- Power BI Desktop 本身仅支持 Windows；生成 PBIP、MCP、CLI 在 macOS/Linux 也可用（TMDL 引擎校验和自动打开会跳过）
- 视觉对象格式化目前覆盖标题、图例、数据标签、切片器模式；复杂主题/条件格式请用 `theme` 或直接改 PBIR
- 不负责数据刷新；打开后如需刷新，在 Desktop 点一次“刷新”即可
- 自定义视觉对象（AppSource）只写入 visualType，不负责安装

---

## License

MIT。见 [`LICENSE`](LICENSE)。

---

## English

**完整英文版：[`README.en.md`](README.en.md)。**

**PBIP Forge** builds editable Power BI projects from CSV and helps you review scheduled report updates.

It generates a TMDL semantic model and PBIR report with native visuals. It checks PBIR structure and can use the standalone Microsoft TMDL serializer on Windows to check model definitions and report field bindings.

Start with a built-in template. The dry run checks source headers, types, and template data rules before writing a project.

```bash
node bin/pbip-forge.mjs templates sales-executive --json
node bin/pbip-forge.mjs batch examples/sales-template-batch.json --dry-run --json
node bin/pbip-forge.mjs batch examples/sales-template-batch.json --output ./sales --json
```

Use `compare-output` with successive deliveries to review changes to business keys, numeric totals, DAX dependencies, and report properties. [Workflow examples](docs/WORKFLOW-VERIFICATION.md)

Run `node examples/refresh/walkthrough.mjs refresh-demo` to preview, deliver, and replay a synthetic sales update, then see a stricter revenue rule reject it. [Walkthrough outputs](docs/WORKFLOW-VERIFICATION.md#完整交付样例)

**Three entry points, one core:**

- **DSH plugin** — `dsh plugin add /path/to/pbip-forge`, then use `powerbi_create`, `powerbi_help`, `powerbi_validate`, `powerbi_open`.
- **CLI** — `node bin/pbip-forge.mjs build examples/sales-dashboard.json --output ./out --json`
- **MCP** — `node mcp/server.mjs`; per-client setup in [`platforms/`](platforms/).

**Data sources:** inline rows, delimited text (UTF-8 or BOM-marked UTF-16), Excel (needs Python + openpyxl), or native Power Query M. `mode: "directQuery"` emits a DirectQuery partition.

**Headless by default.** Generation and validation never open a Power BI window; only `powerbi_open` / `pbip-forge open` launches Desktop, and `PBIP_FORGE_HEADLESS=1` blocks even that.

Use Node.js 20 or later. Node.js 24 LTS is recommended. Use Power BI Desktop on Windows to render and refresh the generated project.

Run `npm test` for the CLI, tool interfaces, and fixture-based verification. [Release asset instructions](docs/RELEASING.md)

This is not a Microsoft project; PBIP, TMDL and PBIR are public Microsoft formats.

