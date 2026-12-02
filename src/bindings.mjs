import { isObject } from './util.mjs'

export function pointerPart(value) {
  return value.replaceAll('~', '~0').replaceAll('/', '~1')
}

export function formattingReferenceIssues(visual, file) {
  const projected = new Set()
  for (const role of Object.values(visual?.query?.queryState ?? {})) {
    for (const item of Array.isArray(role?.projections) ? role.projections : []) {
      if (typeof item?.queryRef === 'string') projected.add(item.queryRef)
    }
  }
  const issues = []
  function visit(value, pointer) {
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      const next = `${pointer}/${pointerPart(key)}`
      if (key === 'SelectRef') {
        if (!projected.has(child?.ExpressionName)) {
          issues.push({ code: 'missing-format-selection', file, pointer: `${next}/ExpressionName`,
            message: 'Formatting SelectRef does not match a projected queryRef' })
        }
      } else {
        visit(child, next)
      }
    }
  }
  visit(visual?.objects, '/visual/objects')
  visit(visual?.visualContainerObjects, '/visual/visualContainerObjects')
  return issues
}

export function visualReferences(document, file) {
  const query = document.visual?.query
  const references = []
  for (const [role, state] of Object.entries(query?.queryState ?? {})) {
    if (!Array.isArray(state?.projections)) continue
    for (const [index, projection] of state.projections.entries()) {
      const pointer = `/visual/query/queryState/${pointerPart(role)}/projections/${index}/field`
      references.push({ file, pointer, field: projection?.field })
    }
  }
  const sort = query?.sortDefinition?.sort
  if (Array.isArray(sort)) {
    for (const [index, item] of sort.entries()) {
      references.push({ file, pointer: `/visual/query/sortDefinition/sort/${index}/field`, field: item?.field })
    }
  }
  return references
}

export function validateBindings(references, fields) {
  if (!Array.isArray(fields)) {
    return { status: 'skipped', checked: 0, reason: 'The TMDL serializer did not provide model fields' }
  }
  const tables = new Map(fields.map((table) => [table.name.toLowerCase(), {
    Column: new Set(table.columns.map((column) => column.toLowerCase())),
    Measure: new Set(table.measures.map((measure) => measure.toLowerCase())),
  }]))
  const issues = []
  const unverified = []
  let checked = 0

  for (const reference of references) {
    let { file, pointer, field } = reference
    while (isObject(field) && Object.hasOwn(field, 'Aggregation')) {
      field = field.Aggregation?.Expression
      pointer += '/Aggregation/Expression'
    }
    if (!isObject(field) || Object.keys(field).length === 0) {
      issues.push({ code: 'invalid-field', file, pointer, message: 'Expected a visual field expression' })
      continue
    }
    const kind = Object.keys(field).find((key) => key === 'Column' || key === 'Measure')
    if (!kind) {
      unverified.push({ file, pointer, message: 'Unsupported visual field expression' })
      continue
    }
    pointer += `/${kind}`
    const property = field[kind]?.Property
    const source = field[kind]?.Expression?.SourceRef
    if (typeof property !== 'string' || !property.trim()) {
      issues.push({ code: 'invalid-field', file, pointer, message: `Expected a property for ${kind.toLowerCase()}` })
      continue
    }
    if (typeof source?.Entity !== 'string' || !source.Entity.trim()) {
      unverified.push({ file, pointer, message: `The ${kind.toLowerCase()} uses a source other than a named model table` })
      continue
    }

    const table = source.Entity
    checked++
    const entry = tables.get(table.toLowerCase())
    const location = { file, pointer, table, property }
    if (!entry) {
      issues.push({ code: 'missing-table', ...location, message: `Table "${table}" does not exist in the model` })
    } else if (!entry[kind].has(property.toLowerCase())) {
      const type = kind.toLowerCase()
      issues.push({ code: `missing-${type}`, ...location, message: `No ${type} named "${property}" exists in table "${table}"` })
    }
  }

  return { status: issues.length ? 'failed' : unverified.length ? 'partial' : 'passed', checked, issues, unverified }
}
