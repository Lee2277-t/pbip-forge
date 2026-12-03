import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const cli = fileURLToPath(new URL('../../bin/pbip-forge.mjs', import.meta.url))

function exampleJson(file) {
  return JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))
}

function walkthrough(outputDir) {
  const local = file => path.join(outputDir, file)
  const saveJson = (file, result) => writeFileSync(local(file), JSON.stringify(result, null, 2) + '\n')
  const run = (args, expectedExit = 0) => {
    const result = spawnSync(process.execPath, [cli, ...args, '--json'], { cwd: outputDir, encoding: 'utf8', windowsHide: true })
    if (result.error) throw result.error
    if (result.status !== expectedExit) {
      throw new Error(`${args[0]} exited with ${result.status ?? result.signal}, expected ${expectedExit}.\n${result.stderr || result.stdout}`)
    }
    return JSON.parse(result.stdout)
  }
  const refresh = (file, job, expectedExit) => {
    saveJson(file, job)
    return run(['refresh', file], expectedExit)
  }

  const { policy } = exampleJson('approve.json')
  const { policy: blockPolicy } = exampleJson('block.json')
  try {
    mkdirSync(outputDir)
  } catch (error) {
    if (error.code === 'EEXIST') throw new Error(`Output already exists. Choose a new directory.\n${outputDir}`)
    throw error
  }
  for (const [source, target] of [
    ['../sales-template-batch.json', 'baseline-batch.json'],
    ['../sales-template-data.csv', 'sales-template-data.csv'],
    ['batch.json', 'batch.json'],
    ['sales.csv', 'sales.csv'],
  ]) {
    copyFileSync(new URL(source, import.meta.url), local(target))
  }

  run(['batch', 'baseline-batch.json', '--output', 'baseline', '--no-validate'])
  const { receiptSha256: baselineReceiptSha256 } = run(['verify-output', 'baseline'])
  const job = { manifestPath: 'batch.json', baselineDir: 'baseline', baselineReceiptSha256, policy }
  const preview = refresh('preview-job.json', { ...job, reviewOnly: true })
  const { reviewRecord } = preview
  const { reviewSha256 } = reviewRecord
  saveJson('accepted-review.json', reviewRecord)
  writeFileSync(local('accepted-review.md'), preview.review.reviewMarkdown)
  console.log(`Preview passed and recorded review SHA-256 ${reviewSha256}.`)

  refresh('delivery-job.json', { ...job, outputDir: 'current', reviewSha256 })
  const replay = run(['verify-review', 'accepted-review.json', 'baseline', 'current', '--expected-review-sha256', reviewSha256])
  saveJson('replay.json', replay)
  console.log('Delivered and replayed the accepted review against both deliveries.')

  const blocked = refresh('blocked-job.json', { ...job, outputDir: 'blocked', policy: blockPolicy }, 1)
  if (blocked.phase !== 'review' || !blocked.review.numericIssues?.some(issue => issue.code === 'numeric-delta-limit')
    || existsSync(local('blocked'))) {
    throw new Error(`Expected the revenue limit to block delivery.\n${JSON.stringify(blocked, null, 2)}`)
  }
  writeFileSync(local('blocked-review.md'), blocked.review.reviewMarkdown)
  console.log(`Blocked the stricter update at the revenue limit.\nReports and review evidence: ${outputDir}`)
}

try {
  const [destination, ...extra] = process.argv.slice(2)
  if (!destination?.trim() || extra.length) throw new Error('Usage: node examples/refresh/walkthrough.mjs <new-directory>')
  walkthrough(path.resolve(destination))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
