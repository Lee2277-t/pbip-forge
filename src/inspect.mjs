import { readFile, readdir } from 'node:fs/promises'
import path from 'node:path'
import { ForgeError, isObject } from './util.mjs'
import { validateTmdl, tmdlValidationError } from './desktop.mjs'
import { formattingReferenceIssues, validateBindings, visualReferences } from './bindings.mjs'

async function readJson(file, label) {
  try {
    return JSON.parse(await readFile(file, 'utf8'))
  } catch (error) {
    throw new ForgeError(`Could not read ${label} at "${file}": ${error.message}`)
  }
}

export async function validateProject(pbipPath, { requireTmdl = false } = {}) {
  const projectFile = path.resolve(pbipPath)
  const project = await readJson(projectFile, 'PBIP file')
  const errors = []
  const warnings = []

  if (project.version !== '1.0') warnings.push(`Unexpected .pbip version "${project.version}"`)
  if (!Array.isArray(project.artifacts) || project.artifacts.length === 0) {
    throw new ForgeError('The .pbip file has no artifacts')
  }

  const reportArtifact = project.artifacts.find((artifact) => artifact?.report?.path)
  if (!reportArtifact) throw new ForgeError('The .pbip file has no report artifact')
  const reportDir = path.resolve(path.dirname(projectFile), reportArtifact.report.path)
  const pbir = await readJson(path.join(reportDir, 'definition.pbir'), 'definition.pbir')
  const modelRelative = pbir?.datasetReference?.byPath?.path
  if (!modelRelative) throw new ForgeError('definition.pbir has no datasetReference.byPath.path')
  const modelDir = path.resolve(reportDir, modelRelative)

  const reportDefinition = await readJson(path.join(reportDir, 'definition', 'report.json'), 'report.json')
  const pagesDir = path.join(reportDir, 'definition', 'pages')
  const indexFile = 'definition/pages/pages.json'
  const pagesDefinition = await readJson(path.join(pagesDir, 'pages.json'), 'pages.json')
  const pageNames = (await readdir(pagesDir, { withFileTypes: true })).filter(entry => entry.isDirectory())
    .map(entry => entry.name).sort()
  const knownPages = new Set(pageNames)
  const pbirIssues = []
  function issue(code, file, pointer, message, severity = 'error') {
    pbirIssues.push({ code, file, pointer, message, severity })
  }
  const customTheme = reportDefinition.themeCollection?.customTheme
  if (customTheme?.type === 'RegisteredResources') {
    const name = customTheme.name
    const packages = reportDefinition.resourcePackages
    const items = Array.isArray(packages) ? packages.find(item => item?.type === 'RegisteredResources')?.items : undefined
    const resource = Array.isArray(items) ? items.find(item => item?.type === 'CustomTheme' && item.name === name) : undefined
    if (typeof name !== 'string' || !/^[^/\\:]+\.json$/i.test(name) || resource?.path !== name) {
      issue('invalid-theme-resource', 'definition/report.json', '/themeCollection/customTheme/name',
        'Registered theme name, packaged file name and resource path must agree')
    } else {
      const file = `StaticResources/RegisteredResources/${name}`
      try {
        const theme = await readJson(path.join(reportDir, file), 'custom theme')
        if (theme.name !== name) issue('theme-name-mismatch', file, '/name', 'Theme name differs from the registered resource')
      } catch (error) {
        issue('unreadable-theme', file, '', error.message)
      }
    }
  }
  if (pageNames.length === 0) issue('no-pages', indexFile, '', 'The report has no page directories')
  if (pagesDefinition.pageOrder !== undefined && !Array.isArray(pagesDefinition.pageOrder)) {
    issue('invalid-page-order', indexFile, '/pageOrder', 'pageOrder must be an array')
  }
  const ordered = new Set()
  for (const [index, name] of (Array.isArray(pagesDefinition.pageOrder) ? pagesDefinition.pageOrder : []).entries()) {
    const pointer = `/pageOrder/${index}`
    if (typeof name !== 'string' || !name) issue('invalid-page-name', indexFile, pointer, 'Expected a page name')
    else if (ordered.has(name)) issue('duplicate-page', indexFile, pointer, 'Page appears more than once in pageOrder')
    else if (!knownPages.has(name)) issue('missing-ordered-page', indexFile, pointer, 'Page has no definition and will be ignored', 'warning')
    ordered.add(name)
  }
  if (pagesDefinition.activePageName !== undefined) {
    const name = pagesDefinition.activePageName
    if (typeof name !== 'string') issue('invalid-active-page', indexFile, '/activePageName', 'Expected a page name')
    else if (!knownPages.has(name)) issue('missing-active-page', indexFile, '/activePageName', 'The active page has no definition', 'warning')
  }

  let visualCount = 0
  const references = []
  for (const pageName of pageNames) {
    const pageDir = path.join(pagesDir, pageName)
    const pageFile = `definition/pages/${pageName}/page.json`
    try {
      const page = await readJson(path.join(pageDir, 'page.json'), `page ${pageName}`)
      if (page.name !== pageName) issue('page-name-mismatch', pageFile, '/name', 'Page name differs from its directory name')
      if (!page.displayName) warnings.push(`Page ${pageName} has no displayName`)
      const visualsDir = path.join(pageDir, 'visuals')
      let entries = []
      try {
        entries = await readdir(visualsDir, { withFileTypes: true })
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
        continue
      }
      for (const entry of entries) {
        if (!entry.isDirectory() || entry.name.startsWith('_')) continue
        const visualFile = path.join(visualsDir, entry.name, 'visual.json')
        const visual = await readJson(visualFile, `visual ${entry.name}`)
        visualCount++
        const label = path.relative(reportDir, visualFile).split(path.sep).join('/')
        if (visual.name !== entry.name) issue('visual-name-mismatch', label, '/name', 'Visual name differs from its directory name')
        if (!visual.visualGroup && !visual.visual?.visualType) issue('missing-visual-type', label, '/visual/visualType', 'Visual has no visualType')
        for (const key of ['x', 'y', 'width', 'height']) {
          if (!Number.isFinite(visual.position?.[key])) {
            issue('invalid-visual-position', label, `/position/${key}`, 'Expected a finite number')
          }
        }
        for (const ref of formattingReferenceIssues(visual.visual, label)) {
          issue(ref.code, ref.file, ref.pointer, ref.message)
        }
        for (const reference of visualReferences(visual, label)) references.push(reference)
      }
    } catch (error) {
      issue('unreadable-page-content', pageFile, '', error.message)
    }
  }

  for (const item of pbirIssues) {
    const messages = item.severity === 'warning' ? warnings : errors
    messages.push(`${item.file}${item.pointer}: ${item.message}`)
  }

  const { fields, ...tmdl } = await validateTmdl(path.join(modelDir, 'definition'), { includeFields: true })
  const tmdlError = tmdlValidationError(tmdl, requireTmdl)
  if (tmdlError) errors.push(tmdlError)
  const bindings = validateBindings(references, fields)
  for (const issue of bindings.issues ?? []) errors.push(`${issue.file}${issue.pointer}: ${issue.message}`)
  if (bindings.unverified?.length) {
    warnings.push(`${bindings.unverified.length} visual field expression(s) are unverified. See validation.bindings.unverified.`)
  }

  return {
    ok: errors.length === 0,
    project: projectFile,
    reportDir,
    modelDir,
    reportSchema: reportDefinition.$schema,
    pages: pageNames.length,
    visuals: visualCount,
    validation: { tmdl, bindings, pbir: { status: pbirIssues.some(item => item.severity === 'error') ? 'failed' : 'passed', issues: pbirIssues } },
    errors,
    warnings,
  }
}

export const validateTool = {
  name: 'powerbi_validate',
  description: 'Validate PBIP report files, the TMDL model and field bindings. Set requireTmdl: true to fail if the serializer cannot check the model.',
  inputSchema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path to the .pbip file.' },
      requireTmdl: { type: 'boolean', description: 'Require a successful TMDL parse. Defaults to false.' },
    },
    required: ['path'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
}

export async function runValidateTool(args) {
  try {
    if (!isObject(args)) throw new ForgeError('Provide a validation request object')
    const unknown = Object.keys(args).find(key => !Object.hasOwn(validateTool.inputSchema.properties, key))
    if (unknown !== undefined) throw new ForgeError(`Unknown validation option: ${unknown}`)
    const { path: target, requireTmdl = false } = args
    if (typeof target !== 'string' || !target.trim()) throw new ForgeError('Provide a .pbip path')
    if (typeof requireTmdl !== 'boolean') throw new ForgeError('requireTmdl must be a boolean')
    return await validateProject(target, { requireTmdl })
  } catch (error) {
    return { ok: false, error: error.message }
  }
}
