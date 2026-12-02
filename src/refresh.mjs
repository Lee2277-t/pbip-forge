import { mkdir, mkdtemp, realpath, rename, rm } from 'node:fs/promises'
import path from 'node:path'
import { buildBatch, requireNewDirectory } from './batch.mjs'
import { compareOutput, compareOutputTool, RECEIPT_FILE } from './receipt.mjs'
import { ForgeError, isObject } from './util.mjs'

const { rowKeys, maxRemovedRowPercent, maxRemovedKeyPercent } = compareOutputTool.inputSchema.properties
const policyProperties = { rowKeys, maxRemovedRowPercent, maxRemovedKeyPercent }

export const refreshTool = {
  name: 'powerbi_refresh',
  description: 'Build a batch privately, compare it against a verified previous delivery and write the new delivery only if the data-only and optional row, key and total checks pass.',
  inputSchema: {
    type: 'object',
    properties: {
      manifestPath: { type: 'string', description: 'Path to the batch manifest for the new input.' },
      baselineDir: { type: 'string', description: 'Path to the previous batch output with its receipt.' },
      outputDir: { type: 'string', description: 'New delivery directory outside the baseline.' },
      requireTmdl: { type: 'boolean', description: 'Require the TMDL serializer and written field-binding checks.' },
      policy: { type: 'object', properties: policyProperties, additionalProperties: false },
    },
    required: ['manifestPath', 'baselineDir', 'outputDir'],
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
    const { requireTmdl = false, policy = {} } = args
    if (typeof requireTmdl !== 'boolean') throw new ForgeError('requireTmdl must be a boolean')
    if (!isObject(policy)) throw new ForgeError('Provide a refresh policy object')
    const unsupported = Object.keys(policy).find(key => !Object.hasOwn(policyProperties, key))
    if (unsupported !== undefined) throw new ForgeError(`Unknown refresh policy option: ${unsupported}`)
    const resolve = (key) => {
      if (typeof args[key] !== 'string' || !args[key].trim()) throw new ForgeError(`Provide ${key}`)
      return path.resolve(baseDir, args[key])
    }
    const manifestPath = resolve('manifestPath')
    const baselineDir = await realpath(resolve('baselineDir'))
    const requestedOutput = resolve('outputDir')
    const parent = await resolvedWritePath(path.dirname(requestedOutput))
    const outputDir = path.join(parent, path.basename(requestedOutput))
    const relative = path.relative(baselineDir, parent)
    if (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative)) {
      throw new ForgeError('Refresh output must be outside the baseline directory')
    }
    await requireNewDirectory(outputDir, 'Refresh output')
    await mkdir(parent, { recursive: true })
    stage = await mkdtemp(path.join(parent, '.pbip-refresh-'))
    const candidateDir = path.join(stage, 'delivery')

    phase = 'build'
    const batch = await buildBatch(manifestPath, { outputDir: candidateDir, requireTmdl })
    if (!batch.ok) return { ok: false, phase, error: batch.error, variants: batch.variants }

    phase = 'review'
    const { candidate, ...proof } = await compareOutput({
      ...policy, baselineDir, candidateDir, expectDataOnly: true, includeReviewMarkdown: true,
    })
    const review = candidate ? { ...proof, candidate: {
      ok: candidate.ok, expectedFiles: candidate.expectedFiles, actualFiles: candidate.actualFiles,
      issues: candidate.issues, error: candidate.error,
    } } : proof
    if (!review.ok) return { ok: false, phase, error: review.error, review }

    phase = 'delivery'
    const variants = batch.variants.map(variant => ({
      ...variant, project: path.join(outputDir, path.relative(candidateDir, variant.project)),
    }))
    await requireNewDirectory(outputDir, 'Refresh output')
    await rename(candidateDir, outputDir)
    return { ok: true, outputDir, receipt: path.join(outputDir, RECEIPT_FILE), variants, review, warnings }
  } catch (error) {
    return { ok: false, phase, error: error.message, details: error.details ?? [] }
  } finally {
    if (stage) await rm(stage, { recursive: true, force: true }).catch(error => warnings.push(`Could not remove ${stage}: ${error.message}`))
  }
}
