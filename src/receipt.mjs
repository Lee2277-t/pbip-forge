import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { isoCalendarDay } from './data.mjs'
import { buildMeasureGraph, indirectMeasureUses } from './dax-dependencies.mjs'
import { compareKeyedRows, normalizeRowKeys } from './keyed-rows.mjs'
import { renderReviewMarkdown } from './review-markdown.mjs'
import { compareMeasures, compareReportProperties, measureUses, readMeasureTable, readTmdlTableName, recordVisualUses } from './review.mjs'
import { compareInlineRows, inlineTable } from './row-diff.mjs'
import { ForgeError, isObject, writeJson } from './util.mjs'

export const RECEIPT_FILE = 'build-receipt.json'
const SCHEMA = 'pbip-forge.build-receipt.v1'

async function inventory(root) {
  const files = new Map()
  async function walk(directory, relative) {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      if (!relative && entry.name === RECEIPT_FILE) continue
      const name = relative ? `${relative}/${entry.name}` : entry.name
      const absolute = path.join(directory, entry.name)
      if (entry.isDirectory()) {
        await walk(absolute, name)
      } else if (entry.isFile()) {
        const hash = createHash('sha256')
        for await (const chunk of createReadStream(absolute)) hash.update(chunk)
        files.set(name, hash.digest('hex'))
      } else {
        throw new ForgeError(`Output contains a link or unsupported file: ${name}`)
      }
    }
  }
  await walk(root, '')
  return [...files.keys()].sort().map(name => ({ path: name, sha256: files.get(name) }))
}

export async function writeBuildReceipt(directory, workflow, inputs, retentionWindow) {
  const orderedInputs = [...inputs].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
  const receipt = { schema: SCHEMA, workflow, ...(retentionWindow ? { retentionWindow } : {}),
    inputs: orderedInputs, files: await inventory(directory) }
  await writeJson(path.join(directory, RECEIPT_FILE), receipt)
}

async function inspectOutput(outputDir) {
  if (typeof outputDir !== 'string' || !outputDir.trim()) throw new ForgeError('Provide a generated output directory')
  const directory = path.resolve(outputDir)
  const receiptPath = path.join(directory, RECEIPT_FILE)
  const info = await lstat(receiptPath).catch(error => {
    if (error.code === 'ENOENT') throw new ForgeError(`Build receipt missing: ${receiptPath}`)
    throw error
  })
  if (!info.isFile()) throw new ForgeError('Build receipt must be a regular file')
  let receipt, receiptBytes
  try {
    receiptBytes = await readFile(receiptPath)
    receipt = JSON.parse(receiptBytes.toString('utf8'))
  } catch {
    throw new ForgeError('Could not read build receipt as JSON')
  }
  if (receipt?.schema !== SCHEMA || !['batch', 'retention'].includes(receipt.workflow)
    || !Array.isArray(receipt.inputs) || receipt.inputs.length === 0
    || receipt.inputs.some(input => typeof input?.id !== 'string' || !/^[a-f0-9]{64}$/.test(input?.sha256 ?? ''))
    || !Array.isArray(receipt.files) || receipt.files.length === 0) {
    throw new ForgeError('Invalid or unsupported build receipt')
  }
  const { retentionWindow } = receipt
  if (retentionWindow !== undefined) {
    const from = isoCalendarDay(retentionWindow?.cohortFrom)
    const before = isoCalendarDay(retentionWindow?.observedBefore)
    if (receipt.workflow !== 'retention' || !isObject(retentionWindow) || Object.keys(retentionWindow).length !== 2
      || from === undefined || new Date(retentionWindow.cohortFrom).getUTCDay() !== 1 || before === undefined || before < from + 7) {
      throw new ForgeError('Build receipt contains an invalid retention window')
    }
  }
  const inputs = new Map(receipt.inputs.map(({ id, sha256 }) => [id, sha256]))
  if (inputs.size !== receipt.inputs.length) throw new ForgeError('Build receipt contains duplicate input IDs')

  const expected = new Map()
  for (const entry of receipt.files) {
    const name = entry?.path
    if (typeof name !== 'string' || name.includes('\\') || path.win32.isAbsolute(name)
      || name.split('/').some(part => !part || part === '.' || part === '..')
      || name === RECEIPT_FILE || expected.has(name)
      || typeof entry.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(entry.sha256)) {
      throw new ForgeError('Build receipt contains an invalid or duplicate file entry')
    }
    expected.set(name, entry.sha256)
  }
  const actual = new Map((await inventory(directory)).map(entry => [entry.path, entry.sha256]))
  const issues = digestChanges(expected, actual).map(({ key, code, before, after }) => code === 'modified'
    ? { code, path: key, expectedSha256: before, actualSha256: after }
    : { code: code === 'removed' ? 'missing' : code, path: key })
  const result = {
    ok: issues.length === 0, outputDir: directory, receipt: receiptPath, workflow: receipt.workflow,
    receiptSha256: createHash('sha256').update(receiptBytes).digest('hex'),
    ...(retentionWindow ? { retentionWindow } : {}),
    expectedFiles: expected.size, actualFiles: actual.size, issues,
  }
  return { result, inputs, files: actual }
}

function digestChanges(baseline, candidate) {
  const changes = []
  for (const key of [...new Set([...baseline.keys(), ...candidate.keys()])].sort()) {
    const before = baseline.get(key)
    const after = candidate.get(key)
    if (before !== after) changes.push({ key, code: before === undefined ? 'added' : after === undefined ? 'removed' : 'modified', before, after })
  }
  return changes
}

export async function verifyOutput(outputDir) {
  return (await inspectOutput(outputDir)).result
}

export function normalizeReceiptSha256(value, field) {
  if (value === undefined) return undefined
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/i.test(value)) {
    throw new ForgeError(`${field} must be a 64-character SHA-256 hex digest`)
  }
  return value.toLowerCase()
}

function receiptPin(expectedSha256, observedSha256) {
  return { expectedSha256, observedSha256,
    status: observedSha256 === undefined ? 'unavailable' : observedSha256 === expectedSha256 ? 'matched' : 'mismatch' }
}

async function verifiedText(dir, file, expected) {
  const bytes = await readFile(path.join(dir, file))
  if (createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw new ForgeError(`File changed during comparison: ${file}. Run the comparison again.`)
  }
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
}

function tableTextCache(output) {
  return { directory: output.result.outputDir, entries: new Map(), remainingBytes: 4 * 1024 * 1024 }
}

function tableTextReader(output, cache) {
  return async file => {
    const hash = output.files.get(file)
    const cached = cache?.entries.get(file)
    if (cached && cached.hash === hash) return cached.text
    const text = await verifiedText(output.result.outputDir, file, hash)
    const size = text.length * 2
    if (cache && !cached && cache.entries.size < 128 && size <= cache.remainingBytes) {
      cache.entries.set(file, { hash, text })
      cache.remainingBytes -= size
    }
    return text
  }
}

async function keyedTableFiles(output, keys, readText) {
  const entries = new Map()
  for (const [file, hash] of output.files) {
    const match = /^(.*\.SemanticModel)\/definition\/tables\/[^/]+\.tmdl$/.exec(file)
    if (!match) continue
    const table = readTmdlTableName(await readText(file))
    if (!keys.has(table)) continue
    const id = JSON.stringify([match[1], table])
    if (entries.has(id)) throw new ForgeError(`Duplicate model table "${table}" in ${match[1]}`)
    entries.set(id, { table, file, hash })
  }
  return entries
}

async function compareKeyedTables(baseline, candidate, keys, includeRowLocations, [readOld, readNew]) {
  const [oldTables, newTables] = await Promise.all([keyedTableFiles(baseline, keys, readOld), keyedTableFiles(candidate, keys, readNew)])
  const results = []
  const matched = new Set()
  const readTable = async (entry, readText) => entry ? inlineTable(await readText(entry.file), includeRowLocations) : null
  for (const id of [...new Set([...oldTables.keys(), ...newTables.keys()])].sort()) {
    const before = oldTables.get(id)
    const after = newTables.get(id)
    const table = (after ?? before).table
    matched.add(table)
    const config = keys.get(table)
    const oldRows = await readTable(before, readOld)
    const newRows = before && before.hash === after?.hash ? oldRows : await readTable(after, readNew)
    results.push({ table, columns: config.columns, baselinePath: before?.file, candidatePath: after?.file,
      ...compareKeyedRows(oldRows, newRows, config) })
  }
  for (const [table, { columns }] of keys) {
    if (!matched.has(table)) results.push({ table, columns, status: 'unavailable', reason: 'table-not-found' })
  }
  return results
}

function requirePercent(name, value) {
  if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 100)) {
    throw new ForgeError(`${name} must be a number between 0 and 100`)
  }
}

function visualUseLookup(output) {
  const cache = new Map()
  return async (reportFolder) => {
    if (cache.has(reportFolder)) return cache.get(reportFolder)
    const index = new Map()
    const pages = new Map()
    const prefix = `${reportFolder}/definition/pages/`
    for (const [file, hash] of output.files) {
      if (!file.startsWith(prefix) || !file.endsWith('/visual.json')) continue
      const text = await verifiedText(output.result.outputDir, file, hash)
      let document
      try { document = JSON.parse(text) } catch { continue }
      if (!document || typeof document !== 'object') continue
      const pagePath = `${prefix}${file.slice(prefix.length).split('/')[0]}/page.json`
      if (!pages.has(pagePath)) {
        const pageHash = output.files.get(pagePath)
        const pageText = pageHash && await verifiedText(output.result.outputDir, pagePath, pageHash)
        let page
        try { page = pageText ? JSON.parse(pageText)?.displayName : undefined } catch { page = undefined }
        pages.set(pagePath, page)
      }
      recordVisualUses(index, document, file, pages.get(pagePath))
    }
    cache.set(reportFolder, index)
    return index
  }
}

function modelGraphLookup(output) {
  const cache = new Map()
  return async (modelFolder) => {
    if (cache.has(modelFolder)) return cache.get(modelFolder)
    const models = []
    const prefix = `${modelFolder}/definition/tables/`
    for (const [file, hash] of output.files) {
      if (!file.startsWith(prefix) || !file.endsWith('.tmdl')) continue
      models.push(readMeasureTable(await verifiedText(output.result.outputDir, file, hash)))
    }
    const graph = buildMeasureGraph(models)
    cache.set(modelFolder, graph)
    return graph
  }
}

async function classifyFile(file, baselineDir, candidateDir, workflow, [oldLookup, newLookup], [readOld, readNew]) {
  const { key, code, before, after } = file
  const parts = key.split('/')
  const readPair = () => Promise.all([verifiedText(baselineDir, key, before), verifiedText(candidateDir, key, after)])
  if (parts.some(part => part.endsWith('.Report'))) {
    if (code === 'modified' && (key.endsWith('.json') || ['.platform', 'definition.pbir'].includes(parts.at(-1)))) {
      return { area: 'report', ...compareReportProperties(...await readPair()) }
    }
    return { area: 'report' }
  }
  const modelIndex = parts.findIndex(part => part.endsWith('.SemanticModel'))
  if (modelIndex !== -1) {
    if (parts.at(-2) === 'tables' && key.endsWith('.tmdl')) {
      const [oldText, newText] = await Promise.all([
        before && readOld(key), after && readNew(key),
      ])
      const oldTable = oldText && inlineTable(oldText)
      const newTable = newText && inlineTable(newText)
      const rowChanges = compareInlineRows(oldTable, newTable, code)
      if (code !== 'modified') return { area: 'model', rowChanges }
      if (oldTable && newTable && oldTable.definition === newTable.definition) {
        return { area: 'embedded-data', beforeRows: rowChanges.beforeRows, afterRows: rowChanges.afterRows, rowChanges }
      }
      const { table, changedMeasures, expressionChanges, ...details } = compareMeasures(oldText, newText)
      if (!changedMeasures?.length) return { area: 'model', rowChanges, ...details }
      const model = parts.slice(0, modelIndex + 1).join('/')
      const report = model.replace(/\.SemanticModel$/, '.Report')
      const [baseline, candidate] = await Promise.all([oldLookup.visuals(report), newLookup.visuals(report)])
      const shown = changedMeasures.slice(0, 30)
      const graphs = shown.some(name => expressionChanges.has(name))
        ? await Promise.all([oldLookup.graph(model), newLookup.graph(model)]) : undefined
      const affectedVisuals = shown.map(name => {
        const result = { table, name, baseline: measureUses(baseline, table, name), candidate: measureUses(candidate, table, name) }
        if (graphs && expressionChanges.has(name)) {
          result.indirect = {
            baseline: indirectMeasureUses(graphs[0], baseline, table, name),
            candidate: indirectMeasureUses(graphs[1], candidate, table, name),
          }
        }
        return result
      })
      return { area: 'model', rowChanges, ...details, affectedVisuals,
        ...(changedMeasures.length > affectedVisuals.length ? { affectedVisualsTruncated: true } : {}) }
    }
    return { area: 'model' }
  }
  if (key.endsWith('.pbip')) return { area: 'project' }
  if (workflow === 'retention') {
    if (key === 'cohorts.csv') return { area: 'source-data' }
    if (key === `reports/${RECEIPT_FILE}`) return { area: 'nested-receipt' }
  }
  return { area: 'other' }
}

function compareRetentionWindows(baseline, candidate) {
  if (baseline.workflow !== 'retention') return undefined
  const before = baseline.retentionWindow
  const after = candidate.retentionWindow
  const issues = []
  if (before && !after) {
    issues.push({ code: 'candidate-window-missing', message: 'The candidate receipt is missing the retention window' })
  } else if (before && after) {
    if (before.cohortFrom !== after.cohortFrom) {
      issues.push({ code: 'cohort-start-changed', message: 'The retention cohort start changed' })
    }
    if (after.observedBefore < before.observedBefore) {
      issues.push({ code: 'observation-cutoff-rewound', message: 'The retention observation cutoff moved backward' })
    }
  }
  const status = issues.length ? 'review-required' : before && after ? 'checked' : 'unavailable'
  return { status, baseline: before, candidate: after, issues }
}

async function compareDeliveries(args, textState) {
  try {
    const { baselineDir, candidateDir, expectDataOnly = false, maxRemovedRowPercent, rowKeys, maxRemovedKeyPercent,
      includeRowLocations = false } = args ?? {}
    const pinnedBaseline = normalizeReceiptSha256(args.baselineReceiptSha256, 'baselineReceiptSha256')
    const pinnedCandidate = normalizeReceiptSha256(args.candidateReceiptSha256, 'candidateReceiptSha256')
    if (typeof expectDataOnly !== 'boolean') throw new ForgeError('expectDataOnly must be a boolean')
    if (typeof includeRowLocations !== 'boolean') throw new ForgeError('includeRowLocations must be a boolean')
    requirePercent('maxRemovedRowPercent', maxRemovedRowPercent)
    requirePercent('maxRemovedKeyPercent', maxRemovedKeyPercent)
    const keys = normalizeRowKeys(rowKeys)
    if (maxRemovedKeyPercent !== undefined && !keys.size) throw new ForgeError('maxRemovedKeyPercent requires rowKeys')
    if (includeRowLocations && !keys.size) throw new ForgeError('includeRowLocations requires rowKeys')
    const outcomes = await Promise.allSettled([inspectOutput(baselineDir), inspectOutput(candidateDir)])
    const [baseline, candidate] = outcomes.map(outcome => outcome.status === 'fulfilled'
      ? outcome.value.result : { ok: false, error: outcome.reason.message })
    const evidence = { baselineReceiptSha256: baseline.receiptSha256, candidateReceiptSha256: candidate.receiptSha256 }
    const verification = { baseline, candidate, evidence,
      ...(pinnedBaseline === undefined ? {} : { baselinePin: receiptPin(pinnedBaseline, baseline.receiptSha256) }),
      ...(pinnedCandidate === undefined ? {} : { candidatePin: receiptPin(pinnedCandidate, candidate.receiptSha256) }),
    }
    if (!baseline.ok || !candidate.ok) {
      return { ok: false, error: 'Both deliveries must pass receipt verification', ...verification }
    }
    if (verification.baselinePin?.status === 'mismatch') {
      return { ok: false, error: 'The baseline receipt SHA-256 differs from the pinned value', ...verification }
    }
    if (verification.candidatePin?.status === 'mismatch') {
      return { ok: false, error: 'The candidate receipt SHA-256 differs from the pinned value', ...verification }
    }
    if (baseline.workflow !== candidate.workflow) {
      return { ok: false, error: 'Compare outputs from the same workflow', ...verification }
    }
    const [oldOutput, newOutput] = outcomes.map(outcome => outcome.value)
    // Both deliveries passed a fresh byte inventory before any text from an earlier link can be used.
    const previous = textState?.candidate
    const oldText = textState && (previous?.directory === baseline.outputDir ? previous : tableTextCache(oldOutput))
    const newText = textState && tableTextCache(newOutput)
    if (textState) textState.candidate = newText
    const tableReaders = [tableTextReader(oldOutput, oldText), tableTextReader(newOutput, newText)]
    const inputs = digestChanges(oldOutput.inputs, newOutput.inputs)
      .map(({ key, ...change }) => ({ ...change, id: key }))
    const files = []
    const lookups = [oldOutput, newOutput].map(output => ({
      visuals: visualUseLookup(output), graph: modelGraphLookup(output),
    }))
    for (const change of digestChanges(oldOutput.files, newOutput.files)) {
      const { key, ...detail } = change
      const classification = await classifyFile(change, baseline.outputDir, candidate.outputDir, baseline.workflow, lookups, tableReaders)
      files.push({ ...detail, path: key, ...classification })
    }
    const retentionWindow = compareRetentionWindows(baseline, candidate)
    const windowAdvanced = retentionWindow?.status === 'checked'
      && retentionWindow.candidate.observedBefore > retentionWindow.baseline.observedBefore
    const dataOnly = inputs.every(input => input.code === 'modified')
      && files.every(file => file.code === 'modified' && ['embedded-data', 'source-data', 'nested-receipt'].includes(file.area))
      && (windowAdvanced || inputs.length > 0 || files.some(file => file.area === 'embedded-data' || file.area === 'source-data'))
    let scope = 'review-required'
    if (!retentionWindow?.issues.length) {
      if (!windowAdvanced && inputs.length + files.length === 0) scope = 'identical'
      else if (dataOnly) scope = 'data-only'
    }
    const keyedTables = keys.size ? await compareKeyedTables(oldOutput, newOutput, keys, includeRowLocations, tableReaders) : undefined
    const keyPolicy = maxRemovedKeyPercent === undefined ? undefined : { maxRemovedKeyPercent, violations: [] }
    if (keyPolicy) {
      for (const entry of keyedTables) {
        const location = { table: entry.table, path: entry.candidatePath ?? entry.baselinePath }
        if (entry.status === 'unavailable') {
          keyPolicy.violations.push({ ...location, code: 'key-comparison-unavailable', reason: entry.reason })
        } else if (entry.removedPercent > maxRemovedKeyPercent) {
          keyPolicy.violations.push({ ...location, code: 'removed-key-limit', removedPercent: entry.removedPercent })
        }
      }
    }
    const rowPolicy = maxRemovedRowPercent === undefined ? undefined : { maxRemovedRowPercent, violations: [] }
    if (rowPolicy) {
      for (const { path, code, rowChanges } of files) {
        if (!rowChanges || code === 'added') continue
        if (rowChanges.status === 'unavailable') {
          rowPolicy.violations.push({ path, code: 'row-comparison-unavailable', reason: rowChanges.reason })
        } else if (rowChanges.removedPercent > maxRemovedRowPercent) {
          rowPolicy.violations.push({ path, code: 'removed-row-limit', removedPercent: rowChanges.removedPercent })
        }
      }
    }
    const numericIssues = (keyedTables ?? []).flatMap(entry => (entry.numericTotals ?? []).flatMap(total =>
      (total.issues ?? (total.issue ? [total.issue] : [])).map(code => ({
        table: entry.table, path: entry.candidatePath ?? entry.baselinePath, column: total.column, code,
      }))))
    let error
    if (expectDataOnly && retentionWindow?.issues.length) error = retentionWindow.issues[0].message
    else if (keyedTables?.some(entry => entry.status === 'unavailable')) error = 'At least one configured business key could not be compared'
    else if (keyPolicy?.violations.length) error = 'A configured table exceeded the key removal limit'
    else if (rowPolicy?.violations.length) error = 'An existing table exceeded the row removal limit or could not be compared'
    else if (numericIssues.length) error = 'At least one numeric check was unavailable or exceeded its limit'
    else if (expectDataOnly && scope === 'review-required') error = 'The comparison found changes that require review'
    const ok = error === undefined
    return { ok, scope, workflow: baseline.workflow, ...verification, inputs, files,
      ...(retentionWindow ? { retentionWindow } : {}),
      ...(keyedTables ? { keyedTables } : {}), ...(rowPolicy ? { rowPolicy } : {}),
      ...(keyPolicy ? { keyPolicy } : {}), ...(numericIssues.length ? { numericIssues } : {}), ...(ok ? {} : { error }) }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}

export async function compareOutput(args, textState) {
  if (!isObject(args)) return { ok: false, error: 'Provide a comparison request object' }
  const unknown = Object.keys(args).find(key => !Object.hasOwn(compareOutputTool.inputSchema.properties, key))
  if (unknown !== undefined) return { ok: false, error: `Unknown comparison option: ${unknown}` }
  const { includeReviewMarkdown = false, expectDataOnly } = args ?? {}
  if (typeof includeReviewMarkdown !== 'boolean') return { ok: false, error: 'includeReviewMarkdown must be a boolean' }
  const result = await compareDeliveries(args, textState)
  return includeReviewMarkdown ? { ...result, reviewMarkdown: renderReviewMarkdown(result, { expectDataOnly: expectDataOnly === true }) } : result
}

export const verifyOutputTool = {
  name: 'powerbi_verify_output',
  description: 'Check a PBIP Forge batch or event-retention output against its build receipt. Reports added, missing and modified files without writing or launching Power BI.',
  inputSchema: {
    type: 'object',
    properties: { outputDir: { type: 'string', description: 'Directory containing build-receipt.json and the generated project files.' } },
    required: ['outputDir'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
}

export const compareOutputTool = {
  name: 'powerbi_compare_output',
  description: 'Verify two PBIP Forge deliveries and compare rows, business keys, numeric totals, measure dependencies and report properties. Can enforce configured limits and include a Markdown review.',
  inputSchema: {
    type: 'object',
    properties: {
      baselineDir: { type: 'string', description: 'Earlier delivery directory containing build-receipt.json.' },
      candidateDir: { type: 'string', description: 'New delivery directory containing build-receipt.json.' },
      baselineReceiptSha256: { type: 'string', pattern: '^[a-fA-F0-9]{64}$',
        description: 'Expected SHA-256 of the previously accepted build receipt.' },
      candidateReceiptSha256: { type: 'string', pattern: '^[a-fA-F0-9]{64}$',
        description: 'Expected SHA-256 of the previously reviewed candidate receipt.' },
      expectDataOnly: { type: 'boolean', description: 'Fail if the comparison finds changes that require review.' },
      includeReviewMarkdown: { type: 'boolean', description: 'Include a portable, human-readable review as reviewMarkdown.' },
      includeRowLocations: { type: 'boolean', description: 'Include bounded TMDL file line samples in keyed results. Requires rowKeys. Markdown stays a summary.' },
      maxRemovedRowPercent: { type: 'number', minimum: 0, maximum: 100,
        description: 'Maximum percentage of baseline rows that may disappear from each changed existing table. Modified row values count as one removal and one addition. Fails if rows cannot be compared.' },
      rowKeys: { type: 'array', minItems: 1, description: 'Business key columns for named embedded tables. Names are exact.',
        items: { type: 'object', properties: { table: { type: 'string' },
          columns: { type: 'array', items: { type: 'string' }, minItems: 1, uniqueItems: true },
          numericTotals: { type: 'array', minItems: 1, items: { type: 'object', properties: {
            column: { type: 'string', description: 'Exact embedded numeric column name.' },
            maxAbsoluteDelta: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'string' }],
              description: 'Optional inclusive limit on absolute total change, as a nonnegative number or plain decimal string.' },
            maxClearedValues: { type: 'integer', minimum: 0,
              description: 'Maximum number of retained business keys whose observed value may become blank.' },
            maxAbsoluteRowDelta: { anyOf: [{ type: 'number', minimum: 0 }, { type: 'string' }],
              description: 'Inclusive absolute change limit for each retained key with a numeric value in both deliveries.' },
          }, required: ['column'], additionalProperties: false } } },
        required: ['table', 'columns'], additionalProperties: false } },
      maxRemovedKeyPercent: { type: 'number', minimum: 0, maximum: 100,
        description: 'Maximum percentage of missing baseline business keys per configured table. Requires rowKeys.' },
    },
    required: ['baselineDir', 'candidateDir'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
}
