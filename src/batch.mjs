import { createHash } from 'node:crypto'
import { lstat, mkdir, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { csvCellIssue, INLINE_ROW_LIMIT, normalizeDataType, parseCsv } from './data.mjs'
import { buildProject, loadSpec, renderImportTable } from './forge.mjs'
import { copyWithImport, loadExistingProject } from './existing-project.mjs'
import { validateProject } from './inspect.mjs'
import { mapCsvColumns } from './csv-column-map.mjs'
import { loadTemplate, templateRowIssue } from './templates.mjs'
import { RECEIPT_FILE, writeBuildReceipt } from './receipt.mjs'
import { ForgeError, isObject } from './util.mjs'

function requireId(value, label) {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(value)
    || /^(con|aux|nul|prn|com[0-9]|lpt[0-9])$/.test(value)) {
    throw new ForgeError(`${label} must be a portable lowercase ID such as "north-2024"`)
  }
  return value
}

function requirePath(value, label, base) {
  if (typeof value !== 'string' || !value.trim()) throw new ForgeError(`Provide ${label}`)
  return path.resolve(base, value)
}

function isAbsolutePath(value) {
  return typeof value === 'string' && path.isAbsolute(value)
    && (process.platform !== 'win32' || path.parse(value).root.length > 1)
}

export async function requireNewDirectory(outputDir, label = 'Batch output') {
  try {
    await lstat(outputDir)
  } catch (error) {
    if (error.code === 'ENOENT') return
    throw error
  }
  throw new ForgeError(`${label} already exists: ${outputDir}. Choose a new directory.`)
}

function resolveTemplateSources(table, directory) {
  const resolve = (file) => typeof file === 'string' && file.trim() ? path.resolve(directory, file) : file
  const { csv, excel } = table
  return { ...table, csv: resolve(csv), excel: isObject(excel) ? { ...excel, path: resolve(excel.path) } : resolve(excel) }
}

function csvColumns(table) {
  const columns = table.columns
  if (!Array.isArray(columns) || columns.length === 0 || columns.some((column) => !isObject(column)
    || typeof column.name !== 'string' || !column.name.trim() || !normalizeDataType(column.type ?? column.dataType)
    || column.expression)) {
    throw new ForgeError(`Batch table "${table.name}" needs named, explicitly typed CSV columns without calculated columns`)
  }
  const names = columns.map((column) => String(column.sourceName ?? column.name).trim())
  if (names.includes('') || new Set(names.map((name) => name.toLowerCase())).size !== names.length) {
    throw new ForgeError(`Batch table "${table.name}" needs distinct CSV header names`)
  }
  return columns.map((column, i) => ({ ...column, header: names[i], type: normalizeDataType(column.type ?? column.dataType) }))
}

async function readBatchCsv(file, expectedDigest) {
  const bytes = await readFile(file)
  const digest = createHash('sha256').update(bytes).digest('hex')
  if (expectedDigest && digest !== expectedDigest) throw new ForgeError('CSV changed after preflight. Run the batch again.')
  return { ...parseCsv(bytes), digest }
}

async function inspectCsv(variant, columns, templateId) {
  const report = { id: variant.id, csv: variant.csv, ok: false, rows: 0, issueCount: 0, issues: [] }
  const add = (issue) => {
    report.issueCount++
    if (report.issues.length < 25) report.issues.push(issue)
  }
  let parsed
  try {
    parsed = await readBatchCsv(variant.csv)
  } catch (error) {
    const issues = error.details?.length ? error.details : [{ code: 'csv-unreadable', message: `Could not read CSV (${error.code ?? 'read error'})` }]
    for (const issue of issues) add(issue)
    return { report }
  }
  const { rows: [header, ...rows], lineNumbers, digest } = parsed
  report.rows = rows.length
  if (header) report.headers = header
  if (!header || rows.length === 0) {
    add({ code: 'csv-empty', message: 'CSV needs a header and at least one data row' })
    return { report }
  }
  const hasMap = variant.columnMap !== undefined
  let positions
  if (hasMap) {
    const mapped = mapCsvColumns(variant.columnMap, columns.map(column => column.header), header, lineNumbers[0])
    positions = mapped.positions
    if (mapped.columns) Object.assign(report, { columns: mapped.columns, ignoredHeaders: mapped.ignoredHeaders })
    for (const issue of mapped.issues) add(issue)
  } else {
    const index = new Map(header.map((name, i) => [name.trim().toLowerCase(), i]))
    positions = columns.map(column => index.get(column.header.toLowerCase()))
    const missing = columns.filter((_, i) => positions[i] === undefined).map(column => column.header)
    if (missing.length) {
      add({ code: 'csv-missing-columns', line: lineNumbers[0], message: `CSV is missing column(s): ${missing.join(', ')}` })
    }
    if (header.length !== columns.length || index.size !== header.length) {
      add({ code: 'csv-header', line: lineNumbers[0], message: `CSV headers must contain each of ${columns.map(column => column.header).join(', ')} exactly once` })
    }
  }
  if (rows.length > INLINE_ROW_LIMIT) {
    add({ code: 'csv-row-limit', message: `CSV has ${rows.length} data rows; the inline limit is ${INLINE_ROW_LIMIT}` })
  }
  if (report.issueCount) return { report }

  const seen = new Set()
  for (const [i, row] of rows.entries()) {
    const line = lineNumbers[i + 1]
    if (row.length !== header.length) {
      add({ code: 'csv-row-width', line, message: `CSV row has ${row.length} fields; expected ${header.length}` })
      continue
    }
    const previousIssues = report.issueCount
    for (const [j, column] of columns.entries()) {
      const message = csvCellIssue(row[positions[j]], column)
      if (message) add({ code: 'csv-cell-type', line, column: column.header,
        ...(hasMap ? { sourceColumn: header[positions[j]] } : {}), message })
    }
    if (report.issueCount === previousIssues) {
      const issue = templateRowIssue(templateId, row, columns, positions, seen)
      if (issue) {
        const position = hasMap ? positions[columns.findIndex(column => column.header === issue.column)] : undefined
        add({ code: 'csv-template-row', line, ...issue, ...(position === undefined ? {} : { sourceColumn: header[position] }) })
      }
    }
  }
  report.ok = report.issueCount === 0
  return { report, digest, positions }
}

export async function buildBatch(manifestInput, { outputDir, validate, dryRun = false, requireTmdl = false } = {}) {
  if (requireTmdl && (dryRun || validate === false)) {
    throw new ForgeError('--require-tmdl requires generation with engine validation enabled')
  }
  const output = dryRun && outputDir === undefined ? undefined : requirePath(outputDir, '--output with a new directory', process.cwd())
  const inline = isObject(manifestInput)
  const { spec: manifest, specPath: manifestPath } = await loadSpec(inline ? { spec: manifestInput } : { specPath: manifestInput })
  if (inline && manifest.templateId === undefined) throw new ForgeError('An inline manifest requires a built-in templateId')
  const folder = inline ? process.cwd() : path.dirname(manifestPath)
  const id = requireId(manifest.id, 'Batch id')
  if (!Array.isArray(manifest.variants) || manifest.variants.length === 0) throw new ForgeError('Provide at least one variant')
  const variants = manifest.variants.map((variant) => {
    if (!isObject(variant)) throw new ForgeError('Each variant needs an id and a csv path')
    const variantId = requireId(variant.id, 'Variant id')
    if (inline && !isAbsolutePath(variant.csv)) {
      throw new ForgeError(`Provide an absolute CSV path for "${variantId}" in an inline manifest`)
    }
    return { id: variantId, csv: requirePath(variant.csv, `a CSV path for "${variantId}"`, folder), columnMap: variant.columnMap }
  })
  if (new Set(variants.map((variant) => variant.id)).size !== variants.length) throw new ForgeError('Variant IDs must be unique')

  if (manifest.templateId !== undefined && manifest.template !== undefined) {
    throw new ForgeError('Use either templateId or a template spec path')
  }
  const preset = manifest.templateId === undefined ? undefined : await loadTemplate(manifest.templateId)
  const { spec, specPath } = preset ?? await loadSpec({ specPath: requirePath(manifest.template, 'a template spec path', folder) })
  const tableName = manifest.table ?? preset?.table
  const templateTables = spec.model?.tables
  if (!Array.isArray(templateTables) || !templateTables.every(isObject)) {
    throw new ForgeError('Batch template must declare its tables in model.tables')
  }
  if (typeof tableName !== 'string' || !tableName.trim()) throw new ForgeError('Provide a batch table name')
  if (preset && tableName !== preset.table) throw new ForgeError(`Template "${preset.id}" accepts CSV input for table "${preset.table}"`)
  const tableIndex = templateTables.findIndex((table) => table.name === tableName)
  if (tableIndex < 0) throw new ForgeError(`Batch table "${tableName}" was not found in template model.tables`)
  const templateDir = path.dirname(specPath)
  const tables = templateTables.map((table) => resolveTemplateSources(table, templateDir))
  const table = tables[tableIndex]
  if (String(table.mode ?? 'import').toLowerCase() !== 'import') throw new ForgeError('Batch table must use import mode')
  const columns = csvColumns(table)
  if (inline && manifest.projectPath !== undefined && !isAbsolutePath(manifest.projectPath)) {
    throw new ForgeError('Provide an absolute projectPath in an inline manifest')
  }
  const existing = manifest.projectPath === undefined ? undefined
    : await loadExistingProject(requirePath(manifest.projectPath, 'an existing PBIP path', folder), tableName)

  const checks = []
  for (const variant of variants) checks.push(await inspectCsv(variant, columns, preset?.id))
  const reports = checks.map(({ report }) => report)
  const failures = reports.filter((report) => !report.ok)
  if (failures.length) {
    const error = failures.map((report) => `Variant "${report.id}": ${report.issues[0].message}`).join('\n')
    return { ok: false, id, dryRun, variants: reports, error }
  }
  if (output) await requireNewDirectory(output)
  if (dryRun) return { ok: true, id, dryRun, variants: reports }

  const parent = path.dirname(output)
  await mkdir(parent, { recursive: true })
  const stagingDir = await mkdtemp(path.join(parent, '.pbip-batch-'))
  let published = false
  try {
    const results = []
    for (const { report, digest, positions } of checks) {
      const variant = report
      try {
        const { rows: [, ...data] } = await readBatchCsv(variant.csv, digest)
        const rows = data.map((row) => positions.map((position, j) => {
          const value = row[position]
          return columns[j].type === 'string' || value.trim() ? value : null
        }))
        const variantTable = { ...table, csv: undefined, excel: undefined, expression: undefined, header: false, rows }
        const variantTables = [...tables]
        variantTables[tableIndex] = variantTable
        const variantSpec = { ...spec, overwrite: false, model: { ...spec.model, tables: variantTables } }
        const outputDir = path.join(stagingDir, variant.id)
        const result = existing ? {
          ok: true, project: await copyWithImport(existing, outputDir, await renderImportTable(variantTable)), warnings: [],
        } : await buildProject({ spec: variantSpec, specPath }, {
          outputDir, identity: [id, variant.id], validate: requireTmdl ? false : validate,
        })
        if (!result.ok) throw new ForgeError(result.validation.tmdl.error ?? 'Project validation failed')
        const inspected = requireTmdl || (existing && validate !== false)
          ? await validateProject(result.project, { requireTmdl }) : undefined
        if (inspected && !inspected.ok) throw new ForgeError(inspected.errors[0], inspected.errors)
        if (requireTmdl && inspected.validation.bindings.status !== 'passed') {
          throw new ForgeError('Written report field bindings could not be verified', inspected.validation.bindings.unverified)
        }
        results.push({
          id: variant.id, project: path.join(output, variant.id, path.basename(result.project)),
          rows: variant.rows,
          ...(variant.columns ? { columns: variant.columns, ignoredHeaders: variant.ignoredHeaders } : {}),
          summary: result.summary, validation: inspected?.validation ?? result.validation,
          warnings: [...result.warnings, ...(inspected?.warnings ?? [])],
        })
      } catch (error) {
        throw new ForgeError(`Variant "${variant.id}": ${error.message}`, error.details)
      }
    }
    await writeBuildReceipt(stagingDir, 'batch', checks.map(({ report, digest }) => ({ id: report.id, sha256: digest })))
    await requireNewDirectory(output)
    await rename(stagingDir, output)
    published = true
    return { ok: true, id, outputDir: output, receipt: path.join(output, RECEIPT_FILE), variants: results }
  } finally {
    if (!published) await rm(stagingDir, { recursive: true, force: true })
  }
}

export const batchTool = {
  name: 'powerbi_batch',
  description: 'Build separate Power BI projects from one template and several CSV files. Run with dryRun: true to inspect headers and data issues. Use columnMap to map template fields to CSV headers and select only those fields. Discover template fields with powerbi_templates.',
  inputSchema: {
    type: 'object',
    properties: {
      manifestPath: { type: 'string', description: 'Absolute path to a JSON batch manifest. Provide either manifestPath or manifest.' },
      manifest: {
        type: 'object',
        description: 'Inline batch manifest for a built-in template.',
        properties: {
          id: { type: 'string', description: 'Portable lowercase batch ID.' },
          templateId: { type: 'string', description: 'Built-in template ID.' },
          projectPath: { type: 'string', description: 'Absolute path to a PBIP to copy before replacing its matching import partition.' },
          variants: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              properties: {
                id: { type: 'string', description: 'Unique portable lowercase variant ID.' },
                csv: { type: 'string', description: 'Absolute path to the variant CSV file.' },
                columnMap: { type: 'object', additionalProperties: { type: 'string' },
                  description: 'Optional template-field to CSV-header map. Unmapped fields use their default headers. Extra CSV columns are ignored when supplied.' },
              },
              required: ['id', 'csv'],
              additionalProperties: false,
            },
          },
        },
        required: ['id', 'templateId', 'variants'],
        additionalProperties: false,
      },
      dryRun: { type: 'boolean', description: 'Check the manifest and CSV files without writing files.' },
      outputDir: { type: 'string', description: 'Absolute path to a new output directory. Required for generation.' },
      requireTmdl: { type: 'boolean', description: 'Require TMDL and written field-binding checks during generation.' },
    },
    additionalProperties: false,
  },
}

export async function runBatchTool(args) {
  try {
    if (!isObject(args)) throw new ForgeError('Provide a batch request object')
    const unknown = Object.keys(args).find(key => !Object.hasOwn(batchTool.inputSchema.properties, key))
    if (unknown !== undefined) throw new ForgeError(`Unknown batch option: ${unknown}`)
    const { manifestPath, manifest, outputDir, dryRun = false, requireTmdl = false } = args
    if ((manifestPath === undefined) === (manifest === undefined)) {
      throw new ForgeError('Provide exactly one of manifestPath or manifest')
    }
    if (manifestPath !== undefined && !isAbsolutePath(manifestPath)) {
      throw new ForgeError('Provide an absolute manifestPath')
    }
    if (manifest !== undefined && !isObject(manifest)) throw new ForgeError('Provide a manifest object')
    if (typeof dryRun !== 'boolean' || typeof requireTmdl !== 'boolean') {
      throw new ForgeError('dryRun and requireTmdl must be booleans')
    }
    if ((!dryRun || outputDir !== undefined) && !isAbsolutePath(outputDir)) {
      throw new ForgeError('Provide an absolute outputDir for a new directory')
    }
    return await buildBatch(manifestPath ?? manifest, { outputDir, dryRun, requireTmdl })
  } catch (error) {
    return { ok: false, error: error.message, details: error.details ?? [] }
  }
}
