import { fileURLToPath } from 'node:url'
import { dateToIso, parseDateValue } from './data.mjs'
import { loadSpec } from './forge.mjs'
import { ForgeError } from './util.mjs'

const ids = ['sales-executive', 'budget-variance', 'service-sla', 'error-triage', 'conversion-funnel', 'cohort-retention', 'supplier-quality']

const operationalGrains = {
  'sales-executive': ['Date', 'Region', 'Channel'],
  'budget-variance': ['Period', 'Department', 'CostCenter'],
  'service-sla': ['Date', 'Queue', 'Priority'],
  'error-triage': ['Period', 'Site', 'System', 'Window'],
}

const keyColumns = {
  ...operationalGrains,
  'conversion-funnel': ['CohortStart', 'Channel'],
  'cohort-retention': ['CohortWeek', 'Channel'],
  'supplier-quality': ['Period', 'Supplier', 'Plant'],
}

function operationalRowIssue(id, data, seen) {
  const [date, ...dimensions] = operationalGrains[id]
  if (!data[date].trim()) return { column: date, message: 'An observation date is required' }
  for (const column of dimensions) {
    if (!data[column] || data[column] !== data[column].trim()) {
      return { column, message: `${column} is required and must have no surrounding spaces` }
    }
  }
  const requiredCounts = id === 'sales-executive' ? ['Orders'] : id === 'service-sla' ? ['Tickets', 'SlaMet', 'ResolutionHours']
    : id === 'error-triage' ? ['Requests', 'FailedRequests'] : []
  const amount = column => Number(data[column].replaceAll(',', ''))
  for (const column of requiredCounts) {
    if (!data[column].trim() || amount(column) < 0) {
      return { column, message: `${column} must be nonnegative and must not be blank` }
    }
  }
  const required = id === 'sales-executive' ? ['Revenue', 'Target'] : id === 'budget-variance' ? ['Budget', 'Actual'] : []
  for (const column of required) {
    if (!data[column].trim()) return { column, message: `${column} is required. Use 0 for a known zero amount` }
  }
  if (id === 'service-sla') {
    if (amount('SlaMet') > amount('Tickets')) return { column: 'SlaMet', message: 'SlaMet cannot exceed Tickets' }
    if (amount('Tickets') === 0 && amount('ResolutionHours') !== 0) {
      return { column: 'ResolutionHours', message: 'Total resolution hours must be zero when no tickets were resolved' }
    }
  }
  const period = dateToIso(parseDateValue(data[date]))
  if (id === 'error-triage') {
    const window = data.Window.toLowerCase()
    if (window !== 'baseline' && window !== 'current') return { column: 'Window', message: 'Use Baseline or Current' }
    if (amount('FailedRequests') > amount('Requests')) {
      return { column: 'FailedRequests', message: 'FailedRequests cannot exceed Requests' }
    }
    const other = window === 'baseline' ? 'current' : 'baseline'
    if (seen.has(JSON.stringify([period, other]))) {
      return { column: 'Window', message: 'An observation period cannot belong to both Baseline and Current' }
    }
    seen.add(JSON.stringify([period, window]))
  }
  const key = JSON.stringify([period, ...dimensions.map(column => data[column].toLowerCase())])
  if (seen.has(key)) {
    return { column: dimensions.at(-1), message: `Supply one row per ${[date, ...dimensions].join(', ')} combination` }
  }
  seen.add(key)
  return undefined
}

function supplierQualityIssue(data, seen) {
  const { Period, Supplier, Plant, Defects, ObservedUnits, DowntimeMinutes } = data
  if (!Period.trim()) return { column: 'Period', message: 'An observation period is required' }
  for (const column of ['Supplier', 'Plant']) {
    if (!data[column] || data[column] !== data[column].trim()) {
      return { column, message: `${column} is required and must have no surrounding spaces` }
    }
  }
  const number = value => Number(value.replaceAll(',', ''))
  if (!Defects.trim() || number(Defects) < 0) return { column: 'Defects', message: 'A nonnegative defect count is required' }
  if (ObservedUnits.trim() && number(ObservedUnits) <= 0) {
    return { column: 'ObservedUnits', message: 'Provide a positive unit count or leave it blank' }
  }
  if (DowntimeMinutes.trim() && number(DowntimeMinutes) < 0) {
    return { column: 'DowntimeMinutes', message: 'Provide nonnegative downtime minutes or leave it blank' }
  }
  const key = JSON.stringify([dateToIso(parseDateValue(Period)), Supplier.toLowerCase(), Plant.toLowerCase()])
  if (seen.has(key)) return { column: 'Plant', message: 'Repeat period, supplier and plant. Supply one row per combination' }
  seen.add(key)
  return undefined
}

export function templateRowIssue(id, row, columns, positions, seen) {
  if (Object.hasOwn(operationalGrains, id)) {
    return operationalRowIssue(id, Object.fromEntries(columns.map(({ header }, index) => [header, row[positions[index]]])), seen)
  }
  if (id === 'supplier-quality') {
    return supplierQualityIssue(Object.fromEntries(columns.map(({ header }, index) => [header, row[positions[index]]])), seen)
  }
  const retention = id === 'cohort-retention'
  if (!retention && id !== 'conversion-funnel') return undefined
  const [[dateColumn, date], [channelColumn, channel], [entryColumn, entry], ...counts] =
    columns.map(({ header }, index) => [header, row[positions[index]]])
  if (!date.trim()) return { column: dateColumn, message: 'A cohort start date is required' }
  if (!channel || channel !== channel.trim()) {
    return { column: channelColumn, message: 'Channel is required and must have no surrounding spaces' }
  }
  const number = (value) => Number(value.replaceAll(',', ''))
  if (!entry.trim() || number(entry) < 0) return { column: entryColumn, message: 'A nonnegative starting count is required' }

  let upperBound = number(entry)
  let unseenWeek = false
  for (const [column, text] of counts) {
    if (retention && !text.trim()) {
      unseenWeek = true
      continue
    }
    if (unseenWeek) return { column, message: 'Observed weeks must come before the first unobserved week' }
    const count = number(text)
    if (!text.trim() || count < 0 || count > upperBound) {
      const limit = retention ? entryColumn : 'the previous stage'
      return { column, message: `The count must be between zero and ${limit}` }
    }
    if (!retention) upperBound = count
  }
  const key = JSON.stringify([dateToIso(parseDateValue(date)), channel.toLowerCase()])
  if (seen.has(key)) return { column: channelColumn, message: 'Repeat cohort date and channel. Supply one row per pair' }
  seen.add(key)
  return undefined
}

export async function loadTemplate(id) {
  if (!ids.includes(id)) throw new ForgeError(`Unknown template "${id}". Available templates: ${ids.join(', ')}`)
  const path = fileURLToPath(new URL(`../templates/${id}.json`, import.meta.url))
  const { spec: template, specPath } = await loadSpec({ specPath: path })
  return { id, ...template, specPath }
}

export async function templateCatalog(id) {
  const templates = await Promise.all((id === undefined ? ids : [id]).map(loadTemplate))
  return templates.map(({ id: key, description, table, input, spec }) => {
    const fields = spec.model.tables.find((entry) => entry.name === table).columns
    return {
      id: key, name: spec.name, description, table, fields,
      input: { ...input, keyColumns: keyColumns[key], metricCheck: `examples/template-metrics/${key}.dax` },
      csvHeader: fields.map((field) => field.sourceName ?? field.name).join(','),
      pages: spec.pages.map((page) => page.displayName),
    }
  })
}

export async function creationInput({ spec, specPath, templateId, sample }) {
  if (templateId === undefined) {
    if (sample) throw new ForgeError('Select a template to build a sample')
    return { spec, specPath }
  }
  if (spec !== undefined || specPath !== undefined) throw new ForgeError('Provide one project spec or template ID')
  if (sample !== true) throw new ForgeError('Set sample to true to use demo rows, or use a batch manifest with CSV inputs')
  const selected = await loadTemplate(templateId)
  return { spec: selected.spec }
}

export const templateParameters = {
  type: 'object',
  properties: { id: { type: 'string', description: 'Optional template identifier. Omit to list all report templates.' } },
  additionalProperties: false,
}
