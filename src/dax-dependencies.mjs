import { measureKey } from './review.mjs'

const daxToken = /(?:\/\/|--)[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:[^"]|"")*"|'(?:[^']|'')*'|\[(?:[^\]]|\]\])*\]|[\p{L}_][\p{L}\p{N}_]*|\S/gu
const identifier = /^[\p{L}_][\p{L}\p{N}_]*$/u
const expressionKeywords = new Set(['return', 'not', 'in', 'and', 'or'])
const OUTPUT_LIMIT = 30

function daxReferences(expression) {
  const references = []
  const strings = new Set()
  let previous
  for (const token of expression.matchAll(daxToken)) {
    const value = token[0]
    if (value.startsWith('//') || value.startsWith('--')) continue
    if (value.startsWith('/*')) {
      if (!value.endsWith('*/') || value.indexOf('/*', 2) !== -1) return { references: [], strings, unsupported: true }
      continue
    }
    if (value === '"' || value === "'" || value === '[') return { references: [], strings, unsupported: true }
    if (value.startsWith('"')) strings.add(value.slice(1, -1).replaceAll('""', '"').toLowerCase())
    if (value.startsWith('[')) {
      const name = value.slice(1, -1).replaceAll(']]', ']').toLowerCase()
      let table
      if (previous?.startsWith("'")) table = previous.slice(1, -1).replaceAll("''", "'").toLowerCase()
      else if (previous && identifier.test(previous) && !expressionKeywords.has(previous.toLowerCase())) table = previous.toLowerCase()
      references.push({ name, table })
    }
    previous = value
  }
  return { references, strings }
}

export function buildMeasureGraph(tables) {
  const measures = new Map()
  const byName = new Map()
  const fields = new Set()
  const fieldsByTable = new Map()
  const dependents = new Map()
  const unparsedTables = tables.filter(table => !table).length
  for (const model of tables) {
    if (!model) continue
    const { table } = model
    fieldsByTable.set(table.toLowerCase(), model.fields)
    for (const field of model.fields) fields.add(field)
    for (const [name, properties] of model.measures) {
      const key = measureKey(table, name)
      measures.set(key, { table, name, expression: properties.get('expression') })
      const label = name.toLowerCase()
      if (!byName.has(label)) byName.set(label, [])
      byName.get(label).push(key)
    }
  }

  let ambiguousReferences = 0
  let unparsedExpressions = 0
  for (const [dependent, { expression }] of measures) {
    const { references, strings, unsupported } = daxReferences(expression)
    if (unsupported) unparsedExpressions++
    for (const { name, table } of references) {
      let dependency
      if (table !== undefined) {
        const qualified = measureKey(table, name)
        if (!measures.has(qualified) || fieldsByTable.get(table)?.has(name)) continue
        dependency = qualified
      } else {
        const matches = byName.get(name)
        if (!matches) continue
        if (matches.length !== 1 || fields.has(name) || strings.has(name) || unparsedTables) {
          ambiguousReferences++
          continue
        }
        dependency = matches[0]
      }
      if (!dependents.has(dependency)) dependents.set(dependency, new Set())
      dependents.get(dependency).add(dependent)
    }
  }
  return { measures, dependents, unparsedTables, ambiguousReferences, unparsedExpressions }
}

export function indirectMeasureUses(graph, visualIndex, table, name) {
  const start = measureKey(table, name)
  const previous = new Map([[start, null]])
  const queue = [start]
  for (let i = 0; i < queue.length; i++) {
    const current = queue[i]
    for (const dependent of graph.dependents.get(current) ?? []) {
      if (previous.has(dependent)) continue
      previous.set(dependent, current)
      queue.push(dependent)
    }
  }

  const charts = new Set()
  const measures = []
  const references = []
  let referenceCount = 0
  for (const key of queue.slice(1)) {
    const direct = visualIndex.get(key) ?? []
    for (const reference of direct) charts.add(reference.file)
    referenceCount += direct.length
    if (measures.length >= OUTPUT_LIMIT && (direct.length === 0 || references.length >= OUTPUT_LIMIT)) continue
    const chain = []
    for (let current = key; current !== null; current = previous.get(current)) {
      const { table, name } = graph.measures.get(current)
      chain.push({ table, name })
    }
    chain.reverse()
    if (measures.length < OUTPUT_LIMIT) measures.push({ table: chain.at(-1).table, name: chain.at(-1).name, chain })
    for (const reference of direct.slice(0, OUTPUT_LIMIT - references.length)) references.push({ ...reference, chain })
  }
  const { unparsedTables, ambiguousReferences, unparsedExpressions } = graph
  return { measureCount: queue.length - 1, visualCount: charts.size, referenceCount, measures, references,
    analysis: { status: unparsedTables || ambiguousReferences || unparsedExpressions ? 'partial' : 'static',
      unparsedTables, ambiguousReferences, unparsedExpressions } }
}
