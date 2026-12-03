#!/usr/bin/env node
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildProject, ForgeError } from '../src/forge.mjs'
import { buildBatch } from '../src/batch.mjs'
import { HELP } from '../src/help.mjs'
import { validateProject } from '../src/inspect.mjs'
import { openInPowerBi, validateTmdl } from '../src/desktop.mjs'
import { creationInput, templateCatalog } from '../src/templates.mjs'
import { buildRetention } from '../src/retention.mjs'
import { compareOutput, verifyOutput } from '../src/receipt.mjs'
import { renderReviewChainMarkdown, renderReviewMarkdown } from '../src/review-markdown.mjs'
import { runRefresh } from '../src/refresh.mjs'
import { verifyReview, verifyReviewChain } from '../src/review-record.mjs'
import { isObject } from '../src/util.mjs'
import { VERSION } from '../src/version.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.resolve(here, '..')
const serverPath = path.join(root, 'mcp', 'server.mjs')
const nodePath = process.execPath

function usage() {
  return `pbip-forge ${VERSION}

Create complete Power BI projects (.pbip) directly.

Usage:
  pbip-forge build <spec.json> [options]
  pbip-forge build --spec '<json>' [options]
  pbip-forge build --template <id> --sample --output <dir>
  pbip-forge templates [id] [--json]
  pbip-forge batch <manifest.json> --output <new-dir> [--require-tmdl] [--json]
  pbip-forge batch <manifest.json> --dry-run [--json]
  pbip-forge retention <events.csv> --cohort-from <Monday> --observed-before <date> --output <new-dir> [--require-tmdl] [--json]
  pbip-forge retention <events.csv> --cohort-from <Monday> --observed-before <date> --dry-run [--json]
              Add --column-map <json-file> to select fields in an event export.
  pbip-forge validate <project.pbip> [--require-tmdl] [--json]
  pbip-forge verify-output <generated-dir> [--json]
  pbip-forge refresh <job.json> [--json | --markdown]
  pbip-forge verify-review <review.json> <baseline-dir> <candidate-dir> [--expected-review-sha256 <hex>] [--json | --markdown]
  pbip-forge verify-review-chain <chain.json> [--expected-chain-sha256 <hex>] [--json | --markdown]
              [--previous-chain-sha256 <hex> --previous-link-count <n>]
  pbip-forge compare-output <baseline-dir> <candidate-dir> [--expect-data-only] [--json | --markdown]
              [--baseline-receipt-sha256 <hex>] [--candidate-receipt-sha256 <hex>]
              [--max-removed-row-percent <number>] [--row-keys <json-file>] [--max-removed-key-percent <number>] [--row-locations]
  pbip-forge open <project.pbip>
  pbip-forge config <client>
  pbip-forge install [--target <dir>]
  pbip-forge help [topic]
  pbip-forge mcp

Build options:
  -o, --output <dir>     Output directory, or a path ending in .pbip
  --overwrite            Replace an existing generated project
  --headless             Never launch Power BI Desktop (default for build)
  --open                 Explicitly open the result in Power BI Desktop
  --no-validate          Skip TMDL validation
  --json                 Print the full JSON result

Clients for "config":
  codex, claude, cursor, qoder, workbuddy, vscode, windsurf, dsh, generic
`
}

function parseArgs(argv) {
  const args = { _: [], flags: {} }
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i]
    if (!token.startsWith('-')) {
      args._.push(token)
      continue
    }
    const key = token.replace(/^-+/, '')
    if (key === 'overwrite' || key === 'open' || key === 'headless' || key === 'json' || key === 'help' || key === 'version'
      || key === 'dry-run' || key === 'require-tmdl' || key === 'sample' || key === 'expect-data-only' || key === 'markdown' || key === 'row-locations') {
      args.flags[key] = true
      continue
    }
    if (key === 'no-validate') {
      args.flags.validate = false
      continue
    }
    if (key === 'spec' || key === 'specPath' || key === 'output' || key === 'o' || key === 'target' || key === 'client' || key === 'template'
      || key === 'cohort-from' || key === 'observed-before' || key === 'max-removed-row-percent'
      || key === 'row-keys' || key === 'max-removed-key-percent' || key === 'column-map'
      || key === 'baseline-receipt-sha256' || key === 'candidate-receipt-sha256' || key === 'expected-review-sha256'
      || key === 'expected-chain-sha256' || key === 'previous-chain-sha256' || key === 'previous-link-count') {
      const value = argv[++i]
      if (value === undefined || value.startsWith('--')) throw new ForgeError(`Provide a value for ${token}`)
      args.flags[key === 'o' ? 'output' : key] = value
      continue
    }
    throw new ForgeError(`Unknown option: ${token}`)
  }
  return args
}

function jsonOrText(result, flags) {
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (result.ok) {
    console.log(`Created ${result.project}`)
    console.log(`  model:  ${result.modelDir}`)
    console.log(`  report: ${result.reportDir}`)
    console.log(`  tables=${result.summary.tables} columns=${result.summary.columns} measures=${result.summary.measures} pages=${result.summary.pages} visuals=${result.summary.visuals}`)
    if (result.validation?.tmdl) {
      const t = result.validation.tmdl
      console.log(`  TMDL validation: ${t.status}${t.status === 'passed' ? ` (${t.tables} tables, ${t.relationships} relationships)` : t.reason ? ` — ${t.reason}` : ''}`)
    }
    for (const warning of result.warnings ?? []) console.log(`  warning: ${warning}`)
    console.log('Next: open the .pbip manually in Power BI Desktop when you are ready; the build itself never opens a window.')
  } else {
    console.error(`Build failed${result.error ? `: ${result.error}` : ''}`)
    if (result.project) console.error(`  project: ${result.project}`)
    for (const warning of result.warnings ?? []) console.error(`  warning: ${warning}`)
  }
}

function printBatch(result, flags) {
  if (flags.json) {
    console.log(JSON.stringify(result, null, 2))
    return
  }
  if (result.dryRun || !result.ok) {
    const print = result.ok ? console.log : console.error
    print(result.ok ? 'Batch CSV preflight passed' : 'Batch CSV preflight failed')
    for (const variant of result.variants) {
      print(`  ${variant.id}: ${variant.rows} data rows, ${variant.issueCount} issues`)
      if (variant.columns) print(`    ${variant.columns.length} selected columns, ${variant.ignoredHeaders.length} ignored headers`)
      for (const issue of variant.issues) {
        const source = issue.sourceColumn && issue.sourceColumn !== issue.column ? ` (source ${JSON.stringify(issue.sourceColumn)})` : ''
        const location = issue.line ? `line ${issue.line}${issue.column ? `, ${issue.column}` : ''}${source}: ` : ''
        print(`    ${location}${issue.message}`)
      }
      const omitted = variant.issueCount - variant.issues.length
      if (omitted) print(`    ${omitted} additional issues`)
    }
    return
  }
  console.log(`Created ${result.variants.length} projects in ${result.outputDir}`)
  for (const variant of result.variants) {
    console.log(`  ${variant.id}: ${variant.project} (TMDL: ${variant.validation.tmdl.status})`)
    for (const warning of variant.warnings) console.log(`    warning: ${warning}`)
  }
}

function configFor(client) {
  const stdio = { command: nodePath, args: [serverPath] }
  const generic = { mcpServers: { powerbi: stdio } }
  switch (client) {
    case 'codex':
      return `[mcp_servers.powerbi]\ncommand = ${JSON.stringify(nodePath)}\nargs = [${JSON.stringify(serverPath)}]\nstartup_timeout_sec = 30\n`
    case 'vscode':
      return JSON.stringify({ servers: { powerbi: { type: 'stdio', ...stdio } } }, null, 2)
    case 'claude':
    case 'cursor':
    case 'qoder':
    case 'workbuddy':
    case 'generic':
      return JSON.stringify(generic, null, 2)
    case 'windsurf':
      return JSON.stringify(generic, null, 2)
    case 'dsh':
      return JSON.stringify({
        note: 'Install this package as a DSH bundle for native tools, or register the MCP server with the generic JSON below.',
        mcpServers: { powerbi: stdio },
      }, null, 2)
    default:
      throw new ForgeError(`Unknown client "${client}". Use codex, claude, cursor, qoder, workbuddy, vscode, windsurf, dsh, or generic.`)
  }
}

async function install(targetArg) {
  const target = path.resolve(targetArg ?? path.join(homedir(), '.pbip-forge'))
  await mkdir(target, { recursive: true })
  for (const entry of [
    'index.js', 'src', 'bin', 'mcp', 'locale', 'docs', 'platforms', 'skills',
    'examples', 'templates', 'tools', 'icon.svg', 'package.json', 'cordis.patch.yml', 'README.md',
    'AGENTS.md', 'CHANGELOG.md', 'LICENSE',
  ]) {
    await cp(path.join(root, entry), path.join(target, entry), { recursive: true, force: true })
  }
  const cmd = `@echo off\r\n"${nodePath}" "${path.join(target, 'bin', 'pbip-forge.mjs')}" %*\r\n`
  await writeFile(path.join(target, 'pbip-forge.cmd'), cmd, 'utf8')
  const shPath = path.join(target, 'pbip-forge.sh')
  const sh = `#!/bin/sh\nexec "${nodePath}" "${path.join(target, 'bin', 'pbip-forge.mjs')}" "$@"\n`
  await writeFile(shPath, sh, 'utf8')
  if (process.platform !== 'win32') {
    const { chmod } = await import('node:fs/promises')
    await chmod(shPath, 0o755)
    await chmod(path.join(target, 'bin', 'pbip-forge.mjs'), 0o755)
  }
  console.log(`Installed to ${target}`)
  console.log(`Launcher: ${path.join(target, 'pbip-forge.cmd')}`)
  console.log('')
  console.log('MCP server for this installation:')
  console.log(`  node "${path.join(target, 'mcp', 'server.mjs')}"`)
  console.log('')
  console.log('Run "pbip-forge config codex|claude|qoder|..." for client snippets.')
}

async function readReviewRecord(file) {
  const document = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  return document?.ok === true ? document.reviewRecord : document
}

async function verifyChainFile(file, { 'expected-chain-sha256': expectedChainSha256, 'previous-chain-sha256': previousChainSha256,
  'previous-link-count': count }) {
  const base = path.dirname(path.resolve(file))
  const resolve = name => path.resolve(base, name)
  const manifest = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
  if (!isObject(manifest) || Object.keys(manifest).some(key => !['deliveries', 'reviewPaths'].includes(key))) {
    throw new ForgeError('Chain manifest must be an object with deliveries and reviewPaths')
  }
  const { deliveries, reviewPaths } = manifest
  for (const [key, paths] of Object.entries({ deliveries, reviewPaths })) {
    if (!Array.isArray(paths) || paths.some(name => typeof name !== 'string' || !name.trim())) {
      throw new ForgeError(`Chain manifest ${key} must be an array of paths`)
    }
  }
  const reviewRecords = []
  for (const [index, name] of reviewPaths.entries()) {
    try {
      reviewRecords.push(await readReviewRecord(resolve(name)))
    } catch (error) {
      return { ok: false, failedLink: index + 1, error: `Could not read review record ${name}: ${error.message}` }
    }
  }
  const previousLinkCount = count === undefined ? undefined : Number(count)
  return verifyReviewChain({ deliveries: deliveries.map(resolve), reviewRecords, expectedChainSha256, previousChainSha256, previousLinkCount })
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const command = args._[0] ?? 'help'

  if (args.flags.version || command === 'version') {
    console.log(VERSION)
    return
  }
  if (command === 'help' || args.flags.help) {
    console.log(HELP)
    return
  }
  if (args.flags['dry-run'] && command !== 'batch' && command !== 'retention') {
    throw new ForgeError('--dry-run is supported by the batch command and retention')
  }
  if (args.flags['require-tmdl'] && !['batch', 'retention', 'validate'].includes(command)) {
    throw new ForgeError('--require-tmdl is supported by batch, retention and validate')
  }
  if (args.flags['require-tmdl'] && args.flags.validate === false) throw new ForgeError('--require-tmdl cannot be combined with --no-validate')
  if (args.flags['expect-data-only'] && command !== 'compare-output') throw new ForgeError('--expect-data-only is supported by compare-output')
  if (args.flags['column-map'] !== undefined && command !== 'retention') throw new ForgeError('--column-map is supported by retention')
  for (const flag of ['max-removed-row-percent', 'row-keys', 'max-removed-key-percent',
    'baseline-receipt-sha256', 'candidate-receipt-sha256', 'row-locations']) {
    if (args.flags[flag] !== undefined && command !== 'compare-output') throw new ForgeError(`--${flag} is supported by compare-output`)
  }
  if (args.flags['expected-review-sha256'] !== undefined && command !== 'verify-review') throw new ForgeError('--expected-review-sha256 is supported by verify-review')
  const chainFlags = ['expected-chain-sha256', 'previous-chain-sha256', 'previous-link-count']
  for (const flag of chainFlags) {
    if (args.flags[flag] !== undefined && command !== 'verify-review-chain') throw new ForgeError(`--${flag} is supported by verify-review-chain`)
  }
  if (args.flags.markdown && !['compare-output', 'refresh', 'verify-review', 'verify-review-chain'].includes(command)) {
    throw new ForgeError('--markdown is supported by compare-output, refresh, verify-review and verify-review-chain')
  }
  if (command === 'templates') {
    try {
      const templates = await templateCatalog(args._[1])
      if (args.flags.json) console.log(JSON.stringify(templates, null, 2))
      else for (const template of templates) {
        console.log(`${template.id} — ${template.name}`)
        console.log(`  ${template.description}`)
        if (args._[1]) {
          console.log(`  Pages: ${template.pages.join(', ')}`)
          console.log(`  CSV header: ${template.csvHeader}`)
          console.log(`  Fields: ${template.fields.map((field) => `${field.name} (${field.type})`).join(', ')}`)
          console.log(`  One row: ${template.input.rowGrain}`)
          console.log(`  Input notes: ${template.input.notes}`)
          console.log(`  Example CSV: ${template.input.csvExample}`)
          console.log(`  Example batch: ${template.input.batchExample}`)
        }
      }
    } catch (error) {
      jsonOrText({ ok: false, error: error.message }, args.flags)
      process.exitCode = 1
    }
    return
  }
  if (command === 'build') {
    if (args.flags.headless) process.env.PBIP_FORGE_HEADLESS = '1'
    const specPath = args._[1] ?? args.flags.specPath
    const spec = args.flags.spec
    if (!spec && !specPath && !args.flags.template) {
      console.error('Provide a spec file path or --spec JSON. Run "pbip-forge help".')
      process.exitCode = 2
      return
    }
    try {
      if (args.flags.template && !args.flags.output) throw new ForgeError('Provide --output for the template sample')
      const input = await creationInput({ spec, specPath, templateId: args.flags.template, sample: args.flags.sample })
      const result = await buildProject(
        input,
        {
          outputDir: args.flags.output,
          overwrite: args.flags.overwrite === true,
          open: args.flags.open === true && args.flags.headless !== true,
          validate: args.flags.validate !== false,
        },
      )
      jsonOrText(result, args.flags)
      if (!result.ok) process.exitCode = 1
    } catch (error) {
      const payload = { ok: false, error: error.message, details: error.details ?? [] }
      if (args.flags.json) console.log(JSON.stringify(payload, null, 2))
      else console.error(`ERROR: ${error.message}`)
      process.exitCode = 1
    }
    return
  }
  if (command === 'batch') {
    try {
      if (args.flags.open || args.flags.overwrite) throw new ForgeError('Batch uses a new output directory and runs without opening Power BI Desktop')
      const result = await buildBatch(args._[1], {
        outputDir: args.flags.output, validate: args.flags.validate, dryRun: args.flags['dry-run'],
        requireTmdl: args.flags['require-tmdl'],
      })
      printBatch(result, args.flags)
      if (!result.ok) process.exitCode = 1
    } catch (error) {
      jsonOrText({ ok: false, error: error.message, details: error.details ?? [] }, args.flags)
      process.exitCode = 1
    }
    return
  }
  if (command === 'retention') {
    try {
      if (args.flags.open || args.flags.overwrite || args.flags.validate === false) {
        throw new ForgeError('Retention uses a new output directory and does not accept --open, --overwrite or --no-validate')
      }
      let columnMap
      if (args.flags['column-map'] !== undefined) {
        try {
          columnMap = JSON.parse((await readFile(args.flags['column-map'], 'utf8')).replace(/^\uFEFF/, ''))
        } catch (error) {
          throw new ForgeError(`Could not read column map: ${error.message}`)
        }
      }
      const result = await buildRetention({
        eventsPath: args._[1], cohortFrom: args.flags['cohort-from'], observedBefore: args.flags['observed-before'],
        outputDir: args.flags.output, dryRun: args.flags['dry-run'], requireTmdl: args.flags['require-tmdl'], columnMap,
      })
      if (args.flags.json) console.log(JSON.stringify(result, null, 2))
      else {
        console.log(`${result.eventRows} events · ${result.cohortUsers} cohort users · ${result.cohortRows} aggregate rows`)
        if (result.columns) console.log(`  ${result.columns.length} selected columns, ${result.ignoredHeaders.length} ignored headers`)
        if (result.ignoredEvents) console.log(`  ignored on or after cutoff: ${result.ignoredEvents}`)
        if (result.project) console.log(`  project: ${result.project}\n  CSV: ${result.csv}\n  batch: ${result.manifest}`)
      }
    } catch (error) {
      jsonOrText({ ok: false, error: error.message, details: error.details ?? [] }, args.flags)
      process.exitCode = 1
    }
    return
  }
  if (command === 'validate') {
    const target = args._[1]
    if (!target) {
      jsonOrText({ ok: false, error: 'Provide a .pbip path' }, args.flags)
      process.exitCode = 2
      return
    }
    try {
      const result = await validateProject(target, { requireTmdl: args.flags['require-tmdl'] })
      if (args.flags.json) console.log(JSON.stringify(result, null, 2))
      else {
        console.log(result.ok ? `Valid: ${result.project}` : `Invalid: ${result.project}`)
        console.log(`  pages=${result.pages} visuals=${result.visuals}`)
        console.log(`  TMDL: ${result.validation.tmdl.status}${result.validation.tmdl.reason ? ` — ${result.validation.tmdl.reason}` : ''}`)
        const bindings = result.validation.bindings
        console.log(`  Field bindings: ${bindings.status} (${bindings.checked} checked)${bindings.reason ? ` — ${bindings.reason}` : ''}`)
        for (const error of result.errors) console.error(`  error: ${error}`)
        for (const warning of result.warnings) console.log(`  warning: ${warning}`)
      }
      if (!result.ok) process.exitCode = 1
    } catch (error) {
      jsonOrText({ ok: false, error: error.message }, args.flags)
      process.exitCode = 1
    }
    return
  }
  if (command === 'verify-output') {
    try {
      const result = await verifyOutput(args._[1])
      if (args.flags.json) console.log(JSON.stringify(result, null, 2))
      else if (result.ok) console.log(`Verified ${result.actualFiles} files in ${result.outputDir}\nReceipt SHA-256: ${result.receiptSha256}`)
      else for (const issue of result.issues) console.error(`${issue.code}: ${issue.path}`)
      if (!result.ok) process.exitCode = 1
    } catch (error) {
      jsonOrText({ ok: false, error: error.message }, args.flags)
      process.exitCode = 1
    }
    return
  }
  if (command === 'verify-review') {
    if (args.flags.markdown && args.flags.json) throw new ForgeError('Choose either --json or --markdown')
    if (args._.length !== 4) throw new ForgeError('verify-review requires a review JSON file and two delivery directories')
    const unsupported = Object.keys(args.flags).find(flag => !['json', 'markdown', 'expected-review-sha256'].includes(flag))
    if (unsupported) throw new ForgeError(`Unsupported verify-review option: --${unsupported === 'validate' ? 'no-validate' : unsupported}`)
    const result = await verifyReview({ reviewRecord: await readReviewRecord(args._[1]),
      baselineDir: args._[2], candidateDir: args._[3], expectedReviewSha256: args.flags['expected-review-sha256'], includeReviewMarkdown: args.flags.markdown })
    if (args.flags.markdown) process.stdout.write(result.reviewMarkdown ?? renderReviewMarkdown(result))
    else if (args.flags.json) console.log(JSON.stringify(result, null, 2))
    else if (result.ok) console.log(`Verified review and replayed its data checks (${result.scope})\nReview SHA-256 ${result.evidence.reviewSha256}`)
    else console.error(`Review verification failed: ${result.error}`)
    if (!result.ok) process.exitCode = 1
    return
  }
  if (command === 'verify-review-chain') {
    if (args.flags.markdown && args.flags.json) throw new ForgeError('Choose either --json or --markdown')
    if (args._.length !== 2) throw new ForgeError('verify-review-chain requires one chain JSON file')
    const unsupported = Object.keys(args.flags).find(flag => !['json', 'markdown', ...chainFlags].includes(flag))
    if (unsupported) throw new ForgeError(`Unsupported verify-review-chain option: --${unsupported === 'validate' ? 'no-validate' : unsupported}`)
    const result = await verifyChainFile(args._[1], args.flags).catch(error => {
      if (!args.flags.markdown) throw error
      return { ok: false, error: error.message }
    })
    if (args.flags.markdown) process.stdout.write(renderReviewChainMarkdown(result))
    else if (args.flags.json) console.log(JSON.stringify(result, null, 2))
    else if (result.ok) {
      const prior = result.previousLinkCount ? ` after ${result.previousLinkCount} previously accepted link(s)` : ''
      console.log(`Verified ${result.links.length} review link(s)${prior}\nChain SHA-256 ${result.chainSha256}`)
    }
    else console.error(`Chain verification failed${result.failedLink ? ` at link ${result.failedLink}` : ''}: ${result.error}`)
    if (!result.ok) process.exitCode = 1
    return
  }
  if (command === 'refresh') {
    if (args.flags.markdown && args.flags.json) throw new ForgeError('Choose either --json or --markdown')
    if (args._.length !== 2) throw new ForgeError('refresh requires one job JSON file')
    const unexpected = Object.keys(args.flags).find(flag => !['json', 'markdown'].includes(flag))
    if (unexpected) throw new ForgeError(`Unsupported refresh option: --${unexpected === 'validate' ? 'no-validate' : unexpected}`)
    const file = path.resolve(args._[1])
    let result
    try {
      const job = JSON.parse((await readFile(file, 'utf8')).replace(/^\uFEFF/, ''))
      result = await runRefresh(job, path.dirname(file))
    } catch (error) {
      result = { ok: false, phase: 'setup', error: `Could not read refresh job: ${error.message}` }
    }
    if (args.flags.markdown) process.stdout.write(result.review?.reviewMarkdown ?? renderReviewMarkdown(result))
    else if (args.flags.json) console.log(JSON.stringify(result, null, 2))
    else if (result.ok) {
      if (result.reviewOnly) {
        console.log(`Review passed (${result.review.scope})`)
        console.log(`Baseline receipt SHA-256 ${result.review.evidence.baselineReceiptSha256}`)
        console.log(`Candidate receipt SHA-256 ${result.review.evidence.candidateReceiptSha256}`)
        console.log(`Review SHA-256 ${result.review.evidence.reviewSha256}`)
      } else console.log(`Delivered ${result.variants?.length ?? 1} project(s) in ${result.outputDir} (${result.review.scope})`)
      for (const warning of result.warnings) console.log(`  warning: ${warning}`)
    }
    else console.error(`Refresh stopped during ${result.phase}: ${result.error}`)
    if (!result.ok) process.exitCode = 1
    return
  }
  if (command === 'compare-output') {
    if (args.flags.markdown && args.flags.json) throw new ForgeError('Choose either --json or --markdown')
    if (args.flags.markdown && args.flags['row-locations']) throw new ForgeError('--row-locations is available in text or JSON output')
    if (args._.length !== 3) throw new ForgeError('compare-output requires exactly two delivery directories')
    const supported = new Set(['json', 'markdown', 'expect-data-only', 'row-keys', 'max-removed-row-percent', 'max-removed-key-percent',
      'baseline-receipt-sha256', 'candidate-receipt-sha256', 'row-locations'])
    const unexpected = Object.keys(args.flags).find(flag => !supported.has(flag))
    if (unexpected) throw new ForgeError(`Unsupported compare-output option: ${unexpected === 'validate' ? '--no-validate' : `--${unexpected}`}`)
    let rowKeys
    if (args.flags['row-keys'] !== undefined) {
      try {
        rowKeys = JSON.parse((await readFile(args.flags['row-keys'], 'utf8')).replace(/^\uFEFF/, ''))
      } catch (error) {
        const result = { ok: false, error: `Could not read row keys: ${error.message}` }
        if (args.flags.markdown) process.stdout.write(renderReviewMarkdown(result))
        else jsonOrText(result, args.flags)
        process.exitCode = 1
        return
      }
    }
    const percent = value => value === undefined ? undefined : value.trim() ? Number(value) : NaN
    const result = await compareOutput({
      baselineDir: args._[1], candidateDir: args._[2], expectDataOnly: args.flags['expect-data-only'], rowKeys,
      baselineReceiptSha256: args.flags['baseline-receipt-sha256'],
      candidateReceiptSha256: args.flags['candidate-receipt-sha256'],
      maxRemovedRowPercent: percent(args.flags['max-removed-row-percent']),
      maxRemovedKeyPercent: percent(args.flags['max-removed-key-percent']),
      includeReviewMarkdown: args.flags.markdown,
      includeRowLocations: args.flags['row-locations'],
    })
    if (args.flags.markdown) process.stdout.write(result.reviewMarkdown)
    else if (args.flags.json) console.log(JSON.stringify(result, null, 2))
    else {
      if (result.scope) {
        console.log(`${result.scope}: ${result.inputs.length} input changes, ${result.files.length} file changes`)
        for (const input of result.inputs) console.log(`${input.code} input: ${input.id}`)
        for (const file of result.files) {
          const rows = file.area === 'embedded-data' ? ` (${file.beforeRows} → ${file.afterRows} rows)` : ''
          const label = file.visual?.title ? ` [${file.visual.title}]` : ''
          console.log(`${file.code} ${file.area}: ${file.path}${rows}${label}`)
          if (file.rowChanges?.status === 'compared') {
            const { retained, added, removed, removedPercent } = file.rowChanges
            console.log(`  Rows: ${retained} retained, ${added} added, ${removed} removed (${Number(removedPercent.toFixed(6))}%)`)
          }
          for (const detail of file.details?.slice(0, 5) ?? []) {
            const subject = detail.pointer ?? `${detail.table}[${detail.name}]${detail.property ? ` ${detail.property}` : ''}`
            console.log(`  ${detail.code} ${detail.kind}: ${subject}`)
          }
          for (const impact of file.affectedVisuals?.slice(0, 5) ?? []) {
            if (!impact.indirect || !(impact.indirect.baseline.measureCount || impact.indirect.candidate.measureCount)) continue
            const counts = `${impact.indirect.baseline.visualCount} → ${impact.indirect.candidate.visualCount}`
            console.log(`  ${impact.table}[${impact.name}]: ${counts} indirectly referenced visuals`)
          }
          if (file.details?.length > 5 || file.detailsTruncated || file.affectedVisuals?.length) {
            console.log('  See --json for additional details and visual references.')
          }
        }
        for (const entry of result.keyedTables ?? []) {
          const location = entry.candidatePath ?? entry.baselinePath ?? entry.table
          if (entry.status === 'unavailable') console.error(`Business key unavailable: ${location} (${entry.reason})`)
          else console.log(`Business key ${location}: ${entry.unchanged} unchanged, ${entry.updated} updated, ${entry.added} added, ${entry.removed} removed`)
          if (entry.locations?.line) {
            const first = entry.locations.firstLine ? `, first occurrence on line ${entry.locations.firstLine}` : ''
            console.error(`  ${entry.side} TMDL line ${entry.locations.line}${first}`)
          }
          if (entry.locations?.removedBaselineLines) console.log(`  Removed keys at baseline lines ${entry.locations.removedBaselineLines.join(', ')}`)
          for (const total of entry.numericTotals ?? []) {
            if (total.status === 'unavailable') continue
            const { baseline, candidate, delta } = total
            console.log(`  ${total.column}: ${baseline.sum ?? 'unavailable'} → ${candidate.sum ?? 'unavailable'} (Δ ${delta ?? 'unavailable'}, blanks ${baseline.blank} → ${candidate.blank}, ${total.clearedValues} cleared, ${total.filledValues} filled)`)
            if (total.rowDelta) {
              const { comparedRows, exceededRows, largestAbsoluteDelta } = total.rowDelta
              console.log(`    ${comparedRows} paired values, ${exceededRows} over ${total.maxAbsoluteRowDelta}, largest absolute change ${largestAbsoluteDelta ?? 'unavailable'}`)
            }
            for (const [kind, points] of Object.entries(total.locations ?? {})) {
              if (points.length) console.log(`    ${kind} TMDL lines (baseline → candidate) ${points.map(point => `${point.baselineLine} → ${point.candidateLine}`).join(', ')}`)
            }
          }
        }
      }
      if (result.error) console.error(result.error)
      if (result.retentionWindow) {
        const { status, baseline, candidate, issues } = result.retentionWindow
        console.log(`Retention window: ${status} (${baseline?.observedBefore ?? 'unknown'} → ${candidate?.observedBefore ?? 'unknown'})`)
        for (const issue of issues) console.error(`${issue.code}: ${issue.message}`)
      }
      for (const violation of result.rowPolicy?.violations ?? []) {
        console.error(`${violation.code}: ${violation.path}${violation.reason ? ` (${violation.reason})` : ''}`)
      }
      for (const violation of result.keyPolicy?.violations ?? []) {
        console.error(`${violation.code}: ${violation.path ?? violation.table}${violation.reason ? ` (${violation.reason})` : ''}`)
      }
      for (const issue of result.numericIssues ?? []) {
        console.error(`${issue.code}: ${issue.path} [${issue.column}]`)
      }
      for (const side of ['baseline', 'candidate']) {
        const delivery = result[side]
        if (delivery?.error) console.error(`${side}: ${delivery.error}`)
        for (const issue of delivery?.issues ?? []) console.error(`${side} ${issue.code}: ${issue.path}`)
      }
    }
    if (!result.ok) process.exitCode = 1
    return
  }
  if (command === 'open') {
    const target = args._[1]
    if (!target) {
      console.error('Provide a .pbip path')
      process.exitCode = 2
      return
    }
    const result = await openInPowerBi(target)
    console.log(JSON.stringify(result, null, 2))
    if (!result.opened) process.exitCode = 1
    return
  }
  if (command === 'config') {
    const client = args._[1] ?? args.flags.client ?? 'generic'
    try {
      console.log(configFor(client))
    } catch (error) {
      console.error(error.message)
      process.exitCode = 2
    }
    return
  }
  if (command === 'install') {
    await install(args.flags.target)
    return
  }
  if (command === 'mcp') {
    await import(path.join(root, 'mcp', 'server.mjs'))
    return
  }

  console.error(`Unknown command: ${command}\n`)
  console.log(usage())
  process.exitCode = 2
}

main().catch((error) => {
  jsonOrText({ ok: false, error: error.message, details: error.details ?? [] }, { json: process.argv.slice(2).includes('--json') })
  process.exitCode = 1
})
