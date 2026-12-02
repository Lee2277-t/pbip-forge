import { isObject } from './util.mjs'

export function mapCsvColumns(columnMap, fields, header, line) {
  const issues = []
  const add = issue => issues.push(issue)
  if (!isObject(columnMap)) {
    add({ code: 'csv-column-map', line, message: 'columnMap must be an object that maps expected fields to CSV headers' })
    return { issues }
  }
  const key = label => label.trim().toLowerCase()
  const targets = new Map(fields.map(name => [key(name), name]))
  const mapping = new Map()
  for (const [target, source] of Object.entries(columnMap)) {
    const targetKey = key(target)
    const column = targets.get(targetKey)
    if (!column) {
      add({ code: 'csv-map-unknown-column', line, column: target, message: `columnMap references unknown target column "${target}"` })
    } else if (typeof source !== 'string' || !source.trim() || mapping.has(targetKey)) {
      add({ code: 'csv-column-map', line, column, message: `columnMap needs one nonblank source header for "${column}"` })
    } else {
      mapping.set(targetKey, source)
    }
  }

  const sources = new Map()
  for (const [index, name] of header.entries()) {
    const nameKey = key(name)
    if (!sources.has(nameKey)) sources.set(nameKey, [])
    sources.get(nameKey).push(index)
  }
  const used = new Set()
  const positions = fields.map(column => {
    const sourceColumn = mapping.get(key(column)) ?? column
    const sourceKey = key(sourceColumn)
    const matches = sources.get(sourceKey) ?? []
    if (used.has(sourceKey)) {
      add({ code: 'csv-map-reused-source', line, column, sourceColumn, message: `CSV header "${sourceColumn}" cannot feed multiple target columns` })
    } else if (matches.length === 0) {
      add({ code: 'csv-map-missing-source', line, column, sourceColumn, message: `CSV header "${sourceColumn}" for target column "${column}" was not found` })
    } else if (matches.length > 1) {
      add({ code: 'csv-map-ambiguous-source', line, column, sourceColumn, message: `CSV header "${sourceColumn}" for target column "${column}" appears more than once` })
    }
    used.add(sourceKey)
    return matches.length === 1 ? matches[0] : undefined
  })
  const columns = fields.flatMap((column, i) => positions[i] === undefined
    ? [] : [{ column, sourceColumn: header[positions[i]] }])
  const ignoredHeaders = header.filter(name => !used.has(key(name)))
  return { positions, columns, ignoredHeaders, issues }
}
