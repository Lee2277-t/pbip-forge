import { ForgeError, isObject } from './util.mjs'

const numericFields = new Set(['column', 'maxAbsoluteDelta', 'maxClearedValues'])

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

function display({ coefficient, scale }) {
  if (!coefficient || !scale) return String(coefficient)
  const sign = coefficient < 0n ? '-' : ''
  const digits = String(coefficient < 0n ? -coefficient : coefficient).padStart(scale + 1, '0')
  const fraction = digits.slice(-scale).replace(/0+$/, '')
  return sign + digits.slice(0, -scale) + (fraction ? `.${fraction}` : '')
}

export function normalizeNumericTotals(value, table) {
  if (value === undefined) return []
  if (!Array.isArray(value) || !value.length) throw new ForgeError(`numericTotals for "${table}" must be a nonempty array`)
  const columns = new Set()
  return value.map(check => {
    if (!isObject(check) || typeof check.column !== 'string' || !check.column.trim() || columns.has(check.column)) {
      throw new ForgeError(`numericTotals for "${table}" requires distinct column names`)
    }
    const { column, maxAbsoluteDelta, maxClearedValues } = check
    const unknown = Object.keys(check).find(key => !numericFields.has(key))
    if (unknown !== undefined) throw new ForgeError(`Unknown numericTotals option for "${table}[${column}]": ${unknown}`)
    columns.add(column)
    const limit = typeof maxAbsoluteDelta === 'string' ? decimal(maxAbsoluteDelta, false)
      : typeof maxAbsoluteDelta === 'number' ? decimal(String(maxAbsoluteDelta), true) : undefined
    if (maxAbsoluteDelta !== undefined && (!limit || limit.coefficient < 0n)) {
      throw new ForgeError(`maxAbsoluteDelta for "${table}[${column}]" must be a nonnegative number or plain decimal string`)
    }
    if (maxClearedValues !== undefined && (!Number.isSafeInteger(maxClearedValues) || maxClearedValues < 0)) {
      throw new ForgeError(`maxClearedValues for "${table}[${column}]" must be a nonnegative integer`)
    }
    return { column, limit, maxClearedValues }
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

export function compareNumericTotals(checks, schema, baseline, candidate) {
  return checks.map(({ column, limit, maxClearedValues }) => {
    const position = schema.findIndex(field => field.name === column)
    const controls = { ...(limit ? { maxAbsoluteDelta: display(limit) } : {}),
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
    if (baseline !== candidate) {
      for (const [key, oldRow] of baseline) {
        const newRow = candidate.get(key)
        if (!newRow) continue
        const oldBlank = oldRow[position] === 'null'
        const newBlank = newRow[position] === 'null'
        if (oldBlank && !newBlank) filledValues++
        if (!oldBlank && newBlank) clearedValues++
      }
    }
    const issues = []
    if (limit) {
      if (!delta) issues.push('numeric-total-unavailable')
      else {
        const absolute = { ...delta, coefficient: delta.coefficient < 0n ? -delta.coefficient : delta.coefficient }
        if (combine(absolute, limit, -1n).coefficient > 0n) issues.push('numeric-delta-limit')
      }
    }
    if (maxClearedValues !== undefined && clearedValues > maxClearedValues) issues.push('numeric-cleared-values-limit')
    return { column, status: 'compared', baseline: before.summary, candidate: after.summary, delta: delta ? display(delta) : null,
      clearedValues, filledValues, ...controls, ...(issues.length ? { issue: issues[0], issues } : {}) }
  })
}
