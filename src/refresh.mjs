import { mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { buildBatch, requireNewDirectory } from './batch.mjs'
import { compareOutput, compareOutputTool, normalizeReceiptSha256, RECEIPT_FILE } from './receipt.mjs'
import { buildRetention, retentionTool } from './retention.mjs'
import { ForgeError, isObject } from './util.mjs'

const { rowKeys, maxRemovedRowPercent, maxRemovedKeyPercent, baselineReceiptSha256, candidateReceiptSha256 } = compareOutputTool.inputSchema.properties
const policyProperties = { rowKeys, maxRemovedRowPercent, maxRemovedKeyPercent }
const { eventsPath, cohortFrom, observedBefore, columnMap } = retentionTool.inputSchema.properties
const retentionProperties = { eventsPath, cohortFrom, observedBefore, columnMap }

export const refreshTool = {
  name: 'powerbi_refresh',
  description: 'Review or deliver a batch or event-retention update after checking it against a verified previous delivery. Use reviewOnly to review a candidate receipt before delivery.',
  inputSchema: {
    type: 'object',
    properties: {
      manifestPath: { type: 'string', description: 'Path to the batch manifest for the new input.' },
      retention: { type: 'object', properties: retentionProperties, required: ['eventsPath', 'cohortFrom', 'observedBefore'], additionalProperties: false },
      baselineDir: { type: 'string', description: 'Path to the previous delivery from the same workflow.' },
      baselineReceiptSha256,
      candidateReceiptSha256,
      reviewOnly: { type: 'boolean', description: 'Build and compare a temporary candidate without writing a delivery.' },
      outputDir: { type: 'string', description: 'New delivery directory outside the baseline. Required for delivery.' },
      requireTmdl: { type: 'boolean', description: 'Require the TMDL serializer and written field-binding checks.' },
      policy: { type: 'object', properties: policyProperties, additionalProperties: false },
    },
    required: ['baselineDir'],
    oneOf: [{ required: ['manifestPath'] }, { required: ['retention'] }],
    additionalProperties: false,
  },
}

async function resolvedWritePath(file) {
  try {
    return await realpath(file)
  } catch (error) {
    const parent = path.dirname(file)
    if (error.code !== 'ENOENT' || parent === file) throw error
    return path.join(await resolvedWritePath(parent), path.basename(file))
  }
}

export async function runRefresh(args, baseDir = process.cwd()) {
  let stage
  let phase = 'setup'
  const warnings = []
  try {
    if (!isObject(args)) throw new ForgeError('Provide a refresh request object')
    const unknown = Object.keys(args).find(key => !Object.hasOwn(refreshTool.inputSchema.properties, key))
    if (unknown !== undefined) throw new ForgeError(`Unknown refresh option: ${unknown}`)
    const { manifestPath, retention, requireTmdl = false, reviewOnly = false, policy = {} } = args
    const pinnedBaseline = normalizeReceiptSha256(args.baselineReceiptSha256, 'baselineReceiptSha256')
    const pinnedCandidate = normalizeReceiptSha256(args.candidateReceiptSha256, 'candidateReceiptSha256')
    if (typeof requireTmdl !== 'boolean') throw new ForgeError('requireTmdl must be a boolean')
    if (typeof reviewOnly !== 'boolean') throw new ForgeError('reviewOnly must be a boolean')
    if (!isObject(policy)) throw new ForgeError('Provide a refresh policy object')
    const unsupported = Object.keys(policy).find(key => !Object.hasOwn(policyProperties, key))
    if (unsupported !== undefined) throw new ForgeError(`Unknown refresh policy option: ${unsupported}`)
    const resolve = (value, key) => {
      if (typeof value !== 'string' || !value.trim()) throw new ForgeError(`Provide ${key}`)
      return path.resolve(baseDir, value)
    }
    if ((manifestPath === undefined) === (retention === undefined)) throw new ForgeError('Provide exactly one of manifestPath or retention')
    let source
    if (retention !== undefined) {
      if (!isObject(retention)) throw new ForgeError('Provide a retention request object')
      const invalid = Object.keys(retention).find(key => !Object.hasOwn(retentionProperties, key))
      if (invalid !== undefined) throw new ForgeError(`Unknown refresh retention option: ${invalid}`)
      source = { ...retention, eventsPath: resolve(retention.eventsPath, 'retention.eventsPath') }
    } else {
      source = resolve(manifestPath, 'manifestPath')
    }
    const baselineDir = await realpath(resolve(args.baselineDir, 'baselineDir'))
    const requestedOutput = reviewOnly && args.outputDir === undefined ? undefined : resolve(args.outputDir, 'outputDir')
    const parent = reviewOnly ? await realpath(tmpdir()) : await resolvedWritePath(path.dirname(requestedOutput))
    const outputDir = reviewOnly ? undefined : path.join(parent, path.basename(requestedOutput))
    const relative = path.relative(baselineDir, parent)
    if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
      throw new ForgeError(`${reviewOnly ? 'Refresh staging' : 'Refresh output'} must be outside the baseline directory`)
    }
    if (outputDir) {
      await requireNewDirectory(outputDir, 'Refresh output')
      await mkdir(parent, { recursive: true })
    }
    stage = await mkdtemp(path.join(parent, '.pbip-refresh-'))
    const candidateDir = path.join(stage, 'delivery')

    phase = 'build'
    const built = retention === undefined
      ? await buildBatch(source, { outputDir: candidateDir, requireTmdl })
      : await buildRetention({ ...source, outputDir: candidateDir, requireTmdl })
    if (!built.ok) return { ok: false, phase, error: built.error, variants: built.variants, warnings }

    phase = 'review'
    const { candidate, ...proof } = await compareOutput({
      ...policy, baselineDir, baselineReceiptSha256: pinnedBaseline, candidateDir, candidateReceiptSha256: pinnedCandidate,
      expectDataOnly: true, includeReviewMarkdown: true,
    })
    const review = candidate ? { ...proof, candidate: {
      ok: candidate.ok, expectedFiles: candidate.expectedFiles, actualFiles: candidate.actualFiles,
      issues: candidate.issues, error: candidate.error,
    } } : proof
    if (!review.ok) return { ok: false, phase, error: review.error, review, warnings }

    warnings.push(...(built.warnings ?? []))
    if (review.retentionWindow?.status === 'unavailable') warnings.push('Legacy baseline receipt: retention dates are unavailable for comparison.')
    if (reviewOnly) return { ok: true, reviewOnly, review, warnings }

    phase = 'delivery'
    const deliveredPath = file => path.join(outputDir, path.relative(candidateDir, file))
    const delivery = retention === undefined
      ? { variants: built.variants.map(variant => ({ ...variant, project: deliveredPath(variant.project) })) }
      : { ...built, project: deliveredPath(built.project), csv: deliveredPath(built.csv), manifest: deliveredPath(built.manifest) }
    await requireNewDirectory(outputDir, 'Refresh output')
    await rename(candidateDir, outputDir)
    return { ...delivery, ok: true, outputDir, receipt: path.join(outputDir, RECEIPT_FILE), review, warnings }
  } catch (error) {
    return { ok: false, phase, error: error.message, details: error.details ?? [], warnings }
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true }).catch(error => warnings.push(`Could not remove ${stage}: ${error.message}`))
  }
}
