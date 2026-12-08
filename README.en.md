# PBIP Forge

[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![CI](https://github.com/Lee2277-t/pbip-forge/actions/workflows/ci.yml/badge.svg)](https://github.com/Lee2277-t/pbip-forge/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/Lee2277-t/pbip-forge)](https://github.com/Lee2277-t/pbip-forge/releases/latest)

**Build editable Power BI projects (`.pbip`) from CSV — and review every scheduled report update before it ships.**

**[Case gallery](https://lee2277-t.github.io/pbip-forge/) — five runnable examples with real build screenshots.**

[中文说明](README.md) · [GitHub Releases](https://github.com/Lee2277-t/pbip-forge/releases) · [CLI reference](docs/cli.md) · [MCP](docs/mcp.md)

## What it is

PBIP Forge writes the files Power BI Desktop reads: a TMDL semantic model and a PBIR report with native visuals. Generation and validation are fully headless — no Desktop window is opened, no ribbon is clicked.

It checks PBIR structure and, on Windows with a loadable Power BI Tabular component, also parses the generated TMDL against model definitions and report field bindings.

- **A complete project** — tables, columns, DAX measures, calculated columns, relationships, hierarchies, and RLS roles in TMDL; pages, cards, charts, tables, matrices, slicers, KPIs, and text boxes in PBIR.
- **Your data** — inline rows, delimited text (UTF-8 or BOM-marked UTF-16), Excel via openpyxl, or native Power Query M. `mode: "directQuery"` emits a DirectQuery partition.
- **Checks before it writes** — field bindings, relationship endpoint types, visual roles, and page geometry.
- **Delivery review** — SHA-256 receipts, row and business-key reconciliation, numeric controls, static DAX impact tracing, and shareable Markdown reports.
- **Three entry points** — a CLI, an MCP stdio server, and a native DeepSeek Harness plugin.

Start with a built-in template: `node bin/pbip-forge.mjs templates sales-executive --json`, then `node bin/pbip-forge.mjs batch examples/sales-template-batch.json --dry-run --json` checks source headers, types, and template data rules before writing a project. Use `compare-output` with successive deliveries to review changes to business keys, numeric totals, DAX dependencies, and report properties. `node examples/refresh/walkthrough.mjs refresh-demo` runs a synthetic sales update through preview, delivery, receiver replay, and a blocked update. [Workflow examples](docs/WORKFLOW-VERIFICATION.md)

## 30-second start

Requires Node.js 20 or later (24 LTS recommended). Use Power BI Desktop on Windows to render and refresh the project.

```bash
node bin/pbip-forge.mjs build examples/quickstart/sales/spec.json --output out/sales --json
```

Open `out/sales/Quickstart Sales.pbip` in Power BI Desktop to view it. Use `File > Save as` for a single `.pbix`, or publish to a Fabric workspace. Five copyable examples live in [examples/quickstart](examples/quickstart/README.md).

## Three entry points

| Entry point | Use it for | Start with |
| --- | --- | --- |
| DSH plugin | Build and validate from an agent | `dsh plugin --profile web add /path/to/pbip-forge` |
| CLI | Any terminal, script, or CI job | `node bin/pbip-forge.mjs build ... --json` |
| MCP | Codex, Qoder, Claude Code, Cursor, Windsurf, VS Code, WorkBuddy | `node mcp/server.mjs` |

Tools: `powerbi_create`, `powerbi_help`, `powerbi_validate`, `powerbi_open`. Only `powerbi_open` (or CLI `open`) opens a visible window; `PBIP_FORGE_HEADLESS=1` blocks even that.

## Two common commands

```bash
node bin/pbip-forge.mjs build examples/quickstart/sales/spec.json --output out/sales --json
node bin/pbip-forge.mjs validate "out/sales/Quickstart Sales.pbip"
```

Run `npm test` for the CLI, tool interfaces, and fixture-based verification; [release asset instructions](docs/RELEASING.md).

## Documentation

Detailed chapters are currently in Chinese; commands, flags, and spec fields are identical.

| Chapter | Contents |
| --- | --- |
| [Quick start and examples](docs/quickstart.md) | The three entry points, five examples, minimal spec |
| [CLI reference](docs/cli.md) | Build, validate, open, install, self-test, headless |
| [MCP and platform setup](docs/mcp.md) | MCP tools and per-client configuration |
| [Report templates](docs/templates.md) | Seven templates, batch generation, event retention |
| [Data sources](docs/data-sources.md) | Inline rows, CSV, Excel, Power Query M, DirectQuery |
| [Supported visuals](docs/visuals.md) | Type table and the `visualType` + `roles` escape hatch |
| [Output and project structure](docs/output-format.md) | TMDL/PBIR output and the file tree |
| [Delivery review](docs/delivery-review.md) | Receipts, replay, comparisons, multi-period chains |
| [Verification and limits](docs/verification.md) | Verified scope, validation, limitations |
| [Full spec](docs/SPEC.md) | Every field plus CLI and MCP reference |
| [Workflow verification](docs/WORKFLOW-VERIFICATION.md) | Acceptance cases and reproducible samples |

## License

MIT. See [`LICENSE`](LICENSE).

Not an official Microsoft project. PBIP, TMDL, and PBIR are public Microsoft formats.
