import { compareNumericTotals, normalizeNumericTotals } from './numeric-totals.mjs'
import { MAX_ROW_LOCATION_SAMPLES } from './row-diff.mjs'
import { ForgeError, isObject } from './util.mjs'

const scalar = /^(?:null|true|false|-?\d+(?:\.\d+)?(?:e[+-]?\d+)?|"(?:[^"]|"")*"|#date\(\d+, \d+, \d+\)|#datetime\(\d+, \d+, \d+, \d+, \d+, \d+\))$/
const rowKeyFields = new Set(['table', 'columns', 'numericTotals'])

export function normalizeRowKeys(value) {
  if (value === undefined) return new Map()
  if (!Array.isArray(value) || !value.length) throw new ForgeError('rowKeys must be a nonempty array of table and columns entries')
  const keys = new Map()
  for (const entry of value) {
    if (!isObject(entry)) throw new ForgeError('Each row key must be an object with table and columns')
    const unknown = Object.keys(entry).find(key => !rowKeyFields.has(key))
    if (unknown !== undefined) throw new ForgeError(`Unknown row key option: ${unknown}`)
    const { table, columns, numericTotals } = entry
    if (typeof table !== 'string' || !table.trim()) throw new ForgeError('Each row key requires a table name')
    if (!Array.isArray(columns) || !columns.length || columns.some(column => typeof column !== 'string' || !column.trim())
      || new Set(columns).size !== columns.length) {
      throw new ForgeError(`Row key for "${table}" requires distinct column names`)
    }
    if (keys.has(table)) throw new ForgeError(`Repeated row key for "${table}"`)
    keys.set(table, { columns, totals: normalizeNumericTotals(numericTotals, table) })
  }
  return keys
}

// Forge's generated cells use typed literals, including quoted strings and #date/#datetime calls.
function components(text) {
  const parts = []
  let start = 0
  let depth = 0
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (char === '"') {
      if (quoted && text[i + 1] === '"') i++
      else quoted = !quoted
    } else if (!quoted) {
      if (char === '(') depth++
      else if (char === ')') depth--
      else if (char === ',' && depth === 0) {
        parts.push(text.slice(start, i).trim())
        start = i + 1
      }
      if (depth < 0) return undefined
    }
  }
  if (quoted || depth !== 0) return undefined
  if (start < text.length) parts.push(text.slice(start).trim())
  return parts
}

function schemaFields(schema) {
  const fields = components(schema.slice('type table ['.length, -1))
  if (!fields?.length) return undefined
  const decoded = fields.map(field => {
    const match = /^(?:([A-Za-z_][A-Za-z0-9_]*)|#"((?:[^"]|"")*)") = (\S+)$/.exec(field)
    if (!match) return undefined
    const name = match[1] ?? match[2].replaceAll('""', '"').replace(/#\((#|cr|lf|tab|[\da-f]{4})\)/gi, (_, escape) => {
      const controls = { '#': '#', cr: '\r', lf: '\n', tab: '\t' }
      return controls[escape.toLowerCase()] ?? String.fromCharCode(Number.parseInt(escape, 16))
    })
    return { name, type: match[3] }
  })
  return decoded.every(Boolean) && new Set(decoded.map(({ name }) => name)).size === decoded.length ? decoded : undefined
}

function indexRows(rows, positions, width, firstRowLine) {
  const records = new Map()
  const rowLines = firstRowLine === undefined ? undefined : new Map()
  const invalid = (reason, offset, original) => ({ reason, ...(rowLines ? { locations: {
    line: firstRowLine + offset, ...(original !== undefined ? { firstLine: original } : {}),
  } } : {}) })
  for (const [offset, row] of rows.entries()) {
    const first = row.indexOf('{')
    const cells = first < 0 || !row.endsWith('}') ? undefined : components(row.slice(first + 1, -1))
    if (cells?.length !== width || cells.some(cell => !scalar.test(cell))) return invalid('unsupported-row', offset)
    const values = positions.map(position => cells[position])
    if (values.some(value => value === 'null' || value === '""')) return invalid('empty-key', offset)
    const key = JSON.stringify(values)
    if (records.has(key)) return invalid('duplicate-key', offset, rowLines?.get(key))
    records.set(key, cells)
    rowLines?.set(key, firstRowLine + offset)
  }
  return { records, rowLines }
}

export function compareKeyedRows(baseline, candidate, { columns, totals }) {
  // Null means the table is absent on that side. Undefined means it exists but could not be read as inline data.
  if (baseline === undefined || candidate === undefined) return { status: 'unavailable', reason: 'unsupported-partition' }
  if (baseline && candidate && baseline.schema !== candidate.schema) return { status: 'unavailable', reason: 'different-schema' }
  const schema = schemaFields((baseline ?? candidate).schema)
  if (!schema) return { status: 'unavailable', reason: 'unsupported-schema' }
  const names = schema.map(({ name }) => name)
  const positions = columns.map(name => names.indexOf(name))
  if (positions.includes(-1)) {
    return { status: 'unavailable', reason: 'missing-key-column', columnsMissing: columns.filter((_, i) => positions[i] === -1) }
  }
  const oldIndex = indexRows(baseline?.rows ?? [], positions, names.length, baseline?.firstRowLine)
  if (!oldIndex.records) return { status: 'unavailable', side: 'baseline', ...oldIndex }
  const newIndex = candidate === baseline ? oldIndex : indexRows(candidate?.rows ?? [], positions, names.length, candidate?.firstRowLine)
  if (!newIndex.records) return { status: 'unavailable', side: 'candidate', ...newIndex }

  const changes = Array(names.length).fill(0)
  let unchanged = 0
  let updated = 0
  const removedBaselineLines = []
  for (const [key, before] of oldIndex.records) {
    const after = newIndex.records.get(key)
    if (!after) {
      if (oldIndex.rowLines && removedBaselineLines.length < MAX_ROW_LOCATION_SAMPLES) removedBaselineLines.push(oldIndex.rowLines.get(key))
      continue
    }
    let changed = false
    for (let i = 0; i < names.length; i++) {
      if (before[i] === after[i]) continue
      changes[i]++
      changed = true
    }
    if (changed) updated++
    else unchanged++
  }
  const beforeRows = oldIndex.records.size
  const afterRows = newIndex.records.size
  const removed = beforeRows - unchanged - updated
  const rowLines = oldIndex.rowLines && newIndex.rowLines ? { baseline: oldIndex.rowLines, candidate: newIndex.rowLines } : undefined
  return { status: 'compared', beforeRows, afterRows, unchanged, updated,
    added: afterRows - unchanged - updated, removed, removedPercent: beforeRows ? removed * 100 / beforeRows : 0,
    changedColumns: names.flatMap((column, i) => changes[i] ? [{ column, rows: changes[i] }] : []),
    ...(removedBaselineLines.length ? { locations: { removedBaselineLines } } : {}),
    ...(totals.length ? { numericTotals: compareNumericTotals(totals, schema, oldIndex.records, newIndex.records, rowLines) } : {}) }
}
