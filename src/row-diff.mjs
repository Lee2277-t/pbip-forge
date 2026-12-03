export const MAX_ROW_LOCATION_SAMPLES = 20

export function inlineTable(text, includeRowLocations = false) {
  text = text.replaceAll('\r\n', '\n')
  // Match the single, typed #table partition emitted by Forge. Row literals stay on one line.
  const partition = /^(\tpartition [^\r\n]+ = m\n\t\tmode: import\n\t\tsource =\n\t{4}let\n\t{4}    Source = #table\(\n\t{4}        (type table \[[^\r\n]*\]),\n\t{4}        \{\n)((?:\t{4} {16}\{[^\r\n]*\},?\n)+|\n?)(\t{4}        \}\n\t{4}    \)\n\t{4}in\n\t{4}    Source$)/m
  if (text.match(/^\tpartition /gm)?.length !== 1) return undefined
  const match = partition.exec(text)
  if (!match) return undefined
  const [, head, schema, body, tail] = match
  const rows = body.length > 1 ? body.slice(0, -1).split('\n').map(row => row.replace(/,$/, '')) : []
  const definition = text.slice(0, match.index) + head + tail + text.slice(match.index + match[0].length)
  const firstRowLine = includeRowLocations ? text.slice(0, match.index + head.length).split('\n').length : undefined
  return { definition, schema, rows, ...(firstRowLine !== undefined ? { firstRowLine } : {}) }
}

export function compareInlineRows(baseline, candidate, code) {
  if ((!baseline && code !== 'added') || (!candidate && code !== 'removed')) {
    return { status: 'unavailable', reason: 'unsupported-partition' }
  }
  if (baseline && candidate && baseline.schema !== candidate.schema) {
    return { status: 'unavailable', reason: 'different-schema' }
  }
  const before = baseline?.rows ?? []
  const after = candidate?.rows ?? []
  let retained = before.length
  if (before.length !== after.length || !before.every((row, index) => row === after[index])) {
    retained = 0
    const remaining = new Map()
    for (const row of before) remaining.set(row, (remaining.get(row) ?? 0) + 1)
    for (const row of after) {
      const count = remaining.get(row)
      if (!count) continue
      retained++
      if (count === 1) remaining.delete(row)
      else remaining.set(row, count - 1)
    }
  }
  const removed = before.length - retained
  return { status: 'compared', beforeRows: before.length, afterRows: after.length,
    retained, added: after.length - retained, removed, removedPercent: before.length ? removed * 100 / before.length : 0 }
}
