const MAX_ITEMS = 40
const MAX_CELL_LENGTH = 240

function cell(value) {
  const text = String(value ?? '—').replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, ' ')
  const shortened = text.length > MAX_CELL_LENGTH ? `${text.slice(0, MAX_CELL_LENGTH)}…` : text
  // Neutralize markup, links and table delimiters in report-derived values.
  return shortened.replace(/[&<>`|\\\[\]*_~!#@:.]/g, character => `&#${character.codePointAt(0)};`)
}

function table(lines, heading, headers, rows) {
  if (!rows.length) return
  lines.push('', `## ${heading}`, '', `| ${headers.join(' | ')} |`, `| ${headers.map(() => '---').join(' | ')} |`)
  for (const row of rows.slice(0, MAX_ITEMS)) lines.push(`| ${row.map(cell).join(' | ')} |`)
  if (rows.length > MAX_ITEMS) lines.push('', `Showing ${MAX_ITEMS} of ${rows.length} entries. See the JSON result for the full list.`)
}

const scopes = new Map([
  ['identical', 'No differences'], ['data-only', 'Data-only changes'], ['review-required', 'Review required'],
])

export function renderReviewMarkdown(result, { expectDataOnly = false } = {}) {
  const { baseline, candidate, evidence, baselinePin, candidatePin, reviewPin, requireTmdl, retentionWindow, rowPolicy, keyPolicy } = result
  const pins = [['Baseline', baselinePin], ['Candidate', candidatePin]]
  const pinMismatch = pins.find(([, pin]) => pin?.status === 'mismatch')
  let outcome = 'Comparison incomplete'
  if (result.scope) outcome = result.ok ? scopes.get(result.scope) : 'Blocked by review checks'
  if (pinMismatch) outcome = `Blocked by ${pinMismatch[0].toLowerCase()} receipt pin`
  if (reviewPin?.status === 'mismatch') outcome = 'Blocked by review fingerprint'
  const lines = ['# PBIP Forge delivery review', '', `**${outcome}**`]
  if (result.scope) {
    lines.push('', `${result.inputs.length} input change(s) and ${result.files.length} file change(s).`)
    if (!result.ok && result.scope === 'review-required') lines.push('', 'The comparison includes changes that require review.')
  } else if (!pinMismatch) {
    if (baseline?.ok && candidate?.ok && baseline.workflow !== candidate.workflow) {
      lines.push('', 'The deliveries use different workflows.')
    } else {
      lines.push('', 'See the local JSON result for details on the comparison failure.')
    }
  }

  if (baseline || candidate) {
    table(lines, 'Delivery receipts', ['Delivery', 'Integrity', 'Files', 'Receipt SHA-256'], [
      ['Baseline', baseline?.ok ? 'Verified' : 'Unverified', baseline?.actualFiles, evidence?.baselineReceiptSha256],
      ['Candidate', candidate?.ok ? 'Verified' : 'Unverified', candidate?.actualFiles, evidence?.candidateReceiptSha256],
    ])
  }
  for (const [label, pin] of pins) {
    if (pin) table(lines, `${label} receipt pin`, ['Expected SHA-256', 'Observed SHA-256', 'Outcome'], [[
      pin.expectedSha256, pin.observedSha256, pin.status,
    ]])
  }
  if (evidence?.reviewSha256) {
    const engineLabel = result.reviewReplayed ? 'Recorded strict TMDL' : 'Strict TMDL'
    table(lines, 'Refresh review fingerprint', ['Observed SHA-256', 'Expected SHA-256', engineLabel, 'Outcome'], [[
      evidence.reviewSha256, reviewPin?.expectedSha256, requireTmdl ? 'Required' : 'Optional', reviewPin?.status ?? 'Recorded',
    ]])
  }
  if (retentionWindow) {
    table(lines, 'Retention window', ['Delivery', 'Cohort start', 'Observation cutoff (exclusive)'], [
      ['Baseline', retentionWindow.baseline?.cohortFrom, retentionWindow.baseline?.observedBefore],
      ['Candidate', retentionWindow.candidate?.cohortFrom, retentionWindow.candidate?.observedBefore],
    ])
  }
  table(lines, 'Receipt issues', ['Delivery', 'Issue', 'Relative file'], [
    ...(baseline?.issues ?? []).map(issue => ['Baseline', issue.code, issue.path]),
    ...(candidate?.issues ?? []).map(issue => ['Candidate', issue.code, issue.path]),
  ])

  const checks = []
  if (expectDataOnly && result.scope) checks.push(['Data-only updates', 'Stable report and model definition', result.scope === 'review-required' ? 'Blocked' : 'Passed'])
  if (retentionWindow) {
    const outcomes = { checked: 'Passed', unavailable: 'Unavailable for legacy receipts', 'review-required': 'Review required' }
    checks.push(['Retention window', 'Stable cohort start and nondecreasing observation cutoff', outcomes[retentionWindow.status]])
  }
  if (rowPolicy) checks.push(['Whole-row removal', `${rowPolicy.maxRemovedRowPercent}%`, rowPolicy.violations.length ? 'Blocked' : 'Passed'])
  if (keyPolicy) checks.push(['Business-key removal', `${keyPolicy.maxRemovedKeyPercent}%`, keyPolicy.violations.length ? 'Blocked' : 'Passed'])
  table(lines, 'Review checks', ['Check', 'Limit', 'Outcome'], checks)
  table(lines, 'Policy issues', ['Issue', 'Location', 'Detail'], [
    ...(retentionWindow?.issues ?? []).map(issue => [issue.code, 'Retention window', issue.message]),
    ...(rowPolicy?.violations ?? []).map(issue => [issue.code, issue.path, issue.reason ?? `${issue.removedPercent}% removed`]),
    ...(keyPolicy?.violations ?? []).map(issue => [issue.code, issue.path ?? issue.table, issue.reason ?? `${issue.removedPercent}% removed`]),
    ...(result.numericIssues ?? []).map(issue => [issue.code, issue.path, issue.column]),
  ])

  const keyed = result.keyedTables ?? []
  table(lines, 'Business keys', ['Table', 'Unchanged', 'Updated', 'Added', 'Removed', 'Outcome'], keyed.map(entry => [
    entry.candidatePath ?? entry.baselinePath ?? entry.table, entry.unchanged, entry.updated, entry.added, entry.removed,
    entry.reason ?? 'Compared',
  ]))
  table(lines, 'Numeric totals', ['Table or column', 'Baseline', 'Candidate', 'Delta', 'Blank rows', 'Limit', 'Outcome'], keyed.flatMap(entry => (
    (entry.numericTotals ?? []).map(total => [
      `${entry.candidatePath ?? entry.baselinePath ?? entry.table} [${total.column}]`, total.baseline?.sum ?? 'Unavailable',
      total.candidate?.sum ?? 'Unavailable', total.delta ?? 'Unavailable',
      total.baseline && `${total.baseline.blank} → ${total.candidate.blank}`, total.maxAbsoluteDelta,
      total.issues?.join(', ') ?? total.issue ?? (total.maxAbsoluteDelta === undefined ? 'Reported' : 'Passed'),
    ])
  )))
  table(lines, 'Numeric observation changes', ['Table or column', 'Cleared', 'Filled', 'Maximum cleared', 'Outcome'], keyed.flatMap(entry => (
    (entry.numericTotals ?? [])
      .filter(total => total.status === 'compared' && (total.clearedValues || total.filledValues || total.maxClearedValues !== undefined))
      .map(total => [`${entry.candidatePath ?? entry.baselinePath ?? entry.table} [${total.column}]`, total.clearedValues,
        total.filledValues, total.maxClearedValues,
        total.issues?.includes('numeric-cleared-values-limit') ? 'Blocked' : total.maxClearedValues === undefined ? 'Reported' : 'Passed'])
  )))
  table(lines, 'Per-key numeric changes', ['Table or column', 'Compared rows', 'Over limit', 'Largest absolute change', 'Limit', 'Outcome'], keyed.flatMap(entry => (
    (entry.numericTotals ?? []).filter(total => total.rowDelta).map(total => [
      `${entry.candidatePath ?? entry.baselinePath ?? entry.table} [${total.column}]`, total.rowDelta.comparedRows,
      total.rowDelta.exceededRows, total.rowDelta.largestAbsoluteDelta, total.maxAbsoluteRowDelta,
      !total.rowDelta.comparedRows ? 'Unavailable' : total.rowDelta.exceededRows ? 'Blocked' : 'Passed',
    ])
  )))
  const files = result.files ?? []
  table(lines, 'Whole rows', ['Relative table file', 'Retained', 'Added', 'Removed', 'Outcome'], files
    .filter(file => file.rowChanges).map(file => [file.path, file.rowChanges.retained, file.rowChanges.added,
      file.rowChanges.removed, file.rowChanges.reason ?? 'Compared']))
  table(lines, 'Inputs', ['Input', 'Change'], (result.inputs ?? []).map(input => [input.id, input.code]))
  table(lines, 'Files', ['Relative file', 'Area', 'Change', 'Visual'], files.map(file => [file.path, file.area, file.code, file.visual?.title]))
  table(lines, 'Model and report details', ['Relative file', 'Kind', 'Change', 'Location'], files.flatMap(file => (
    (file.details ?? []).map(detail => [file.path, detail.kind, detail.code, detail.pointer
      ?? `${detail.table}[${detail.name}]${detail.property ? ` ${detail.property}` : ''}`])
  )))
  table(lines, 'Visual impact', ['Measure', 'Direct visuals', 'Indirect visuals', 'Related page or visual'], files.flatMap(file => (
    (file.affectedVisuals ?? []).map(impact => {
      const indirect = impact.indirect
      const candidateUses = [...(indirect?.candidate.references ?? []), ...impact.candidate.references]
      const related = candidateUses.length ? candidateUses : [...(indirect?.baseline.references ?? []), ...impact.baseline.references]
      const labels = [...new Set(related.map(reference => [reference.page, reference.visual?.title]
        .filter(Boolean).join(' / ')).filter(Boolean))]
      return [`${impact.table}[${impact.name}]`, `${impact.baseline.visualCount} → ${impact.candidate.visualCount}`,
        indirect ? `${indirect.baseline.visualCount} → ${indirect.candidate.visualCount}` : undefined,
        labels.slice(0, 3).join(' · ') || undefined]
    })
  )))
  if (files.some(file => file.affectedVisuals?.some(impact => impact.indirect?.baseline.analysis?.status === 'partial'
    || impact.indirect?.candidate.analysis?.status === 'partial'))) {
    lines.push('', 'Some indirect visual counts are based on partial static analysis.')
  }
  if (files.some(file => file.detailsTruncated || file.affectedVisualsTruncated)) {
    lines.push('', 'Some file-level change lists are truncated. See the JSON result for details.')
  }
  return lines.join('\n') + '\n'
}

export function renderReviewChainMarkdown(result) {
  const { links = [], previousLinkCount, failedLink, review } = result
  const outcome = result.ok ? 'Verified' : failedLink ? `Blocked at link ${failedLink}` : 'Verification blocked'
  const lines = ['# PBIP Forge delivery chain review', '', `**${outcome}**`, '', `${links.length} link(s) replayed successfully.`]
  if (previousLinkCount) lines.push('', `${previousLinkCount} earlier link(s) matched the accepted chain fingerprint.`)

  const fingerprints = [
    ['Chain', result.expectedChainSha256, result.observedChainSha256],
    ['Earlier chain', result.expectedPreviousChainSha256, result.observedPreviousChainSha256],
    ['Adjacent receipt', result.expectedBaselineReceiptSha256, result.observedBaselineReceiptSha256],
  ].filter(([, expected]) => expected !== undefined).map(([label, expected, observed]) => [label, 'mismatch', expected, observed])
  if (result.chainSha256) fingerprints.push(['Chain', 'Verified', undefined, result.chainSha256])
  for (const [label, pin] of [['Baseline receipt', review?.baselinePin], ['Candidate receipt', review?.candidatePin]]) {
    if (pin) fingerprints.push([label, pin.status, pin.expectedSha256, pin.observedSha256])
  }
  table(lines, 'Fingerprints', ['Check', 'Outcome', 'Expected SHA-256', 'Observed SHA-256'], fingerprints)
  table(lines, 'Replayed links', ['Link', 'Scope', 'Review SHA-256', 'Baseline receipt SHA-256', 'Candidate receipt SHA-256'],
    links.map(link => [link.link, scopes.get(link.scope), link.reviewSha256, link.baselineReceiptSha256, link.candidateReceiptSha256]))

  if (review?.baseline || review?.candidate) {
    table(lines, 'Blocked pair integrity', ['Delivery', 'Outcome', 'Receipt issues'], [
      ['Baseline', review.baseline?.ok ? 'Verified' : 'Unverified', review.baseline?.issues?.length],
      ['Candidate', review.candidate?.ok ? 'Verified' : 'Unverified', review.candidate?.issues?.length],
    ])
  }
  if (review?.scope) {
    const checks = [
      ['Change scope', review.scope === 'review-required' ? 1 : 0],
      ['Retention window', review.retentionWindow?.issues.length],
      ['Whole-row removal', review.rowPolicy?.violations.length],
      ['Business keys', (review.keyPolicy?.violations ?? review.keyedTables?.filter(entry => entry.status === 'unavailable'))?.length],
      ['Numeric checks', review.numericIssues?.length],
    ]
    table(lines, 'Blocked replay checks', ['Check', 'Issues'], checks.filter(([, count]) => count))
  }
  if (!result.ok) lines.push('', 'See the local JSON result for detailed diagnostics.')
  return lines.join('\n') + '\n'
}
