import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { buildBatch, requireNewDirectory } from './batch.mjs'
import { mapCsvColumns } from './csv-column-map.mjs'
import { dateToIso, INLINE_ROW_LIMIT, parseDateValue, parseDelimited } from './data.mjs'
import { templateCatalog } from './templates.mjs'
import { RECEIPT_FILE, writeBuildReceipt } from './receipt.mjs'
import { ForgeError, isObject, writeJson } from './util.mjs'

const DAY = 86_400_000
const FIELDS = ['UserId', 'EventDate', 'Channel']

function day(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const date = parseDateValue(value)
  if (dateToIso(date) !== value) return undefined
  return Date.parse(value) / DAY
}

function monday(value) {
  const weekday = new Date(value * DAY).getUTCDay()
  return value - (weekday + 6) % 7
}

function dateLabel(value) {
  return new Date(value * DAY).toISOString().slice(0, 10)
}

function invalid(line, column, message, detail = {}) {
  const source = detail.sourceColumn && detail.sourceColumn !== column ? ` (source ${JSON.stringify(detail.sourceColumn)})` : ''
  const location = `line ${line}${column ? `, ${column}` : ''}${source}`
  throw new ForgeError(`${location}: ${message}`, [{ code: 'retention-input', line, column, message, ...detail }])
}

async function aggregate(eventsPath, from, before, columnMap) {
  const bytes = await readFile(eventsPath)
  let text
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new ForgeError('Event CSV must be valid UTF-8')
  }
  const hasMap = columnMap !== undefined
  const { rows, lineNumbers } = parseDelimited(text, hasMap ? undefined : ',', { strict: true })
  const headers = rows[0] ?? []
  let positions
  let columns, ignoredHeaders
  if (hasMap) {
    const mapped = mapCsvColumns(columnMap, FIELDS, headers, lineNumbers[0] ?? 1)
    if (mapped.issues.length) throw new ForgeError(`line ${mapped.issues[0].line}: ${mapped.issues[0].message}`, mapped.issues)
    positions = mapped.positions
    columns = mapped.columns
    ignoredHeaders = mapped.ignoredHeaders
  } else {
    const names = headers.map(value => value.trim().toLowerCase())
    positions = FIELDS.map(field => names.indexOf(field.toLowerCase()))
    if (positions.includes(-1) || headers.length !== FIELDS.length) {
      invalid(1, undefined, 'Expected exactly UserId, EventDate and Channel headers, in any order')
    }
  }
  const invalidEvent = (line, column, message) => {
    const sourceColumn = hasMap ? headers[positions[FIELDS.indexOf(column)]] : undefined
    invalid(line, column, message, sourceColumn === undefined ? {} : { sourceColumn })
  }
  const users = new Map()
  let ignoredEvents = 0
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i]
    const line = lineNumbers[i]
    if (row.length !== headers.length) invalid(line, undefined, hasMap ? `Expected ${headers.length} CSV fields` : 'Expected three CSV fields')
    const [id, date, channel] = positions.map(index => row[index])
    if (!id || id !== id.trim() || /[\x00-\x1f]/.test(id)) invalidEvent(line, 'UserId', 'Expected a nonempty ID without surrounding spaces or control characters')
    const eventDay = day(date)
    if (eventDay === undefined) invalidEvent(line, 'EventDate', 'Expected a valid calendar date in YYYY-MM-DD format')
    if (!channel || channel !== channel.trim() || /[\x00-\x1f]/.test(channel)) {
      invalidEvent(line, 'Channel', 'Expected a nonempty channel without surrounding spaces or control characters')
    }
    if (eventDay >= before) {
      ignoredEvents++
      continue
    }
    const week = monday(eventDay)
    const channelKey = channel.toLowerCase()
    const existing = users.get(id)
    if (!existing) {
      users.set(id, { entry: eventDay, channel, channelKey, weeks: new Set([week]), conflict: undefined })
      continue
    }
    existing.weeks.add(week)
    if (eventDay < existing.entry) {
      Object.assign(existing, { entry: eventDay, channel, channelKey, conflict: undefined })
    } else if (eventDay === existing.entry) {
      if (channelKey !== existing.channelKey) existing.conflict ??= line
      else if (channel < existing.channel) existing.channel = channel
    }
  }

  const cohorts = new Map()
  let cohortUsers = 0
  for (const { entry, channel, channelKey, weeks, conflict } of users.values()) {
    const start = monday(entry)
    if (start < from || start + 7 > before) continue
    if (conflict !== undefined) invalidEvent(conflict, 'Channel', 'Conflicting channels on a user’s first day. Resolve the acquisition channel in the source')
    const key = JSON.stringify([start, channelKey])
    if (!cohorts.has(key)) cohorts.set(key, [dateLabel(start), channel, 0, ...[1, 2, 3, 4].map(age => start + (age + 1) * 7 <= before ? 0 : null)])
    const counts = cohorts.get(key)
    if (channel < counts[1]) counts[1] = channel
    counts[2]++
    cohortUsers++
    for (let age = 1; age <= 4; age++) {
      if (counts[age + 2] !== null && weeks.has(start + age * 7)) counts[age + 2]++
    }
  }
  if (!cohorts.size) throw new ForgeError('No users entered a complete cohort week in the requested window')
  if (cohorts.size > INLINE_ROW_LIMIT) throw new ForgeError(`Aggregate has ${cohorts.size} rows. Narrow the cohort date range to the ${INLINE_ROW_LIMIT}-row template limit`)
  const data = [...cohorts.values()].sort(([dayA, channelA], [dayB, channelB]) => {
    if (dayA !== dayB) return dayA < dayB ? -1 : 1
    return channelA < channelB ? -1 : channelA > channelB ? 1 : 0
  })
  return {
    data, digest: createHash('sha256').update(bytes).digest('hex'),
    summary: { eventRows: rows.length - 1, ignoredEvents, usersObserved: users.size, cohortUsers, cohortRows: data.length,
      headers, ...(hasMap ? { columns, ignoredHeaders } : {}) },
  }
}

export async function buildRetention(args) {
  if (!isObject(args)) throw new ForgeError('Provide a retention request object')
  const unknown = Object.keys(args).find(key => !Object.hasOwn(retentionTool.inputSchema.properties, key))
  if (unknown !== undefined) throw new ForgeError(`Unknown retention option: ${unknown}`)
  const { eventsPath, cohortFrom, observedBefore, outputDir, dryRun = false, requireTmdl = false, columnMap } = args
  if (typeof dryRun !== 'boolean' || typeof requireTmdl !== 'boolean') {
    throw new ForgeError('dryRun and requireTmdl must be booleans')
  }
  if (typeof eventsPath !== 'string' || !eventsPath.trim()) throw new ForgeError('Provide an event CSV path')
  const from = day(cohortFrom)
  const before = day(observedBefore)
  if (from === undefined || from !== monday(from)) throw new ForgeError('cohortFrom must be a Monday in YYYY-MM-DD format')
  if (before === undefined || before < from + 7) throw new ForgeError('observedBefore must be an exclusive date with at least one complete cohort week')
  if (dryRun && requireTmdl) throw new ForgeError('requireTmdl requires project generation')
  const output = dryRun ? undefined : typeof outputDir === 'string' && outputDir.trim() ? path.resolve(outputDir) : undefined
  if (!dryRun && !output) throw new ForgeError('Provide a new output directory')
  if (output) await requireNewDirectory(output, 'Retention output')
  const { data, digest, summary } = await aggregate(path.resolve(eventsPath), from, before, columnMap)
  const result = { ok: true, dryRun: Boolean(dryRun), cohortFrom, observedBefore, ...summary }
  if (dryRun) return result

  const parent = path.dirname(output)
  await mkdir(parent, { recursive: true })
  const stage = await mkdtemp(path.join(parent, '.pbip-retention-'))
  let published = false
  try {
    const templateId = 'cohort-retention'
    const [template] = await templateCatalog(templateId)
    const csv = [template.csvHeader, ...data.map(row => row.map(value =>
      typeof value === 'string' ? `"${value.replaceAll('"', '""')}"` : value ?? '').join(','))].join('\n') + '\n'
    const manifest = path.join(stage, 'batch.json')
    await writeFile(path.join(stage, 'cohorts.csv'), csv, 'utf8')
    await writeJson(manifest, { id: 'retention-events', templateId, variants: [{ id: 'retention', csv: 'cohorts.csv' }] })
    const batch = await buildBatch(manifest, { outputDir: path.join(stage, 'reports'), requireTmdl })
    if (!batch.ok) throw new ForgeError(batch.error)
    const [variant] = batch.variants
    await writeBuildReceipt(stage, 'retention', [{ id: 'events', sha256: digest }])
    await requireNewDirectory(output, 'Retention output')
    await rename(stage, output)
    published = true
    return {
      ...result, outputDir: output, csv: path.join(output, 'cohorts.csv'),
      manifest: path.join(output, 'batch.json'), project: path.join(output, path.relative(stage, variant.project)),
      receipt: path.join(output, RECEIPT_FILE),
      validation: variant.validation, warnings: variant.warnings,
    }
  } finally {
    if (!published) await rm(stage, { recursive: true, force: true })
  }
}

export const retentionTool = {
  name: 'powerbi_retention',
  description: 'Build a weekly cohort retention PBIP from an event CSV. Use columnMap for alternate UserId, EventDate and Channel headers. dryRun previews the source headers and cohort counts without writing files.',
  inputSchema: {
    type: 'object',
    properties: {
      eventsPath: { type: 'string', description: 'Absolute path to a UTF-8 event CSV. Include earlier events if available to identify users who entered before cohortFrom.' },
      columnMap: { type: 'object', additionalProperties: { type: 'string' },
        description: 'Optional mapping from UserId, EventDate and Channel to source headers. Extra source fields are ignored when supplied.' },
      cohortFrom: { type: 'string', description: 'First cohort Monday (YYYY-MM-DD).' },
      observedBefore: { type: 'string', description: 'Exclusive observation cutoff (YYYY-MM-DD). Set it from the date through which event collection is complete.' },
      outputDir: { type: 'string', description: 'New output directory. Required unless dryRun is true.' },
      dryRun: { type: 'boolean', description: 'Validate and aggregate without writing files.' },
      requireTmdl: { type: 'boolean', description: 'Require TMDL and written field-binding checks during generation.' },
    },
    required: ['eventsPath', 'cohortFrom', 'observedBefore'],
    additionalProperties: false,
  },
}
