# PBIP Forge spec reference

The input is a single JSON object. It is intentionally close to the Power BI
object model, but omits PBIR plumbing (IDs, schema URLs, resource packages,
`definition.pbir`, TMDL formatting) so an agent can describe the result instead
of the file format.

```json
{
  "name": "Sales Overview",
  "outputDir": "C:\\work\\sales",
  "overwrite": true,
  "model": { "tables": [], "relationships": [], "roles": [] },
  "report": { "theme": {}, "pages": [] }
}
```

`outputDir` and `overwrite` can also be passed as tool/CLI arguments.

## 批量清单

`batch` 用一份模板和一组 CSV 构建多个独立工程，每个 CSV 替换一张指定的导入表。

```json
{
  "id": "regional-sales",
  "template": "sales-dashboard.json",
  "table": "Sales",
  "variants": [
    { "id": "north", "csv": "regional-sales/north.csv" },
    { "id": "south", "csv": "regional-sales/south.csv" }
  ]
}
```

- `template` 和变体 `csv` 支持绝对路径，相对路径以清单所在目录为基准。模板中其他表的相对数据路径以模板所在目录为基准。
- 替换表须在 `model.tables` 中，并声明列名和类型。CSV 每个表头应出现一次，与列的 `sourceName` 或 `name` 对应。表头大小写和列顺序可不同。变体表支持普通列与度量值。
- 批次和变体 ID 使用小写字母、数字、连字符或下划线。独立工作流使用不同的批次 ID。同一个工作流重跑时保留原 ID，以保持 Power BI 对象的标识。
- 使用 `--output` 指定新目录，所有变体验收完成后会一起移入输出目录。加 `--json` 查看每个变体的工程路径、结构摘要、校验状态和警告。

### 写出工程前检查 CSV

运行 `batch <清单> --dry-run --json` 检查整个批次，此时可以省略 `--output`。分隔文本支持 UTF-8（可带 BOM）和带 BOM 的 UTF-16，自动识别逗号、分号、Tab 或竖线。预检也会检查 CSV 引号、表头、每行字段数量、声明的数字、日期与布尔类型。整数字段要求值能精确表示，日期字段须保留声明的日期或时间含义。内置模板按自己的字段规则判断哪些值可以留空，并检查每行粒度是否重复。日期和分组键去重时会统一日期格式和文本大小写。

`variants` 会列出每份 CSV 的 `rows`、`issueCount` 和前 25 条 `issues`。`line` 是源文件的物理行号，跨行引用字段定位到记录起始行。`column` 指模板所需的 CSV 字段。报告包含问题类型和位置，适合 Agent 或 CI 使用。有错误时返回退出码 `1`。

批量生成先通过同样的检查，并核对 CSV 在预检和写出之间的内容是否变化。预检的范围是批量清单和替换表的 CSV，模板报表结构、共用数据源以及可用的 Tabular 引擎在生成阶段验证。

### 直接接入导出列

为任意变体添加 `columnMap`，可以直接使用导出文件中的自定义表头和额外列。映射左边是模板要求的 CSV 字段，右边是实际源表头。省略某个字段的映射时，仍用模板字段名查找源列。表头匹配忽略大小写和首尾空白。

```json
{
  "id": "sales-export",
  "templateId": "sales-executive",
  "variants": [
    { "id": "north", "csv": "exports/north.csv", "columnMap": { "Revenue": "实际收入", "Orders": "订单数" } },
    { "id": "south", "csv": "exports/south.csv", "columnMap": {} }
  ]
}
```

启用 `columnMap` 后，只把模板需要的列写到模型。空映射 `{}` 表示按模板同名字段选列。每个选中的源表头必须唯一，且只能供一个模板字段使用。省略 `columnMap` 的变体沿用原有的严格表头检查。映射只执行选列、改名和列序调整。数据仍需符合模板类型和业务粒度。

预检的 `variants[].headers` 返回解析出的源表头。映射模式还提供 `columns` 和 `ignoredHeaders`，分别列出对应关系和未写入模型的源列。映射状态下，列错误的 `column` 指模板字段，`sourceColumn` 指实际 CSV 表头。构建回执继续记录原始 CSV 文件的 SHA-256。保留清单和源文件可复现生成方式。

### Agent 直接调用

在 Codex 或 DSH 调用 `powerbi_batch`，传入清单的绝对路径 `manifestPath`，或者传入以下形式的内嵌 `manifest`。内嵌清单使用内置模板，CSV 路径必须是绝对路径。使用文件清单时，其中的相对路径仍以清单所在目录为准。

```json
{
  "manifest": {
    "id": "regional-sales",
    "templateId": "sales-executive",
    "variants": [
      { "id": "north", "csv": "C:/data/sales/north.csv" },
      { "id": "south", "csv": "C:/data/sales/south.csv" }
    ]
  },
  "dryRun": true
}
```

预检失败时查看 `variants[].issues`。通过后，保留同一份清单，将 `dryRun` 改为 `false`，并传入新建目录的绝对路径 `outputDir`。需要强制通过 TMDL 和写出后的报表字段绑定检查时，在生成调用中加入 `requireTmdl: true`。交付时把同一个 `outputDir` 交给 `powerbi_verify_output`。

### 内置报表模板

`templates --json` 列出全部模板。`templates <ID> --json` 提供指定模板的页面、输入表名、CSV 字段和类型。`input.rowGrain` 说明一行代表什么，`input.notes` 说明计数和分母的口径。`input.csvExample`、`input.batchExample` 和 `input.metricCheck` 是相对项目根目录的路径，分别指向样例数据、批量清单和对应的 DAX 验收查询。

使用 `build --template <ID> --sample --output <目录>` 生成带虚构数据的示例。接入自己的数据时，复制 CSV 与清单，用 `batch <清单> --dry-run --json` 检查，再指定新输出目录生成。模板通过 `templateId` 自动选定待替换的表。原始事件日志需要先按样例的行粒度去重或汇总。

```json
{
  "id": "monthly-sales",
  "templateId": "sales-executive",
  "variants": [{ "id": "north", "csv": "north.csv" }]
}
```

`sales-executive` 的营收与目标和 `budget-variance` 的预算与实际应使用同一币种。同一行的一对金额均需填写，可使用零或负数。订单数填非负整数。`service-sla` 的 `ResolutionHours` 填分组内已解决工单的总时长。报表用总时长除以工单量，避免把各组平均值再次平均。达标工单数不能超过总工单数。无工单时，总时长填 `0`。

`error-triage` 使用同一时间粒度的流量数据，`Window` 填 `Baseline` 或 `Current`。两段时间要可比且不重叠。`System` 是跨站点唯一的系统标识，`FailedRequests` 介于 0 与 `Requests` 之间。系统两个窗口都要有流量才会进入排名。超额失败数按系统计算，即当前失败数减去基线失败率乘以当前请求量，负值按零计。系统间的改善和恶化分别可见，首页的影响量汇总只加总正值。

`conversion-funnel` 固定四步，依次为访问、注册、激活和付费。每个 `CohortStart` 和 `Channel` 组合填一行，使用同一个已结束的转化窗口。先从事件明细按用户去重和确认顺序，再填各阶段人数。后一步人数不能高于前一步。相邻步骤转化率以上一步为分母，入口转化率以访问人数为分母。

`cohort-retention` 每个 `CohortWeek` 和 `Channel` 组合填一行，同一用户只进入一个队列。填 `NewUsers` 和第 1 至 4 周各自的去重活跃人数。尚未结束的观察周留空，已结束且无人活跃填 `0`。周留存按活跃人数之和除以该周已观察队列的入组人数之和计算。各周活跃人数可以回升。两套模板的阶段和周龄由内置辅助表提供，CSV 只替换业务表。

留存首页可按入组日期范围和渠道筛选。`Retention Rate` 在每个周龄使用已经观察到该周的队列，分母可能变化。`Matched Cohort Rate` 在所有周龄只用完成第 4 周观察的队列，保持分母一致。`Users with four observed weeks` 指标卡显示其分母。第 4 周回访为 `0` 的队列仍纳入。当前筛选没有合格队列时，同队列留存率为空。

Codex 的 MCP 和 DSH 原生插件都提供只读的 `powerbi_templates`。参数 `{"id":"sales-executive"}` 可查看指定模板。需要生成示例时，可给 `powerbi_create` 传入 `templateId`、`sample: true` 和 `outputDir`。接入真实 CSV 使用 `powerbi_batch` 或 CLI 的 `batch`。

`supplier-quality` 按期间、供应商及收货工厂一行。缺陷数必填。`ObservedUnits` 可填检验量、收货量等与缺陷数对应的正整数，同一份数据须统一采用一种分母口径。分母未知时留空。每千件缺陷数只把有对应件数的行纳入分子和分母，同一件出现多个缺陷时可以计多个。停机按已记录分钟转为小时。未知停机留空，明确未停机填 `0`。两张覆盖率卡都按输入行数计算，分别显示停机和件数的填报情况。

### 从事件明细生成留存报表

`retention <events.csv>` 和 `powerbi_retention` 从分隔文本读取 `UserId`、`EventDate` 和 `Channel`，编码和分隔符与批量清单相同。先选定业务上代表活跃的事件。将时间戳按业务时区转换为 `YYYY-MM-DD` 日期，一行记录一次活动。用户 ID 区分大小写，渠道按大小写不敏感分组，归因使用首次事件所在日的渠道。首次同日存在多个渠道时，工具会报出行号，便于在数据源确认归因。首次活动后的渠道变化不会移动用户所属队列。

标准事件 CSV 使用逗号分隔，三个字段的顺序不限。导出包含自定义表头或额外列时，传入 `--column-map <JSON 文件>` 或 Agent 的 `columnMap` 对象。映射由事件字段指向源表头，例如 `{"UserId":"客户编号","EventDate":"活动日","Channel":"获客渠道"}`。启用映射时，支持常见定界符，额外列仅用于检查文件结构。预检会返回 `headers`、`columns` 和 `ignoredHeaders`。字段值有误时，诊断包含源行号和 `sourceColumn`。空映射 `{}` 按原字段名选列。

```powershell
node bin/pbip-forge.mjs retention examples/retention-event-export.csv --column-map examples/retention-export-map.json --cohort-from 2026-02-02 --observed-before 2026-03-10 --dry-run --json
```

设定 `--cohort-from` 为首个入组周的星期一，`--observed-before` 为完整采集期之后的首日。保留开始日期前可用的历史记录，工具会用其识别老用户。每人每个自然周只计一次，观察足一周且无人回访写入 `0`，尚未观察完整写为空。只用数据文件内首次可见的活动确定入组周。

先用 `--dry-run --json` 核查人数与输入行数，再指定新目录用 `--output` 写出聚合 CSV、可复用的清单及项目。`--require-tmdl` 会检查 TMDL 和已写入报表的字段绑定。工具输出汇总，源事件与用户 ID 不写入报表。Codex 和 DSH 使用等效参数 `eventsPath`、`cohortFrom`、`observedBefore`、`outputDir`、`dryRun` 和 `requireTmdl`。

### 独立 TMDL 校验

在 PowerShell 7.2 或更新版本中，从仓库根目录执行以下命令。脚本下载固定版本的 `Microsoft.AnalysisServices`，校验 SHA-256 后把解析组件解压到指定的新目录。普通构建无需联网。微软组件由 [NuGet 官方包](https://www.nuget.org/packages/Microsoft.AnalysisServices/19.118.3) 提供，使用该组件适用其许可。

```powershell
pwsh -NoProfile -File tools/setup-tmdl.ps1 -Destination (Join-Path $PWD '.tmdl-validator')
node bin/pbip-forge.mjs batch examples/regional-sales-batch.json --output regional-strict --require-tmdl --json
node bin/pbip-forge.mjs validate 'regional-strict/north/Sales Performance.pbip' --require-tmdl --json
```

PBIP Forge 会从自身目录下的 `.tmdl-validator` 加载组件。安装到其他位置时，可设置 `PBIP_FORGE_TMDL_DIR` 指向该目录。已有经过校验的 `.nupkg` 时，可给安装脚本传 `-Package <路径>`。`--require-tmdl` 要求 `validation.tmdl.status` 为 `passed`，组件缺失或解析失败时返回退出码 `1`。批量构建只有在全部通过后才会交付输出目录。该选项校验 TMDL 模型，报表画面由 Power BI 渲染环境复核。

Codex 和 DSH 可用 `powerbi_validate` 传入 `{"path":"<项目.pbip>","requireTmdl":true}`。组件缺失或解析失败时返回 `ok: false`。字段绑定的已检查数量与未识别表达式见 `validation.bindings`。

`validate` 会使用解析得到的模型字段核对视觉对象的列、度量值、聚合中的字段以及排序引用。`validation.bindings` 返回已检查数量及问题位置。无法解析的高级表达式以 `partial` 标记，需要核对的 JSON Pointer 见 `unverified`。确认断开的绑定会让命令失败。严格批量生成也会在交付前核对写到磁盘的视觉对象。

---

## Model

```json
"model": {
  "tables": [ ... ],
  "relationships": [ ... ],
  "roles": [ ... ]
}
```

At least one table is required.

### Table

```json
{
  "name": "Sales",
  "description": "Fact table",
  "hidden": false,
  "rows": [ ["2024-01-01", "Alpha", 1200] ],
  "csv": "C:\\data\\sales.csv",
  "excel": { "path": "C:\\data\\sales.xlsx", "sheet": "Sales" },
  "header": true,
  "expression": "let Source = ... in Source",
  "mode": "import",
  "columns": [ ... ],
  "measures": [ ... ],
  "hierarchies": [ ... ]
}
```

Data precedence: `expression` > `csv`/`excel` > `rows`.

- `rows`: array of arrays aligned with `columns`, or array of objects keyed by
  column name. Inline rows are written to an M `#table(...)` so the model is
  self-contained.
- `csv`: UTF-8 (optional BOM) or UTF-16 with a BOM. Comma, semicolon, tab, and pipe are autodetected. With `header: true`, declared columns match `sourceName` or `name` regardless of order, and unselected columns are ignored. Use `header: false` to read by position. If omitted and columns are declared, the first row is a header when it contains all expected names. Invalid rows or values in declared types report the source line and stop the build.
- `excel`: `.xlsx` / `.xlsm`, requires Python + openpyxl on `PATH` (or
  `PBIP_FORGE_PYTHON`). `sheet` defaults to the active sheet.
- `expression`: raw Power Query M. Provide `columns` with types; no rows are
  read at generation time.
- `mode`: `import` (default) or `directQuery`.

Inline limit: 200,000 rows. Above 20,000 rows a warning is returned.

### Column

```json
{
  "name": "Amount",
  "type": "double",
  "format": "$ #,##0.00",
  "summarizeBy": "sum",
  "hidden": false,
  "description": "Net amount",
  "sourceName": "Amount",
  "sortByColumn": "Amount Order",
  "expression": "Sales[Quantity] * Sales[Unit Price]"
}
```

Types:

| Input aliases | TMDL type | M type |
|---|---|---|
| `string`, `text` | string | text |
| `int`, `integer`, `int64`, `long` | int64 | Int64.Type |
| `double`, `number`, `float` | double | number |
| `decimal`, `currency`, `money` | decimal | number |
| `date`, `datetime`, `timestamp` | dateTime | date / datetime |
| `bool`, `boolean` | boolean | logical |
| `binary`, `variant` | binary / variant | binary / any |

`format` is the Power BI format string (`#,##0`, `$ #,##0`, `0.0%`,
`yyyy-mm-dd`, ...).

`summarizeBy`: `none`, `sum`, `avg`, `min`, `max`, `count`, `distinctCount`.
Numeric columns default to `sum`; ID/Key/Code/Number-like names default to
`none`.

`expression` makes the column a calculated column. `sourceName` is the source
(or M) column name when it differs from the model name.

### Measure

```json
{
  "name": "Total Sales",
  "expression": "SUM('Sales'[Amount])",
  "format": "$ #,##0",
  "folder": "KPIs",
  "description": "Total revenue",
  "hidden": false
}
```

DAX uses normal Power BI quoting: `SUM('Sales'[Amount])`, `'Internet Sales'`.
Measure names may contain spaces; reference them in visuals as
`"Sales[Total Sales]"` or `{ "table": "Sales", "measure": "Total Sales" }`.

### Hierarchy

```json
{
  "name": "Product Hierarchy",
  "levels": ["Category", "Subcategory", "Product"]
}
```

Levels may also be objects: `{ "name": "Category", "column": "Category" }`.
The referenced columns must exist in the same table.

### Relationship

```json
{ "from": "Sales[ProductKey]", "to": "Product[ProductKey]" }
```

or:

```json
{
  "fromTable": "Sales",
  "fromColumn": "ProductKey",
  "toTable": "Product",
  "toColumn": "ProductKey",
  "cardinality": "manyToOne",
  "active": true,
  "crossFilter": "oneDirection"
}
```

- `cardinality`: `manyToOne` (default), `oneToMany`, `oneToOne`, `manyToMany`
- `active`: default true
- `crossFilter`: `oneDirection` (default) or `bothDirections`

Endpoints must exist and have compatible types (numeric types are compatible
with each other; other types must match).

### RLS role

```json
{
  "name": "West",
  "modelPermission": "read",
  "tables": {
    "Sales": "[Region] = \"West\""
  }
}
```

or:

```json
{
  "name": "West",
  "permissions": [
    { "table": "Sales", "filter": "[Region] = \"West\"" }
  ]
}
```

---

## Report

```json
"report": {
  "theme": { ... },
  "pages": [ ... ]
}
```

`pages` may also be placed at the top level.

### Page

```json
{
  "title": "Overview",
  "displayName": "Overview",
  "width": 1280,
  "height": 720,
  "visuals": [ ... ]
}
```

`title` is drawn as a textbox at the top of the page. Set
`"hideTitleVisual": true` to disable that textbox. `displayName` is the tab
label.

Visuals without `x`/`y` are placed in a two-column grid (cards four per row).
A page with a single visual gets a full-page visual.

### Visual

Common shape:

```json
{
  "type": "bar",
  "title": "Sales by product",
  "category": "Sales[Product]",
  "values": ["Sales[Total Sales]"],
  "series": "Sales[Channel]",
  "sort": "desc",
  "legend": false,
  "dataLabels": true,
  "x": 24,
  "y": 88,
  "width": 600,
  "height": 300
}
```

Supported types:

| Type | PBIR visualType | Default roles |
|---|---|---|
| `bar` | barChart | Category ← `category`; Y ← `values`; Series ← `series` |
| `column` | columnChart | same |
| `line` | lineChart | same |
| `area` | areaChart | same |
| `pie` | pieChart | Category ← `category`; Y ← `values` |
| `donut` | donutChart | same |
| `card` | cardVisual | Data ← `values` |
| `table` | tableEx | Values ← `values` |
| `matrix` | pivotTable | Rows ← `rows`; Columns ← `columns`; Values ← `values` |
| `slicer` | slicer | Values ← `field`/`values` |
| `scatter` | scatterChart | X ← `xField`; Y ← `yField`; Series ← `series`; Size ← `size` |
| `gauge` | gauge | Y ← `values`; MinValue ← `min`; MaxValue ← `max`; TargetValue ← `target` |
| `kpi` | kpi | Indicator ← `values`; TrendAxis ← `trend`; Goal ← `goal` |
| `textbox` | textbox | no query; `text` or `runs` |
| `shape` | shape | no query |

Any other PBIR visual type can be used explicitly:

```json
{
  "visualType": "funnel",
  "roles": {
    "Category": ["Sales[Stage]"],
    "Y": ["Sales[Total Sales]"]
  }
}
```

`roles` maps exact PBIR role names to a field or array of fields and overrides
the alias mapping.

Formatting currently supported: `title`, `showTitle`, `legend`, `dataLabels`,
`slicerMode`, `sort`, `z`, `tabOrder`, explicit `x`/`y`/`width`/`height`.
Use `altText` for a short description of a data visual or filter for screen readers.
For a matrix with ratio values, set `percentageHeatmap` to
`{ "field": "Cohorts[Retention Rate]", "lowColor": "#F0F7F8", "highColor": "#76BAC7" }`.
The measure must be in the matrix values. Cell shading uses a fixed 0 to 1 scale and leaves blanks uncolored.

`sort`: `"asc"`, `"desc"`, or `{ "field": "Sales[Total Sales]", "direction": "desc" }`.

### Textbox

```json
{ "type": "textbox", "text": "Quarterly review", "fontSize": 24, "bold": true, "color": "#111827" }
```

Mixed formatting:

```json
{
  "type": "textbox",
  "runs": [
    { "text": "Q1 ", "bold": true },
    { "text": "results", "color": "#2563EB" }
  ]
}
```

### Field references

All of these are accepted:

```text
"Sales[Product]"
"Sales.Product"
{ "table": "Sales", "column": "Product" }
{ "table": "Sales", "measure": "Total Sales" }
{ "measure": "Total Sales" }          // must be unique across the model
{ "column": "Product" }               // must be unique across the model
{ "table": "Sales", "column": "Amount", "aggregation": "sum" }
```

A column placed in a chart values role (Y/Data/X) is aggregated with `sum` by
default. Table/matrix values use the raw column unless an explicit
`aggregation` is supplied. Supported aggregations: `sum`, `avg`, `min`, `max`,
`count`.

### Theme

```json
"theme": {
  "name": "Corporate",
  "dataColors": ["#2563EB", "#0EA5E9", "#14B8A6", "#F59E0B"],
  "background": "#FFFFFF",
  "foreground": "#1F2937",
  "tableAccent": "#2563EB"
}
```

`theme` can also be a path to a Power BI theme JSON. `theme: false` uses the
native Power BI theme. The default palette is applied when `theme` is omitted.

---

## Result

```json
{
  "ok": true,
  "project": "C:\\work\\sales\\Sales Overview.pbip",
  "projectDir": "C:\\work\\sales",
  "reportDir": "C:\\work\\sales\\Sales Overview.Report",
  "modelDir": "C:\\work\\sales\\Sales Overview.SemanticModel",
  "summary": {
    "tables": 2,
    "columns": 8,
    "measures": 3,
    "relationships": 1,
    "roles": 0,
    "pages": 2,
    "visuals": 9
  },
  "validation": {
    "tmdl": { "status": "passed", "tables": 2, "relationships": 1 }
  },
  "warnings": [],
  "next": [ ... ]
}
```

`validation.tmdl.status` is `passed`, `failed`, or `skipped`. A failed parse
returns `ok: false` while leaving the generated files on disk for inspection.

---

## CLI

```bash
node bin/pbip-forge.mjs build spec.json --output C:\work\sales --overwrite --open
node bin/pbip-forge.mjs validate C:\work\sales\Sales.pbip
node bin/pbip-forge.mjs open C:\work\sales\Sales.pbip
node bin/pbip-forge.mjs config codex
node bin/pbip-forge.mjs install --target C:\tools\pbip-forge
```

## MCP

```bash
node mcp/server.mjs
```

Tools: `powerbi_create`, `powerbi_help`, `powerbi_validate`, `powerbi_open`.
The server uses newline-delimited JSON-RPC over stdio and has no runtime
dependencies.
