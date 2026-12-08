# PBIP Forge

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Lee2277-t/pbip-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/Lee2277-t/pbip-forge/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Lee2277-t/pbip-forge)](https://github.com/Lee2277-t/pbip-forge/releases/latest)

**Build editable Power BI projects (`.pbip`) from CSV — and review every scheduled report update before it ships.**

**[Case gallery](https://lee2277-t.github.io/pbip-forge/) — five runnable examples with real build screenshots.**

PBIP Forge writes the files Power BI Desktop reads: a TMDL semantic model and a PBIR report with native visuals. Generation and validation are fully headless — no Desktop window is opened, no ribbon is clicked. Watch the data, model, and report change between two deliveries before you accept an update.

[中文说明](README.md) · [GitHub Releases](https://github.com/Lee2277-t/pbip-forge/releases) · [Workflow verification](docs/WORKFLOW-VERIFICATION.md) · [Full spec reference](docs/SPEC.md)

## What it does

- **Generates a complete Power BI project** — tables, columns, DAX measures, calculated columns, relationships, hierarchies, and RLS roles in TMDL; pages, cards, charts, tables, matrices, slicers, KPIs, and text boxes in PBIR.
- **Accepts your data** — inline rows for small samples, delimited text (UTF-8 or BOM-marked UTF-16), Excel via openpyxl, or native Power Query M for SQL/API/large tables.
- **Checks before it writes** — field bindings, relationship endpoint types, visual roles, and page geometry. On Windows with a loadable Power BI Tabular component, the generated TMDL is also parsed by the engine.
- **Reviews deliveries** — SHA-256 delivery receipts, row and business-key reconciliation, numeric controls, static DAX impact tracing, and shareable Markdown review reports for people and GitHub Actions.
- **Three entry points, one core** — a CLI, an MCP stdio server, and a native DeepSeek Harness plugin.

## Quick start

Requires Node.js 20 or later. Node.js 24 LTS is recommended. Use Power BI Desktop (Windows) to render and refresh the result.

```bash
node bin/pbip-forge.mjs build examples/quickstart/sales/spec.json --output out/sales --json
```

The command prints a JSON result with the project path, counts, warnings, and validation status. Open the generated file when you want to look at it:

```bash
node bin/pbip-forge.mjs open "out/sales/Quickstart Sales.pbip"
```

To view it by hand, open `out/sales/Quickstart Sales.pbip` in Power BI Desktop; use `File > Save as` for a single `.pbix` file, or publish to a Fabric workspace.

## Five copyable examples

Each example is a self-contained `spec.json` with inline data, so it runs with one command and no external files. The [case gallery](https://lee2277-t.github.io/pbip-forge/) shows the real build output for every example.

| Example | Scenario | Expected output |
| --- | --- | --- |
| [Sales](examples/quickstart/sales/README.md) · [spec](examples/quickstart/sales/spec.json) | Revenue by category, revenue trend, average order value | 1 page · 6 visuals · 2 tables, 1 relationship, 3 measures |
| [Finance](examples/quickstart/finance/README.md) · [spec](examples/quickstart/finance/spec.json) | Budget vs actual by department, overspend variance | 1 page · 6 visuals · 1 table, 4 measures |
| [Inventory](examples/quickstart/inventory/README.md) · [spec](examples/quickstart/inventory/spec.json) | Inventory value by warehouse, reorder alerts | 1 page · 6 visuals · 1 table, 3 measures |
| [HR](examples/quickstart/hr/README.md) · [spec](examples/quickstart/hr/spec.json) | Headcount and attrition rate by department | 1 page · 7 visuals · 1 table, 3 measures |
| [Project hours](examples/quickstart/project/README.md) · [spec](examples/quickstart/project/spec.json) | Planned vs actual hours, variance by project | 1 page · 6 visuals · 1 table, 4 measures |

```bash
node bin/pbip-forge.mjs build examples/quickstart/finance/spec.json --output out/finance --json
node bin/pbip-forge.mjs build examples/quickstart/hr/spec.json --output out/hr --json
```

All five have been built and structurally validated with the current release (PBIR structure checks, plus TMDL parsing where the engine component is available). Replace the inline `rows` with your own data, or point a table at a CSV file with `"csv": "C:\\data\\sales.csv"`, to turn an example into a real project. See [the spec reference](docs/SPEC.md) for every field.

## CLI

Run `node bin/pbip-forge.mjs help` for the full reference.

| Command | What it does |
| --- | --- |
| `build <spec.json> --output <dir>` | Generate a project from a JSON spec |
| `validate <project.pbip>` | Check an existing project (no UI) |
| `open <project.pbip>` | Open a project in Power BI Desktop (the only visible-UI action) |
| `templates [id] --json` | List the built-in report templates and their input contracts |
| `batch <manifest.json> --dry-run --json` | Preflight one CSV per variant, then generate one project per variant |
| `retention <events.csv> --cohort-from … --observed-before …` | Build a weekly cohort-retention report from event rows |
| `verify-output <dir> --json` | Verify a delivered directory against its `build-receipt.json` |
| `compare-output <baseline> <candidate> --json` | Review data, DAX, and report-property changes between two verified deliveries |
| `refresh <job.json> --json` | Build an update and deliver it only after the configured checks pass |
| `verify-review <review.json> <baseline> <candidate> --json` | Replay a saved review against the delivered files |
| `verify-review-chain <chain.json> --json` | Check an ordered delivery history and replay every link |
| `config <platform>` | Print MCP configuration for supported clients |
| `install --target <dir>` | Copy runtime files and create `pbip-forge.cmd` / `pbip-forge.sh` |
| `help` | Print the complete spec and usage reference |

`--json` keeps machine-readable output; swap it for `--markdown` on review commands to get a report for humans and CI. Generation is headless by default; `--headless` and `PBIP_FORGE_HEADLESS=1` also block the explicit `open` path.

## MCP

Run the stdio server and point an MCP client at it:

```bash
node mcp/server.mjs
```

Tools: `powerbi_create`, `powerbi_templates`, `powerbi_batch`, `powerbi_retention`, `powerbi_refresh`, `powerbi_compare_output`, `powerbi_verify_output`, `powerbi_verify_review`, `powerbi_verify_review_chain`, `powerbi_validate`, `powerbi_help`, `powerbi_open`.

Per-client setup (Codex, Qoder, Claude Code, Cursor, Windsurf, VS Code, WorkBuddy, other MCP clients) lives in [`platforms/`](platforms/). Agents without MCP can read [`AGENTS.md`](AGENTS.md) and call the CLI.

## Data sources

- `rows` — inline arrays or objects, for samples and small tables
- `csv` — delimited text, UTF-8 or BOM-marked UTF-16, comma/semicolon/tab/pipe separated
- `excel` — `.xlsx` / `.xlsm` (needs Python + openpyxl on `PATH`)
- `expression` — raw Power Query M, for SQL, APIs, and large tables
- `mode: "directQuery"` — emit a DirectQuery partition

Inline data is embedded into the model's `#table(...)` expression, so the project is self-contained.

## Supported visuals

| `type` | PBIR visualType | Default fields |
| --- | --- | --- |
| `bar` / `column` | barChart / columnChart | `category` → Category, `values` → Y |
| `line` / `area` | lineChart / areaChart | `category` → Category, `values` → Y |
| `pie` / `donut` | pieChart / donutChart | `category` → Category, `values` → Y |
| `card` | cardVisual | `values` → Data |
| `table` | tableEx | `values` → Values |
| `matrix` | pivotTable | `rows` / `columns` / `values` |
| `slicer` | slicer | `field` or `values` → Values |
| `scatter` | scatterChart | `xField` / `yField` / `series` / `size` |
| `gauge` | gauge | `values` / `min` / `max` / `target` |
| `kpi` | kpi | `values` / `trend` / `goal` |
| `textbox` | textbox | `text` or `runs` |

Any PBIR visual type works through the escape hatch: pass `visualType` plus `roles`.

## Project structure

![Generated .pbip project structure](docs/images/pbip-project-structure.png)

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

Every file is text, which makes the project reviewable in Git and easy for an agent to edit.

## Templates, batch, and delivery review

- **Seven built-in templates** — `sales-executive`, `budget-variance`, `service-sla`, `error-triage`, `conversion-funnel`, `cohort-retention`, and `supplier-quality`, each with sample data, an input contract, and a DAX acceptance query. List them with `templates --json`.
- **Batch generation** — one manifest, one CSV per variant, one project per region or scenario. `--dry-run` reports issues by variant, source line, and column before anything is written.
- **Guarded refresh** — pass `baselineDir`, `outputDir`, and a policy; the update is delivered only after receipt checks, data-scope checks, and the configured business rules pass. `reviewOnly: true` stages a candidate for a human, then `reviewSha256` pins the accepted review on delivery.
- **Comparable deliveries** — `compare-output` reconciles embedded rows, business keys, numeric totals, DAX, and report properties; `--expect-data-only` keeps the report and model definition stable.
- **Verifiable handoffs** — `build-receipt.json` records input and output SHA-256 hashes; `verify-output` spots added, missing, and modified files after a copy, extract, or transfer. `verify-review` and `verify-review-chain` replay saved reviews locally.

The bundled `node examples/refresh/walkthrough.mjs refresh-demo` runs a synthetic sales update through preview, pinned delivery, receiver replay, and a blocked update. [Workflow verification](docs/WORKFLOW-VERIFICATION.md) has the complete examples.

## Limitations

- `.pbip` is a source format. For a single `.pbix` file, use `File > Save as` in Power BI Desktop, or publish to Fabric.
- Power BI Desktop is Windows-only. Generating PBIP files, MCP, and the CLI work on macOS and Linux too; engine validation and automatic opening are skipped there.
- Visual formatting covers titles, legends, data labels, and slicer modes. Use `theme` or edit PBIR directly for anything more.
- Data refresh is not automated. Refresh once in Power BI Desktop after opening.
- Custom AppSource visuals are written as a `visualType` only; installing them is up to Power BI.

## Tests

```bash
npm test
```

The self-test generates and checks projects in a temporary directory. It covers batch preflight, field binding, retention aggregation, receipts, and version review. The base suite runs offline; on Windows you can install the standalone TMDL serializer and run the strict checks. See [the spec reference](docs/SPEC.md) for the strict TMDL setup and [release instructions](docs/RELEASING.md) for release assets.

## License

MIT. See [`LICENSE`](LICENSE).

Not an official Microsoft project. PBIP, TMDL, and PBIR are public Microsoft formats.
