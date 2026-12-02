import { pointerPart, visualReferences } from './bindings.mjs'
import { isObject } from './util.mjs'

const DETAIL_LIMIT = 30

function preview(value) {
  if (typeof value === 'string') return value.length > 240 ? `${value.slice(0, 240)}…` : value
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value
  return undefined
}

function code(before, after) {
  return before === undefined ? 'added' : after === undefined ? 'removed' : 'modified'
}

function limited(changes) {
  const details = []
  for (const change of changes) {
    if (details.length === DETAIL_LIMIT) return { details, detailsTruncated: true }
    details.push(change)
  }
  return { details }
}

function kindForPointer(pointer) {
  if (/^\/visual\/query\/queryState(?:\/|$)/.test(pointer)) return 'binding'
  if (/^\/visual\/query\/sortDefinition(?:\/|$)/.test(pointer)) return 'sort'
  if (/^\/(?:position|width|height|displayOption)(?:\/|$)/.test(pointer)) return 'layout'
  if (/^\/(?:visual\/)?filterConfig(?:\/|$)/.test(pointer)) return 'filter'
  if (/^\/(?:pageOrder|activePageName)(?:\/|$)/.test(pointer)) return 'navigation'
  if (/^\/visualInteractions(?:\/|$)/.test(pointer)) return 'interaction'
  if (/^\/(?:visual\/(?:objects|visualContainerObjects)|themeCollection)(?:\/|$)/.test(pointer)) return 'formatting'
  return 'property'
}

function* properties(before, after, pointer = '') {
  if (Object.is(before, after)) return
  if ((isObject(before) && isObject(after)) || (Array.isArray(before) && Array.isArray(after))) {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)])
    for (const key of keys) {
      yield* properties(Object.hasOwn(before, key) ? before[key] : undefined,
        Object.hasOwn(after, key) ? after[key] : undefined, `${pointer}/${pointerPart(key)}`)
    }
    return
  }
  yield { pointer, kind: kindForPointer(pointer), code: code(before, after), before: preview(before), after: preview(after) }
}

export function compareReportProperties(before, after) {
  let oldDocument, newDocument
  try {
    oldDocument = JSON.parse(before)
    newDocument = JSON.parse(after)
  } catch {
    return { detailsStatus: 'unsupported' }
  }
  const visual = labelVisual(newDocument)
  return { ...limited(properties(oldDocument, newDocument)), ...(visual ? { visual } : {}) }
}

const namePattern = "('(?:[^'\\r\\n]|'')*'|[A-Za-z_][A-Za-z0-9_]*)"
const tableDeclaration = new RegExp(`^table ${namePattern}$`, 'm')
const measureDeclaration = new RegExp(`^\\tmeasure ${namePattern} =(?: (.*))?$`)
const fieldDeclaration = new RegExp(`^\\t(?:column|hierarchy) ${namePattern}(?: =.*)?$`)

function unquoteName(name) {
  return name.startsWith("'") ? name.slice(1, -1).replaceAll("''", "'") : name
}

export function readTmdlTableName(text) {
  const table = tableDeclaration.exec(text)?.[1]
  return table === undefined ? undefined : unquoteName(table)
}

export function readMeasureTable(text) {
  const table = readTmdlTableName(text)
  if (table === undefined) return undefined
  const measures = new Map()
  const fields = new Set()
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    if (lines[i][0] !== '\t' || lines[i][1] === '\t') continue
    const field = fieldDeclaration.exec(lines[i])
    if (field) fields.add(unquoteName(field[1]).toLowerCase())
    else if (/^\t(?:column|hierarchy) /.test(lines[i])) return undefined
    if (!lines[i].startsWith('\tmeasure ')) continue
    const declaration = measureDeclaration.exec(lines[i])
    if (!declaration) return undefined
    const name = unquoteName(declaration[1])
    if (measures.has(name)) return undefined
    const expression = []
    const description = []
    for (let j = i - 1; lines[j]?.startsWith('\t///'); j--) description.unshift(lines[j].slice(4).trimStart())
    let j = i + 1
    let first = declaration[2]
    if (first === undefined) {
      for (; lines[j]?.startsWith('\t\t\t') || lines[j] === ''; j++) expression.push(lines[j].slice(3))
      first = expression.join('\n').trimEnd()
    }
    const properties = new Map([['expression', first]])
    if (description.length) properties.set('description', description.join('\n'))
    for (; lines[j]?.startsWith('\t\t'); j++) {
      const property = /^\t\t([a-zA-Z]\w*)(?:: (.*))?$/.exec(lines[j])
      if (!property) return undefined
      properties.set(property[1], property[2] ?? true)
    }
    measures.set(name, properties)
    i = j - 1
  }
  return { table, measures, fields }
}

export function compareMeasures(before, after) {
  const oldModel = readMeasureTable(before)
  const newModel = readMeasureTable(after)
  if (!oldModel || !newModel || oldModel.table !== newModel.table) return { detailsStatus: 'unsupported' }
  const { table, measures: oldMeasures } = oldModel
  const { measures: newMeasures } = newModel
  const names = new Set([...oldMeasures.keys(), ...newMeasures.keys()])
  const changedMeasures = [...names].filter(name => {
    const left = oldMeasures.get(name)
    const right = newMeasures.get(name)
    return !left || !right || left.get('expression') !== right.get('expression')
      || left.get('formatString') !== right.get('formatString')
  })
  const expressionChanges = new Set(changedMeasures.filter(name => (
    oldMeasures.get(name)?.get('expression') !== newMeasures.get(name)?.get('expression')
  )))
  function* changes() {
    for (const name of names) {
      const left = oldMeasures.get(name)
      const right = newMeasures.get(name)
      if (!left || !right) {
        yield { kind: 'measure', table, name, code: code(left, right),
          before: preview(left?.get('expression')), after: preview(right?.get('expression')) }
        continue
      }
      const keys = new Set([...left.keys(), ...right.keys()])
      for (const property of keys) {
        const oldValue = left.get(property)
        const newValue = right.get(property)
        if (oldValue === newValue) continue
        yield { kind: 'measure', table, name, property, code: code(oldValue, newValue),
          before: preview(oldValue), after: preview(newValue) }
      }
    }
  }
  return { ...limited(changes()), table, changedMeasures, expressionChanges }
}

export function measureKey(table, name) {
  return JSON.stringify([table.toLowerCase(), name.toLowerCase()])
}

function labelVisual(document) {
  const { visual } = document ?? {}
  if (typeof visual?.visualType !== 'string') return undefined
  const literal = visual.visualContainerObjects?.title?.[0]?.properties?.text?.expr?.Literal?.Value
  const title = typeof literal === 'string' && literal.length >= 2 && literal.startsWith("'") && literal.endsWith("'")
    ? preview(literal.slice(1, -1).replaceAll("''", "'")) : undefined
  return { type: visual.visualType, ...(title ? { title } : {}) }
}

export function recordVisualUses(index, document, file, page) {
  const visual = labelVisual(document)
  const context = { file, ...(visual ? { visual } : {}), ...(typeof page === 'string' ? { page } : {}) }
  for (const { pointer, field } of visualReferences(document, file)) {
    const table = field?.Measure?.Expression?.SourceRef?.Entity
    const name = field?.Measure?.Property
    if (typeof table !== 'string' || typeof name !== 'string') continue
    const key = measureKey(table, name)
    if (!index.has(key)) index.set(key, [])
    index.get(key).push({ ...context, pointer: `${pointer}/Measure/Property` })
  }
}

export function measureUses(index, table, name) {
  const references = index.get(measureKey(table, name)) ?? []
  return { visualCount: new Set(references.map(reference => reference.file)).size,
    referenceCount: references.length, references: references.slice(0, DETAIL_LIMIT) }
}
