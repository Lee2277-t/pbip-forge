# Power BI authoring for agents

This project creates Power BI projects (`.pbip`) directly. **Do not drive the
Power BI Desktop UI** (no computer-use, no clicking through the ribbon, no
canvas automation). Describe the model and report in JSON; the generator writes
TMDL and PBIR files.

## Choose an entry point

1. If a `powerbi_create` tool exists, use it.
2. Otherwise call the CLI:

```bash
node "<PBIP_FORGE_DIR>/bin/pbip-forge.mjs" build spec.json --output "<OUT_DIR>" --json
```

3. Otherwise use the MCP server `node "<PBIP_FORGE_DIR>/mcp/server.mjs"`.

For sales reviews, budget variance, service SLA, error triage, conversion funnels, cohort retention, or supplier quality, look up `powerbi_templates`
or `templates <id> --json` for the scenario, required CSV fields, and the `input`
object. Check `input.rowGrain` and `input.notes` against the provided data.
Use demo rows only for a requested sample. For real data, use a batch manifest
with `templateId`; `input.batchExample` and `input.csvExample` are copyable examples.

For weekly retention from event rows, use `powerbi_retention` or `retention <events.csv>`.
For an event export with different headers, map UserId, EventDate and Channel using
`columnMap` or `--column-map <json-file>` before previewing the aggregation.
Use qualified events with `UserId,EventDate,Channel`, preserve pre-cohort history, and
derive the exclusive observation cutoff from the data owner or export metadata.
Run a dry run before generation. If acquisition channels conflict on the first
activity date, resolve the assignment from the source.

For projects that share a template and use different CSV inputs for one table,
call `powerbi_batch` with `dryRun: true` and either an absolute `manifestPath`
or an inline `manifest` with a built-in `templateId` and absolute CSV paths.
Resolve CSV issues by variant, line, and column, then call again with `dryRun: false`
and a new absolute `outputDir`. If the tool is unavailable, run
`batch <manifest.json> --dry-run --json`, then `batch <manifest.json> --output <new-dir> --json`.
Use the returned project paths and per-variant validation status.
If an export uses different headers or has extra columns, inspect `variants[].headers`
and pass `columnMap` on each relevant variant. Map the template field to its source
header after confirming what it represents. The selected values must meet the template row grain.
When handing off an unedited batch or retention directory, keep its
`build-receipt.json` and run `powerbi_verify_output` or `verify-output <dir> --json`
after copying or extracting it.
For scheduled updates, build into a new directory with the same batch and variant IDs.
Use `powerbi_refresh` or `refresh <job.json> --json` when an update must pass comparison checks before delivery. Pass `manifestPath` for a batch or a `retention` object with the event path and observation dates. Provide `baselineDir`, `outputDir`, and any controls in `policy`. When a trusted digest was recorded at acceptance, pass it as `baselineReceiptSha256`. Check `review` after the call. For event retention, keep the accepted `cohortFrom` and advance `observedBefore` only through complete source coverage. Check `review.retentionWindow.status` when using older receipts.
For a preview, set `reviewOnly: true`. When the intended reviewer accepts the update, pass `review.evidence.reviewSha256` as `reviewSha256` on delivery. The fingerprint covers both receipts, the policy, and `requireTmdl`.
Keep the accepted `reviewRecord` outside the delivery. For a read-only handoff check, use `powerbi_verify_review` or `verify-review <review.json> <baseline> <candidate> --json`. Supply the trusted review digest as `expectedReviewSha256` or `--expected-review-sha256` when available.
To check an ordered delivery history, use `powerbi_verify_review_chain` or `verify-review-chain <chain.json> --json`. For newly appended links, pass the trusted previous `chainSha256` and link count as `previousChainSha256` and `previousLinkCount` or the corresponding CLI flags. Keep all review records and the last accepted delivery available.
Use `powerbi_compare_output` or `compare-output <baseline> <candidate> --json` to review
the difference. Set `expectDataOnly: true` or `--expect-data-only` when the workflow
requires the report and model definition to remain stable.
For append-only data, use `maxRemovedRowPercent: 0` or `--max-removed-row-percent 0`.
The threshold is per existing table and counts an edited record as one removal and one addition.
To allow updates while protecting existing business keys, set `rowKeys` with the table's
key columns and `maxRemovedKeyPercent: 0`. For built-in templates use `input.keyColumns`.
For a numeric column whose observed values must remain present, add it to `numericTotals` and set `maxClearedValues: 0`.
Set `maxAbsoluteRowDelta` on a numeric control when each retained key must stay within a per-record limit, even if opposing changes cancel in the total.
For a local diagnosis with both output directories, set `includeRowLocations: true` or use `--row-locations --json` with the same `rowKeys`, then use the reported TMDL paths and line numbers.
When engine verification is required, use `requireTmdl: true` for `powerbi_batch`
generation or `--require-tmdl` with `batch` or `validate`. Check that
`validation.tmdl.status` is `passed`.

Always read the spec reference first:

- Tool: `powerbi_help`
- CLI: `node "<PBIP_FORGE_DIR>/bin/pbip-forge.mjs" help`
- File: `docs/SPEC.md`

## Workflow

1. Inspect the user's data (CSV/Excel/M query) and confirm the output directory.
2. Write a JSON spec with `name`, `model.tables`, and `report.pages`.
3. Call `powerbi_create` / `pbip-forge build`.
4. If validation fails, fix the reported names/paths and rebuild.
5. Report the `.pbip` path. Tell the user to open it in Power BI Desktop and
   use `File > Save as` for `.pbix`, or publish to Fabric.

## Minimal spec

```json
{
  "name": "Sales Overview",
  "outputDir": "C:\\work\\sales",
  "model": {
    "tables": [
      {
        "name": "Sales",
        "csv": "C:\\data\\sales.csv",
        "measures": [
          { "name": "Total Sales", "expression": "SUM('Sales'[Amount])", "format": "$ #,##0" }
        ]
      }
    ]
  },
  "pages": [
    {
      "title": "Overview",
      "visuals": [
        { "type": "card", "values": ["Sales[Total Sales]"], "title": "Revenue" },
        { "type": "bar", "category": "Sales[Product]", "values": ["Sales[Total Sales]"], "title": "By product" }
      ]
    }
  ]
}
```

## Rules

- **Do not launch Power BI Desktop during generation or validation.** `powerbi_create` and `powerbi_validate` never open a window. Only call `powerbi_open` when the user explicitly asks to view the report.
- **Absolute paths** for `outputDir`, `csv`, `excel`, and `specPath`.
- **Only reference fields that exist** in the model. Use `Table[Column]` or
  `Table[Measure]`. Measures win when a name matches both.
- **Define a measure** for anything used in a chart values role; raw numeric
  columns are summed automatically but an explicit measure is clearer.
- Use `type` on columns when the source is raw M (no rows to infer from).
- Use `relationships` for multi-table models. Endpoint types must match.
- Keep inline rows small (< 20k). For large data use `expression` (Power SQL/M)
  or `csv`.
- The generated `.pbip` is the deliverable. Do not create a `.pbix` by zipping
  files; use Power BI Desktop `Save as` if the user needs `.pbix`.

## Validation

The build validates fields, relationships, visual roles, and page bounds. On
Windows with Power BI Desktop installed, the generated TMDL is also parsed by
the Power BI engine. A failed validation returns `ok: false` with details.
