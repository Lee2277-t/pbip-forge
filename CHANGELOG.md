# Changelog

## 1.3.0 — 2026-12-08

- Added a static case gallery under `site/` with five business examples, real build-artifact screenshots, copyable commands, spec excerpts, and links back to GitHub. Added `.github/workflows/pages.yml` to build and deploy it through GitHub Pages; the deploy step retries once if the first attempt fails.
- Added two runnable quickstart examples: `examples/quickstart/hr/` (headcount and attrition rate) and `examples/quickstart/project/` (planned vs actual hours). Each has inline data, a README, expected output, and a passing strict TMDL build. The README example tables and the quickstart index now list five examples.
- Added `docs/community/reddit-powerbi-post.md` and `docs/community/zhihu-post.md` with draft titles, post bodies, and posting checklists. Both state the boundary explicitly: this is a TMDL/PBIR generator; rendering, refresh, and publishing still require Power BI Desktop or Fabric.
- Bumped the package version to 1.3.0 and linked the gallery from the first screen of both READMEs.
- Added `README.en.md`: an English guide with what the tool does, quick start, CLI and MCP reference, data sources, supported visuals, project structure, delivery review, and license. The Chinese `README.md` now links it from the first screen and carries MIT, CI, and latest-release badges.
- Added three copyable quickstart examples under `examples/quickstart/` — sales, finance, and inventory. Each is a self-contained `spec.json` (inline data, no external files) plus a README with the one-command build and the expected project layout. All three build successfully and pass structural validation; they are listed in the README examples tables.
- Added `docs/images/pbip-project-structure.png`, a screenshot of a generated `.pbip` project tree (a real `Quickstart Sales` build), referenced from the project-structure section of both READMEs.

## 1.2.0

- Batch and guarded refresh can copy an existing local PBIR/TMDL project, replace one compatible import partition from CSV, and preserve its report and model definitions.
- Single and multi-period verification can replay approved 1.1.0 records without rewriting their digests. New reviews record 1.2.0.
- The ADOMD acceptance runner executes the template metric checks against a loaded Analysis Services model and returns machine-readable results.

## 1.1.0

- Seven ready-to-build templates with sample data, input contracts, and DAX acceptance queries.
- Batch creation and weekly cohort retention from CSV, with source-column mapping, preflight diagnostics, and repeatable project identifiers.
- Optional Windows TMDL parsing and checks for written Power BI report field bindings.
- Release comparison with delivery receipts, row and business-key reconciliation, numeric controls, and static DAX impact tracing.
- Markdown review reports for humans and GitHub Actions, through the CLI, Codex MCP, and the DSH plugin.
- A release asset build that packages committed source and seven synthetic starter reports.
- Project replacement stages and validates the new files before touching the previous project. A failure during publication restores the previous files, and concurrent Forge builds cannot interleave their output.
- Batch and retention tools reject unknown request options, including a misspelled `dryRun`, before creating output.
- Direct CSV builds bind declared columns by header name and reject malformed rows or ambiguous typed values. All CSV entry points accept UTF-8 and BOM-marked UTF-16, including tab-separated exports.
- Single-column CSVs preserve explicit quoted empty records at the end of the export.
- Codex MCP and DSH can require a successful TMDL parse on an existing project. CLI validation failures keep JSON output when requested.
- Release packaging checks the ZIP and checksum together, preserves existing artifacts on conflict, and runs a packaging smoke test in CI.
- Guarded batch refresh through the CLI, Codex MCP and DSH, with delivery only after receipt, data-only and configured business checks pass.
- Verification returns a receipt fingerprint. Refresh and delivery comparison can require the fingerprint of the previously accepted baseline.
- Guarded refresh can ingest event exports and deliver updated cohort retention reports under the same business checks.
- Event-retention receipts record the observation window. Guarded refresh blocks a rewound cutoff or a changed cohort start, even when report files are identical.
- Numeric policy can limit cleared observations on retained business keys. Review lists cleared and filled counts and rejects misspelled nested policy options.
- Numeric policy can cap the absolute value change per retained key, with exact decimal comparison and a portable summary of above-limit rows.
- Opt-in local comparison returns bounded TMDL line references for keyed problems, including pairs across reordered versions.
- Review-only refresh stages and checks a candidate before delivery. Delivery can require the exact receipt from the accepted review.
- A refresh review fingerprint binds both receipts, the checked policy, and the strict TMDL requirement to the accepted review.
- Successful refreshes emit a portable review record. `verify-review` checks it against delivered files and replays its data rules locally.
- `verify-review-chain` checks consecutive receipt links and replays each saved review. A trusted chain fingerprint catches a shortened or substituted history.
- The same command accepts a trusted previous chain digest and link count to replay new links while earlier delivery directories are archived.
- A bundled walkthrough runs a synthetic sales update through preview, pinned delivery, receiver replay, and a blocked update.
- Multi-period verification can emit a shareable Markdown report with replayed links, trusted historical coverage, and receipt mismatches.
- Chain replay reuses verified TMDL text between adjacent comparisons while rechecking the full file inventory for each link.

## 1.0.2 — 2026-11-18

- Public release: no machine-specific wording in the docs, no "already installed"
  assumptions, repository metadata in `package.json`.
- `powerbi_open` uses `pwsh` when it is available, falling back to `powershell`.
- Added `npm test` (8 checks: build, file tree, RLS, validation, overwrite,
  bad-field and bad-relationship rejection, quoted names) and GitHub Actions CI
  on Windows and Linux.
- `test/` ships in the published package.

## 1.0.1 — 2026-11-18

- Headless by default: `powerbi_create` and `powerbi_validate` never launch
  Power BI Desktop and never open a window.
- Removed the `open` parameter from the DSH and MCP `powerbi_create` schemas.
- Added `--headless` / `PBIP_FORGE_HEADLESS=1`; it also blocks the explicit
  `powerbi_open` path.
- `powerbi_open` is now documented as the only visible-UI action.

## 1.0.0 — 2026-11-18

- Initial release.
- PBIP generator: TMDL semantic model + PBIR report pages/visuals.
- Tables from inline rows, CSV, Excel (openpyxl), or raw Power Query M.
- Columns, calculated columns, measures, hierarchies, relationships, RLS roles.
- Visuals: bar, column, line, area, pie, donut, card, table, matrix, slicer,
  scatter, gauge, kpi, textbox, shape; raw `visualType` + `roles` escape hatch.
- Theme support, auto layout, page titles, field validation.
- TMDL validation through the Power BI Tabular engine on Windows.
- Interfaces: native DSH plugin, MCP stdio server, CLI, installable launcher.
- Platform guides for Codex, Qoder, Claude Code, Cursor, Windsurf, VS Code,
  WorkBuddy, DSH, and generic MCP clients.
