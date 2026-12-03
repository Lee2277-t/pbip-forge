# DSH (DeepSeek Harness)

PBIP Forge is a DSH bundle **and** an MCP server. Installed as a native plugin,
it needs no MCP configuration.

## Install

```bash
dsh plugin add /path/to/pbip-forge
```

Or, from a DSH session with the `plugin_manager` tool, call `install_bundle` with
`target` set to this directory.

## Native tools

| Tool | Purpose |
|---|---|
| `powerbi_create` | Build a `.pbip` from a spec object or spec file (headless, never opens a window) |
| `powerbi_templates` | Inspect the built-in templates and their CSV input requirements |
| `powerbi_batch` | Preflight multiple CSVs and build one `.pbip` per variant from a shared template |
| `powerbi_verify_output` | Check the files in a batch output against its build receipt |
| `powerbi_compare_output` | Verify two deliveries and compare their input, model, and report changes |
| `powerbi_refresh` | Build a batch or event-retention report and deliver it after the baseline and refresh policy checks pass |
| `powerbi_verify_review` | Verify and replay a saved review against two delivered directories (read-only) |
| `powerbi_verify_review_chain` | Check receipt continuity and replay each saved review in an ordered delivery history (read-only) |
| `powerbi_help` | Full spec reference |
| `powerbi_validate` | Validate an existing `.pbip` headlessly. Set `requireTmdl: true` to require a successful model parse. |
| `powerbi_open` | Explicitly open in Power BI Desktop (this is the only visible-UI action) |

Ask the agent:

> 用 powerbi_create 做一个销售分析报表，数据用 C:\data\sales.csv，
> 输出到 C:\work\sales，包含 3 张卡片、品类柱状图、月度趋势折线图。

## Reinstall / install on another DSH profile

The package is a bundle: `package.json` declares `dsh.bundle.patch` and
`index.js` registers the tools.

```bash
# from a DSH session with the plugin_manager tool:
# install_bundle target = <PBIP_FORGE_DIR>
```

Or use MCP instead:

```json
{
  "mcpServers": {
    "powerbi": {
      "command": "node",
      "args": ["<PBIP_FORGE_DIR>\\mcp\\server.mjs"]
    }
  }
}
```

## Notes

- The native plugin has no npm dependencies beyond DSH itself.
- `powerbi_open` and TMDL validation require Power BI Desktop on Windows; other
  platforms still generate and validate the report JSON.
