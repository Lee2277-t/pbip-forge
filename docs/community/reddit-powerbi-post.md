# Reddit post — r/PowerBI

> 状态：草稿，未发布。发布前先核对 r/PowerBI 当前的侧栏规则与置顶帖。
> 语言：英文。链接在发布前替换为最终地址；v1.3.0 发布后使用 `releases/tag/v1.3.0`。

## Title options

1. **I built an open-source TMDL/PBIR generator for Power BI — five runnable examples with real build output**
2. **From one `spec.json` to an editable `.pbip`: an open-source Power BI project generator**
3. **Show and Tell: PBIP Forge 1.3.0 — generate TMDL models and PBIR reports headlessly, then review each delivery**

Recommended: option 1. It names the artifact (TMDL/PBIR), the format (`.pbip`), and the evidence (five runnable examples) without claiming to replace Power BI.

## Post body

I maintain **PBIP Forge**, an MIT-licensed tool that generates editable Power BI projects from a JSON spec. It writes the files Power BI Desktop already reads: a TMDL semantic model and a PBIR report with native visuals. No Desktop UI automation, no ribbon clicking, no hidden binary format.

I built it for a boring but real problem: Power BI projects are text-based now (`TMDL` + `PBIR`), yet starting a new project or keeping a delivery repeatable still means a lot of manual authoring. I wanted a small, inspectable contract:

```json
{
  "name": "Quickstart HR",
  "model": {
    "tables": [
      {
        "name": "HR",
        "columns": [
          { "name": "Department", "type": "string" },
          { "name": "ActiveHeadcount", "type": "int64" },
          { "name": "AverageHeadcount", "type": "int64" },
          { "name": "Separations", "type": "int64" }
        ],
        "measures": [
          { "name": "Headcount", "expression": "SUM('HR'[ActiveHeadcount])" },
          { "name": "Separations", "expression": "SUM('HR'[Separations])" },
          { "name": "Attrition Rate", "expression": "DIVIDE([Separations], SUM('HR'[AverageHeadcount]))", "format": "0.0%" }
        ]
      }
    ]
  }
}
```

One command turns that into a `.pbip` project:

```bash
node bin/pbip-forge.mjs build examples/quickstart/hr/spec.json --output out/hr --json
```

The result contains the `.pbip` entry point, a `.SemanticModel/` folder with TMDL, and a `.Report/` folder with PBIR. The command returns JSON with table/measure/page counts, warnings, and validation status. Where a loadable Microsoft.AnalysisServices serializer is present, the generated TMDL is parsed by the engine and reports `validation.tmdl.status: "passed"`.

**Five examples, all actually built for the 1.3.0 gallery:**

- Sales — revenue by category, trend, average order value
- Finance — budget vs actual by department, variance
- Inventory — inventory value, reorder alerts
- HR — headcount, separations, attrition rate
- Project hours — planned vs actual hours, variance

Each example is a self-contained `spec.json` with inline sample data, plus a README and expected output.

- Case gallery (real build screenshots, directory trees, validator receipt): https://lee2277-t.github.io/pbip-forge/
- Source and README: https://github.com/Lee2277-t/pbip-forge
- v1.3.0 release: https://github.com/Lee2277-t/pbip-forge/releases/tag/v1.3.0

**What this is not.** It is a TMDL/PBIR generator, not a Power BI replacement or a rendering engine. You still need Power BI Desktop (Windows) to open, render, refresh, and save a `.pbix`; Fabric is still where you publish and schedule refresh. The gallery screenshots are real build artifacts — directory trees and validation receipts — not fake dashboard renders. It is also not a pixel-perfect report designer: the visual schema covers common native visuals and layout, not every formatting property.

**Where it may be useful:** repeatable starter projects, version-controlled report delivery, CI checks on the model/report contract, and a reviewable diff between two deliveries. It is probably not useful if you need a finished visual design in one click, or if your workflow must stay entirely inside Desktop.

I would especially value feedback on two things:

1. Which business example would be most useful next (service SLA, funnel, retention, something else)?
2. What would you want checked before accepting a generated `.pbip` in a team repo — field bindings, DAX dependencies, layout bounds, something else?

Disclosure: I am the maintainer of this open-source project. No paid tier, no waitlist, no DM required.

## r/PowerBI posting notes

- **Read the current rules first.** Subreddit rules and weekly threads change; check the sidebar, wiki, and pinned posts at posting time. Follow them over this checklist.
- **Use the right format.** If a Show and Tell flair or a weekly showcase thread exists, use it. Do not force a link post if the subreddit prefers text posts with context.
- **Disclose affiliation.** Say you maintain the project. Do not frame it as “I found this cool tool”.
- **Lead with the problem and the boundary.** This is a generator that needs Power BI Desktop or Fabric downstream — say that in the post, not in a comment after someone asks.
- **Do not post a bare link.** The body above gives a working snippet, command, examples, and limitations. Keep that ratio.
- **One post, one subreddit.** Avoid cross-posting the same launch copy to multiple Power BI communities on the same day; tailor follow-ups.
- **Respect self-promotion limits.** If the subreddit enforces a participation ratio or restricts project promotion, participate first or use the designated thread. Do not create alt accounts to boost.
- **No growth tactics.** No “DM me”, no email capture, no waitlist, no affiliate links, no URL shorteners. Use the direct GitHub/Pages URLs.
- **Be present.** Reply to technical questions with specifics. If someone reports a bug, ask for the spec and validation output, not a private call.
- **Do not overstate validation.** “TMDL parsed where the serializer is installed” is accurate; “guaranteed to open in every Power BI version” is not.
- **Check link previews.** Confirm the gallery URL returns 200 and the release URL exists before submitting.
