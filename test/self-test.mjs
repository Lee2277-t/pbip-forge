/**
 * Self-test for PBIP Forge. No framework, no network, no Power BI window.
 *
 *   node test/self-test.mjs
 *
 * Builds projects in a temp folder, validates them the way the tools do, and
 * removes everything afterwards. When Power BI Desktop is installed the TMDL
 * parser runs too; elsewhere that check reports "skipped" and the test still
 * passes.
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { promises as fs } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { buildProject } from '../src/forge.mjs'
import { validateProject } from '../src/inspect.mjs'
import { apply } from '../index.js'
import { buildMeasureGraph, indirectMeasureUses } from '../src/dax-dependencies.mjs'
import { measureKey, readMeasureTable } from '../src/review.mjs'
import { renderReviewMarkdown } from '../src/review-markdown.mjs'
import { dateToIso, inferColumnType, loadTableData, parseDateValue } from '../src/data.mjs'

const results = []
const cli = fileURLToPath(new URL('../bin/pbip-forge.mjs', import.meta.url))
const exec = promisify(execFile)

async function check(name, fn) {
  try {
    await fn()
    results.push({ name, ok: true })
  } catch (error) {
    results.push({ name, ok: false, error: error?.message ?? String(error) })
  }
}

const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'pbip-forge-test-'))

async function treeBytes(root) {
  const files = {}
  async function walk(directory) {
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name)
      if (entry.isDirectory()) await walk(file)
      else if (entry.isFile()) files[path.relative(root, file)] = await fs.readFile(file)
    }
  }
  await walk(root)
  return files
}

const spec = {
  name: 'Self Test',
  model: {
    tables: [
      {
        name: 'Product',
        columns: [
          { name: 'ProductKey', type: 'int64', summarizeBy: 'none', hidden: true },
          { name: 'Product', type: 'string' },
          { name: 'Category', type: 'string' },
        ],
        rows: [
          [1, 'Trail Bike', 'Bikes'],
          [2, 'Road Bike', 'Bikes'],
          [3, 'Helmet', 'Accessories'],
        ],
      },
      {
        name: 'Sales',
        columns: [
          { name: 'Date', type: 'date' },
          { name: 'ProductKey', type: 'int64', summarizeBy: 'none' },
          { name: 'Region', type: 'string' },
          { name: 'Amount', type: 'double', format: '$ #,##0' },
        ],
        rows: [
          ['2024-01-05', 1, 'North', 2400],
          ['2024-02-02', 2, 'South', 1800],
          ['2024-03-08', 3, 'West', 320],
        ],
        measures: [
          { name: 'Total Sales', expression: "SUM('Sales'[Amount])", format: '$ #,##0', folder: 'KPIs' },
          { name: 'Average Sale', expression: 'DIVIDE([Total Sales], COUNTROWS(\'Sales\'))', format: '$ #,##0.00' },
        ],
      },
    ],
    relationships: [{ from: 'Sales[ProductKey]', to: 'Product[ProductKey]', cardinality: 'manyToOne' }],
    roles: [{ name: 'Region North', tables: { Sales: '[Region] = "North"' } }],
  },
  pages: [
    {
      title: 'Overview',
      visuals: [
        { type: 'card', values: ['Sales[Total Sales]'], title: 'Revenue' },
        { type: 'bar', category: 'Product[Category]', values: ['Sales[Total Sales]'], title: 'By category', sort: { field: 'Product[Category]' } },
      ],
    },
    {
      title: 'Detail',
      visuals: [{ type: 'table', values: ['Sales[Date]', 'Product[Product]', 'Sales[Amount]'], title: 'Rows' }],
    },
  ],
}

let built

try {
  await check('does not silently parse date prefixes as complete dates', async () => {
    assert.equal(parseDateValue('2026-01-07 note'), undefined)
    assert.equal(parseDateValue('2026-01-07T09:30oops'), undefined)
    assert.equal(parseDateValue('2026-01-07T09:30:12Z'), undefined)
    assert.equal(inferColumnType(['2026-01-07 note', '2026-01-08 other']), 'string')
    assert.equal(dateToIso(parseDateValue('2026-01-07')), '2026-01-07')
    assert.equal(dateToIso(parseDateValue('2026-01-07T09:30:12.123456')), '2026-01-07T09:30:12')
    const warnings = []
    const inferred = await loadTableData({ name: 'Notes', columns: [{ name: 'Note' }],
      rows: [['2026-01-07 note'], ['2026-01-08 other']] }, warnings)
    assert.equal(inferred.columns[0].type, 'string')
    assert.deepEqual(inferred.columns[0]._values, ['2026-01-07 note', '2026-01-08 other'])
    const typed = await loadTableData({ name: 'Dates', columns: [{ name: 'Date', type: 'date' }],
      rows: [['2026-01-07 note'], ['2026-01-08']] }, warnings)
    assert.deepEqual(typed.columns[0]._values, [null, '2026-01-08'])
    assert.ok(warnings.some(warning => warning.includes('replaced with null')))
  })

  await check('builds a complete project', async () => {
    built = await buildProject({ spec }, { outputDir: workDir })
    assert.equal(built.ok, true)
    assert.equal(built.summary.tables, 2)
    assert.equal(built.summary.measures, 2)
    assert.equal(built.summary.relationships, 1)
    assert.equal(built.summary.pages, 2)
    // 3 declared visuals + one title textbox per page
    assert.equal(built.summary.visuals, 5)
    assert.notEqual(built.validation.tmdl.status, 'failed', built.validation.tmdl.error)
  })

  await check('writes the PBIP / TMDL / PBIR file tree', async () => {
    const pbip = JSON.parse(await fs.readFile(built.project, 'utf8'))
    assert.equal(pbip.version, '1.0')
    assert.ok(pbip.artifacts[0].report.path.endsWith('.Report'))
    for (const file of [
      'definition.pbir',
      path.join('definition', 'report.json'),
      path.join('definition', 'pages', 'pages.json'),
    ]) {
      await fs.access(path.join(built.reportDir, file))
    }
    for (const file of ['definition.pbism', path.join('definition', 'database.tmdl'), path.join('definition', 'model.tmdl')]) {
      await fs.access(path.join(built.modelDir, file))
    }
    const tmdl = await fs.readFile(path.join(built.modelDir, 'definition', 'tables', 'Sales.tmdl'), 'utf8')
    assert.ok(tmdl.includes('measure'), 'measures are missing from the TMDL table')
    const roles = await fs.readFile(path.join(built.modelDir, 'definition', 'roles', 'Region North.tmdl'), 'utf8').catch(() => '')
    assert.ok(roles.includes('Region North'), 'RLS role was not written')
  })

  await check('validates the generated project back', async () => {
    const result = await validateProject(built.project)
    assert.equal(result.ok, true, JSON.stringify(result.errors))
    assert.equal(result.pages, 2)
    assert.equal(result.visuals, 5)
  })

  await check('required TMDL validation fails closed when the engine is unavailable', async () => {
    const env = { ...process.env, PBIP_FORGE_TMDL_DIR: path.join(workDir, 'missing-validator') }
    const run = async (args) => {
      try {
        await exec(process.execPath, [cli, ...args, '--require-tmdl', '--json'], { env })
      } catch (error) {
        assert.equal(error.code, 1)
        return JSON.parse(error.stdout)
      }
      assert.fail('Required TMDL validation must fail when the engine is unavailable')
    }
    const result = await run(['validate', built.project])
    assert.equal(result.ok, false)
    assert.equal(result.validation.tmdl.status, 'skipped')
    assert.match(result.errors[0], /validation is required/)
    const unreadable = await run(['validate', path.join(workDir, 'missing.pbip')])
    assert.equal(unreadable.ok, false)
    assert.match(unreadable.error, /Could not read PBIP file/)
    const output = path.join(workDir, 'required-no-engine')
    const manifest = fileURLToPath(new URL('../examples/regional-sales-batch.json', import.meta.url))
    const batch = await run(['batch', manifest, '--output', output])
    assert.equal(batch.ok, false)
    assert.match(batch.error, /validation is required/)
    await assert.rejects(fs.access(output), { code: 'ENOENT' })
  })

  if (process.env.PBIP_FORGE_TMDL_DIR) {
    await check('standalone TMDL engine rejects a deliberately damaged model', async () => {
      const valid = await validateProject(built.project, { requireTmdl: true })
      assert.equal(valid.ok, true, JSON.stringify(valid.errors))
      assert.equal(valid.validation.tmdl.validator, 'Microsoft.AnalysisServices TMDL serializer')
      const file = path.join(valid.modelDir, 'definition', 'tables', 'Sales.tmdl')
      const original = await fs.readFile(file, 'utf8')
      try {
        await fs.writeFile(file, 'table @@@ invalid syntax\n\tgarbage: ???\n')
        const invalid = await validateProject(built.project, { requireTmdl: true })
        assert.equal(invalid.ok, false)
        assert.equal(invalid.validation.tmdl.status, 'failed')
      } finally {
        await fs.writeFile(file, original)
      }
    })

    await check('published visual queries are checked against the parsed model', async () => {
      const valid = await validateProject(built.project, { requireTmdl: true })
      assert.equal(valid.validation.bindings.status, 'passed')
      assert.ok(valid.validation.bindings.checked > 0)
      const visuals = Object.entries(await treeBytes(built.reportDir))
        .filter(([name]) => name.endsWith('visual.json'))
        .map(([name, bytes]) => ({ file: path.join(built.reportDir, name), bytes, document: JSON.parse(bytes) }))
      const card = visuals.find(({ document }) => document.visual.visualType.toLowerCase().includes('card'))
      const chart = visuals.find(({ document }) => document.visual.query?.sortDefinition)
      const cardField = Object.values(card.document.visual.query.queryState)[0].projections[0]
      cardField.field.Measure.Property = 'Missing Revenue'
      const sort = chart.document.visual.query.sortDefinition.sort[0]
      sort.field.Column.Expression.SourceRef.Entity = 'Missing Product'
      try {
        await fs.writeFile(card.file, JSON.stringify(card.document))
        await fs.writeFile(chart.file, JSON.stringify(chart.document))
        const invalid = await validateProject(built.project, { requireTmdl: true })
        assert.equal(invalid.ok, false)
        assert.equal(invalid.validation.tmdl.status, 'passed')
        assert.equal(invalid.validation.bindings.status, 'failed')
        const issues = invalid.validation.bindings.issues
        assert.ok(issues.some((issue) => issue.code === 'missing-measure' && issue.property === 'Missing Revenue'
          && issue.pointer.includes('/projections/0/field')))
        assert.ok(issues.some((issue) => issue.code === 'missing-table' && issue.table === 'Missing Product'
          && issue.pointer.includes('/sortDefinition/sort/0/field')))
      } finally {
        await fs.writeFile(card.file, card.bytes)
        await fs.writeFile(chart.file, chart.bytes)
      }

      try {
        cardField.field = { NativeMeasure: { Language: 'dax', Expression: '1', DataType: 1, ProposedName: 'Constant' } }
        await fs.writeFile(card.file, JSON.stringify(card.document))
        const partial = await validateProject(built.project, { requireTmdl: true })
        assert.equal(partial.ok, true)
        assert.equal(partial.validation.bindings.status, 'partial')
        assert.match(partial.warnings.join('\n'), /unverified/i)
      } finally {
        await fs.writeFile(card.file, card.bytes)
      }
    })
  }

  await check('refuses to overwrite without overwrite: true', async () => {
    await assert.rejects(() => buildProject({ spec }, { outputDir: workDir }), /already exists/)
  })

  await check('failed overwrites keep the previous project and successful overwrites replace it', async () => {
    const before = await treeBytes(workDir)
    const bad = { ...spec, pages: [{ title: 'P', visuals: [{ type: 'card', values: ['Sales[Nope]'] }] }] }
    const options = { outputDir: workDir, overwrite: true }
    await assert.rejects(buildProject({ spec: bad }, options), /Nope/)
    assert.deepEqual(await treeBytes(workDir), before)
    await assert.rejects(buildProject({ spec: { ...spec, theme: 'missing-theme.json' } }, options), /missing-theme/)
    assert.deepEqual(await treeBytes(workDir), before)
    if (process.env.PBIP_FORGE_TMDL_DIR) {
      const invalidModel = { ...spec.model, roles: [{ ...spec.model.roles[0], modelPermission: 'invalidPermission' }] }
      const failed = await buildProject({ spec: { ...spec, model: invalidModel } }, options)
      assert.equal(failed.ok, false)
      assert.equal(failed.validation.tmdl.status, 'failed')
      assert.deepEqual(await treeBytes(workDir), before)
    }
    assert.ok((await fs.readdir(workDir)).every(name => !name.startsWith('.pbip-forge-')))
    const again = await buildProject({ spec: { ...spec, overwrite: true, pages: [{ title: 'Replacement' }] } }, { outputDir: workDir })
    assert.equal(again.ok, true)
    assert.equal(again.summary.pages, 1)
    assert.equal((await validateProject(again.project)).pages, 1)
  })

  await check('concurrent builds do not interleave artifacts or overwrite without permission', async () => {
    const outputDir = path.join(workDir, 'parallel-build')
    const options = { outputDir, validate: false }
    const results = await Promise.allSettled([buildProject({ spec }, options), buildProject({ spec }, options)])
    const [winner] = results.filter(result => result.status === 'fulfilled')
    const rejected = results.filter(result => result.status === 'rejected')
    assert.equal(rejected.length, 1)
    assert.match(rejected[0].reason.message, /already exists|is publishing/)
    assert.ok(winner.value.ok)
    assert.equal((await validateProject(winner.value.project)).ok, true)
    assert.equal((await fs.readdir(outputDir)).length, 3)
  })

  await check('rejects a visual field that does not exist', async () => {
    await assert.rejects(
      () => buildProject(
        { spec: { ...spec, name: 'Bad Field', pages: [{ title: 'P', visuals: [{ type: 'card', values: ['Sales[Nope]'] }] }] } },
        { outputDir: path.join(workDir, 'bad-field') },
      ),
      /Nope/,
    )
  })

  await check('rejects a relationship to a missing column', async () => {
    await assert.rejects(
      () => buildProject(
        {
          spec: {
            ...spec,
            name: 'Bad Relationship',
            model: { ...spec.model, relationships: [{ from: 'Sales[Nope]', to: 'Product[ProductKey]' }] },
          },
        },
        { outputDir: path.join(workDir, 'bad-rel') },
      ),
      /Nope/,
    )
  })

  await check('direct CSV builds use source headers and reject ambiguous values before writing', async () => {
    const directory = path.join(workDir, 'direct CSV')
    await fs.mkdir(directory)
    const csv = path.join(directory, 'export.csv')
    const specPath = path.join(directory, 'spec.json')
    const columns = [{ name: 'Region', sourceName: '营业区', type: 'string' }, { name: 'Channel', type: 'string' }, { name: 'Revenue', type: 'double' }]
    const fromCsv = { name: 'Sales', csv, columns, header: true }
    const setSpec = table => fs.writeFile(specPath, JSON.stringify({ name: 'Direct CSV', model: { tables: [table] } }))
    const run = output => exec(process.execPath, [cli, 'build', specPath, '--output', output, '--no-validate', '--json'], { cwd: directory })
    const model = async output => {
      const { modelDir } = JSON.parse((await run(output)).stdout)
      return fs.readFile(path.join(modelDir, 'definition', 'tables', 'Sales.tmdl'), 'utf8')
    }

    await setSpec(fromCsv)
    const header = 'Channel; 营业区 ;Notes;Revenue\r\n'
    await fs.writeFile(csv, '\uFEFF' + header + 'Direct;华北;skip;"1,250.50"\r\n')
    assert.match(await model('mapped'), /\{"华北", "Direct", 1250\.5\}/)
    await setSpec({ ...fromCsv, header: undefined })
    assert.match(await model('inferred-header'), /\{"华北", "Direct", 1250\.5\}/)
    await setSpec({ ...fromCsv, header: false })
    await fs.writeFile(csv, '华北\tDirect\t1250.5\r\n')
    assert.match(await model('no-header'), /\{"华北", "Direct", 1250\.5\}/)

    await setSpec(fromCsv)
    const invalid = [
      [header + 'Direct;华北;skip;12,50\r\n', 'csv-cell-type', 2, 'Revenue'],
      ['Channel;营业区;营业区;Revenue\r\nDirect;华北;华南;50\r\n', 'csv-map-ambiguous-source', 1, 'Region'],
      [header + 'Direct;华北;"multiple\r\nlines";25\r\nDirect;华南;missing\r\n', 'csv-row-width', 4, undefined],
      [header + 'Direct;华北;"unclosed;25', 'csv-syntax', 2, undefined],
      [Buffer.from(header + 'Direct;华北;skip;25\r\n', 'utf16le'), 'csv-encoding', undefined, undefined],
    ]
    for (const [contents, code, line, column] of invalid) {
      await fs.writeFile(csv, contents)
      await assert.rejects(run('must-not-write'), error => {
        assert.equal(error.code, 1)
        const [issue] = JSON.parse(error.stdout).details
        assert.deepEqual([issue.code, issue.line, issue.column], [code, line, column])
        return true
      })
      await assert.rejects(fs.access(path.join(directory, 'must-not-write')), { code: 'ENOENT' })
    }
  })

  await check('CSV keeps an explicit empty record at the end of a one-column export', async () => {
    const directory = path.join(workDir, 'explicit blank CSV')
    await fs.mkdir(directory)
    const csv = path.join(directory, 'feedback.csv')
    const spec = { name: 'Feedback', model: { tables: [{ name: 'Feedback', csv, header: true,
      columns: [{ name: 'Comment', type: 'string' }] }] } }
    for (const [index, ending] of ['', '\r\n\r\n'].entries()) {
      await fs.writeFile(csv, 'Comment\r\nComment received\r\n""' + ending)
      const built = await buildProject({ spec }, { outputDir: path.join(directory, String(index)), validate: false })
      const model = await fs.readFile(path.join(built.modelDir, 'definition', 'tables', 'Feedback.tmdl'), 'utf8')
      assert.match(model, /\{"Comment received"\}/)
      assert.equal([...model.matchAll(/\{null\}/g)].length, 1)
    }
  })

  await check('handles names with spaces and quotes', async () => {
    const odd = {
      name: "Manager's Report",
      model: {
        tables: [
          {
            name: 'Sales Fact',
            columns: [{ name: 'Amount', type: 'double' }, { name: 'Order Date', type: 'date' }],
            rows: [['2024-01-01T00:00:00', 10], ['2024-01-02T00:00:00', 20]],
            measures: [{ name: "Total Amount's", expression: "SUM('Sales Fact'[Amount])" }],
          },
        ],
      },
      pages: [{ title: 'Summary', visuals: [{ type: 'card', values: ["Sales Fact[Total Amount's]"] }] }],
    }
    const result = await buildProject({ spec: odd }, { outputDir: path.join(workDir, 'odd') })
    assert.equal(result.ok, true)
    const model = await fs.readFile(path.join(result.modelDir, 'definition', 'model.tmdl'), 'utf8')
    assert.ok(model.includes("'Sales Fact'"), 'quoted table name missing from model.tmdl')
  })

  await check('batch CLI isolates three data sets and rebuilds byte for byte', async () => {
    const input = path.join(workDir, 'batch-input')
    await fs.mkdir(input)
    await fs.writeFile(path.join(input, 'template.json'), JSON.stringify(spec))
    await fs.writeFile(path.join(input, 'north.csv'), 'Region,Amount,ProductKey,Date\nNORTH_ONLY,4200,1,2024-01-05\n')
    await fs.writeFile(path.join(input, 'south.csv'), 'Date,ProductKey,Region,Amount\n2024-02-02,2,SOUTH_ONLY,5100\n')
    await fs.writeFile(path.join(input, 'west.csv'), 'Date,ProductKey,Region,Amount\n2024-03-08,3,WEST_ONLY,3200\n')
    const variants = ['north', 'south', 'west'].map((id) => ({ id, csv: `${id}.csv` }))
    const manifest = path.join(input, 'batch.json')
    const writeManifest = (entries) => fs.writeFile(manifest, JSON.stringify({
      id: 'self-test-sales', template: 'template.json', table: 'Sales', variants: entries,
    }))
    const command = (dir) => exec(process.execPath, [cli, 'batch', manifest, '--output', dir, '--json', '--no-validate'], { cwd: workDir })
    await writeManifest(variants)
    const out = path.join(workDir, 'batch-result')
    const first = JSON.parse((await command(out)).stdout)
    assert.equal(first.ok, true)
    assert.deepEqual(first.variants.map((variant) => variant.id), ['north', 'south', 'west'])
    const identifiers = new Set()
    for (const [index, variant] of first.variants.entries()) {
      assert.equal(variant.project, path.join(out, variant.id, 'Self Test.pbip'))
      const verified = await validateProject(variant.project)
      assert.equal(verified.ok, true, JSON.stringify(verified.errors))
      assert.equal(verified.visuals, 5)
      const { config } = JSON.parse(await fs.readFile(path.join(verified.modelDir, '.platform'), 'utf8'))
      identifiers.add(config.logicalId)
      const sales = await fs.readFile(path.join(verified.modelDir, 'definition', 'tables', 'Sales.tmdl'), 'utf8')
      assert.ok(sales.includes(`"${variant.id.toUpperCase()}_ONLY", ${[4200, 5100, 3200][index]}`))
      for (const other of variants.filter(({ id }) => id !== variant.id)) {
        assert.ok(!sales.includes(`${other.id.toUpperCase()}_ONLY`), `${other.id} leaked into ${variant.id}`)
      }
    }
    assert.equal(identifiers.size, 3)

    await writeManifest([...variants].reverse())
    const rebuilt = path.join(workDir, 'batch-rebuilt')
    await command(rebuilt)
    const original = await treeBytes(out)
    assert.deepEqual(await treeBytes(rebuilt), original)
    const receipt = JSON.parse(original['build-receipt.json'])
    assert.equal(receipt.workflow, 'batch')
    assert.equal(receipt.inputs.length, 3)
    assert.equal(receipt.files.length, Object.keys(original).length - 1)
    await assert.rejects(command(out), /Command failed/)
    assert.deepEqual(await treeBytes(out), original)

    await fs.writeFile(path.join(input, 'north.csv'), 'Date,ProductKey,Region,Amount\n2024-01-05,1,NORTH_ONLY,7200\n')
    const reloaded = path.join(workDir, 'batch-refreshed-data')
    await command(reloaded)
    for (const id of ['south', 'west']) {
      assert.deepEqual(await treeBytes(path.join(reloaded, id)), await treeBytes(path.join(out, id)))
    }
    assert.deepEqual(await treeBytes(path.join(reloaded, 'north', 'Self Test.Report')),
      await treeBytes(path.join(out, 'north', 'Self Test.Report')))
    const northData = await fs.readFile(path.join(reloaded, 'north', 'Self Test.SemanticModel', 'definition', 'tables', 'Sales.tmdl'), 'utf8')
    assert.ok(northData.includes('"NORTH_ONLY", 7200'))

    await fs.writeFile(path.join(input, 'west.csv'), 'Date,ProductKey,Region,Revenue\n2024-03-08,3,WEST_ONLY,3200\n')
    await writeManifest(variants)
    const invalid = path.join(workDir, 'batch-invalid')
    await assert.rejects(command(invalid), (error) => {
      const result = JSON.parse(error.stdout)
      return result.ok === false && /west.*Amount/i.test(result.error)
    })
    await assert.rejects(fs.access(invalid), { code: 'ENOENT' })
    assert.ok(!(await fs.readdir(workDir)).some((name) => name.startsWith('.pbip-batch-')))
  })

  await check('batch dry run locates all bad inputs and writing uses the same checks', async () => {
    const input = path.join(workDir, 'preflight-input')
    await fs.mkdir(input)
    await fs.writeFile(path.join(input, 'template.json'), JSON.stringify(spec))
    const manifest = path.join(input, 'batch.json')
    const variants = ['north', 'south', 'west', 'east'].map((id) => ({ id, csv: `${id}.csv` }))
    const csv = (id, contents) => fs.writeFile(path.join(input, `${id}.csv`), contents)
    await fs.writeFile(manifest, JSON.stringify({ id: 'preflight-test', template: 'template.json', table: 'Sales', variants }))
    const header = 'Date,ProductKey,Region,Amount\r\n'
    await csv('north', '\uFEFF' + header + '2024-02-01,1,"North\r\nOffice","1,200"\r\n')
    await csv('south', header + '2024-02-01,2,"South\r\nOffice",540\r\n2024-02-30,2.5,South,"1,20"\r\n')
    await csv('west', 'Date,ProductKey,Region,Revenue\n2024-02-01,3,West,780\n')
    await csv('east', header + '2024-02-01,3,"unfinished,780\r\n')
    const outputParent = path.join(workDir, 'preflight-unused')
    const run = (args) => exec(process.execPath, [cli, 'batch', manifest, ...args, '--json'], { cwd: workDir })
    const failure = async (args) => {
      try {
        await run(args)
        assert.fail('Expected the batch command to fail')
      } catch (error) {
        assert.equal(error.code, 1)
        return JSON.parse(error.stdout)
      }
    }
    const result = await failure(['--dry-run', '--output', path.join(outputParent, 'build')])
    assert.equal(result.ok, false)
    assert.equal(result.dryRun, true)
    const [north, south, west, east] = result.variants
    assert.equal(north.ok, true)
    assert.equal(north.rows, 1)
    assert.deepEqual(south.issues.map(({ line, column }) => [line, column]), [[4, 'Date'], [4, 'ProductKey'], [4, 'Amount']])
    assert.match(west.issues[0].message, /missing.*Amount/i)
    assert.equal(east.issues[0].line, 2)
    assert.match(east.issues[0].message, /quoted/i)
    const build = await failure(['--output', path.join(outputParent, 'build')])
    assert.deepEqual(build.variants, result.variants)
    await assert.rejects(fs.access(outputParent), { code: 'ENOENT' })

    await csv('north', header + '2024-02-01,9007199254740993,North,500\r\n')
    await csv('south', header + '2024-02-01,2,South\r\n')
    await csv('west', header + '2024-02-01T12:30,2,West,500\r\n'.repeat(30))
    await csv('east', Buffer.concat([Buffer.from(header), Buffer.from([0xff])]))
    const second = await failure(['--dry-run'])
    const [unsafe, uneven, limited, encoding] = second.variants
    assert.match(unsafe.issues[0].message, /exact integer range/)
    assert.equal(uneven.issues[0].code, 'csv-row-width')
    assert.equal(limited.issueCount, 30)
    assert.equal(limited.issues.length, 25)
    assert.match(limited.issues[0].message, /date-only/i)
    assert.equal(encoding.issues[0].code, 'csv-encoding')

    await csv('north', '\uFEFF' + header + '2024-02-01,1,"North\r\nOffice","1,200"\r\n')
    for (const id of ['south', 'west', 'east']) await csv(id, header + `2024-02-01,2,${id},500\r\n`)
    const ready = JSON.parse((await run(['--dry-run'])).stdout)
    assert.equal(ready.ok, true)
    assert.ok(ready.variants.every((variant) => variant.rows === 1 && variant.issueCount === 0))
    await assert.rejects(exec(process.execPath, [cli, 'build', path.join(input, 'template.json'),
      '--output', outputParent, '--dry-run']), /--dry-run is supported by the batch command/)
    await assert.rejects(fs.access(outputParent), { code: 'ENOENT' })
  })

  await check('batch maps export columns before validation and preserves the generated project bytes', async () => {
    const directory = path.join(workDir, 'export column mapping')
    await fs.mkdir(directory)
    const manifest = path.join(directory, 'batch.json')
    const write = (name, text) => fs.writeFile(path.join(directory, name), text)
    const setVariants = variants => write('batch.json', JSON.stringify({ id: 'mapped-sales', templateId: 'sales-executive', variants }))
    const command = async (...args) => JSON.parse((await exec(process.execPath, [cli, 'batch', manifest, ...args, '--json'], { cwd: directory })).stdout)
    const header = 'Date,Region,Channel,Revenue,Target,Orders\n'
    await write('standard-north.csv', header + '2026-02-01,North,Direct,123.5,130,2\n')
    await write('standard-south.csv', header + '2026-02-01,South,Retail,50,70,3\n')
    await setVariants([{ id: 'north', csv: 'standard-north.csv' }, { id: 'south', csv: 'standard-south.csv' }])
    const base = await command('--output', 'standard', '--no-validate')

    const northHeader = 'Memo;\u5355\u6570;Target;Region;Date;\u5b9e\u9645\u6536\u5165;Channel\r\n'
    const northRow = '"PRIVATE UNUSED\r\nEXPORT NOTE";2;130;North;2026-02-01;123.5;Direct\r\n'
    await write('export-north.csv', Buffer.from('\uFEFF' + northHeader + northRow, 'utf16le'))
    await write('export-south.csv', 'Channel,Region,Date,Revenue,Orders,Target,Source\nRetail,South,2026-02-01,50,3,70,Audit Only\n')
    const north = { id: 'north', csv: 'export-north.csv', columnMap: { Revenue: '\u5b9e\u9645\u6536\u5165', Orders: '\u5355\u6570' } }
    const south = { id: 'south', csv: 'export-south.csv', columnMap: {} }
    await setVariants([north, south])
    const dry = await command('--dry-run')
    assert.equal(dry.ok, true)
    assert.deepEqual(dry.variants[0].headers, ['Memo', '\u5355\u6570', 'Target', 'Region', 'Date', '\u5b9e\u9645\u6536\u5165', 'Channel'])
    assert.deepEqual(dry.variants[0].columns.find(column => column.column === 'Revenue'), { column: 'Revenue', sourceColumn: '\u5b9e\u9645\u6536\u5165' })
    assert.deepEqual(dry.variants.map(variant => variant.ignoredHeaders), [['Memo'], ['Source']])
    const built = await command('--output', 'mapped', '--no-validate')
    assert.deepEqual(built.variants.map(variant => variant.columns), dry.variants.map(variant => variant.columns))
    for (const [i, variant] of built.variants.entries()) {
      const original = await treeBytes(path.dirname(base.variants[i].project))
      const generated = await treeBytes(path.dirname(variant.project))
      assert.deepEqual(generated, original)
    }
    const [baseReceipt, mappedReceipt] = await Promise.all([base, built].map(async result => JSON.parse(await fs.readFile(result.receipt, 'utf8'))))
    assert.deepEqual(baseReceipt.files, mappedReceipt.files)
    assert.notDeepEqual(baseReceipt.inputs, mappedReceipt.inputs)

    const rejects = async (variants, inspect) => {
      await setVariants(variants)
      await assert.rejects(command('--output', 'must-not-write', '--no-validate'), error => {
        assert.equal(error.code, 1)
        inspect(JSON.parse(error.stdout).variants[0])
        return true
      })
      await assert.rejects(fs.access(path.join(directory, 'must-not-write')), { code: 'ENOENT' })
    }
    await rejects([{ id: 'strict', csv: north.csv }], variant => {
      assert.ok(variant.headers.includes('\u5b9e\u9645\u6536\u5165'))
      assert.ok(variant.issues.some(issue => issue.code === 'csv-header'))
    })
    await rejects([{ ...north, columnMap: { ...north.columnMap, Target: ' \u5b9e\u9645\u6536\u5165 ', Channel: 'No such source', Unknown: 'Memo' } }], variant => {
      assert.deepEqual(variant.issues.map(issue => issue.code), ['csv-map-unknown-column', 'csv-map-missing-source', 'csv-map-reused-source'])
    })
    await write('duplicates.csv', northHeader.replace('Channel\r\n', 'Channel; \u5b9e\u9645\u6536\u5165 \r\n') + northRow.replace('Direct\r\n', 'Direct;100\r\n'))
    await rejects([{ ...north, csv: 'duplicates.csv' }], variant => {
      assert.equal(variant.issues[0].code, 'csv-map-ambiguous-source')
      assert.equal(variant.issues[0].line, 1)
    })
    await write('bad-values.csv', northHeader + northRow.replace('123.5', 'abc') + northRow.replace(';2;', ';-1;'))
    await rejects([{ ...north, csv: 'bad-values.csv' }], variant => {
      assert.deepEqual(variant.issues.map(({ code, line, column, sourceColumn }) => [code, line, column, sourceColumn]), [
        ['csv-cell-type', 2, 'Revenue', '\u5b9e\u9645\u6536\u5165'], ['csv-template-row', 4, 'Orders', '\u5355\u6570'],
      ])
    })
  })

  await check('MCP and DSH agree on generation, strict validation and delivery verification', async () => {
    const server = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url))
    const examples = fileURLToPath(new URL('../examples/', import.meta.url))
    const manifestPath = path.join(examples, 'regional-sales-batch.json')
    const north = path.join(workDir, 'north.csv')
    const south = path.join(workDir, 'south.csv')
    const header = 'Date,Region,Channel,Revenue,Target,Orders\n'
    await fs.writeFile(north, 'Date;Region;Channel;Booked;Target;Orders;Audit\n2026-02-01;North;Direct;1250;1200;25;Unused\n')
    await fs.writeFile(south, header + '2026-02-01,South,Partner,invalid,900,18\n')
    const manifest = {
      id: 'agent-sales', templateId: 'sales-executive',
      variants: [{ id: 'north', csv: north, columnMap: { Revenue: 'Booked' } }, { id: 'south', csv: south }],
    }
    const native = new Map()
    apply({ tools: { register(tool) { native.set(tool.name, tool) } } })
    const rpc = async (method, params) => {
      const running = exec(process.execPath, [server], { cwd: workDir, timeout: 120_000 })
      running.child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) + '\n')
      const { stdout } = await running
      const reply = JSON.parse(stdout)
      assert.ok(reply.result, JSON.stringify(reply.error))
      return reply.result
    }
    const mcp = async (name, args) => {
      const reply = await rpc('tools/call', { name, arguments: args })
      const body = JSON.parse(reply.content[0].text)
      assert.equal(Boolean(reply.isError), !body.ok)
      return body
    }
    const dsh = async (name, args) => JSON.parse(await native.get(name).execute(args))
    const batch = 'powerbi_batch'
    const compare = 'powerbi_compare_output'
    const retention = 'powerbi_retention'
    const validate = 'powerbi_validate'
    const refresh = 'powerbi_refresh'
    const { tools } = await rpc('tools/list')
    for (const name of [batch, compare, retention, validate, refresh]) {
      const discovered = tools.find(tool => tool.name === name)
      assert.ok(discovered)
      assert.deepEqual(discovered.inputSchema, native.get(name)?.parameters)
    }
    const clients = [['mcp', mcp], ['dsh', dsh]]
    for (const [host, call] of clients) {
      const preflight = await call(batch, { manifestPath, dryRun: true })
      assert.equal(preflight.ok, true, preflight.error)
      assert.deepEqual(preflight.variants.map(({ id }) => id), ['north', 'south', 'west'])
      const outputDir = path.join(workDir, host, 'batch')
      const misspelled = await call(batch, { manifestPath, outputDir, dryrun: true })
      assert.equal(misspelled.ok, false)
      assert.match(misspelled.error, /Unknown batch option: dryrun/)
      const events = {
        eventsPath: path.join(examples, 'retention-events.csv'), cohortFrom: '2026-02-02', observedBefore: '2026-03-10',
        outputDir: path.join(workDir, host, 'retention'),
      }
      const retentionTypo = await call(retention, { ...events, dryrun: true })
      assert.equal(retentionTypo.ok, false)
      assert.match(retentionTypo.error, /Unknown retention option: dryrun/)
      const retentionType = await call(retention, { ...events, requireTmdl: 'false' })
      assert.equal(retentionType.ok, false)
      assert.match(retentionType.error, /must be booleans/)
      assert.equal((await call(retention, { ...events, dryRun: true })).dryRun, true)
      for (const dryRun of [true, false]) {
        const invalid = await call(batch, { manifest, dryRun, outputDir })
        assert.equal(invalid.ok, false)
        assert.deepEqual(invalid.variants.map(({ ok }) => ok), [true, false])
        assert.equal(invalid.variants[1].issues[0].column, 'Revenue')
        assert.equal(invalid.variants[1].issues[0].line, 2)
      }
      assert.match((await call(batch, { manifestPath, manifest, dryRun: true })).error, /exactly one/)
      const relative = { ...manifest, variants: [{ id: 'north', csv: 'north.csv' }] }
      assert.match((await call(batch, { manifest: relative, dryRun: true })).error, /absolute CSV path/)
      await assert.rejects(fs.access(path.dirname(outputDir)), { code: 'ENOENT' })
    }
    await fs.writeFile(south, header + '2026-02-01,South,Partner,850,900,18\n')
    const requireTmdl = Boolean(process.env.PBIP_FORGE_TMDL_DIR)
    for (const [host, call] of clients) {
      const outputDir = path.join(workDir, host, 'batch')
      const dry = await call(batch, { manifest, dryRun: true, outputDir })
      assert.equal(dry.ok, true, dry.error)
      assert.deepEqual(dry.variants[0].ignoredHeaders, ['Audit'])
      await assert.rejects(fs.access(path.dirname(outputDir)), { code: 'ENOENT' })
      const generated = await call(batch, { manifest, outputDir, requireTmdl })
      assert.equal(generated.ok, true, generated.error)
      assert.deepEqual(generated.variants.map(({ id, rows }) => [id, rows]), [['north', 1], ['south', 1]])
      for (const variant of generated.variants) {
        await fs.access(variant.project)
        if (requireTmdl) {
          assert.equal(variant.validation.tmdl.status, 'passed')
          assert.equal(variant.validation.bindings.status, 'passed')
        }
      }
      const delivery = await call('powerbi_verify_output', { outputDir })
      assert.equal(delivery.ok, true, delivery.error)
      assert.equal(delivery.receipt, generated.receipt)
      const receipt = JSON.parse(await fs.readFile(delivery.receipt, 'utf8'))
      assert.notEqual(receipt.inputs[0].sha256, receipt.inputs[1].sha256)
      if (requireTmdl) {
        const checked = await call(validate, { path: generated.variants[0].project, requireTmdl: true })
        assert.equal(checked.ok, true, JSON.stringify(checked.errors))
        assert.equal(checked.validation.tmdl.status, 'passed')
      }
    }
    const configuredValidator = process.env.PBIP_FORGE_TMDL_DIR
    process.env.PBIP_FORGE_TMDL_DIR = path.join(workDir, 'missing-validator')
    try {
      for (const [, call] of clients) {
        const input = { path: built.project }
        const relaxed = await call(validate, input)
        assert.equal(relaxed.ok, true)
        assert.equal(relaxed.validation.tmdl.status, 'skipped')
        const strict = await call(validate, { ...input, requireTmdl: true })
        assert.equal(strict.ok, false)
        assert.match(strict.errors[0], /validation is required/)
        const typo = await call(validate, { ...input, requireTmld: true })
        assert.equal(typo.ok, false)
        assert.match(typo.error, /Unknown validation option: requireTmld/)
      }
    } finally {
      if (configuredValidator === undefined) delete process.env.PBIP_FORGE_TMDL_DIR
      else process.env.PBIP_FORGE_TMDL_DIR = configuredValidator
    }
    const refreshManifest = path.join(workDir, 'agent-refresh.json')
    await fs.writeFile(refreshManifest, JSON.stringify(manifest))
    for (const [host, call] of clients) {
      const outputDir = path.join(workDir, host, 'refreshed')
      const result = await call(refresh, { manifestPath: refreshManifest, baselineDir: path.join(workDir, 'mcp', 'batch'), outputDir })
      assert.equal(result.ok, true, result.error)
      assert.equal(result.review.scope, 'identical')
      assert.equal((await call('powerbi_verify_output', { outputDir })).ok, true)
    }
    for (const [, call] of clients) {
      const directories = { baselineDir: path.join(workDir, 'mcp', 'batch'), candidateDir: path.join(workDir, 'dsh', 'batch') }
      const same = await call(compare, { ...directories, expectDataOnly: true, includeReviewMarkdown: true })
      assert.equal(same.scope, 'identical')
      assert.equal(same.ok, true)
      assert.deepEqual(same.files, [])
      const { stdout } = await exec(process.execPath, [cli, 'compare-output', directories.baselineDir, directories.candidateDir,
        '--expect-data-only', '--markdown'])
      assert.equal(same.reviewMarkdown, stdout)
      const receipt = await fs.readFile(path.join(directories.baselineDir, 'build-receipt.json'))
      const digest = createHash('sha256').update(receipt).digest('hex')
      assert.equal(same.evidence.baselineReceiptSha256, digest)
      assert.match(stdout, new RegExp(digest))
      const missing = await call(compare, { ...directories, candidateDir: path.join(workDir, 'missing delivery') })
      assert.equal(missing.ok, false)
      assert.equal(missing.baseline.ok, true)
      assert.match(missing.candidate.error, /Build receipt missing/)
      const misspelled = await call(compare, { ...directories, expectDataOny: true })
      assert.equal(misspelled.ok, false)
      assert.match(misspelled.error, /Unknown comparison option: expectDataOny/)
    }
  })

  await check('refresh only writes a delivery after receipt, business key and numeric checks pass', async () => {
    const directory = path.join(workDir, 'scheduled refresh')
    await fs.mkdir(directory)
    const file = name => path.join(directory, name)
    const manifestPath = file('batch.json')
    const jobPath = file('refresh.json')
    await fs.writeFile(manifestPath, JSON.stringify({ id: 'scheduled-sales', templateId: 'sales-executive',
      variants: [{ id: 'monthly', csv: 'sales.csv' }] }))
    const setRows = (...rows) => fs.writeFile(file('sales.csv'), 'Date,Region,Channel,Revenue,Target,Orders\n' + rows.join('\n') + '\n')
    const jan = '2026-01-01,North,Direct,100,100,2'
    const feb = '2026-02-01,North,Direct,200,200,3'
    const mar = '2026-03-01,North,Direct,30,30,1'
    await setRows(jan, feb)
    await exec(process.execPath, [cli, 'batch', manifestPath, '--output', file('last'), '--no-validate', '--json'])
    const original = await treeBytes(file('last'))
    const expected = createHash('sha256').update(original['build-receipt.json']).digest('hex')
    const verified = JSON.parse((await exec(process.execPath, [cli, 'verify-output', file('last'), '--json'])).stdout)
    assert.equal(verified.receiptSha256, expected)
    const job = { manifestPath: 'batch.json', baselineDir: 'last', baselineReceiptSha256: expected.toUpperCase(), outputDir: 'current', policy: {
      maxRemovedKeyPercent: 0, rowKeys: [{ table: 'Sales', columns: ['Date', 'Region', 'Channel'],
        numericTotals: [{ column: 'Revenue', maxAbsoluteDelta: '40' }] }],
    } }
    const run = async (overrides = {}, mode = '--json') => {
      await fs.writeFile(jobPath, JSON.stringify({ ...job, ...overrides }))
      return exec(process.execPath, [cli, 'refresh', jobPath, mode], { cwd: workDir })
    }
    const blocked = async (outputDir, phase, assertEvidence, overrides = {}) => {
      await assert.rejects(run({ outputDir, ...overrides }), error => {
        assert.equal(error.code, 1)
        const failed = JSON.parse(error.stdout)
        assert.equal(failed.ok, false)
        assert.equal(failed.phase, phase)
        assertEvidence(failed)
        return true
      })
      await assert.rejects(fs.access(file(outputDir)), { code: 'ENOENT' })
    }

    await setRows(jan, feb, mar)
    const ready = JSON.parse((await run()).stdout)
    assert.equal(ready.ok, true)
    assert.equal(ready.review.scope, 'data-only')
    assert.equal(ready.review.baselinePin.status, 'matched')
    assert.equal(ready.review.keyedTables[0].added, 1)
    assert.equal(ready.review.keyedTables[0].numericTotals[0].delta, '30')
    assert.equal(ready.review.evidence.candidateReceiptSha256, createHash('sha256').update(await fs.readFile(ready.receipt)).digest('hex'))
    await fs.access(ready.variants[0].project)
    assert.equal(JSON.parse((await exec(process.execPath, [cli, 'verify-output', ready.outputDir, '--json'])).stdout).ok, true)
    await assert.rejects(run(), error => {
      assert.match(JSON.parse(error.stdout).error, /Refresh output already exists/)
      return true
    })
    await blocked('wrong-approved-baseline', 'review', failed => {
      assert.equal(failed.review.baseline.ok, true)
      assert.equal(failed.review.baselinePin.status, 'mismatch')
      assert.equal(failed.review.baselinePin.expectedSha256, expected)
      assert.equal(failed.review.baselinePin.observedSha256, ready.review.evidence.candidateReceiptSha256)
    }, { baselineDir: 'current' })
    await blocked('invalid-pin', 'setup', failed => assert.match(failed.error, /64-character SHA-256/), { baselineReceiptSha256: 'bad' })
    await assert.rejects(exec(process.execPath, [cli, 'compare-output', ready.outputDir, ready.outputDir,
      '--baseline-receipt-sha256', expected, '--markdown']), error => {
      assert.equal(error.code, 1)
      assert.match(error.stdout, /Baseline receipt pin/)
      assert.match(error.stdout, /mismatch/)
      return true
    })

    await setRows(feb, '2026-03-01,North,Direct,100,100,2')
    await blocked('removed-key', 'review', failed => assert.equal(failed.review.keyPolicy.violations[0].code, 'removed-key-limit'))
    await assert.rejects(run({ outputDir: 'markdown-blocked' }, '--markdown'), error => {
      assert.match(error.stdout, /Blocked by review checks/)
      assert.match(error.stdout, /removed-key-limit/)
      return true
    })
    await fs.writeFile(file('sales.csv'), 'Date,Region,Channel,Revenue,Target,Orders\n2026-01-01,North,Direct,900,100,2\n' + feb + '\n')
    await blocked('numeric-drift', 'review', failed => assert.equal(failed.review.numericIssues[0].code, 'numeric-delta-limit'))
    await setRows(jan, feb, '2026-03-01,North,Direct,bad,30,1')
    await blocked('invalid-csv', 'build', failed => assert.equal(failed.variants[0].issues[0].column, 'Revenue'))
    await blocked('last/nested', 'setup', failed => assert.match(failed.error, /outside the baseline/))
    await setRows(jan, feb, mar)
    await fs.cp(file('last'), file('tampered'), { recursive: true })
    await fs.appendFile(path.join(file('tampered'), Object.keys(original).find(name => name.endsWith('.pbip'))), '\n')
    await blocked('unverified', 'review', failed => assert.equal(failed.review.baseline.issues[0].code, 'modified'), { baselineDir: 'tampered' })
    const { spec: changed } = JSON.parse(await fs.readFile(new URL('../templates/sales-executive.json', import.meta.url), 'utf8'))
    changed.model.tables[0].measures.find(measure => measure.name === 'Total Revenue').expression += ' * 2'
    await fs.writeFile(file('changed-model.json'), JSON.stringify(changed))
    await fs.writeFile(file('changed-batch.json'), JSON.stringify({ id: 'scheduled-sales', template: 'changed-model.json', table: 'Sales',
      variants: [{ id: 'monthly', csv: 'sales.csv' }] }))
    await blocked('changed-model', 'review', failed => {
      assert.equal(failed.review.scope, 'review-required')
      assert.ok(failed.review.files.some(item => item.area === 'model' && item.affectedVisuals?.some(impact => impact.name === 'Total Revenue')))
    }, { manifestPath: 'changed-batch.json' })
    assert.ok((await fs.readdir(directory)).every(name => !name.startsWith('.pbip-refresh-')))
    assert.deepEqual(await treeBytes(file('last')), original)
  })

  await check('refresh preserves and independently verifies the accepted review record', async () => {
    const directory = path.join(workDir, 'review and approve')
    await fs.mkdir(directory)
    const file = name => path.join(directory, name)
    await fs.mkdir(file('tmp'))
    const env = { ...process.env, TEMP: file('tmp'), TMP: file('tmp'), TMPDIR: file('tmp') }
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory, env })).stdout)
    const source = { id: 'approval', templateId: 'sales-executive', variants: [{ id: 'month', csv: 'sales.csv' }] }
    await fs.writeFile(file('batch.json'), JSON.stringify(source))
    const setRevenue = revenue => fs.writeFile(file('sales.csv'), 'Date,Region,Channel,Revenue,Target,Orders\n'
      + `2026-01-01,North,Direct,${revenue},100,1\n`)
    await setRevenue(100)
    await run('batch', 'batch.json', '--output', 'baseline', '--no-validate')
    const baseline = await run('verify-output', 'baseline')
    const job = { manifestPath: 'batch.json', baselineDir: 'baseline', baselineReceiptSha256: baseline.receiptSha256,
      policy: { rowKeys: [{ table: 'Sales', columns: ['Date', 'Region', 'Channel'],
        numericTotals: [{ column: 'Revenue', maxAbsoluteRowDelta: '5' }] }] } }
    const refresh = async inputs => {
      await fs.writeFile(file('job.json'), JSON.stringify({ ...job, ...inputs }))
      return run('refresh', 'job.json')
    }
    await setRevenue(101)
    const preview = await refresh({ reviewOnly: true })
    assert.equal(preview.ok, true, preview.error)
    assert.equal(preview.reviewOnly, true)
    for (const key of ['outputDir', 'variants', 'receipt']) assert.equal(preview[key], undefined)
    assert.equal(preview.review.candidate.receipt, undefined)
    assert.match(preview.review.evidence.candidateReceiptSha256, /^[a-f0-9]{64}$/)
    const reviewSha256 = preview.review.evidence.reviewSha256
    assert.match(reviewSha256, /^[a-f0-9]{64}$/)
    assert.match(preview.review.reviewMarkdown, new RegExp(reviewSha256))
    assert.equal(preview.reviewRecord.reviewSha256, reviewSha256)
    assert.deepEqual(preview.reviewRecord.policy, job.policy)
    assert.ok(!JSON.stringify(preview.reviewRecord).includes(directory))
    assert.ok((await fs.readdir(file('tmp'))).every(name => !name.startsWith('.pbip-refresh-')))
    const approvedHash = preview.review.evidence.candidateReceiptSha256

    await setRevenue(102)
    const newerPreview = await refresh({ reviewOnly: true, outputDir: 'future/delivery' })
    assert.equal(newerPreview.ok, true, newerPreview.error)
    assert.notEqual(newerPreview.review.evidence.candidateReceiptSha256, approvedHash)
    await assert.rejects(fs.access(file('future')), { code: 'ENOENT' })
    await assert.rejects(refresh({ candidateReceiptSha256: approvedHash, outputDir: 'destination' }), error => {
      const blocked = JSON.parse(error.stdout)
      assert.equal(error.code, 1)
      assert.equal(blocked.phase, 'review')
      assert.equal(blocked.review.candidate.ok, true)
      assert.deepEqual(blocked.review.candidatePin, { status: 'mismatch', expectedSha256: approvedHash,
        observedSha256: newerPreview.review.evidence.candidateReceiptSha256 })
      assert.match(blocked.review.reviewMarkdown, /Blocked by candidate receipt pin/)
      return true
    })
    await assert.rejects(fs.access(file('destination')), { code: 'ENOENT' })
    const expectReviewMismatch = async (inputs, destination, checked) => {
      await assert.rejects(refresh({ ...inputs, outputDir: destination }), error => {
        assert.equal(error.code, 1)
        const blocked = JSON.parse(error.stdout)
        assert.equal(blocked.phase, 'review')
        assert.equal(blocked.review.reviewPin.status, 'mismatch')
        assert.match(blocked.review.reviewMarkdown, /Blocked by review fingerprint/)
        checked(blocked.review)
        return true
      })
      await assert.rejects(fs.access(file(destination)), { code: 'ENOENT' })
    }
    await expectReviewMismatch({ baselineReceiptSha256: undefined, reviewSha256 }, 'changed-candidate', review => {
      assert.notEqual(review.evidence.candidateReceiptSha256, approvedHash)
    })
    await setRevenue(101)
    const alteredPolicy = structuredClone(job.policy)
    alteredPolicy.rowKeys[0].numericTotals[0].maxAbsoluteRowDelta = '6'
    await expectReviewMismatch({ candidateReceiptSha256: approvedHash, reviewSha256, policy: alteredPolicy }, 'different-rules', review => {
      assert.equal(review.baselinePin.status, 'matched')
      assert.equal(review.candidatePin.status, 'matched')
    })
    if (process.env.PBIP_FORGE_TMDL_DIR) {
      const strict = await refresh({ reviewOnly: true, requireTmdl: true })
      assert.equal(strict.ok, true, strict.error)
      assert.equal(strict.review.evidence.candidateReceiptSha256, approvedHash)
      assert.notEqual(strict.review.evidence.reviewSha256, reviewSha256)
      await expectReviewMismatch({ requireTmdl: false, reviewSha256: strict.review.evidence.reviewSha256 }, 'disabled-strict', review => {
        assert.equal(review.evidence.reviewSha256, reviewSha256)
      })
    }
    const reordered = { rowKeys: [{ numericTotals: [{ maxAbsoluteRowDelta: '5', column: 'Revenue' }],
      columns: ['Date', 'Region', 'Channel'], table: 'Sales' }] }
    const delivered = await refresh({ candidateReceiptSha256: approvedHash.toUpperCase(), reviewSha256: reviewSha256.toUpperCase(),
      policy: reordered, outputDir: 'destination' })
    assert.equal(delivered.ok, true, delivered.error)
    assert.equal(delivered.review.candidatePin.status, 'matched')
    assert.equal(delivered.review.reviewPin.status, 'matched')
    assert.deepEqual(delivered.reviewRecord, preview.reviewRecord)
    assert.equal((await run('verify-output', 'destination')).receiptSha256, approvedHash)
    await assert.rejects(run('compare-output', 'baseline', 'destination', '--candidate-receipt-sha256', newerPreview.review.evidence.candidateReceiptSha256), error => {
      assert.equal(error.code, 1)
      assert.equal(JSON.parse(error.stdout).candidatePin.status, 'mismatch')
      return true
    })
    await assert.rejects(refresh({ reviewOnly: true, candidateReceiptSha256: 'invalid' }), error => {
      assert.equal(JSON.parse(error.stdout).phase, 'setup')
      assert.match(error.stdout, /candidateReceiptSha256 must be a 64-character/)
      return true
    })
    await fs.writeFile(file('review.json'), JSON.stringify(preview))
    const verify = (record, candidate = 'destination') => run('verify-review', record, 'baseline', candidate,
      '--expected-review-sha256', reviewSha256)
    const replayed = await verify('review.json')
    assert.equal(replayed.ok, true, replayed.error)
    assert.equal(replayed.reviewReplayed, true)
    assert.equal(replayed.baselinePin.status, 'matched')
    assert.equal(replayed.candidatePin.status, 'matched')
    assert.equal(replayed.evidence.reviewSha256, reviewSha256)
    const { reviewSha256: generatedHash, ...legacyRecord } = preview.reviewRecord
    legacyRecord.version = '1.1.0'
    legacyRecord.reviewSha256 = createHash('sha256').update(JSON.stringify(legacyRecord)).digest('hex')
    assert.notEqual(legacyRecord.reviewSha256, generatedHash)
    await fs.writeFile(file('legacy-review.json'), JSON.stringify(legacyRecord))
    const legacyReplay = await run('verify-review', 'legacy-review.json', 'baseline', 'destination',
      '--expected-review-sha256', legacyRecord.reviewSha256)
    assert.equal(legacyReplay.evidence.reviewSha256, legacyRecord.reviewSha256)
    await fs.writeFile(file('legacy-chain.json'), JSON.stringify({ deliveries: ['baseline', 'destination'], reviewPaths: ['legacy-review.json'] }))
    assert.equal((await run('verify-review-chain', 'legacy-chain.json')).links[0].reviewSha256, legacyRecord.reviewSha256)
    const corruptedRecord = { ...preview.reviewRecord, policy: alteredPolicy }
    await fs.writeFile(file('record-edited.json'), JSON.stringify(corruptedRecord))
    await assert.rejects(verify('record-edited.json'), error => {
      assert.match(JSON.parse(error.stdout).error, /differs from its contents/)
      return true
    })
    await fs.writeFile(file('record-replaced.json'), JSON.stringify(newerPreview.reviewRecord))
    await assert.rejects(verify('record-replaced.json'), error => {
      assert.match(JSON.parse(error.stdout).error, /differs from the accepted fingerprint/)
      return true
    })
    await setRevenue(102)
    await run('batch', 'batch.json', '--output', 'substitute', '--no-validate')
    await assert.rejects(verify('review.json', 'substitute'), error => {
      const result = JSON.parse(error.stdout)
      assert.equal(result.candidate.ok, true)
      assert.equal(result.candidatePin.status, 'mismatch')
      assert.equal(result.reviewReplayed, false)
      return true
    })
    const project = path.join(file('destination'), 'month', path.basename(delivered.variants[0].project))
    await fs.appendFile(project, '\n')
    await assert.rejects(verify('review.json'), error => {
      const result = JSON.parse(error.stdout)
      assert.equal(result.candidatePin.status, 'matched')
      assert.equal(result.candidate.ok, false)
      assert.equal(result.candidate.issues[0].code, 'modified')
      return true
    })
    assert.ok((await fs.readdir(file('tmp'))).every(name => !name.startsWith('.pbip-refresh-')))
    assert.equal((await run('verify-output', 'baseline')).receiptSha256, baseline.receiptSha256)
  })

  await check('replays an ordered delivery chain and detects gaps, substitutions and truncation', async () => {
    const directory = path.join(workDir, 'portable delivery history')
    const receipts = path.join(directory, 'handoff')
    await fs.mkdir(receipts, { recursive: true })
    const write = (name, value) => fs.writeFile(path.join(receipts, name), JSON.stringify(value))
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory })).stdout)
    const setRevenue = revenue => fs.writeFile(path.join(receipts, 'sales.csv'),
      `Date,Region,Channel,Revenue,Target,Orders\n2026-01-01,North,Direct,${revenue},100,1\n`)
    await write('batch.json', { id: 'history', templateId: 'sales-executive', variants: [{ id: 'month', csv: 'sales.csv' }] })
    await setRevenue(100)
    await run('batch', 'handoff/batch.json', '--output', 'handoff/a', '--no-validate')
    const revise = async (baselineDir, outputDir, revenue) => {
      await setRevenue(revenue)
      await write('refresh.json', { manifestPath: 'batch.json', baselineDir, outputDir,
        policy: { rowKeys: [{ table: 'Sales', columns: ['Date', 'Region', 'Channel'] }], maxRemovedKeyPercent: 0 } })
      return run('refresh', 'handoff/refresh.json')
    }
    const ab = await revise('a', 'b', 101)
    const bc = await revise('b', 'c', 102)
    await write('ab.json', ab)
    await write('bc.json', bc.reviewRecord)
    assert.equal((await run('verify-review', 'handoff/ab.json', 'handoff/a', 'handoff/b')).ok, true)
    assert.equal((await run('verify-review', 'handoff/bc.json', 'handoff/b', 'handoff/c')).ok, true)

    const manifest = { deliveries: ['a', 'b', 'c'], reviewPaths: ['ab.json', 'bc.json'] }
    const chain = (...flags) => run('verify-review-chain', 'handoff/chain.json', ...flags)
    const markdown = (...flags) => exec(process.execPath, [cli, 'verify-review-chain', 'handoff/chain.json', '--markdown', ...flags],
      { cwd: directory })
    await write('chain.json', manifest)
    const before = await treeBytes(receipts)
    const checked = await chain()
    assert.equal(checked.ok, true, checked.error)
    assert.deepEqual(checked.links, [ab, bc].map(({ reviewRecord }, index) => ({
      link: index + 1, scope: 'data-only', reviewSha256: reviewRecord.reviewSha256,
      baselineReceiptSha256: reviewRecord.baselineReceiptSha256, candidateReceiptSha256: reviewRecord.candidateReceiptSha256,
    })))
    const pin = ['--expected-chain-sha256', checked.chainSha256]
    assert.match(checked.chainSha256, /^[a-f0-9]{64}$/)
    assert.deepEqual(await chain(...pin), checked)
    const { stdout: fullReport } = await markdown(...pin)
    assert.match(fullReport, /^# PBIP Forge delivery chain review/m)
    assert.match(fullReport, /\*\*Verified\*\*/m)
    assert.match(fullReport, /\| 1 \| Data-only changes \|/)
    assert.match(fullReport, /\| 2 \| Data-only changes \|/)
    assert.ok(fullReport.includes(checked.chainSha256))
    assert.ok(fullReport.includes(bc.reviewRecord.candidateReceiptSha256))
    assert.ok(!fullReport.includes(directory))
    assert.deepEqual(await treeBytes(receipts), before)
    await fs.cp(receipts, path.join(directory, 'moved'), { recursive: true })
    assert.deepEqual(await run('verify-review-chain', 'moved/chain.json', ...pin), checked)

    const name = 'powerbi_verify_review_chain'
    const request = { deliveries: manifest.deliveries.map(item => path.join(receipts, item)),
      reviewRecords: [ab.reviewRecord, bc.reviewRecord], expectedChainSha256: checked.chainSha256 }
    const native = new Map()
    apply({ tools: { register(tool) { native.set(tool.name, tool) } } })
    assert.deepEqual(JSON.parse(await native.get(name).execute(request)), checked)
    const server = fileURLToPath(new URL('../mcp/server.mjs', import.meta.url))
    const mcpChain = async args => {
      const mcp = exec(process.execPath, [server], { timeout: 120_000 })
      mcp.child.stdin.end(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) + '\n')
      return JSON.parse(JSON.parse((await mcp).stdout).result.content[0].text)
    }
    assert.deepEqual(await mcpChain(request), checked)

    const blocked = async (manifest, verify, ...flags) => {
      await write('chain.json', manifest)
      await assert.rejects(chain(...flags), error => {
        assert.equal(error.code, 1)
        verify(JSON.parse(error.stdout))
        return true
      })
    }
    await blocked({ ...manifest, deliveries: ['unused1', 'unused2', 'unused3'], reviewPaths: ['bc.json', 'ab.json'] }, result => {
      assert.equal(result.failedLink, 2)
      assert.match(result.error, /do not connect/)
    })
    await blocked({ ...manifest, deliveries: ['a', 'b', 'a'] }, result => {
      assert.equal(result.failedLink, 2)
      assert.equal(result.review.candidate.ok, true)
      assert.equal(result.review.candidatePin.status, 'mismatch')
    })
    await assert.rejects(markdown(), error => {
      assert.equal(error.code, 1)
      assert.match(error.stdout, /\*\*Blocked at link 2\*\*/)
      assert.match(error.stdout, /Candidate receipt \| mismatch/)
      assert.ok(error.stdout.includes(bc.reviewRecord.candidateReceiptSha256))
      assert.ok(!error.stdout.includes(directory))
      return true
    })
    await write('chain.json', { ...manifest, reviewPaths: ['ab.json', path.join(receipts, 'private-review.json')] })
    await assert.rejects(markdown(), error => {
      assert.equal(error.code, 1)
      assert.match(error.stdout, /\*\*Blocked at link 2\*\*/)
      assert.ok(!error.stdout.includes('private-review.json'))
      return true
    })
    const truncated = { deliveries: ['a', 'b'], reviewPaths: ['ab.json'] }
    await blocked(truncated, result => {
      assert.match(result.error, /differs from the accepted fingerprint/)
    }, ...pin)
    const previous = await chain()
    assert.equal(previous.ok, true)

    await write('refresh.json', { manifestPath: 'batch.json', baselineDir: 'a', reviewOnly: true })
    const direct = await run('refresh', 'handoff/refresh.json')
    assert.equal(direct.reviewRecord.candidateReceiptSha256, bc.reviewRecord.candidateReceiptSha256)
    await write('ac.json', direct.reviewRecord)
    await blocked({ deliveries: ['a', 'c'], reviewPaths: ['ac.json'] }, result => {
      assert.equal(result.expectedChainSha256, checked.chainSha256)
      assert.notEqual(result.observedChainSha256, checked.chainSha256)
    }, ...pin)
    assert.equal((await chain()).ok, true)

    const resumeFlags = (linkCount, digest) => ['--previous-link-count', String(linkCount), '--previous-chain-sha256', digest]
    const resume = resumeFlags(1, previous.chainSha256)
    const archived = { ...manifest, deliveries: ['archived-a', 'b', 'c'] }
    await blocked(archived, result => assert.equal(result.failedLink, 1))
    const resumed = await chain(...resume, ...pin)
    assert.deepEqual(resumed, { ...checked, previousLinkCount: 1, linkCount: 2, links: checked.links.slice(1) })
    const incremental = { ...request, deliveries: archived.deliveries.map(item => path.join(receipts, item)),
      previousChainSha256: previous.chainSha256, previousLinkCount: 1 }
    assert.deepEqual(JSON.parse(await native.get(name).execute(incremental)), resumed)
    assert.deepEqual(await mcpChain(incremental), resumed)
    const { stdout: batchReport } = await markdown(...resume, ...pin)
    assert.match(batchReport, /1 earlier link\(s\) matched the accepted chain fingerprint/)
    assert.match(batchReport, /\| 2 \| Data-only changes \|/)
    assert.doesNotMatch(batchReport, /\| 1 \| Data-only changes \|/)
    const reportRequest = { ...incremental, includeReviewMarkdown: true }
    const reporting = { ...resumed, reviewMarkdown: batchReport }
    assert.deepEqual(JSON.parse(await native.get(name).execute(reportRequest)), reporting)
    assert.deepEqual(await mcpChain(reportRequest), reporting)
    await blocked({ ...archived, deliveries: ['archived-a', 'a', 'c'] }, result => {
      assert.equal(result.failedLink, 2)
      assert.equal(result.review.baselinePin.status, 'mismatch')
    }, ...resume)
    await blocked(truncated, result => assert.match(result.error, /at least one new review/), ...resume)
    await blocked(archived, result => assert.match(result.error, /must be supplied together/), '--previous-link-count', '1')
    await blocked(archived, result => assert.match(result.error, /positive integer/), ...resumeFlags(1.5, previous.chainSha256))

    await setRevenue(101)
    const differentPolicy = (await run('refresh', 'handoff/refresh.json')).reviewRecord
    assert.equal(differentPolicy.candidateReceiptSha256, ab.reviewRecord.candidateReceiptSha256)
    assert.notEqual(differentPolicy.reviewSha256, ab.reviewRecord.reviewSha256)
    await write('different-ab.json', differentPolicy)
    await blocked({ ...archived, reviewPaths: ['different-ab.json', 'bc.json'] }, result => {
      assert.equal(result.expectedPreviousChainSha256, previous.chainSha256)
      assert.notEqual(result.observedPreviousChainSha256, previous.chainSha256)
    }, ...resume)

    const cd = await revise('c', 'd', 103)
    await write('cd.json', cd.reviewRecord)
    const extended = { deliveries: ['a', 'b', 'c', 'd'], reviewPaths: ['ab.json', 'bc.json', 'cd.json'] }
    await write('chain.json', extended)
    const full = await chain()
    await write('chain.json', { ...extended, deliveries: ['archived-a', 'archived-b', 'c', 'd'] })
    assert.deepEqual(await chain(...resumeFlags(resumed.linkCount, resumed.chainSha256)),
      { ...full, previousLinkCount: 2, linkCount: 3, links: full.links.slice(2) })

    // Trace text reads separately from the independent inventory hash streams.
    const model = path.join(path.dirname(ab.variants[0].project),
      `${path.basename(ab.variants[0].project, '.pbip')}.SemanticModel`, 'definition', 'tables', 'Sales.tmdl')
    const trace = `
      import streams from 'node:fs'
      import fs from 'node:fs/promises'
      import path from 'node:path'
      import { syncBuiltinESMExports } from 'node:module'
      const [module, serialized, model] = process.argv.slice(1)
      const request = JSON.parse(serialized)
      const middle = path.join(request.deliveries[1], 'build-receipt.json')
      // The CLI reports realpath spelling while this trace rebuilds delivery paths from
      // os.tmpdir(). Windows 8.3 short names and junctions make those strings differ, so
      // compare the file each spelling resolves to instead of the raw path text.
      const spellings = new Map()
      const identity = file => {
        if (typeof file !== 'string') return file
        if (!spellings.has(file)) {
          try { spellings.set(file, streams.realpathSync.native(file)) } catch { spellings.set(file, path.resolve(file)) }
        }
        return spellings.get(file)
      }
      const modelPath = identity(model)
      const middlePath = identity(middle)
      const readFile = fs.readFile
      const createReadStream = streams.createReadStream
      let textReads = 0
      let inventoryReads = 0
      let middleReads = 0
      let corrupt = false
      streams.createReadStream = (file, ...options) => {
        if (identity(file) === modelPath) inventoryReads++
        return createReadStream(file, ...options)
      }
      fs.readFile = async (file, ...options) => {
        const filePath = identity(file)
        if (filePath === modelPath) textReads++
        if (filePath === middlePath && corrupt && ++middleReads === 2) await fs.appendFile(modelPath, '\\n')
        return readFile(file, ...options)
      }
      syncBuiltinESMExports()
      const { verifyReviewChain } = await import(module)
      const normal = await verifyReviewChain(request)
      const counts = { textReads, inventoryReads }
      // Replaying the same deliveries through their canonical spelling must account identically.
      const canonical = { ...request, deliveries: request.deliveries.map(identity) }
      const canonicalNormal = await verifyReviewChain(canonical)
      const canonicalCounts = { textReads: textReads - counts.textReads, inventoryReads: inventoryReads - counts.inventoryReads }
      corrupt = true
      const changed = await verifyReviewChain(request)
      console.log(JSON.stringify({ normal, counts, canonicalNormal, canonicalCounts, changed }))
    `
    const verifier = new URL('../src/review-record.mjs', import.meta.url).href
    const traced = await exec(process.execPath, ['--input-type=module', '-e', trace, verifier, JSON.stringify(request), model],
      { cwd: directory, timeout: 120_000 })
    const observed = JSON.parse(traced.stdout)
    assert.deepEqual(observed.normal, checked)
    assert.deepEqual(observed.counts, { textReads: 1, inventoryReads: 2 })
    assert.deepEqual(observed.canonicalNormal, checked)
    assert.deepEqual(observed.canonicalCounts, observed.counts)
    assert.equal(observed.changed.failedLink, 2)
    assert.equal(observed.changed.review.baseline.issues.find(issue => issue.path.endsWith('/Sales.tmdl'))?.code, 'modified')
  })

  await check('updates an existing PBIP import while preserving its report and all other files', async () => {
    const directory = path.join(workDir, 'existing report')
    await fs.mkdir(directory)
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory })).stdout)
    const file = name => path.join(directory, name)
    await fs.copyFile(new URL('../examples/sales-template-data.csv', import.meta.url), file('input.csv'))
    const manifest = { id: 'existing-sales', templateId: 'sales-executive', variants: [{ id: 'month', csv: 'input.csv' }] }
    await fs.writeFile(file('original.json'), JSON.stringify(manifest))
    const original = await run('batch', 'original.json', '--output', 'original', '--no-validate')
    const project = original.variants[0].project
    const projectDir = path.dirname(project)
    const name = path.basename(project, '.pbip')
    const relativeTable = path.join(`${name}.SemanticModel`, 'definition', 'tables', 'Sales.tmdl')
    const originalTable = path.join(projectDir, relativeTable)
    const originalText = await fs.readFile(originalTable, 'utf8')
    await fs.writeFile(originalTable, originalText.replace('Source = #table(', 'Source = Table.Buffer(#table(')
      .replace('\n\t\t\t\t    )\n\t\t\t\tin', '\n\t\t\t\t    ))\n\t\t\t\tin').replaceAll('\n', '\r\n'))
    const localCache = path.join(projectDir, `${name}.SemanticModel`, '.pbi')
    await fs.mkdir(localCache)
    await fs.writeFile(path.join(localCache, 'cache.abf'), 'old cache')
    await fs.writeFile(path.join(localCache, 'localSettings.json'), '{}')
    await fs.writeFile(path.join(localCache, 'daxQueries.json'), '{}')
    const snapshot = await treeBytes(projectDir)
    await fs.writeFile(file('adopt.json'), JSON.stringify({ ...manifest, projectPath: path.relative(directory, project) }))
    const strict = process.env.PBIP_FORGE_TMDL_DIR ? ['--require-tmdl'] : []
    const adopted = await run('batch', 'adopt.json', '--output', 'adopted', ...strict)
    assert.deepEqual(await treeBytes(projectDir), snapshot)
    const files = await treeBytes(path.dirname(adopted.variants[0].project))
    delete snapshot[path.relative(projectDir, path.join(localCache, 'cache.abf'))]
    delete snapshot[path.relative(projectDir, path.join(localCache, 'localSettings.json'))]
    assert.deepEqual(Object.keys(files).sort(), Object.keys(snapshot).sort())
    for (const [relative, bytes] of Object.entries(snapshot)) {
      if (relative !== relativeTable) assert.deepEqual(files[relative], bytes, relative)
    }
    assert.match(await fs.readFile(originalTable, 'utf8'), /Table.Buffer/)
    assert.doesNotMatch(files[relativeTable].toString(), /Table.Buffer/)
    assert.match(files[relativeTable].toString(), /125000/)
    await fs.copyFile(new URL('../examples/refresh/sales.csv', import.meta.url), file('input.csv'))
    await fs.writeFile(file('refresh.json'), JSON.stringify({ manifestPath: 'adopt.json', baselineDir: 'adopted', outputDir: 'current',
      requireTmdl: strict.length > 0, policy: { rowKeys: [{ table: 'Sales', columns: ['Date', 'Region', 'Channel'] }], maxRemovedKeyPercent: 0 } }))
    const refreshed = await run('refresh', 'refresh.json')
    assert.equal(refreshed.review.scope, 'data-only')
    assert.equal((await run('verify-output', 'current')).ok, true)
    await fs.writeFile(path.join(localCache, 'unappliedChanges.json'), '{}')
    await assert.rejects(run('batch', 'adopt.json', '--output', 'pending'), error => {
      assert.match(JSON.parse(error.stdout).error, /pending Power Query changes/)
      return true
    })
    await assert.rejects(fs.access(file('pending')), { code: 'ENOENT' })
    await fs.unlink(path.join(localCache, 'unappliedChanges.json'))
    await fs.writeFile(originalTable, originalText.replace('sourceColumn: Revenue', 'sourceColumn: Incompatible'))
    await assert.rejects(run('batch', 'adopt.json', '--output', 'invalid'), error => {
      assert.match(JSON.parse(error.stdout).error, /columns or types differ/)
      return true
    })
    await assert.rejects(fs.access(file('invalid')), { code: 'ENOENT' })
  })

  await check('event refresh advances a pinned retention report and applies policy before delivery', async () => {
    const directory = path.join(workDir, 'scheduled retention')
    await fs.mkdir(directory)
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory })).stdout)
    const events = new URL('../examples/retention-event-export.csv', import.meta.url)
    await fs.copyFile(events, path.join(directory, 'events.csv'))
    const map = new URL('../examples/retention-export-map.json', import.meta.url)
    await fs.copyFile(map, path.join(directory, 'map.json'))
    const from = '2026-02-02'
    await run('retention', 'events.csv', '--cohort-from', from, '--observed-before', '2026-02-23', '--column-map', 'map.json', '--output', 'last')
    const baseline = await run('verify-output', 'last')
    const job = {
      retention: { eventsPath: 'events.csv', cohortFrom: from, observedBefore: '2026-03-10',
        columnMap: JSON.parse(await fs.readFile(map, 'utf8')) },
      baselineDir: 'last', baselineReceiptSha256: baseline.receiptSha256, outputDir: 'current',
      requireTmdl: Boolean(process.env.PBIP_FORGE_TMDL_DIR),
      policy: { maxRemovedKeyPercent: 0, rowKeys: [{ table: 'Cohorts', columns: ['CohortWeek', 'Channel'],
        numericTotals: [{ column: 'NewUsers', maxAbsoluteDelta: '1' }] }] },
    }
    const invoke = async (overrides = {}) => {
      await fs.writeFile(path.join(directory, 'job.json'), JSON.stringify({ ...job, ...overrides }))
      return run('refresh', 'job.json')
    }
    const delivered = await invoke()
    assert.equal(delivered.ok, true, delivered.error)
    assert.equal(delivered.cohortUsers, 3)
    assert.equal(delivered.cohortRows, 2)
    assert.equal(delivered.review.scope, 'data-only')
    assert.equal(delivered.review.workflow, 'retention')
    assert.equal(delivered.review.baselinePin.status, 'matched')
    assert.equal(delivered.review.keyedTables[0].added, 1)
    assert.equal(delivered.review.keyedTables[0].numericTotals[0].delta, '1')
    for (const target of [delivered.project, delivered.csv, delivered.manifest, delivered.receipt]) {
      assert.ok(path.isAbsolute(target) && path.relative(delivered.outputDir, target).split(path.sep)[0] !== '..')
      await fs.access(target)
    }
    if (job.requireTmdl) assert.equal(delivered.validation.bindings.status, 'passed')
    assert.equal((await run('verify-output', 'current')).ok, true)
    assert.equal((await run('verify-output', 'last')).receiptSha256, baseline.receiptSha256)
    const rowKeys = structuredClone(job.policy.rowKeys)
    rowKeys[0].numericTotals[0].maxAbsoluteDelta = '0'
    await assert.rejects(invoke({ outputDir: 'blocked', policy: { ...job.policy, rowKeys } }), error => {
      assert.equal(error.code, 1)
      const result = JSON.parse(error.stdout)
      assert.equal(result.phase, 'review')
      assert.equal(result.review.numericIssues[0].code, 'numeric-delta-limit')
      return true
    })
    await assert.rejects(fs.access(path.join(directory, 'blocked')), { code: 'ENOENT' })
  })

  await check('retention receipts guard observation dates even when generated report files match', async () => {
    const directory = path.join(workDir, 'retention date review')
    await fs.mkdir(directory)
    const eventsPath = fileURLToPath(new URL('../examples/retention-events.csv', import.meta.url))
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory })).stdout)
    const start = '2026-02-02'
    const cutoff = '2026-03-10'
    await run('retention', eventsPath, '--cohort-from', start, '--observed-before', cutoff, '--output', 'last')
    const baseline = await run('verify-output', 'last')
    assert.deepEqual(baseline.retentionWindow, { cohortFrom: start, observedBefore: cutoff })
    const job = { baselineDir: 'last', baselineReceiptSha256: baseline.receiptSha256,
      retention: { eventsPath, cohortFrom: start, observedBefore: cutoff } }
    const refresh = async (outputDir, input, overrides = {}) => {
      await fs.writeFile(path.join(directory, 'job.json'), JSON.stringify({ ...job, outputDir,
        retention: { ...job.retention, ...input }, ...overrides }))
      return run('refresh', 'job.json')
    }
    const rejects = async (name, input, code) => {
      await assert.rejects(refresh(name, input), error => {
        assert.equal(error.code, 1)
        const result = JSON.parse(error.stdout)
        assert.equal(result.phase, 'review')
        assert.equal(result.review.scope, 'review-required')
        assert.equal(result.review.retentionWindow.issues[0].code, code)
        assert.match(result.review.reviewMarkdown, /Retention window/)
        if (code === 'observation-cutoff-rewound') assert.deepEqual(result.review.files, [])
        return true
      })
      await assert.rejects(fs.access(path.join(directory, name)), { code: 'ENOENT' })
    }
    await rejects('rewound', { observedBefore: '2026-03-09' }, 'observation-cutoff-rewound')
    await rejects('changed-start', { cohortFrom: '2026-01-26' }, 'cohort-start-changed')

    const advanced = await refresh('advanced', { observedBefore: '2026-03-11' })
    assert.deepEqual(advanced.review.files, [])
    assert.equal(advanced.review.scope, 'data-only')
    assert.equal(advanced.review.retentionWindow.status, 'checked')
    assert.deepEqual((await run('verify-output', 'advanced')).retentionWindow, { cohortFrom: start, observedBefore: '2026-03-11' })

    await fs.cp(path.join(directory, 'last'), path.join(directory, 'legacy'), { recursive: true })
    const oldReceipt = path.join(directory, 'legacy', 'build-receipt.json')
    const contents = JSON.parse(await fs.readFile(oldReceipt, 'utf8'))
    delete contents.retentionWindow
    await fs.writeFile(oldReceipt, JSON.stringify(contents))
    const legacy = await run('verify-output', 'legacy')
    assert.equal(legacy.ok, true)
    assert.equal(legacy.retentionWindow, undefined)
    const recovered = await refresh('legacy-update', {}, { baselineDir: 'legacy', baselineReceiptSha256: legacy.receiptSha256 })
    assert.equal(recovered.ok, true, recovered.error)
    assert.equal(recovered.review.retentionWindow.status, 'unavailable')
    assert.ok(recovered.warnings.some(warning => /Legacy baseline receipt/.test(warning)))
    await assert.rejects(run('compare-output', 'last', 'legacy', '--expect-data-only'), error => {
      const result = JSON.parse(error.stdout)
      assert.equal(error.code, 1)
      assert.equal(result.retentionWindow.issues[0].code, 'candidate-window-missing')
      return true
    })
    await fs.writeFile(oldReceipt, JSON.stringify({ ...contents, retentionWindow: { cohortFrom: start, observedBefore: '2026-02-30' } }))
    await assert.rejects(run('verify-output', 'legacy'), error => {
      assert.match(JSON.parse(error.stdout).error, /invalid retention window/)
      return true
    })
    assert.equal((await run('verify-output', 'last')).receiptSha256, baseline.receiptSha256)
  })

  await check('delivery comparison explains measure, binding and layout changes and flags tampering', async () => {
    const root = path.join(workDir, 'version review')
    await fs.mkdir(root)
    const csv = path.join(root, 'orders.csv')
    const definition = path.join(root, 'template.json')
    const manifest = path.join(root, 'batch.json')
    const versions = { id: 'stable-report', template: 'template.json', table: 'Sales', variants: [{ id: 'current', csv: 'orders.csv' }] }
    const data = amount => fs.writeFile(csv, `Date,ProductKey,Region,Amount\n2024-01-05,1,North,${amount}\n`)
    const command = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: root })).stdout)
    const build = async (name) => {
      await command('batch', manifest, '--output', name, '--no-validate')
      return name
    }
    await fs.writeFile(definition, JSON.stringify(spec))
    await fs.writeFile(manifest, JSON.stringify(versions))
    await data(100)
    const baseline = await build('baseline')
    await data(200)
    const fresh = await build('new data')

    const delta = await command('compare-output', baseline, fresh, '--expect-data-only')
    assert.equal(delta.scope, 'data-only')
    assert.deepEqual(delta.inputs.map(({ id, code }) => [id, code]), [['current', 'modified']])
    assert.equal(delta.files.length, 1)
    const [file] = delta.files
    assert.equal(file.area, 'embedded-data')
    assert.deepEqual([file.beforeRows, file.afterRows], [1, 1])
    assert.match(file.path, /\/tables\/Sales\.tmdl$/)
    assert.deepEqual(file.rowChanges, { status: 'compared', beforeRows: 1, afterRows: 1,
      retained: 0, added: 1, removed: 1, removedPercent: 100 })

    const altered = structuredClone(spec)
    const salesMeasures = altered.model.tables[1].measures
    salesMeasures[0].expression = "VAR Total = SUM('Sales'[Amount])\n\nRETURN Total + 1"
    salesMeasures[0].format = '0.00'
    salesMeasures.splice(1, 1, { name: "Owner's QA", expression: '[Total Sales]' })
    altered.pages[0].title = 'New layout title'
    altered.pages[0].visuals[0].values = ["Sales[Owner's QA]"]
    altered.pages[0].visuals[0].width = 250
    await fs.writeFile(definition, JSON.stringify(altered))
    const review = await build('formula and layout')
    const changed = await command('compare-output', fresh, review)
    assert.equal(changed.scope, 'review-required')
    for (const [flags, expected] of [[['--expect-data-ony'], /Unknown option/], [['--overwrite'], /Unsupported compare-output option/],
      [['extra-directory'], /exactly two delivery directories/]]) {
      await assert.rejects(command('compare-output', fresh, review, ...flags), error => {
        assert.equal(error.code, 1)
        const result = JSON.parse(error.stdout)
        assert.equal(result.ok, false)
        assert.match(result.error, expected)
        return true
      })
    }
    assert.deepEqual(changed.inputs, [])
    const model = changed.files.find(entry => entry.path === file.path && entry.area === 'model')
    assert.ok(model)
    assert.deepEqual(model.details.map(({ name, code, property }) => [name, code, property]), [
      ['Total Sales', 'modified', 'expression'], ['Total Sales', 'modified', 'formatString'],
      ['Average Sale', 'removed', undefined], ["Owner's QA", 'added', undefined],
    ])
    assert.equal(model.details[0].before, "SUM('Sales'[Amount])")
    assert.equal(model.details[0].after, salesMeasures[0].expression)
    assert.equal(model.details[1].after, '0.00')
    const page = changed.files.find(entry => entry.area === 'report' && entry.path.endsWith('/page.json'))
    assert.deepEqual(page.details, [{ pointer: '/displayName', kind: 'property', code: 'modified',
      before: 'Overview', after: 'New layout title' }])
    const visual = changed.files.find(entry => entry.details?.some(detail => detail.kind === 'binding'))
    assert.equal(visual.visual.title, 'Revenue')
    const binding = visual.details.find(detail => detail.pointer.endsWith('/Measure/Property'))
    assert.equal(binding.before, 'Total Sales')
    assert.equal(binding.after, "Owner's QA")
    assert.ok(visual.details.some(detail => detail.kind === 'layout' && detail.pointer === '/position/width' && detail.after === 250))
    const impact = model.affectedVisuals.find(entry => entry.name === 'Total Sales')
    assert.ok(impact.baseline.references.some(reference => reference.file === visual.path
      && reference.pointer === binding.pointer && reference.page === 'Overview'))
    assert.equal(impact.baseline.visualCount, 2)
    assert.equal(impact.candidate.visualCount, 1)
    assert.ok(impact.candidate.references.every(reference => reference.file !== visual.path))
    assert.equal(impact.indirect.baseline.visualCount, 0)
    assert.equal(impact.indirect.candidate.visualCount, 1)
    assert.ok(impact.indirect.candidate.references.some(reference => reference.file === visual.path
      && reference.chain.map(measure => measure.name).join(' > ') === "Total Sales > Owner's QA"))
    assert.ok(model.affectedVisuals.find(entry => entry.name === "Owner's QA").candidate.references
      .some(reference => reference.file === visual.path && reference.page === 'New layout title'))
    await assert.rejects(command('compare-output', fresh, review, '--expect-data-only'), error => {
      const rejected = JSON.parse(error.stdout)
      assert.equal(rejected.scope, 'review-required')
      assert.equal(rejected.candidate.ok, true)
      assert.equal(error.code, 1)
      return true
    })
    await assert.rejects(exec(process.execPath, [cli, 'compare-output', fresh, review, '--expect-data-only', '--markdown'], { cwd: root }), error => {
      assert.equal(error.code, 1)
      assert.match(error.stdout, /Blocked by review checks/)
      assert.match(error.stdout, /Visual impact/)
      assert.match(error.stdout, /Data-only updates \| Stable report and model definition \| Blocked/)
      assert.doesNotMatch(error.stdout, /RETURN Total|SUM\(/)
      assert.ok(!error.stdout.includes(root))
      return true
    })

    versions.variants.push({ id: 'added', csv: 'orders.csv' })
    await fs.writeFile(manifest, JSON.stringify(versions))
    const extended = await build('new variant')
    const added = await command('compare-output', review, extended)
    assert.equal(added.scope, 'review-required')
    assert.deepEqual(added.inputs.map(({ id, code }) => [id, code]), [['added', 'added']])
    assert.ok(added.files.some(item => item.code === 'added' && item.area === 'project'))
    const removed = await command('compare-output', extended, review)
    assert.ok(removed.files.some(item => item.code === 'removed' && item.area === 'project'))
    const removedRows = removed.files.filter(item => item.code === 'removed' && item.rowChanges)
    assert.equal(removedRows.length, 2)
    assert.ok(removedRows.every(item => item.rowChanges.removedPercent === 100))

    await fs.appendFile(path.join(root, review, file.path), '\n// edited after build\n')
    await assert.rejects(command('compare-output', fresh, review), error => {
      const rejected = JSON.parse(error.stdout)
      assert.equal(rejected.scope, undefined)
      assert.equal(rejected.baseline.ok, true)
      assert.equal(rejected.candidate.ok, false)
      assert.deepEqual(rejected.candidate.issues.map(item => [item.code, item.path]), [['modified', file.path]])
      assert.equal(error.code, 1)
      return true
    })
    await assert.rejects(exec(process.execPath, [cli, 'compare-output', fresh, review, '--markdown'], { cwd: root }), error => {
      assert.equal(error.code, 1)
      assert.match(error.stdout, /Comparison incomplete/)
      assert.match(error.stdout, /Candidate \| Unverified/)
      assert.match(error.stdout, /Receipt issues/)
      assert.ok(!error.stdout.includes(root))
      return true
    })
  })

  await check('Markdown review bounds lists and neutralizes formatting in filenames and visual titles', async () => {
    const files = Array.from({ length: 43 }, (_, index) => ({ path: `reports/file-${index}.json`, area: 'report', code: 'modified' }))
    files[0].visual = { title: '<script>alert(0)</script> | [link](https://example.com)\n# Heading @somebody' }
    const output = renderReviewMarkdown({ ok: true, scope: 'review-required', files, inputs: [] })
    assert.match(output, /\*\*Review required\*\*/)
    assert.match(output, /Showing 40 of 43 entries/)
    assert.match(output, /&#60;script&#62;/)
    assert.match(output, /&#124; &#91;link&#93;/)
    assert.doesNotMatch(output, /<script>|https:\/\/example\.com|\n# Heading|@somebody/)
    assert.doesNotMatch(output, /file-42/)
  })

  await check('row removal policy detects replacement with unchanged counts and preserves duplicate multiplicity', async () => {
    const directory = path.join(workDir, 'row comparison')
    await fs.mkdir(directory)
    const template = path.join(directory, 'template.json')
    const filename = path.join(directory, 'rows.csv')
    const manifest = path.join(directory, 'batch.json')
    await fs.writeFile(template, JSON.stringify(spec))
    await fs.writeFile(manifest, JSON.stringify({ id: 'row-review', template: 'template.json', table: 'Sales',
      variants: [{ id: 'sample', csv: 'rows.csv' }] }))
    const command = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory })).stdout)
    const build = async (name, values) => {
      await fs.writeFile(filename, 'Date,ProductKey,Region,Amount\n'
        + values.map(value => `2024-01-05,1,"Private #(lf) Test Area",${value}\n`).join(''))
      await command('batch', manifest, '--output', name, '--no-validate')
      return name
    }
    const baseline = await build('baseline', [1, 1, 2])
    const appended = await build('appended', [2, 3, 1, 1])
    const extension = await command('compare-output', baseline, appended, '--max-removed-row-percent', '0')
    assert.equal(extension.scope, 'data-only')
    assert.deepEqual(extension.rowPolicy.violations, [])
    assert.deepEqual(extension.files[0].rowChanges, { status: 'compared', beforeRows: 3, afterRows: 4,
      retained: 3, added: 1, removed: 0, removedPercent: 0 })
    assert.doesNotMatch(JSON.stringify(extension), /Private .*Test Area/)

    const replaced = await build('replaced', [2, 3, 1])
    const result = await command('compare-output', baseline, replaced, '--max-removed-row-percent', '34')
    assert.deepEqual(result.files[0].rowChanges, { status: 'compared', beforeRows: 3, afterRows: 3,
      retained: 2, added: 1, removed: 1, removedPercent: 100 / 3 })
    await command('compare-output', baseline, replaced, '--max-removed-row-percent', String(100 / 3))
    await assert.rejects(command('compare-output', baseline, replaced, '--max-removed-row-percent', '33'), error => {
      const failure = JSON.parse(error.stdout)
      assert.equal(error.code, 1)
      assert.equal(failure.scope, 'data-only')
      assert.deepEqual(failure.rowPolicy.violations, [{ path: result.files[0].path, code: 'removed-row-limit', removedPercent: 100 / 3 }])
      return true
    })

    const altered = structuredClone(spec)
    altered.model.tables[1].columns.find(column => column.name === 'Amount').type = 'int64'
    await fs.writeFile(template, JSON.stringify(altered))
    const schema = await build('schema', [1, 1, 2])
    await assert.rejects(command('compare-output', baseline, schema, '--max-removed-row-percent', '100'), error => {
      const failure = JSON.parse(error.stdout)
      assert.equal(error.code, 1)
      assert.deepEqual(failure.files[0].rowChanges, { status: 'unavailable', reason: 'different-schema' })
      assert.equal(failure.rowPolicy.violations[0].code, 'row-comparison-unavailable')
      return true
    })
  })

  await check('business key reconciliation separates corrected values from removed keys and rejects invalid keys', async () => {
    const directory = path.join(workDir, 'business-key review')
    await fs.mkdir(directory)
    const renamed = structuredClone(spec)
    const columnName = 'Region, "Area"'
    Object.assign(renamed.model.tables[1].columns.find(column => column.name === 'Region'), { name: columnName, sourceName: 'CSV Area' })
    renamed.model.roles[0].tables.Sales = `[${columnName}] = "North"`
    renamed.pages[0].visuals[1].category = `Sales[${columnName}]`
    renamed.pages[1].visuals[0].values[2] = `Sales[${columnName}]`
    await fs.writeFile(path.join(directory, 'template.json'), JSON.stringify(renamed))
    await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ id: 'key-review', template: 'template.json', table: 'Sales',
      variants: [{ id: 'sample', csv: 'input.csv' }] }))
    const config = path.join(directory, 'row keys.json')
    const keys = columns => fs.writeFile(config, '\uFEFF' + JSON.stringify([{ table: 'Sales', columns }]))
    await keys(['Date', columnName])
    const command = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory })).stdout)
    const build = async (name, rows) => {
      const quote = value => `"${value.replaceAll('"', '""')}"`
      await fs.writeFile(path.join(directory, 'input.csv'), 'Date,ProductKey,CSV Area,Amount\r\n'
        + rows.map(([region, amount]) => `2024-01-05,1,${quote(region)},${amount}\r\n`).join(''))
      await command('batch', 'manifest.json', '--output', name, '--no-validate')
      return name
    }
    const privateKey = 'Private "key", #(#)(lf)\r\nexample'
    const baseline = await build('baseline', [[privateKey, 1], ['South', 5]])
    const updated = await build('updated', [['South', 5], [privateKey, 2], ['East', 7]])
    const compare = (before, after, ...args) => command('compare-output', before, after, '--row-keys', config, ...args)
    const ready = await compare(baseline, updated, '--expect-data-only', '--max-removed-key-percent', '0')
    const [summary] = ready.keyedTables
    assert.deepEqual([summary.beforeRows, summary.afterRows, summary.unchanged, summary.updated, summary.added, summary.removed], [2, 3, 1, 1, 1, 0])
    assert.deepEqual(summary.changedColumns, [{ column: 'Amount', rows: 1 }])
    assert.deepEqual(ready.keyPolicy.violations, [])
    assert.equal(ready.files[0].rowChanges.removed, 1)
    assert.doesNotMatch(JSON.stringify(ready), /Private/)

    const replaced = await build('replaced', [[privateKey, 2], ['East', 7]])
    const accepted = await compare(baseline, replaced, '--max-removed-key-percent', '50')
    assert.equal(accepted.keyedTables[0].removed, 1)
    await assert.rejects(compare(baseline, replaced, '--max-removed-key-percent', '49.9'), error => {
      const result = JSON.parse(error.stdout)
      assert.equal(error.code, 1)
      assert.equal(result.keyPolicy.violations[0].code, 'removed-key-limit')
      assert.equal(result.keyPolicy.violations[0].removedPercent, 50)
      return true
    })

    const duplicate = await build('duplicate', [[privateKey, 1], [privateKey, 2]])
    const empty = await build('empty', [['', 1]])
    for (const [candidate, reason] of [[duplicate, 'duplicate-key'], [empty, 'empty-key']]) {
      await assert.rejects(compare(baseline, candidate), error => {
        const [result] = JSON.parse(error.stdout).keyedTables
        assert.equal(result.status, 'unavailable')
        assert.equal(result.side, 'candidate')
        assert.equal(result.reason, reason)
        return true
      })
    }
    await assert.rejects(compare(duplicate, duplicate), error => {
      const result = JSON.parse(error.stdout)
      assert.equal(result.scope, 'identical')
      assert.equal(result.keyedTables[0].reason, 'duplicate-key')
      assert.equal(result.keyedTables[0].side, 'baseline')
      return true
    })
    await keys(['Region'])
    await assert.rejects(compare(baseline, updated), error => {
      const [result] = JSON.parse(error.stdout).keyedTables
      assert.equal(result.reason, 'missing-key-column')
      assert.deepEqual(result.columnsMissing, ['Region'])
      return true
    })
    await fs.writeFile(config, JSON.stringify([{ table: 'Missing', columns: ['Date'] }]))
    await assert.rejects(compare(baseline, updated, '--max-removed-key-percent', '100'), error => {
      const result = JSON.parse(error.stdout)
      assert.equal(result.keyedTables[0].reason, 'table-not-found')
      assert.equal(result.keyPolicy.violations[0].code, 'key-comparison-unavailable')
      return true
    })
    await assert.rejects(command('compare-output', baseline, updated, '--max-removed-key-percent', '0'), error => {
      assert.match(JSON.parse(error.stdout).error, /requires rowKeys/)
      return true
    })
  })

  await check('numeric controls compare exact decimal totals and distinguish blank data from zero', async () => {
    const directory = path.join(workDir, 'numeric controls')
    await fs.mkdir(directory)
    const definition = structuredClone(spec)
    definition.model.tables[1].columns.push({ name: 'Scientific', type: 'double' }, { name: 'Estimated', type: 'double' })
    await fs.writeFile(path.join(directory, 'template.json'), JSON.stringify(definition))
    await fs.writeFile(path.join(directory, 'manifest.json'), JSON.stringify({ id: 'total-review', template: 'template.json', table: 'Sales',
      variants: [{ id: 'sample', csv: 'input.csv' }] }))
    const config = path.join(directory, 'row-keys.json')
    const command = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory })).stdout)
    const build = async (name, amount) => {
      await fs.writeFile(path.join(directory, 'input.csv'), 'Date,ProductKey,Region,Amount,Scientific,Estimated\n'
        + `2024-01-05,1,North,${amount},1e-7,\n2024-01-05,1,South,0.2,2e-7,\n2024-01-05,1,East,-0.3,-3e-7,\n`
        + '2024-01-05,1,West,,,\n')
      await command('batch', 'manifest.json', '--output', name, '--no-validate')
      return name
    }
    const baseline = await build('baseline', '0.1')
    const candidate = await build('candidate', '0.2')
    const compare = async (numericTotals, reverse = false) => {
      await fs.writeFile(config, JSON.stringify([{ table: 'Sales', columns: ['Date', 'Region'], numericTotals }]))
      return command('compare-output', reverse ? candidate : baseline, reverse ? baseline : candidate,
        '--row-keys', config, '--max-removed-key-percent', '0')
    }
    const accepted = await compare([{ column: 'Amount', maxAbsoluteDelta: '0.10' }, { column: 'Scientific', maxAbsoluteDelta: 0 }, { column: 'Estimated' }])
    const [summary] = accepted.keyedTables
    assert.equal(summary.removed, 0)
    const [amount, scientific, empty] = summary.numericTotals
    assert.deepEqual(amount, { column: 'Amount', status: 'compared', baseline: { sum: '0', observed: 3, blank: 1 },
      candidate: { sum: '0.1', observed: 3, blank: 1 }, delta: '0.1', clearedValues: 0, filledValues: 0, maxAbsoluteDelta: '0.1' })
    assert.equal(scientific.baseline.sum, '0')
    assert.equal(scientific.delta, '0')
    assert.deepEqual(empty.baseline, { sum: null, observed: 0, blank: 4 })
    assert.equal(empty.delta, null)
    const reverse = await compare([{ column: 'Amount', maxAbsoluteDelta: 0.1 }], true)
    assert.equal(reverse.keyedTables[0].numericTotals[0].delta, '-0.1')
    await assert.rejects(compare([{ column: 'Amount', maxAbsoluteDelta: '0.099999999999999999999' },
      { column: 'Estimated', maxAbsoluteDelta: '0' }, { column: 'Region' }, { column: 'Missing' }]), error => {
      const result = JSON.parse(error.stdout)
      assert.equal(error.code, 1)
      assert.deepEqual(result.keyPolicy.violations, [])
      assert.deepEqual(result.numericIssues.map(({ column, code }) => [column, code]), [
        ['Amount', 'numeric-delta-limit'], ['Estimated', 'numeric-total-unavailable'],
        ['Region', 'non-numeric-column'], ['Missing', 'missing-numeric-column'],
      ])
      return true
    })
  })

  await check('numeric policies catch lost observations hidden by unchanged totals and business keys', async () => {
    const directory = path.join(workDir, 'numeric observations')
    await fs.mkdir(directory)
    const file = name => path.join(directory, name)
    const manifest = { id: 'quality-observations', templateId: 'supplier-quality', variants: [{ id: 'review', csv: 'source.csv' }] }
    await fs.writeFile(file('manifest.json'), JSON.stringify(manifest))
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory })).stdout)
    const quality = (supplier, downtime) => `2026-01-01,${supplier},East,1,100,${downtime}`
    const setRows = (...rows) => fs.writeFile(file('source.csv'),
      'Period,Supplier,Plant,Defects,ObservedUnits,DowntimeMinutes\n' + rows.join('\n') + '\n')
    const a = 'PRIVATE-alpha-supplier', b = 'PRIVATE-beta-supplier', c = 'PRIVATE-gamma-supplier'
    await setRows(quality(a, 90), quality(b, 0), quality(c, ''))
    await run('batch', 'manifest.json', '--output', 'last', '--no-validate')
    const prior = await run('verify-output', 'last')
    await setRows(quality(a, ''), quality(b, 0), quality(c, 90))
    await run('batch', 'manifest.json', '--output', 'with-gap', '--no-validate')

    const key = { table: 'Quality', columns: ['Period', 'Supplier', 'Plant'] }
    const limit = { column: 'DowntimeMinutes', maxAbsoluteDelta: '0', maxClearedValues: 0 }
    const rowKeys = totals => [{ ...key, numericTotals: totals }]
    const compare = async (config, candidate = 'with-gap') => {
      await fs.writeFile(file('keys.json'), JSON.stringify(config))
      return run('compare-output', 'last', candidate, '--expect-data-only', '--row-keys', 'keys.json', '--max-removed-key-percent', '0')
    }
    await assert.rejects(compare(rowKeys([limit])), error => {
      assert.equal(error.code, 1)
      const result = JSON.parse(error.stdout)
      const [table] = result.keyedTables
      const [column] = table.numericTotals
      assert.equal(table.removed, 0)
      assert.deepEqual(column.baseline, column.candidate)
      assert.equal(column.delta, '0')
      assert.equal(column.clearedValues, 1)
      assert.equal(column.filledValues, 1)
      assert.equal(result.numericIssues[0].code, 'numeric-cleared-values-limit')
      assert.doesNotMatch(error.stdout, /PRIVATE-(?:alpha|beta|gamma)-supplier/)
      return true
    })
    const accepted = await compare(rowKeys([{ ...limit, maxClearedValues: 1 }]))
    assert.equal(accepted.ok, true)

    const job = { manifestPath: 'manifest.json', baselineDir: 'last', baselineReceiptSha256: prior.receiptSha256,
      outputDir: 'blocked', policy: { maxRemovedKeyPercent: 0, rowKeys: rowKeys([limit]) } }
    await fs.writeFile(file('job.json'), JSON.stringify(job))
    await assert.rejects(run('refresh', 'job.json'), error => {
      assert.equal(error.code, 1)
      const { phase, review } = JSON.parse(error.stdout)
      assert.equal(phase, 'review')
      assert.match(review.reviewMarkdown, /Numeric observation changes/)
      assert.match(review.reviewMarkdown, /numeric-cleared-values-limit/)
      return true
    })
    await assert.rejects(fs.access(file('blocked')), { code: 'ENOENT' })

    await setRows(quality(a, ''), quality(b, ''), quality(c, 91), quality('New supplier', ''))
    await run('batch', 'manifest.json', '--output', 'other-drift', '--no-validate')
    await assert.rejects(compare(rowKeys([limit]), 'other-drift'), error => {
      const result = JSON.parse(error.stdout)
      const [table] = result.keyedTables
      assert.equal(table.added, 1)
      assert.equal(table.numericTotals[0].clearedValues, 2)
      assert.deepEqual(result.numericIssues.map(issue => issue.code), ['numeric-delta-limit', 'numeric-cleared-values-limit'])
      return true
    })
    for (const [config, pattern] of [
      [[{ ...key, numericTotal: [limit] }], /Unknown row key option: numericTotal/],
      [rowKeys([{ column: limit.column, maxCleardValues: 0 }]), /Unknown numericTotals option.*maxCleardValues/],
      [rowKeys([{ ...limit, maxClearedValues: 0.5 }]), /must be a nonnegative integer/],
    ]) {
      await assert.rejects(compare(config), error => {
        assert.equal(error.code, 1)
        assert.match(JSON.parse(error.stdout).error, pattern)
        return true
      })
    }
    assert.equal((await run('verify-output', 'last')).receiptSha256, prior.receiptSha256)
  })

  await check('per-key numeric limits detect offsetting changes and enforce exact decimal boundaries', async () => {
    const directory = path.join(workDir, 'per-key numeric changes')
    await fs.mkdir(directory)
    const file = name => path.join(directory, name)
    const manifest = { id: 'quality-per-key', templateId: 'supplier-quality', variants: [{ id: 'review', csv: 'source.csv' }] }
    await fs.writeFile(file('manifest.json'), JSON.stringify(manifest))
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: directory })).stdout)
    const setRows = (a, b, c = '') => fs.writeFile(file('source.csv'), 'Period,Supplier,Plant,Defects,ObservedUnits,DowntimeMinutes\n'
      + `2026-01-01,PRIVATE-supplier-a,East,1,100,${a}\n2026-01-01,PRIVATE-supplier-b,East,1,100,${b}\n2026-01-01,PRIVATE-supplier-c,East,1,100,${c}\n`)
    const build = name => run('batch', 'manifest.json', '--output', name, '--no-validate')
    await setRows('40.1', '60.2')
    await build('baseline')
    const baseline = await run('verify-output', 'baseline')
    await setRows('40.4', '59.9')
    await build('balanced')
    const rowKeys = limit => [{ table: 'Quality', columns: ['Period', 'Supplier', 'Plant'], numericTotals: [{
      column: 'DowntimeMinutes', maxAbsoluteDelta: '0', maxAbsoluteRowDelta: limit,
    }] }]
    const compare = async (limit, candidate = 'balanced') => {
      await fs.writeFile(file('keys.json'), JSON.stringify(rowKeys(limit)))
      return run('compare-output', 'baseline', candidate, '--expect-data-only', '--row-keys', 'keys.json', '--max-removed-key-percent', '0')
    }
    const accepted = await compare('0.3')
    const [total] = accepted.keyedTables[0].numericTotals
    assert.equal(total.delta, '0')
    assert.deepEqual(total.rowDelta, { comparedRows: 2, exceededRows: 0, largestAbsoluteDelta: '0.3' })
    const identical = await compare(0, 'baseline')
    assert.deepEqual(identical.keyedTables[0].numericTotals[0].rowDelta, { comparedRows: 2, exceededRows: 0, largestAbsoluteDelta: '0' })

    const below = '0.299999999999999999999'
    await assert.rejects(compare(below), error => {
      assert.equal(error.code, 1)
      const report = JSON.parse(error.stdout)
      assert.deepEqual(report.keyedTables[0].numericTotals[0].rowDelta, { comparedRows: 2, exceededRows: 2, largestAbsoluteDelta: '0.3' })
      assert.equal(report.keyedTables[0].numericTotals[0].maxAbsoluteRowDelta, below)
      assert.deepEqual(report.numericIssues.map(issue => issue.code), ['numeric-row-delta-limit'])
      assert.doesNotMatch(error.stdout, /PRIVATE-supplier/)
      return true
    })

    const job = { manifestPath: 'manifest.json', baselineDir: 'baseline', baselineReceiptSha256: baseline.receiptSha256,
      outputDir: 'blocked', policy: { maxRemovedKeyPercent: 0, rowKeys: rowKeys(below) } }
    await fs.writeFile(file('job.json'), JSON.stringify(job))
    await assert.rejects(run('refresh', 'job.json'), error => {
      assert.equal(error.code, 1)
      const result = JSON.parse(error.stdout)
      assert.equal(result.phase, 'review')
      assert.match(result.review.reviewMarkdown, /Per-key numeric changes/)
      assert.match(result.review.reviewMarkdown, /numeric-row-delta-limit/)
      return true
    })
    await assert.rejects(fs.access(file('blocked')), { code: 'ENOENT' })

    await setRows('', '', '100.3')
    await build('no-overlap')
    await assert.rejects(compare('0.3', 'no-overlap'), error => {
      const result = JSON.parse(error.stdout)
      assert.deepEqual(result.numericIssues.map(issue => issue.code), ['numeric-row-delta-unavailable'])
      assert.deepEqual(result.keyedTables[0].numericTotals[0].rowDelta, { comparedRows: 0, exceededRows: 0, largestAbsoluteDelta: null })
      return true
    })
    await assert.rejects(compare('-0.01'), error => {
      assert.match(JSON.parse(error.stdout).error, /maxAbsoluteRowDelta.*nonnegative/)
      return true
    })
    assert.equal((await run('verify-output', 'baseline')).receiptSha256, baseline.receiptSha256)
  })

  await check('local keyed review identifies exact TMDL lines after reordering and bounds the evidence', async () => {
    const directory = path.join(workDir, 'row locations')
    await fs.mkdir(directory)
    const file = name => path.join(directory, name)
    const table = { name: 'Ledger', columns: [{ name: 'RecordKey', type: 'string' }, { name: 'Amount', type: 'double' }], rows: [['placeholder', 0]] }
    await fs.writeFile(file('template.json'), JSON.stringify({ name: 'Ledger', model: { tables: [table] } }))
    const manifest = { id: 'row-locations', template: 'template.json', table: 'Ledger', variants: [{ id: 'main', csv: 'source.csv' }] }
    await fs.writeFile(file('manifest.json'), JSON.stringify(manifest))
    await fs.writeFile(file('keys.json'), JSON.stringify([{ table: 'Ledger', columns: ['RecordKey'],
      numericTotals: [{ column: 'Amount', maxAbsoluteRowDelta: 0, maxClearedValues: 0 }] }]))
    const run = (...args) => exec(process.execPath, [cli, ...args], { cwd: directory })
    const records = Array.from({ length: 25 }, (_, index) => `PRIVATE-${index}`)
    const build = async (name, rows) => {
      await fs.writeFile(file('source.csv'), 'RecordKey,Amount\n' + rows.join('\n') + '\n')
      await run('batch', 'manifest.json', '--output', name, '--no-validate', '--json')
    }
    await build('baseline', [...records.map(key => `${key},10`), 'PRIVATE-clear,8', 'PRIVATE-remove,7'])
    await build('candidate', ['PRIVATE-clear,', ...records.slice().reverse().map(key => `${key},11`)])
    const compare = (candidate, ...flags) => run('compare-output', 'baseline', candidate, '--row-keys', 'keys.json', ...flags)
    const rejected = async (candidate, ...flags) => {
      try { await compare(candidate, '--json', ...flags) } catch (error) {
        assert.equal(error.code, 1)
        assert.doesNotMatch(error.stdout, /PRIVATE-/)
        return JSON.parse(error.stdout)
      }
      assert.fail('Expected keyed comparison to be blocked')
    }
    const report = await rejected('candidate')
    assert.equal(report.keyedTables[0].locations, undefined)
    assert.equal(report.keyedTables[0].numericTotals[0].locations, undefined)

    const detailed = await rejected('candidate', '--row-locations')
    const [entry] = detailed.keyedTables
    const [total] = entry.numericTotals
    const readLines = async (name, relative) => (await fs.readFile(path.join(directory, name, relative), 'utf8')).split('\n')
    const before = await readLines('baseline', entry.baselinePath)
    const after = await readLines('candidate', entry.candidatePath)
    const lineOf = (lines, key) => lines.findIndex(line => line.trim().startsWith('{') && line.includes(`"${key}"`)) + 1
    assert.equal(total.rowDelta.exceededRows, 25)
    assert.deepEqual(total.locations.aboveLimit, records.slice(0, 20).map(key => ({ baselineLine: lineOf(before, key), candidateLine: lineOf(after, key) })))
    assert.ok(total.locations.aboveLimit.every(({ baselineLine, candidateLine }) => baselineLine > 0 && candidateLine > 0))
    assert.deepEqual(total.locations.cleared, [{ baselineLine: lineOf(before, 'PRIVATE-clear'), candidateLine: lineOf(after, 'PRIVATE-clear') }])
    assert.deepEqual(entry.locations.removedBaselineLines, [lineOf(before, 'PRIVATE-remove')])

    await build('duplicates', ['PRIVATE-duplicate,1', 'PRIVATE-other,2', 'PRIVATE-duplicate,3'])
    const duplicate = (await rejected('duplicates', '--row-locations')).keyedTables[0]
    assert.equal(duplicate.reason, 'duplicate-key')
    assert.equal(duplicate.side, 'candidate')
    const duplicateLines = (await readLines('duplicates', duplicate.candidatePath))
      .flatMap((line, index) => line.includes('"PRIVATE-duplicate"') ? [index + 1] : [])
    assert.deepEqual(duplicate.locations, { line: duplicateLines[1], firstLine: duplicateLines[0] })
    await build('empty-key', ['PRIVATE-valid,1', ',2'])
    const empty = (await rejected('empty-key', '--row-locations')).keyedTables[0]
    assert.equal(empty.reason, 'empty-key')
    const emptyLines = await readLines('empty-key', empty.candidatePath)
    assert.equal(emptyLines[empty.locations.line - 1].trim(), '{null, 2}')

    await assert.rejects(compare('candidate', '--row-locations'), error => {
      assert.match(error.stdout, /aboveLimit TMDL lines/)
      assert.doesNotMatch(error.stdout, /PRIVATE-/)
      return true
    })
    await assert.rejects(compare('candidate', '--markdown'), error => {
      assert.match(error.stdout, /Per-key numeric changes/)
      assert.doesNotMatch(error.stdout, /aboveLimit TMDL lines|baselineLine|PRIVATE-/)
      return true
    })
  })

  await check('static DAX traces cross-table paths without counting comments, strings or ambiguous columns', async () => {
    const source = readMeasureTable([
      "table 'QA''s Measures'",
      "\tmeasure 'Direct rate' = 1",
      "\tmeasure 'Bracket ] name' = 1",
      "\tmeasure 'Cycle left' = [Cycle right]",
      "\tmeasure 'Cycle right' = [Cycle left] + 'QA''s Measures'[Direct rate]",
    ].join('\n'))
    const derived = readMeasureTable([
      'table KPIs',
      "\tmeasure 'Eligible Rate' = DIVIDE('qa''s measures' /* same source */ [DIRECT RATE], 2)",
      "\tmeasure 'Final KPI' = [Eligible Rate] * 100",
      "\tmeasure 'Independent' = LEN(\"quoted \"\"[Direct rate]\"\"\") + Ops[Direct rate]",
      '\t\tformatString: "[Direct rate]"',
      "\tmeasure 'Ignored comments' =",
      '\t\t\t// [Direct rate]',
      '\t\t\t-- [Direct rate]',
      '\t\t\t1 /* [Direct rate] */',
      "\tmeasure 'Ambiguous KPI' = [Direct rate]",
      "\tmeasure 'Virtual rows' = SUMX(ADDCOLUMNS({1}, \"Direct rate\", 7), [Direct rate])",
      "\tmeasure 'Escaped final' = 'QA''s Measures'[Bracket ]] name]",
      "\tmeasure 'Unsupported comment' = /* unclosed [Direct rate]",
    ].join('\n'))
    const other = readMeasureTable("table Ops\n\tcolumn 'Direct rate'\n\t\tdataType: double")
    const graph = buildMeasureGraph([source, derived, other])
    const visuals = new Map([
      [measureKey("QA's Measures", 'Direct rate'), [{ file: 'direct.json' }]],
      [measureKey('KPIs', 'Final KPI'), [{ file: 'indirect.json' }]],
      [measureKey('KPIs', 'Independent'), [{ file: 'unaffected.json' }]],
    ])
    const traced = indirectMeasureUses(graph, visuals, "QA's Measures", 'Direct rate')
    assert.equal(traced.measureCount, 4)
    assert.equal(traced.visualCount, 1)
    assert.equal(traced.references[0].file, 'indirect.json')
    assert.deepEqual(traced.references[0].chain, [
      { table: "QA's Measures", name: 'Direct rate' }, { table: 'KPIs', name: 'Eligible Rate' },
      { table: 'KPIs', name: 'Final KPI' },
    ])
    assert.equal(traced.analysis.status, 'partial')
    assert.equal(traced.analysis.ambiguousReferences, 2)
    assert.equal(traced.analysis.unparsedExpressions, 1)
    const escaped = indirectMeasureUses(graph, visuals, "QA's Measures", 'Bracket ] name')
    assert.deepEqual(escaped.measures.map(({ name }) => name), ['Escaped final'])
    const incomplete = indirectMeasureUses(buildMeasureGraph([source, undefined, derived, other]), visuals,
      "QA's Measures", 'Direct rate')
    assert.equal(incomplete.analysis.unparsedTables, 1)
    assert.equal(incomplete.visualCount, 0)
    const virtualOnly = buildMeasureGraph([source, derived])
    assert.ok(!indirectMeasureUses(virtualOnly, visuals, "QA's Measures", 'Direct rate')
      .measures.some(measure => measure.name === 'Virtual rows'))
  })
  await check('template catalog builds all sample reports and runs each advertised CSV example', async () => {
    const command = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: workDir })).stdout)
    const list = await command('templates')
    assert.deepEqual(list.map(({ id }) => id), [
      'sales-executive', 'budget-variance', 'service-sla', 'error-triage', 'conversion-funnel', 'cohort-retention',
      'supplier-quality',
    ])
    const [sales] = await command('templates', 'sales-executive')
    assert.deepEqual(sales.fields.map(({ name }) => name), ['Date', 'Region', 'Channel', 'Revenue', 'Target', 'Orders'])
    assert.equal(sales.csvHeader, 'Date,Region,Channel,Revenue,Target,Orders')
    assert.deepEqual(sales.input.keyColumns, ['Date', 'Region', 'Channel'])
    const root = fileURLToPath(new URL('../', import.meta.url))
    const options = process.env.PBIP_FORGE_TMDL_DIR ? ['--require-tmdl'] : ['--no-validate']
    const missing = path.join(workDir, 'implicit-demo')
    await assert.rejects(command('build', '--template', 'sales-executive', '--output', missing), (error) => (
      error.code === 1 && /demo rows/.test(JSON.parse(error.stdout).error)
    ))
    await assert.rejects(fs.access(missing), { code: 'ENOENT' })

    for (const template of list) {
      const outputDir = path.join(workDir, template.id)
      const result = await command('build', '--template', template.id, '--sample', '--output', outputDir, '--no-validate')
      assert.equal(result.ok, true)
      const inspected = await validateProject(result.project, { requireTmdl: Boolean(process.env.PBIP_FORGE_TMDL_DIR) })
      assert.equal(inspected.ok, true, JSON.stringify(inspected.errors))
      assert.equal(inspected.pages, 2)
      assert.ok(inspected.visuals >= 12)
      assert.equal(inspected.validation.pbir.status, 'passed')
      const report = JSON.parse(await fs.readFile(path.join(result.reportDir, 'definition/report.json'), 'utf8'))
      const themeName = report.themeCollection.customTheme.name
      const resource = report.resourcePackages.find(item => item.type === 'RegisteredResources').items[0]
      assert.equal(resource.name, themeName)
      assert.equal(resource.path, themeName)
      const theme = JSON.parse(await fs.readFile(path.join(result.reportDir, 'StaticResources/RegisteredResources', themeName), 'utf8'))
      assert.equal(theme.name, themeName)
      if (inspected.validation.tmdl.status === 'passed') assert.equal(inspected.validation.bindings.status, 'passed')
      const directory = path.join(result.reportDir, 'definition', 'pages')
      const { pageOrder } = JSON.parse(await fs.readFile(path.join(directory, 'pages.json'), 'utf8'))
      for (const pageId of pageOrder) {
        const pageDir = path.join(directory, pageId)
        const page = JSON.parse(await fs.readFile(path.join(pageDir, 'page.json'), 'utf8'))
        const visuals = await Promise.all((await fs.readdir(path.join(pageDir, 'visuals'))).map(async (id) => (
          JSON.parse(await fs.readFile(path.join(pageDir, 'visuals', id, 'visual.json'), 'utf8'))
        )))
        const positions = visuals.map(({ position }) => position)
        assert.equal(new Set(positions.map(({ tabOrder }) => tabOrder)).size, positions.length)
        for (const { visual } of visuals) {
          if (!visual.query) continue
          const altText = visual.visualContainerObjects?.general?.[0]?.properties.altText?.expr.Literal.Value
          assert.match(altText ?? '', /^'.+'$/, `${template.id}: missing alt text on ${visual.visualType}`)
        }
        if (template.id === 'cohort-retention' && page.displayName === 'Cohort heatmap') {
          const range = visuals.find(({ visual }) => visual.visualType === 'slicer'
            && visual.query.queryState.Values.projections[0].queryRef === 'Cohorts.CohortWeek').visual
          assert.equal(range.objects.data[0].properties.mode.expr.Literal.Value, "'Between'")
          const trend = visuals.find(({ visual }) => visual.visualType === 'lineChart').visual
          assert.deepEqual(trend.query.queryState.Y.projections.map(({ queryRef }) => queryRef),
            ['Cohorts.Retention Rate', 'Cohorts.Matched Cohort Rate'])
          assert.ok(visuals.some(({ visual }) => visual.query?.queryState.Data?.projections[0].queryRef
            === 'Cohorts.Users Observed Through Week 4'))
          const matrix = visuals.find(({ visual }) => visual.visualType === 'pivotTable').visual
          const measure = matrix.query.queryState.Values.projections[0].queryRef
          const shading = matrix.objects.values[0]
          const fill = shading.properties.backColor.solid.color.expr.FillRule
          assert.equal(shading.selector.metadata, measure)
          assert.equal(fill.Input.SelectRef.ExpressionName, measure)
          const scale = fill.FillRule.linearGradient2
          assert.deepEqual([scale.min.value.Literal.Value, scale.max.value.Literal.Value], ['0D', '1D'])
          assert.equal(scale.nullColoringStrategy.strategy.Literal.Value, "'noColor'")
        }
        for (const [i, box] of positions.entries()) {
          assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= page.width && box.y + box.height <= page.height)
          assert.ok(positions.slice(i + 1).every((other) => (
            box.x + box.width <= other.x || other.x + other.width <= box.x
            || box.y + box.height <= other.y || other.y + other.height <= box.y
          )), `${template.id}: overlapping visuals on ${page.displayName}`)
        }
      }
      assert.ok(template.input.rowGrain.trim() && template.input.notes.trim())
      assert.ok(template.input.keyColumns.length && template.input.keyColumns.every(key => template.fields.some(field => field.name === key)))
      await fs.access(path.join(root, template.input.metricCheck))
      const sample = path.join(root, template.input.batchExample)
      const data = path.join(root, template.input.csvExample)
      const manifest = JSON.parse(await fs.readFile(sample, 'utf8'))
      const lines = (await fs.readFile(data, 'utf8')).trimEnd().split(/\r?\n/)
      assert.equal(lines[0], template.csvHeader)
      assert.equal(manifest.templateId, template.id)
      assert.equal(path.resolve(path.dirname(sample), manifest.variants[0].csv), data)
      const dry = await command('batch', sample, '--dry-run')
      assert.ok(dry.ok)
      const csv = await command('batch', sample, '--output', path.join(workDir, template.id + '-csv'), ...options)
      assert.ok(csv.ok)
      assert.equal(csv.variants[0].rows, lines.length - 1)
      if (process.env.PBIP_FORGE_TMDL_DIR) assert.equal(csv.variants[0].validation.bindings.status, 'passed')
    }

    const dataFile = path.join(workDir, 'sales-executive-csv', 'imported', 'Sales Executive Review.SemanticModel', 'definition', 'tables', 'Sales.tmdl')
    const generated = await fs.readFile(dataFile, 'utf8')
    assert.match(generated, /"Central"/)
    assert.doesNotMatch(generated, /"North"/)
  })
  await check('operational templates reject data that would misstate key metrics', async () => {
    const dir = path.join(workDir, 'operational-inputs')
    await fs.mkdir(dir)
    const output = path.join(dir, 'should-not-exist')
    const cases = [
      ['sales-executive', 'Date,Region,Channel,Revenue,Target,Orders', [
        '2026-01-01,North,Direct,-25,0,0', '2026/1/1,north,DIRECT,50,100,1',
        '2026-02-01,North,Direct,50,,1', '2026-03-01,North,Direct,10,20,-1',
      ], [[3, 'Channel'], [4, 'Target'], [5, 'Orders']]],
      ['budget-variance', 'Period,Department,CostCenter,Budget,Actual', [
        '2026-01-01,Product,RD,0,-25', '2026-02-01,Product,RD,,5', '2026-02-01,Product,RD,0,',
        '2026-02-01,Product,,0,5',
      ], [[3, 'Budget'], [4, 'Actual'], [5, 'CostCenter']]],
      ['service-sla', 'Date,Queue,Priority,Tickets,SlaMet,ResolutionHours', [
        '2026-01-01,Support,P1,0,0,0', '2026-02-01,Support,P1,4,5,2',
        '2026-03-01,Support,P1,0,0,2', '2026-04-01,Support,P1,2,0,',
      ], [[3, 'SlaMet'], [4, 'ResolutionHours'], [5, 'ResolutionHours']]],
      ['error-triage', 'Period,Site,System,Window,Requests,FailedRequests', [
        '2026-01-01,Lab,Relay,baseline,4,0', '2026/1/1,Lab,Gateway,Current,8,0',
        '2026-02-01,Lab,Gateway,Prior,8,1', '2026-02-01,Lab,Gateway,Current,8,9',
        '2026-03-01,Lab,New System,Current,8,1',
      ], [[3, 'Window'], [4, 'Window'], [5, 'FailedRequests']]],
    ]
    for (const [templateId, header, rows, expected] of cases) {
      const csv = path.join(dir, `${templateId}.csv`)
      const file = path.join(dir, `${templateId}.json`)
      await fs.writeFile(csv, [header, ...rows].join('\n'))
      await fs.writeFile(file, JSON.stringify({ id: templateId, templateId, variants: [{ id: 'input', csv }] }))
      for (const options of [['--dry-run'], ['--output', output]]) {
        await assert.rejects(exec(process.execPath, [cli, 'batch', file, ...options, '--json']), (error) => {
          const result = JSON.parse(error.stdout)
          assert.equal(error.code, 1)
          assert.equal(result.ok, false)
          assert.deepEqual(result.variants[0].issues.map(({ line, column }) => [line, column]), expected)
          assert.ok(result.variants[0].issues.every(({ code }) => code === 'csv-template-row'))
          return true
        })
      }
    }
    await assert.rejects(fs.access(output), { code: 'ENOENT' })
  })

  await check('batch preserves literal M escapes, quotes, tabs and multiline CSV text in the partition', async () => {
    const root = path.join(workDir, 'escaped text')
    await fs.mkdir(root)
    const csv = path.join(root, 'sales.csv')
    const manifest = path.join(root, 'batch.json')
    await fs.writeFile(csv, 'Date,Region,Channel,Revenue,Target,Orders\r\n'
      + '2026-01-01,"North #(lf)\r\nTab\tand ""quotes""",Direct,25,30,1\r\n')
    await fs.writeFile(manifest, JSON.stringify({
      id: 'escaped-text', templateId: 'sales-executive', variants: [{ id: 'input', csv: 'sales.csv' }],
    }))
    const output = path.join(root, 'output')
    const { stdout } = await exec(process.execPath, [cli, 'batch', manifest, '--output', output, '--no-validate', '--json'])
    const { project } = JSON.parse(stdout).variants[0]
    const table = path.join(path.dirname(project), 'Sales Executive Review.SemanticModel', 'definition', 'tables', 'Sales.tmdl')
    const text = await fs.readFile(table, 'utf8')
    assert.ok(text.includes('"North #(#)(lf)#(cr)#(lf)Tab#(tab)and ""quotes"""'))
    assert.doesNotMatch(text, /North[^\r\n]*\r?\n\s*Tab/)
  })

  await check('growth template CSV checks funnel order, cohort maturity and duplicate keys', async () => {
    const command = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: workDir })).stdout)
    const directory = path.join(workDir, 'growth')
    await fs.mkdir(directory)
    const cases = [
      {
        id: 'conversion-funnel',
        header: 'Paid,Activated,SignedUp,Visited,Channel,CohortStart',
        valid: '1,4,8,10,Test,2026-01-01',
        invalid: ['1,9,8,10,Test,2026-02-01', '1,4,8,10,test,2026/1/1', '1,4,,10,Test,2026-03-01'],
        columns: ['Activated', 'Channel', 'SignedUp'],
        table: 'Funnel',
      },
      {
        id: 'cohort-retention',
        header: 'CohortWeek,Channel,NewUsers,Week1,Week2,Week3,Week4',
        valid: '2026-01-05,Test,10,0,2,,',
        invalid: ['2026-01-12,Test,10,2,,3,', '2026-01-19,Test,10,11,,,', '2026/1/5,test,10,0,2,,'],
        columns: ['Week3', 'Week1', 'Channel'],
        table: 'Cohorts',
      },
    ]
    for (const input of cases) {
      const csv = path.join(directory, input.id + '.csv')
      const manifest = path.join(directory, input.id + '.json')
      await fs.writeFile(manifest, JSON.stringify({
        id: input.id, templateId: input.id, variants: [{ id: 'sample', csv: path.basename(csv) }],
      }))
      await fs.writeFile(csv, [input.header, input.valid, ...input.invalid].join('\n'))
      await assert.rejects(command('batch', manifest, '--dry-run'), error => {
        const { issues } = JSON.parse(error.stdout).variants[0]
        assert.deepEqual(issues.map(({ line, code, column }) => [line, code, column]),
          input.columns.map((column, index) => [index + 3, 'csv-template-row', column]))
        return true
      })
      await fs.writeFile(csv, [input.header, input.valid].join('\n'))
      const options = process.env.PBIP_FORGE_TMDL_DIR ? ['--require-tmdl'] : ['--no-validate']
      const result = await command('batch', manifest, '--output', path.join(directory, input.id), ...options)
      const [variant] = result.variants
      assert.equal(variant.rows, 1)
      assert.equal(variant.summary.tables, 2)
      const model = path.join(variant.project.replace(/\.pbip$/, '.SemanticModel'), 'definition', 'tables', input.table + '.tmdl')
      const generated = await fs.readFile(model, 'utf8')
      assert.match(generated, /"Test"/)
      assert.doesNotMatch(generated, /"Paid Search"/)
      if (input.id === 'cohort-retention') assert.match(generated, /"Test", 10, 0, 2, null, null/)
    }
  })
  await check('retention events reconcile unsorted history, duplicate events and open weeks', async () => {
    const events = fileURLToPath(new URL('../examples/retention-events.csv', import.meta.url))
    const output = path.join(workDir, 'retention events')
    const args = ['--cohort-from', '2026-02-02', '--observed-before', '2026-03-10']
    const run = async (file, ...options) => JSON.parse((await exec(process.execPath,
      [cli, 'retention', file, ...args, ...options, '--json'])).stdout)
    const dry = await run(events, '--dry-run', '--output', output)
    assert.equal(dry.eventRows, 11)
    assert.equal(dry.cohortUsers, 3)
    assert.equal(dry.cohortRows, 2)
    assert.equal(dry.ignoredEvents, 1)
    await assert.rejects(fs.access(output), { code: 'ENOENT' })
    const strict = process.env.PBIP_FORGE_TMDL_DIR ? ['--require-tmdl'] : []
    const result = await run(events, '--output', output, ...strict)
    assert.equal(result.ok, true)
    if (strict.length) assert.equal(result.validation.bindings.checked, 23)
    const aggregate = await fs.readFile(result.csv, 'utf8')
    assert.equal(aggregate, 'CohortWeek,Channel,NewUsers,Week1,Week2,Week3,Week4\n'
      + '"2026-02-02","Email, Owned",2,1,1,1,0\n"2026-03-02","Organic",1,,,,\n')
    await fs.access(result.project)
    await assert.rejects(run(events, '--output', output), error => {
      assert.match(JSON.parse(error.stdout).error, /Retention output already exists/)
      return true
    })
    assert.equal(await fs.readFile(result.csv, 'utf8'), aggregate)

    const bad = path.join(workDir, 'ambiguous.csv')
    await fs.writeFile(bad, 'UserId,EventDate,Channel\nprivate-id,2026-02-02,Email\nprivate-id,2026-02-02,Direct\n')
    const invalidOutput = path.join(workDir, 'rejected retention')
    await assert.rejects(run(bad, '--output', invalidOutput), error => {
      assert.equal(JSON.parse(error.stdout).details[0].line, 3)
      assert.doesNotMatch(error.stdout, /private-id/)
      return true
    })
    await assert.rejects(fs.access(invalidOutput), { code: 'ENOENT' })
  })
  await check('retention maps event export columns and preserves cohort output and source diagnostics', async () => {
    const folder = path.join(workDir, 'mapped retention')
    await fs.mkdir(folder)
    const file = name => path.join(folder, name)
    const run = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'], { cwd: folder })).stdout)
    const options = ['--cohort-from', '2026-02-02', '--observed-before', '2026-02-23']
    const header = 'Memo;客户编号;获客渠道;活动日\r\n'
    await fs.writeFile(file('map.json'), '\uFEFF' + JSON.stringify({ UserId: '客户编号', Channel: '获客渠道', EventDate: '活动日' }))
    await fs.writeFile(file('standard.csv'), 'UserId,EventDate,Channel\nuser-a,2026-02-02,"Email, Owned"\nuser-a,2026-02-09,"Email, Owned"\n')
    await fs.writeFile(file('export.csv'), '\uFEFF' + header
      + '"synthetic\r\nunused memo";user-a;Email, Owned;2026-02-02\r\nignored;user-a;Email, Owned;2026-02-09\r\n')
    const mapped = ['--column-map', 'map.json', ...options]
    const strict = process.env.PBIP_FORGE_TMDL_DIR ? ['--require-tmdl'] : []
    const dry = await run('retention', 'export.csv', ...mapped, '--dry-run')
    assert.deepEqual(dry.ignoredHeaders, ['Memo'])
    assert.deepEqual(dry.columns.map(column => column.sourceColumn), ['客户编号', '活动日', '获客渠道'])
    assert.equal(dry.cohortUsers, 1)
    const baseline = await run('retention', 'standard.csv', ...options, '--output', 'standard', ...strict)
    const exported = await run('retention', 'export.csv', ...mapped, '--output', 'mapped', ...strict)
    assert.deepEqual(await fs.readFile(exported.csv), await fs.readFile(baseline.csv))
    const tsv = '\uFEFFUserId\tEventDate\tChannel\r\nuser-a\t2026-02-02\tEmail, Owned\r\nuser-a\t2026-02-09\tEmail, Owned\r\n'
    await fs.writeFile(file('unicode.txt'), Buffer.from(tsv, 'utf16le').swap16())
    const unicode = await run('retention', 'unicode.txt', ...options, '--output', 'unicode', ...strict)
    assert.deepEqual(await fs.readFile(unicode.csv), await fs.readFile(baseline.csv))
    const diff = await run('compare-output', 'standard', 'mapped', '--expect-data-only')
    assert.equal(diff.inputs.length, 1)
    assert.deepEqual(diff.files, [])
    await fs.writeFile(file('invalid.csv'), header + '"synthetic\r\nunused memo";protected-user;Direct;2026-02-02\r\nignored;protected-user;Direct;2026-02-30\r\n')
    await assert.rejects(run('retention', 'invalid.csv', ...mapped, '--output', 'must-not-write'), error => {
      const [issue] = JSON.parse(error.stdout).details
      assert.equal(issue.line, 4)
      assert.equal(issue.column, 'EventDate')
      assert.equal(issue.sourceColumn, '活动日')
      assert.doesNotMatch(error.stdout, /protected-user|unused memo/)
      return true
    })
    await fs.writeFile(file('duplicate.csv'), 'Memo;客户编号;客户编号;获客渠道;活动日\nignored;user-b;user-c;Direct;2026-02-02\n')
    await assert.rejects(run('retention', 'duplicate.csv', ...mapped, '--output', 'must-not-write'), error => {
      assert.equal(JSON.parse(error.stdout).details[0].code, 'csv-map-ambiguous-source')
      return true
    })
    await assert.rejects(fs.access(file('must-not-write')), { code: 'ENOENT' })
  })
  await check('delivery receipts travel and detect a valid measure swap, deletion and extra file', async () => {
    const events = fileURLToPath(new URL('../examples/retention-events.csv', import.meta.url))
    const output = path.join(workDir, 'release baseline')
    const copy = path.join(workDir, 'portable 交付')
    const command = async (...args) => JSON.parse((await exec(process.execPath, [cli, ...args, '--json'])).stdout)
    const result = await command('retention', events, '--cohort-from', '2026-02-02',
      '--observed-before', '2026-03-10', '--output', output)
    const receipt = JSON.parse(await fs.readFile(result.receipt, 'utf8'))
    assert.deepEqual(receipt.inputs, [{ id: 'events', sha256: createHash('sha256').update(await fs.readFile(events)).digest('hex') }])
    assert.ok(receipt.files.some(({ path }) => path === 'reports/build-receipt.json'))
    await fs.cp(output, copy, { recursive: true })
    assert.equal((await command('verify-output', copy)).ok, true)

    const project = path.join(copy, path.relative(output, result.project))
    const report = project.replace(/\.pbip$/, '.Report')
    const card = Object.entries(await treeBytes(report)).find(([name, data]) =>
      name.endsWith('visual.json') && data.includes('Cohorts.Users Observed Through Week 4'))
    const visual = path.join(report, card[0])
    await fs.writeFile(visual, card[1].toString('utf8').replaceAll('Users Observed Through Week 4', 'New Users'))
    const structural = await command('validate', project)
    assert.equal(structural.ok, true)
    await fs.unlink(path.join(copy, 'cohorts.csv'))
    await fs.writeFile(path.join(copy, 'extra.txt'), 'extra')
    await assert.rejects(command('verify-output', copy), error => {
      const relative = path.relative(copy, visual).split(path.sep).join('/')
      const issues = JSON.parse(error.stdout).issues
      assert.deepEqual(issues.map(item => [item.code, item.path]), [
        ['missing', 'cohorts.csv'], ['added', 'extra.txt'], ['modified', relative],
      ])
      return true
    })
    assert.equal((await command('verify-output', output)).ok, true)
    receipt.files[0].path = '../cohorts.csv'
    await fs.writeFile(path.join(copy, 'build-receipt.json'), JSON.stringify(receipt))
    await assert.rejects(command('verify-output', copy), error => {
      assert.match(JSON.parse(error.stdout).error, /invalid or duplicate file entry/)
      return true
    })
  })
  await check('checks all PBIR pages and pinpoints invalid geometry and heatmap references', async () => {
    const output = path.join(workDir, 'PBIR defects')
    const build = await exec(process.execPath, [cli, 'build', '--template', 'cohort-retention',
      '--sample', '--output', output, '--no-validate', '--json'])
    const { project, reportDir } = JSON.parse(build.stdout)
    const report = JSON.parse(await fs.readFile(path.join(reportDir, 'definition/report.json'), 'utf8'))
    const themeFile = path.join(reportDir, 'StaticResources/RegisteredResources', report.themeCollection.customTheme.name)
    const theme = await fs.readFile(themeFile, 'utf8')
    await fs.writeFile(themeFile, JSON.stringify({ ...JSON.parse(theme), name: 'Stale theme name' }))
    const themeFailure = await validateProject(project)
    assert.equal(themeFailure.validation.pbir.issues[0].code, 'theme-name-mismatch')
    await fs.writeFile(themeFile, theme)
    const index = path.join(reportDir, 'definition/pages/pages.json')
    const pages = JSON.parse(await fs.readFile(index, 'utf8'))
    const { pageOrder, ...unordered } = pages
    await fs.writeFile(index, JSON.stringify(unordered))
    const clean = await validateProject(project)
    assert.equal(clean.ok, true)
    assert.equal(clean.pages, pageOrder.length)

    await fs.writeFile(index, JSON.stringify({ ...pages, pageOrder: [pageOrder[0], pageOrder[0]] }))
    const duplicate = await validateProject(project)
    assert.equal(duplicate.ok, false)
    assert.equal(duplicate.validation.pbir.issues[0].code, 'duplicate-page')
    assert.equal(duplicate.pages, pageOrder.length)

    // The heatmap page still loads and must be checked even when it is absent from pageOrder.
    await fs.writeFile(index, JSON.stringify({ ...pages, pageOrder: [pageOrder[1]], activePageName: 'missingPage' }))
    const matrix = Object.entries(await treeBytes(reportDir)).find(([name, bytes]) =>
      name.endsWith('visual.json') && bytes.includes('linearGradient2'))
    const visual = JSON.parse(matrix[1])
    const expr = visual.visual.objects.values[0].properties.backColor.solid.color.expr
    expr.FillRule.Input.SelectRef.ExpressionName = 'Cohorts.Removed Target'
    visual.position.width = 'wide'
    visual.name = 'wrongName'
    await fs.writeFile(path.join(reportDir, matrix[0]), JSON.stringify(visual))
    const result = await validateProject(project)
    assert.equal(result.ok, false)
    assert.equal(result.pages, pageOrder.length)
    assert.deepEqual(result.validation.pbir.issues.map(({ code }) => code), [
      'missing-active-page', 'visual-name-mismatch', 'invalid-visual-position', 'missing-format-selection',
    ])
    const reference = result.validation.pbir.issues.at(-1)
    assert.equal(reference.file, matrix[0].split(path.sep).join('/'))
    assert.match(reference.pointer, /SelectRef\/ExpressionName$/)
  })
  await check('supplier quality preflight preserves unknown observations and rejects invalid counts', async () => {
    const root = path.join(workDir, 'supplier input')
    await fs.mkdir(root)
    const csv = path.join(root, 'quality.csv')
    const manifest = path.join(root, 'quality.json')
    await fs.writeFile(manifest, JSON.stringify({
      id: 'supplier-check', templateId: 'supplier-quality', variants: [{ id: 'example', csv: 'quality.csv' }],
    }))
    await fs.writeFile(csv, [
      'Period,Supplier,Plant,Defects,ObservedUnits,DowntimeMinutes',
      '2026-01-01,First Supplier,North,5,,0',
      '2026-02-01,First Supplier,North,3,10,',
      '2026-03-01,First Supplier,North,-1,10,0',
      '2026-04-01,First Supplier,North,2,0,0',
      '2026-05-01,First Supplier,North,0,10,-0.5',
      '2026/1/1,first supplier,north,1,,',
    ].join('\n'))
    await assert.rejects(exec(process.execPath, [cli, 'batch', manifest, '--dry-run', '--json']), error => {
      const issues = JSON.parse(error.stdout).variants[0].issues
      assert.deepEqual(issues.map(({ line, code, column }) => [line, code, column]), [
        [4, 'csv-template-row', 'Defects'], [5, 'csv-template-row', 'ObservedUnits'],
        [6, 'csv-template-row', 'DowntimeMinutes'], [7, 'csv-template-row', 'Plant'],
      ])
      return true
    })
    const generated = await fs.readFile(path.join(workDir, 'supplier-quality-csv/imported/Supplier Quality Review.SemanticModel/definition/tables/Quality.tmdl'), 'utf8')
    assert.match(generated, /COALESCE\(COUNT\('Quality'\[DowntimeMinutes\]\), 0\)/)
    assert.match(generated, /"Forge Components", "River", 4, null, 0/)
    assert.match(generated, /"Mill Components", "Hill", 18, 4200, null/)
  })
} finally {
  await fs.rm(workDir, { recursive: true, force: true }).catch(() => {})
}

const failed = results.filter((result) => !result.ok)
for (const result of results) {
  console.log(`${result.ok ? 'ok  ' : 'FAIL'}  ${result.name}${result.ok ? '' : `\n      ${result.error}`}`)
}
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length === 0 ? 0 : 1)
