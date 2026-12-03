# 可复现生成与交付校验

PBIP Forge 的对标范围是从 CSV 或事件明细生成本地 Power BI 工程，再由接收方检查交付结果。

| 项目 | 文档描述的重点 |
| --- | --- |
| PBIP Factory | 从现有 PBIP 模板和 CSV 参数批量生成项目，支持 BIM 与 TMDL。[项目文档](https://github.com/Bonehead-Labs/PBIP-Factory) |
| powerbi-autopilot | 面向 Agent 的主题优先报表生成，强调在 Power BI Desktop 中检查结果。[项目文档](https://github.com/Haweee47/powerbi-autopilot) |
| pbi-tools | 提取 PBIX/PBIT 以纳入源码管理，并提供编译和部署工具。[命令参考](https://github.com/pbi-tools/pbi-tools/blob/main/docs/usage.md) |
| Microsoft Skills for Fabric | 本地 PBIR 作者工具、能力参考、渲染评审及 Fabric 管理。[报表 CLI 指引](https://github.com/microsoft/skills-for-fabric/blob/main/plugins/powerbi-authoring/skills/powerbi-report-cli/SKILL.md) |
| PBI Guard | 为 TMDL 度量值冻结基准，并以规则检查公式、命名和格式。[项目文档](https://github.com/Patens-dev/pbi-guard) |

以上对照依据各项目公开文档。PBIP Forge 的可重复用例由本仓库测试执行。

## 验收用例

- **重建**。同一份批量清单在不同目录重复生成，所有文件逐字节一致，包含生成清单。
- **真实数据**。Daqing Chen 的 UCI Online Retail（2015）筛得 397,884 条有效购买事件，生成 51 行匿名聚合队列，对照独立计算逐行一致。[数据来源](https://doi.org/10.24432/C5BW33) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- **传输**。将留存输出复制到含中文和空格的目录，交付校验仍通过。
- **错误指标**。将四周观察人数卡片换绑到已有的「新用户」指标。结构校验通过，交付校验定位到变动的 `visual.json`。删除 CSV、加入额外文件也会分别报告。

```powershell
node test/self-test.mjs
node bin/pbip-forge.mjs verify-output "<批量或留存输出目录>" --json
```

## 如何解释结果

生成清单保存输入摘要和输出文件的相对路径与 SHA-256，校验可以离线运行。JSON 中的 `issues` 按路径排序，`code` 为 `modified`、`missing` 或 `added`。`receiptSha256` 是 `build-receipt.json` 原始字节的 SHA-256。校验失败的 CLI 退出码为 1。Agent 工具是 `powerbi_verify_output`。

校验覆盖目录内文件的字节与增删，包括 Power BI Desktop 新增的本地文件。交付前可在未打开过的副本上核对。若要验证来源，将清单与发送方单独提供的受信副本比较。模型和字段校验使用 `validate --require-tmdl`，原生交互和 DAX 结果需要另行验证。

单工程覆盖（`build --overwrite` 或 `powerbi_create` 的 `overwrite: true`）先在临时目录生成模型和报表。生成或 TMDL 校验失败时，已有工程保留。替换阶段遇到文件被占用等错误时，工具会尝试恢复已移动的文件，并在恢复失败时报告备份位置。

Codex 和 DSH 调用 `powerbi_batch` 或 `powerbi_retention` 时，请传入布尔值 `dryRun: true` 做预检。工具会在写入前报出拼错或未知的请求参数。

## 完整交付样例

在仓库根目录运行下面的命令。发布包解压后，仓库根目录是其中的 `pbip-forge` 文件夹。用 Node.js 20 或更新版本即可运行，示例数据已经随包提供。输出目录需使用一个尚未存在的路径。

```powershell
node examples/refresh/walkthrough.mjs refresh-demo
```

样例给销售数据追加一行 25,000 的营收。首次复核使用 30,000 的变动上限，交付时按复核摘要锁定候选和规则。随后接收方在原文件上复验。最后用 20,000 的上限重跑更新，业务规则会阻止新交付。

| 产物 | 用途 |
| --- | --- |
| `baseline/` 和 `current/` | 更新前后的可编辑 PBIP 及各自的交付回执 |
| `accepted-review.md` 和 `accepted-review.json` | 供人阅读的复核报告及可移交的复核记录 |
| `replay.json` | 接收方复验结果，含两份回执的核对结果 |
| `blocked-review.md` | 超限拦截证据。复核报告中的 `numeric-delta-limit` 指出营收变化超限 |
| CSV、批次清单和 `*-job.json` | 用来生成和复验样例的输入 |

从输出目录可单独复验这两份交付。以下命令沿用样例中的 `refresh-demo` 目录。

```powershell
cd refresh-demo
node ../bin/pbip-forge.mjs verify-review accepted-review.json baseline current --json
```

## 两版交付核对

每次例行更新写到一个新目录，保留相同的批次 ID 和变体 ID。将上一版传为基准，新交付传为候选。命令验证两份目录后按输入 ID 和相对文件路径列出增删与修改。内嵌数据表的变化会附带前后行数。Agent 可以用 `powerbi_compare_output`，参数为 `baselineDir`、`candidateDir` 和可选的 `expectDataOnly`。

```powershell
node bin/pbip-forge.mjs compare-output previous-build new-build --expect-data-only --json
```

| `scope` | 含义 |
| --- | --- |
| `identical` | 输入摘要和交付文件相同，已记录的留存日期也相同。两份目录的位置可以不同。 |
| `data-only` | 输入内容或内嵌数据变化，模型定义、报表及工程清单保持一致。留存工程还允许观察截止日向前推进，以及聚合 CSV 和内层回执随之更新。 |
| `review-required` | 模型、报表或交付结构有变化，或留存起始周改变、观察截止日回退。 |

两份目录完整且属于同一工作流时，普通对比返回退出码 `0`。回执损坏、目录不完整或不同工作流之间的对比返回 `1`。启用 `--expect-data-only` 时，`review-required` 也返回 `1`，并保留差异列表。自定义 M 查询或无法识别为 Forge 内嵌数据表的 TMDL 修改归到模型。回执比较校验文件完整性，来源仍由发送方提供的受信回执确认。

### 通过检查后再交付

`refresh` 将常规批次更新放在同一次调用内执行。使用已验收的 `batch` 目录作为基准，把当期 CSV 指向新批量清单，沿用原来的批次 ID 和变体 ID。下面是 `refresh.json` 示例，路径相对于该文件。

```json
{
  "manifestPath": "monthly-sales.json",
  "baselineDir": "previous",
  "outputDir": "current",
  "requireTmdl": true,
  "policy": {
    "maxRemovedKeyPercent": 0,
    "rowKeys": [{
      "table": "Sales",
      "columns": ["Date", "Region", "Channel"],
      "numericTotals": [{ "column": "Revenue", "maxAbsoluteDelta": "40000" }]
    }]
  }
}
```

```powershell
node bin/pbip-forge.mjs refresh refresh.json --json
```

#### 接入已有 PBIP

在批量清单里加上 `projectPath`，让批次以已有工程为母版。使用 `templateId` 或 `template` 加 `table` 提供 CSV 字段与类型合同。文件清单中的路径以清单为基准，Codex 和 DSH 的内联清单使用绝对路径。

```json
{
  "id": "sales-delivery",
  "projectPath": "designed/Sales Executive Review.pbip",
  "templateId": "sales-executive",
  "variants": [{ "id": "monthly", "csv": "sales.csv" }]
}
```

输入工程须使用一个本地 PBIR 报表及其相邻的 TMDL 模型。目标表须有一个使用多行 M 表达式的导入分区，且数据列的来源名称与类型同合同一致。Forge 将该分区的 M 数据表达式换成 CSV 对应的内嵌数据。报表、模型定义和保存的查询保留。工作副本由 Power BI 重新生成机器专用的 `cache.abf` 和 `localSettings.json`，待应用的 Power Query 改动会阻止批次。

初次用 `batch ... --require-tmdl` 生成有回执的基准。以后用同一份母版和更新后的 CSV 运行 `refresh`。母版中的报表、度量值和其他定义变化会进入正常的交付复核。

更新必须保持模型和报表定义稳定。示例还要求保留既有业务键，并把营收总额的变化控制在 40,000 以内。可在同一个 `policy` 中用 `maxRemovedRowPercent` 加入整行移除上限。`requireTmdl: true` 需要已安装的校验组件。

失败时退出码为 `1` 且交付目录不创建。JSON 的 `phase` 指明是配置、构建、复核还是写出阶段失败。`--markdown` 输出可独立保存的复核结果与双方回执摘要。Codex 或 DSH 将相同对象传给 `powerbi_refresh`，路径使用绝对值，复核见 `review.reviewMarkdown`。

在刚解压的仓库中可直接复现通过与拦截。样例在同一组销售数据中追加一行，营收增加 25,000。上限为 30,000 的任务会交付，上限为 20,000 的任务会给出 `numeric-delta-limit` 并退出 `1`。

```powershell
node bin/pbip-forge.mjs batch examples/sales-template-batch.json --output pbip-out/refresh-baseline --json
node bin/pbip-forge.mjs refresh examples/refresh/approve.json --json
node bin/pbip-forge.mjs refresh examples/refresh/block.json --markdown
```

#### 锁定已验收的基准

验收上一版时，保存 `verify-output --json` 返回的 `receiptSha256`，并与交付目录分开保管。将该摘要填入 `refresh` 任务顶层的 `baselineReceiptSha256`。也可在单独复核时传入 `compare-output --baseline-receipt-sha256 <已保存摘要>`，Codex 和 DSH 使用同名的 `baselineReceiptSha256` 参数。摘要不一致时，即使当前目录的文件和它自己的回执相符，也会拦截。JSON 的 `baselinePin` 和 Markdown 复核表会列出预期与观测值。只在接受一次新交付后更新已保存的摘要。

#### 先复核再交付

在现有 `refresh` 任务顶层加入 `"reviewOnly": true`，可以先运行完整复核。此时 `outputDir` 可省略。临时候选会清理，JSON 和 Markdown 保留复核结果和摘要。

接受复核结果后，从 `review.evidence` 取出 `reviewSha256`，作为任务顶层的 `reviewSha256` 传入，去掉 `reviewOnly` 并填写新的 `outputDir`。这个摘要涵盖两份回执、`policy`、`requireTmdl` 和 PBIP Forge 版本。调整 JSON 对象的属性顺序仍可匹配。更换任一回执、放宽规则或改动严格校验设置会被拦截，`review.reviewPin` 会列出预期与观测值。

两次都用 `refresh <任务.json> --json`，或把同一配置传给 Codex、DSH 的 `powerbi_refresh`。也可继续传入 `baselineReceiptSha256` 和 `candidateReceiptSha256` 分别锁定两份回执。已有两份交付时，用 `compare-output --candidate-receipt-sha256 <已复核摘要>` 单独核对候选回执。

#### 交付后复验

成功的预审和交付都会返回可移交的 `reviewRecord`。它保存两份回执摘要、规则、严格校验设置和工具版本。把预审 JSON 或其中的 `reviewRecord` 保存到交付目录之外。PBIP Forge 1.2.0 可复验 1.1.0 和 1.2.0 的记录，两种版本也可以出现在同一条交付链。复验保留原有摘要。升级时，尚未交付的预审用新版重新执行。

```powershell
node bin/pbip-forge.mjs refresh preview-job.json --json | Set-Content -Encoding utf8 review.json
node bin/pbip-forge.mjs verify-review review.json previous current --json
```

`verify-review` 检查记录摘要、两份回执和交付文件，再按保存的规则重跑业务比较。用 `--expected-review-sha256` 传入通过独立渠道保存的已接受摘要，可以发现复核记录被整体替换。成功结果的 `reviewReplayed` 为 `true`。复验只读取文件，TMDL 严格校验开关作为原复核设置显示。如需重新执行引擎检查，可对收到的项目运行 `validate --require-tmdl`。Codex 或 DSH 可将 `reviewRecord`、两份目录和可选的 `expectedReviewSha256` 传给 `powerbi_verify_review`。

#### 多期交付复验

把交付目录和每次更新保存的复核记录按最早到最新排列。下面的 `chain.json` 中，两份记录分别覆盖一月到二月和二月到三月。相对路径以 `chain.json` 所在目录为准。每个记录文件可以保存完整的成功刷新结果，也可以只保存其中的 `reviewRecord`。

```json
{
  "deliveries": ["reports/january", "reports/february", "reports/march"],
  "reviewPaths": ["reviews/jan-feb.json", "reviews/feb-mar.json"]
}
```

```powershell
node bin/pbip-forge.mjs verify-review-chain chain.json --json
```

成功时，`links` 按顺序列出每期的复核范围和摘要，`chainSha256` 绑定整条复核记录的顺序与内容。验收人可把摘要单独保存。下次通过 `--expected-chain-sha256 <已验收摘要>` 核对同一段历史，可发现整段记录被替换或截短。记录与交付不匹配时，`failedLink` 从 1 开始标出失败期次。

Codex 和 DSH 可调用只读工具 `powerbi_verify_review_chain`，传入目录数组 `deliveries`、已读取的对象数组 `reviewRecords` 和可选的可信摘要 `expectedChainSha256`。多期复验与单期复验使用同样的交付文件和业务规则检查。

每一期都会重新核对两份交付的文件哈希。共用交付的表文件通过再次校验后，可复用本次运行中已读过的 TMDL 文本。

##### 验收新增期次

上次验收保存了链摘要和期数时，可在 `chain.json` 中追加本期目录和复核记录，随后传入先前保存的两项值。示例从此前验收的两期继续。

```powershell
node bin/pbip-forge.mjs verify-review-chain chain.json --previous-chain-sha256 $acceptedDigest --previous-link-count 2 --json
```

续验会用全部历史记录核对已接受的摘要，只读取上一期交付和之后的新增交付。更早的目录可以归档，在清单中保留对应的路径位置和复核记录。每次至少追加一份复核记录。

续验结果中的 `links` 只列本次复验的期次，编号沿用整条链。下次续验可使用本次的 `chainSha256` 和 `linkCount`。首次完整验收时，期数用 `links.length`。Codex 和 DSH 可在同一个工具中传入 `previousChainSha256` 和 `previousLinkCount`。

##### 分享多期验收结果

```powershell
node bin/pbip-forge.mjs verify-review-chain chain.json --markdown > chain-review.md
```

Markdown 列出本次实际复验的期次、复核范围和摘要。续验报告将已匹配此前验收摘要的期数单独列出。失败时报告标出已知的失败期次，并展示可用的预期及观测摘要。报告只使用状态、摘要和计数，详细诊断保存在本地 JSON 输出中。失败时 CLI 仍以状态码 `1` 退出。

Codex 和 DSH 可传入 `includeReviewMarkdown: true`，从结果的 `reviewMarkdown` 字段取得同一份报告。

对于已经把 `chain.json` 和交付目录放进 CI 工作区的团队，可在 PR 作业中运行以下步骤。它会将复验报告写进作业摘要，并把失败退出码交给 GitHub Actions。升级 Forge 时用已验收的摘要继续核对同一条链。

```yaml
- name: Verify accepted Power BI deliveries
  shell: bash
  run: node path/to/pbip-forge/bin/pbip-forge.mjs verify-review-chain chain.json --markdown >> "$GITHUB_STEP_SUMMARY"
```
#### 从事件明细更新留存

将 `manifestPath` 换成 `retention` 对象，并提供 `eventsPath`、`cohortFrom`、`observedBefore`，以及需要时的 `columnMap`。基准使用上一次 `retention` 原始输出目录。截止日保持为独占日期，按已完成采集的时间向前推进。

```powershell
node bin/pbip-forge.mjs retention examples/retention-events.csv --cohort-from 2026-02-02 --observed-before 2026-02-23 --output pbip-out/retention-baseline --json
node bin/pbip-forge.mjs refresh examples/refresh/retention.json --json
```

该样例按 `CohortWeek` 和 `Channel` 保留既有分群，并允许 `NewUsers` 总计变化 1。新截止日加入一个人数为 1 的分群。成功输出聚合 CSV、可编辑 PBIP 和回执，JSON 返回 `csv`、`project` 和 `receipt` 的最终路径。

新版事件留存回执记录 `retentionWindow.cohortFrom` 和 `retentionWindow.observedBefore`。复核会展示两版日期。即使生成的文件逐字节相同，起始周改变或截止日回退仍会让 `refresh` 和 `compare-output --expect-data-only` 失败。截止日推进但暂无新分群时，也会记为一次 `data-only` 更新。

旧回执继续支持完整性校验和刷新。若基准回执缺少日期，结果会在 `review.retentionWindow.status` 标记 `unavailable`，并给出警告。新交付会写入日期，验收后可作为下一次刷新基准。已记录日期的基准要求候选也提供日期。

### 可分享的复核报告

用 `--markdown` 将复核摘要写入标准输出。需要结构化结果和报告时，Codex 与 DSH 可在 `powerbi_compare_output` 中传入 `includeReviewMarkdown: true`，从 `reviewMarkdown` 取出同一份报告。

```powershell
node bin/pbip-forge.mjs compare-output previous-build new-build --row-keys keys.json --expect-data-only --markdown > review.md
```

报告使用相对文件路径，汇总回执完整性、门槛结果、业务键、数值总计与图表影响。摘要值来自两份 `build-receipt.json` 的 SHA-256，可用于和原回执核对版本。报告使用英文，单节最多展示 40 项，完整差异可用 JSON 查看。报告保留聚合值、表名和相关图表名称，公式正文和原始记录留在本地。

GitHub Actions 中可把报告添加到任务摘要。保留命令的退出码，拦截交付时该步骤仍会失败，已有摘要也会显示。 [GitHub Actions 任务摘要文档](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-commands#adding-a-job-summary)

```yaml
- name: Review Power BI delivery
  shell: bash
  run: |
    node bin/pbip-forge.mjs compare-output previous-build new-build --expect-data-only --markdown >> "$GITHUB_STEP_SUMMARY"
```

### 内嵌数据行变化

`files[].rowChanges` 按完整嵌入记录统计 `retained`、`added`、`removed`。仅调整行顺序时，所有记录仍计入保留。同样的记录出现多次，会按出现次数比较。任一单元格的值发生变化时，系统将旧记录计为移除、新记录计为新增。比较结果返回计数，记录值留在原工程中。

可选的 `--max-removed-row-percent` 或 Agent 参数 `maxRemovedRowPercent` 接受 0 到 100。每张变化或被删除的旧表单独计算 `removed / beforeRows × 100`。超过门槛时返回退出码 `1`，具体文件和原因见 `rowPolicy.violations`。`0` 适用于仅追加数据的任务。正常更正旧记录时，可按业务允许的更正比例设门槛。

```powershell
node bin/pbip-forge.mjs compare-output previous-build new-build --expect-data-only --max-removed-row-percent 5 --json
```

支持 Forge 写出的单个内嵌 `#table` 分区。遇到模式变化或自定义 M 导致已变化的旧表无法比较时，启用移除比例门槛会要求复核。外部数据源的实时数据不在交付目录内，需在源系统核对。报表和度量值定义的变化可另外用 `--expect-data-only` 约束。

### 按业务键核对更新

在 `keys.json` 写入表名和能唯一定位一行的列。使用生成模型中的表名和分区列名，名称和值按原样匹配。内置模板的 `powerbi_templates` 或 `templates <ID> --json` 提供 `input.keyColumns`。

```json
[{ "table": "Quality", "columns": ["Period", "Supplier", "Plant"] }]
```

```powershell
node bin/pbip-forge.mjs compare-output previous-build new-build --row-keys keys.json --max-removed-key-percent 0 --json
```

CLI 读取 JSON 文件，Codex 或 DSH 将同一数组传给 `rowKeys`。`keyedTables` 按工程分别列出键不变且数值不变的行、同键更新的行、新键、消失的旧键，以及各更新列的影响行数。具体键值与记录值留在模型文件中。新旧表的结构需要一致，全部键字段都须非空且组合唯一。缺列、重复键或不能读取内嵌数据时，工具会返回具体原因并要求复核。

`--max-removed-key-percent` 或 `maxRemovedKeyPercent` 对配置的每张表限制消失的旧键比例。同键更新可通过 `0` 门槛。原有 `--max-removed-row-percent` 仍按整行计算，两条门槛可以组合使用，各自报告违规项。

#### 按 TMDL 文件行定位

手头同时有两份输出目录时，追加 `--row-locations` 可在本地定位问题。Codex 和 DSH 可给 `powerbi_compare_output` 传入 `includeRowLocations: true`，并沿用同一份 `rowKeys` 配置。

```powershell
node bin/pbip-forge.mjs compare-output previous-build new-build --row-keys keys.json --row-locations --json
```

行号从 1 开始，对应 `baselinePath` 和 `candidatePath` 指向的 TMDL 文件。即使输入重新排序，配对的两行也属于同一个业务键。超出逐记录上限和丢失观测值的行对分别见 `numericTotals[].locations.aboveLimit` 和 `cleared`。消失业务键的位置见 `locations.removedBaselineLines`。空键提供出错行，重复键还提供首次出现的位置。

每种样本最多返回 20 条，统计总数仍覆盖全部记录。CLI 的文本和 JSON 路径提供行定位。Markdown 复核保留汇总，原始键值和数值保存在本地工程中。

### 数值总计与变化门槛

在同一份 `rowKeys` 配置里，可给内嵌数值列添加 `numericTotals`。下面允许缺陷数总计变化最多 2，并要求原本有记录的停机时长继续保留观测值。

```json
[
  {
    "table": "Quality",
    "columns": ["Period", "Supplier", "Plant"],
    "numericTotals": [{ "column": "Defects", "maxAbsoluteDelta": "2" }, { "column": "DowntimeMinutes", "maxClearedValues": 0 }]
  }
]
```

`keyedTables[].numericTotals` 按工程分别返回前后总计、非空行数、空值行数和净差。总计、净差和门槛以十进制字符串返回。工具精确相加的是工程中已经写出的数值。总计覆盖各版本的整张表，自动纳入新增和移除的行。

已观测到的零计为 `"0"`。整列没有观测值时总计为 `null`。配置 `maxAbsoluteDelta` 后，净差的绝对值超过门槛或任一版无法得到总计，命令返回退出码 `1`，问题见 `numericIssues`。如需保留门槛的全部小数位，请在 JSON 中用普通十进制字符串填写。该检查针对内嵌列的算术总计，DAX 聚合和筛选上下文需单独验收。

`clearedValues` 是同一业务键下由已观测值变为空值的行数，`filledValues` 是由空值变为已观测值的行数。零也是已观测值。`maxClearedValues` 接受非负整数，设置为 `0` 时，任意一条已有观测被清空都会拦截交付，即使全表总计和空值行数保持相同。新增记录的空值计入整表摘要，记录消失由 `maxRemovedKeyPercent` 检查。JSON 和 Markdown 复核只展示计数。Codex、DSH 与 CLI 的 `refresh` 或 `compare-output` 共用这份配置。

同一个列配置也可设置 `maxAbsoluteRowDelta`，避免不同记录的增减在总计里相互抵消。这个上限应用于两版都存在且都有数值的业务键，接受非负数字或十进制字符串，等于上限时通过。

```json
{
  "column": "DowntimeMinutes",
  "maxAbsoluteDelta": "0",
  "maxAbsoluteRowDelta": "0.3",
  "maxClearedValues": 0
}
```

此例要求停机总时长保持一致，每个可比较业务键的变化最多为 0.3 分钟，并保留已有观测值。`rowDelta` 给出可比较行数、超限行数与最大绝对变化，省略原始键值和单条记录数值。零条可比较记录时返回 `numeric-row-delta-unavailable`，超过上限时返回 `numeric-row-delta-limit`。

### 度量值与报表属性

对比结果的 `files[].details` 给出改动位置与标量的前后值。TMDL 度量值由表名、度量值名和属性定位，可以看到公式、格式和度量值增删。PBIR 使用 JSON Pointer，例如 `/position/width` 表示图表宽度，`/visual/query/queryState/.../Measure/Property` 表示绑定的度量值。

公式或格式变化、度量值新增或移除时，`files[].affectedVisuals` 会分别列出两个版本中直接使用该度量值的图表和排序引用，包括页名和可用的图表标题。`visualCount` 统计图表数，`referenceCount` 统计绑定和排序引用的总次数。单个文件最多列出 30 项详细变化，较长的标量以预览形式展示。

公式变化或度量值增删还会提供 `affectedVisuals[].indirect`。它分别从旧版和新版的 DAX 表达式追踪其他度量值，再连接到相关图表。`chain` 从改动的度量值排到图表绑定的度量值，每个目标保留一条最短路径。例如，调整 `Reported Defects` 会通过 `Measured Defects` 和 `Defects per 1,000` 到达每千件缺陷率卡片。同一图表可同时出现在直接引用与间接依赖中。

这是生成工程的静态分析。注释与字符串不计作引用，遇到同名字段、公式内可能的临时列名或无法解析的定义时会跳过相应引用，并在 `indirect.*.analysis` 标为 `partial`。计算列、计算组、动态表达式与 DAX 执行结果需要在加载后的模型另行验收。微软的 `INFO.CALCDEPENDENCY` 可用于检查运行中模型的依赖。 [微软 DAX 引用规则](https://learn.microsoft.com/en-us/dax/best-practices/dax-column-measure-references) · [运行中模型的依赖查询](https://learn.microsoft.com/en-us/dax/info-calcdependency-function-dax)

## 样例指标验收

在已加载对应模型的 Analysis Services 实例上，可以用 ADOMD 执行四列验收查询。每行的 `Pass` 都需为真。脚本输出实际值、预期值和结果，任何失败都会返回退出码 `1`。

```powershell
pwsh -File tools/test-dax.ps1 -Server localhost:12345 -Database sales-model `
  -AdomdAssembly /path/to/Microsoft.AnalysisServices.AdomdClient.dll `
  -Query examples/template-metrics/sales-executive.dax
```

1.2.0 的七套样例用真实 Analysis Services 17.0.97.16 执行了 34 个指标断言。隔离验收模型沿用生成工程的度量值、关系和列类型，以独立装载的样例数据验证 DAX。Power Query 刷新、原生视觉渲染及点击交互属于单独的 Power BI Desktop 或 Fabric 验收环节。

通过 `templates <ID> --json` 查找 `input.batchExample` 和 `input.metricCheck`。先通过清单生成样例工程，再对加载后的模型运行对应 `.dax` 文件。每行的 `Pass` 应为 `TRUE`。例如，用以下命令生成 SLA 验收工程，然后运行 `examples/template-metrics/service-sla.dax`。

```powershell
node bin/pbip-forge.mjs batch examples/template-inputs/service-sla.json --output sla-metric-check --require-tmdl --json
```

七份查询覆盖总额、筛选后的业务指标、加权分母、基线缺失，以及 DAX 空值与已观测零值。预期值针对清单里的 CSV，使用自己的数据时应重新独立计算预期值。TMDL 和 PBIR 检查可在本地离线运行，查询中的 `Actual` 需要加载模型并在 DAX 引擎中计算。[微软 DAX 查询参考](https://learn.microsoft.com/en-us/dax/dax-queries)

在本地验收中，使用微软 Power Query 解析器读取七份生成工程的 M 分区，逐字段核对 31 行样例数据，并独立复算 34 个查询预期值。附加用例验证了带引号、制表符、跨行字段和字面量转义标记的 CSV 值能完整写入分区。[Power Query 解析器](https://github.com/microsoft/powerquery-parser)

## 同一工程的外部校验

用微软的 `powerbi-report-author` 0.5.0 和 PBIP Forge 对同一份 UCI 真实留存工程及其故障副本运行校验。微软命令使用默认 Schema 校验，PBIP Forge 使用独立 Tabular 组件检查 TMDL 和模型字段。两边均以退出码及诊断为准。[微软 CLI 命令参考](https://github.com/microsoft/skills-for-fabric/blob/main/skills/powerbi-report-cli/references/authoring/powerbi-report-author-cli.md)

| 用例 | PBIP Forge | 微软 CLI |
| --- | --- | --- |
| 正常工程 | 通过 | 通过 |
| 重复页面顺序项 | 报错 | 报错 |
| 默认页面不存在 | 警告 | 警告 |
| 图表宽度变成字符串 | 报错 | 报错 |
| 图表标识与目录名不一致 | 报错 | 通过 |
| 热力图引用未投影的查询字段 | 报错 | 通过 |
| 图表绑定不存在的模型度量 | 报错 | 通过 |
| 省略可选的 `pageOrder` | 通过并检查全部页面 | 报错 |
| `pageOrder` 省略一个现有页面 | 通过并检查全部页面 | 警告 |

首次外部检查发现主题名和资源引用不一致、折线标记属性位置错误，以及标题文本框高度不足。修复后，六套模板在微软 CLI 的 `--no-schema` 检查中均为零错误、零警告。真实留存工程的默认检查也是零错误、零警告。用例体现各命令在本轮参数下的覆盖差异。微软公开的页面 Schema 允许省略页面顺序，并规定未列出的页面仍会追加。[页面元数据 Schema](https://developer.microsoft.com/json-schemas/fabric/item/report/definition/pagesMetadata/1.0.0/schema.json)

PBIP Forge 报告在 `validation.pbir.issues` 中给出代码、文件和 JSON Pointer。校验覆盖生成用例中的页面、视觉标识、几何、主题引用和格式查询引用。原生报表渲染与 DAX 执行需要单独验收。

## 供应商质量的外部数据验证

供应商质量模板首页分开排序绝对缺陷和停机影响，明细页同时展示全部缺陷、分母已知时的缺陷数和实际分母。设计参考微软供应商质量样例的缺陷与停机两个指标。[样例设计说明](https://learn.microsoft.com/power-bi/create-reports/sample-supplier-quality)

验证使用微软 AdventureWorks OLTP 样例的采购单、采购单明细和供应商文件。筛出状态为完成的采购单，按采购单月份和供应商汇总。`ReceivedQty` 作为单位数，`RejectedQty` 作为缺陷计数。源数据无工厂和停机观测，归入同一个公司范围，停机留空。Python 与 SQLite 对 8,169 条明细汇总得到的 1,317 行逐项一致，覆盖 79 家供应商，总计收货 2,060,051 件和拒收 24,445 件，即每千件拒收约 11.87 件。[AdventureWorks 官方样例](https://learn.microsoft.com/en-us/sql/samples/adventureworks-install-configure)

独立复算验证的是输入数据口径与预期指标值。工程另行通过 TMDL、字段绑定、交付清单和微软报表 CLI 校验。
