import { ForgeError, isObject } from './util.mjs'
import { MAX_ROW_LOCATION_SAMPLES } from './row-diff.mjs'

const numericFields = new Set(['column', 'maxAbsoluteDelta', 'maxClearedValues', 'maxAbsoluteRowDelta'])

function decimal(text, exponentAllowed) {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/.exec(text)
  if (!match || (!exponentAllowed && match[4] !== undefined)) return undefined
  const exponent = Number(match[4] ?? 0)
  // Number's generated representations use exponents between -324 and 308.
  if (exponent < -324 || exponent > 308) return undefined
  const fraction = match[3] ?? ''
  const scale = fraction.length - exponent
  const coefficient = BigInt(match[1] + match[2] + fraction)
  return scale < 0 ? { coefficient: coefficient * 10n ** BigInt(-scale), scale: 0 } : { coefficient, scale }
}

function atScale(decimal, scale) {
  return decimal.scale === scale ? decimal.coefficient : decimal.coefficient * 10n ** BigInt(scale - decimal.scale)
}

function combine(left, right, sign) {
  const scale = Math.max(left.scale, right.scale)
  return { coefficient: atScale(left, scale) + sign * atScale(right, scale), scale }
}

function absolute(value) {
  return { ...value, coefficient: value.coefficient < 0n ? -value.coefficient : value.coefficient }
}

function display({ coefficient, scale }) {
  if (!coefficient || !scale) return String(coefficient)
  const sign = coefficient < 0n ? '-' : ''
  const digits = String(coefficient < 0n ? -coefficient : coefficient).padStart(scale + 1, '0')
  const fraction = digits.slice(-scale).replace(/0+$/, '')
  return sign + digits.slice(0, -scale) + (fraction ? `.${fraction}` : '')
}

function normalizeLimit(value, field, table, column) {
  if (value === undefined) return undefined
  const limit = typeof value === 'string' ? decimal(value, false)
    : typeof value === 'number' ? decimal(String(value), true) : undefined
  if (!limit || limit.coefficient < 0n) {
    throw new ForgeError(`${field} for "${table}[${column}]" must be a nonnegative number or plain decimal string`)
  }
  return limit
}

export function normalizeNumericTotals(value, table) {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length) throw new ForgeError(`numericTotals for "${table}" must be a nonempty array`)
  const columns = new Set()
  return value.map(check => {
    if (!isObject(check) || typeof check.column !== 'string' || !check.column.trim() || columns.has(check.column)) {
      throw new ForgeError(`numericTotals for "${table}" requires distinct column names`)
    }
    const { column, maxAbsoluteDelta, maxClearedValues, maxAbsoluteRowDelta } = check
    const unknown = Object.keys(check).find(key => !numericFields.has(key))
    if (unknown !== undefined) throw new ForgeError(`Unknown numericTotals option for "${table}[${column}]": ${unknown}`)
    columns.add(column)
    const limit = normalizeLimit(maxAbsoluteDelta, 'maxAbsoluteDelta', table, column)
    const rowLimit = normalizeLimit(maxAbsoluteRowDelta, 'maxAbsoluteRowDelta', table, column)
    if (maxClearedValues !== undefined && (!Number.isSafeInteger(maxClearedValues) || maxClearedValues < 0)) {
      throw new ForgeError(`maxClearedValues for "${table}[${column}]" must be a nonnegative integer`)
    }
    return { column, limit, rowLimit, maxClearedValues }
  })
}

function summarize(rows, position) {
  let total = { coefficient: 0n, scale: 0 }
  let observed = 0
  for (const data of rows.values()) {
    const value = data[position]
    if (value === 'null') continue
    const parsed = decimal(value, true)
    if (!parsed) return undefined
    total = combine(total, parsed, 1n)
    observed++
  }
  return { exact: observed ? total : null,
    summary: { sum: observed ? display(total) : null, observed, blank: rows.size - observed } }
}

export function compareNumericTotals(checks, schema, baseline, candidate, rowLines) {
  return checks.map(({ column, limit, rowLimit, maxClearedValues }) => {
    const position = schema.findIndex(field => field.name === column)
    const controls = { ...(limit ? { maxAbsoluteDelta: display(limit) } : {}),
      ...(rowLimit ? { maxAbsoluteRowDelta: display(rowLimit) } : {}),
      ...(maxClearedValues !== undefined ? { maxClearedValues } : {}) }
    const unavailable = issue => ({ column, status: 'unavailable', issue, ...controls })
    if (position < 0) return unavailable('missing-numeric-column')
    if (!['Int64.Type', 'number'].includes(schema[position].type)) return unavailable('non-numeric-column')
    const before = summarize(baseline, position)
    const after = candidate === baseline ? before : summarize(candidate, position)
    if (!before || !after) return unavailable('unsupported-numeric-value')
    const delta = before.exact && after.exact ? combine(after.exact, before.exact, -1n) : null
    let clearedValues = 0
    let filledValues = 0
    let comparedRows = rowLimit && baseline === candidate ? before.summary.observed : 0
    let exceededRows = 0
    let largest = { coefficient: 0n, scale: 0 }
    const cleared = []
    const aboveLimit = []
    const collect = (samples, key) => {
      if (rowLines && samples.length < MAX_ROW_LOCATION_SAMPLES) {
        samples.push({ baselineLine: rowLines.baseline.get(key), candidateLine: rowLines.candidate.get(key) })
      }
    }
    if (baseline !== candidate) {
      for (const [key, oldRow] of baseline) {
        const newRow = candidate.get(key)
        if (!newRow) continue
        const oldValue = oldRow[position]
        const newValue = newRow[position]
        const oldBlank = oldValue === 'null'
        const newBlank = newValue === 'null'
        if (oldBlank && !newBlank) filledValues++
        if (!oldBlank && newBlank) {
          clearedValues++
          collect(cleared, key)
        }
        if (!rowLimit || oldBlank || newBlank) continue
        comparedRows++
        if (oldValue === newValue) continue
        const difference = absolute(combine(decimal(newValue, true), decimal(oldValue, true), -1n))
        if (combine(difference, largest, -1n).coefficient > 0n) largest = difference
        if (combine(difference, rowLimit, -1n).coefficient > 0n) {
          exceededRows++
          collect(aboveLimit, key)
        }
      }
    }
    const issues = []
    if (limit) {
      if (!delta) issues.push('numeric-total-unavailable')
      else if (combine(absolute(delta), limit, -1n).coefficient > 0n) issues.push('numeric-delta-limit')
    }
    if (maxClearedValues !== undefined && clearedValues > maxClearedValues) issues.push('numeric-cleared-values-limit')
    if (rowLimit && comparedRows === 0) issues.push('numeric-row-delta-unavailable')
    else if (exceededRows) issues.push('numeric-row-delta-limit')
    const rowDelta = rowLimit ? { comparedRows, exceededRows, largestAbsoluteDelta: comparedRows ? display(largest) : null } : undefined
    return { column, status: 'compared', baseline: before.summary, candidate: after.summary, delta: delta ? display(delta) : null,
      clearedValues, filledValues, ...controls, ...(rowDelta ? { rowDelta } : {}),
      ...(cleared.length || aboveLimit.length ? { locations: { cleared, aboveLimit } } : {}),
      ...(issues.length ? { issue: issues[0], issues } : {}) }
  })
}
