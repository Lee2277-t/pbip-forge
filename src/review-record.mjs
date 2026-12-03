import { createHash } from 'node:crypto'
import { compareOutput, compareOutputTool, normalizeReceiptSha256 } from './receipt.mjs'
import { renderReviewMarkdown } from './review-markdown.mjs'
import { ForgeError, isObject } from './util.mjs'
import { VERSION } from './version.mjs'

const SCHEMA = 'pbip-forge.refresh-review.v1'
const { baselineDir, candidateDir, rowKeys, maxRemovedRowPercent, maxRemovedKeyPercent, includeReviewMarkdown } = compareOutputTool.inputSchema.properties
export const refreshPolicyProperties = { rowKeys, maxRemovedRowPercent, maxRemovedKeyPercent }
const sha256 = { type: 'string', pattern: '^[a-fA-F0-9]{64}$' }
const recordProperties = {
  schema: { type: 'string', const: SCHEMA }, version: { type: 'string' },
  baselineReceiptSha256: sha256, candidateReceiptSha256: sha256, reviewSha256: sha256,
  requireTmdl: { type: 'boolean' },
  policy: { type: 'object', properties: refreshPolicyProperties, additionalProperties: false },
}

function orderedJson(value) {
  if (Array.isArray(value)) return value.map(orderedJson)
  if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, orderedJson(value[key])]))
  return value
}

export function createReviewRecord(evidence, requireTmdl, policy) {
  const content = orderedJson({ schema: SCHEMA, version: VERSION,
    baselineReceiptSha256: evidence.baselineReceiptSha256, candidateReceiptSha256: evidence.candidateReceiptSha256,
    requireTmdl, policy })
  const reviewSha256 = createHash('sha256').update(JSON.stringify(content)).digest('hex')
  return { ...content, reviewSha256 }
}

export const verifyReviewTool = {
  name: 'powerbi_verify_review',
  description: 'Verify a saved refresh review against the two delivered directories and replay its data checks. Read-only. Strict TMDL is recorded without rerunning the engine.',
  inputSchema: {
    type: 'object',
    properties: {
      baselineDir, candidateDir, includeReviewMarkdown,
      reviewRecord: { type: 'object', properties: recordProperties, required: Object.keys(recordProperties), additionalProperties: false },
      expectedReviewSha256: { ...sha256, description: 'Previously accepted review digest from a trusted source.' },
    },
    required: ['baselineDir', 'candidateDir', 'reviewRecord'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
}

export async function verifyReview(args) {
  try {
    if (!isObject(args)) throw new ForgeError('Provide a review verification request object')
    const unknown = Object.keys(args).find(key => !Object.hasOwn(verifyReviewTool.inputSchema.properties, key))
    if (unknown !== undefined) throw new ForgeError(`Unknown review verification option: ${unknown}`)
    const { reviewRecord, includeReviewMarkdown = false } = args
    if (typeof includeReviewMarkdown !== 'boolean') throw new ForgeError('includeReviewMarkdown must be a boolean')
    if (!isObject(reviewRecord) || reviewRecord.schema !== SCHEMA) throw new ForgeError('Invalid or unsupported review record schema')
    if (typeof reviewRecord.version !== 'string' || !reviewRecord.version.trim()) throw new ForgeError('Review record requires a tool version')
    if (reviewRecord.version !== VERSION) throw new ForgeError(`Review record requires PBIP Forge ${reviewRecord.version}`)
    if (Object.keys(reviewRecord).some(key => !Object.hasOwn(recordProperties, key))) throw new ForgeError('Review record contains an unknown field')
    if (typeof reviewRecord.requireTmdl !== 'boolean' || !isObject(reviewRecord.policy)) {
      throw new ForgeError('Review record requires a strict TMDL setting and policy object')
    }
    if (Object.keys(reviewRecord.policy).some(key => !Object.hasOwn(refreshPolicyProperties, key))) {
      throw new ForgeError('Review record contains an unknown policy field')
    }
    const hashes = Object.fromEntries(['baselineReceiptSha256', 'candidateReceiptSha256', 'reviewSha256']
      .map(name => [name, normalizeReceiptSha256(reviewRecord[name], name)]))
    if (Object.values(hashes).includes(undefined)) throw new ForgeError('Review record requires all three SHA-256 digests')
    const record = createReviewRecord(hashes, reviewRecord.requireTmdl, reviewRecord.policy)
    if (record.reviewSha256 !== hashes.reviewSha256) throw new ForgeError('Review record SHA-256 differs from its contents')
    const expected = normalizeReceiptSha256(args.expectedReviewSha256, 'expectedReviewSha256')
    if (expected !== undefined && expected !== record.reviewSha256) {
      throw new ForgeError('Review record SHA-256 differs from the accepted fingerprint')
    }

    const result = await compareOutput({ ...record.policy, baselineDir: args.baselineDir, candidateDir: args.candidateDir,
      baselineReceiptSha256: record.baselineReceiptSha256, candidateReceiptSha256: record.candidateReceiptSha256, expectDataOnly: true })
    result.reviewReplayed = result.scope !== undefined
    result.requireTmdl = record.requireTmdl
    if (result.ok) result.evidence = { ...result.evidence, reviewSha256: record.reviewSha256 }
    return includeReviewMarkdown ? { ...result, reviewMarkdown: renderReviewMarkdown(result, { expectDataOnly: true }) } : result
  } catch (error) {
    return { ok: false, error: error.message }
  }
}
