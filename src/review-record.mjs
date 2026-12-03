import { createHash } from 'node:crypto'
import { compareOutput, compareOutputTool, normalizeReceiptSha256 } from './receipt.mjs'
import { renderReviewChainMarkdown, renderReviewMarkdown } from './review-markdown.mjs'
import { ForgeError, isObject } from './util.mjs'
import { VERSION } from './version.mjs'

const SCHEMA = 'pbip-forge.refresh-review.v1'
const CHAIN_SCHEMA = 'pbip-forge.review-chain.v1'
const replayVersions = new Set(['1.1.0', '1.2.0', VERSION])
const { baselineDir, candidateDir, rowKeys, maxRemovedRowPercent, maxRemovedKeyPercent, includeReviewMarkdown } = compareOutputTool.inputSchema.properties
export const refreshPolicyProperties = { rowKeys, maxRemovedRowPercent, maxRemovedKeyPercent }
const sha256 = { type: 'string', pattern: '^[a-fA-F0-9]{64}$' }
const recordProperties = {
  schema: { type: 'string', const: SCHEMA }, version: { type: 'string' },
  baselineReceiptSha256: sha256, candidateReceiptSha256: sha256, reviewSha256: sha256,
  requireTmdl: { type: 'boolean' },
  policy: { type: 'object', properties: refreshPolicyProperties, additionalProperties: false },
}
const recordSchema = { type: 'object', properties: recordProperties, required: Object.keys(recordProperties), additionalProperties: false }

function orderedJson(value) {
  if (Array.isArray(value)) return value.map(orderedJson)
  if (isObject(value)) return Object.fromEntries(Object.keys(value).sort().map(key => [key, orderedJson(value[key])]))
  return value
}

function buildReviewRecord(evidence, requireTmdl, policy, version) {
  const content = orderedJson({ schema: SCHEMA, version,
    baselineReceiptSha256: evidence.baselineReceiptSha256, candidateReceiptSha256: evidence.candidateReceiptSha256,
    requireTmdl, policy })
  const reviewSha256 = createHash('sha256').update(JSON.stringify(content)).digest('hex')
  return { ...content, reviewSha256 }
}

export function createReviewRecord(evidence, requireTmdl, policy) {
  return buildReviewRecord(evidence, requireTmdl, policy, VERSION)
}

export const verifyReviewTool = {
  name: 'powerbi_verify_review',
  description: 'Verify a saved refresh review against the two delivered directories and replay its data checks. Read-only. Strict TMDL is recorded without rerunning the engine.',
  inputSchema: {
    type: 'object',
    properties: {
      baselineDir, candidateDir, includeReviewMarkdown,
      reviewRecord: recordSchema,
      expectedReviewSha256: { ...sha256, description: 'Previously accepted review digest from a trusted source.' },
    },
    required: ['baselineDir', 'candidateDir', 'reviewRecord'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
}

export const verifyReviewChainTool = {
  name: 'powerbi_verify_review_chain',
  description: 'Check receipt continuity and replay refresh reviews against ordered deliveries. Supply a trusted previous chain digest and link count to replay only new links. Read-only.',
  inputSchema: {
    type: 'object',
    properties: {
      deliveries: { type: 'array', minItems: 2, items: { type: 'string', minLength: 1 }, description: 'Delivery directories in chronological order.' },
      reviewRecords: { type: 'array', minItems: 1, items: recordSchema, description: 'One saved reviewRecord per adjacent pair of directories.' },
      includeReviewMarkdown,
      expectedChainSha256: { ...sha256, description: 'Previously accepted chain digest from a trusted source.' },
      previousChainSha256: { ...sha256, description: 'Trusted digest of the accepted prefix. Requires previousLinkCount.' },
      previousLinkCount: { type: 'integer', minimum: 1, description: 'Number of previously accepted links. Requires previousChainSha256.' },
    },
    required: ['deliveries', 'reviewRecords'],
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true },
}

function normalizeRecord(input) {
  if (!isObject(input) || input.schema !== SCHEMA) throw new ForgeError('Invalid or unsupported review record schema')
  if (typeof input.version !== 'string' || !input.version.trim()) throw new ForgeError('Review record requires a tool version')
  if (!replayVersions.has(input.version)) throw new ForgeError(`Review record requires PBIP Forge ${input.version}`)
  if (Object.keys(input).some(key => !Object.hasOwn(recordProperties, key))) throw new ForgeError('Review record contains an unknown field')
  if (typeof input.requireTmdl !== 'boolean' || !isObject(input.policy)) {
    throw new ForgeError('Review record requires a strict TMDL setting and policy object')
  }
  if (Object.keys(input.policy).some(key => !Object.hasOwn(refreshPolicyProperties, key))) {
    throw new ForgeError('Review record contains an unknown policy field')
  }
  const hashes = Object.fromEntries(['baselineReceiptSha256', 'candidateReceiptSha256', 'reviewSha256']
    .map(name => [name, normalizeReceiptSha256(input[name], name)]))
  if (Object.values(hashes).includes(undefined)) throw new ForgeError('Review record requires all three SHA-256 digests')
  const record = buildReviewRecord(hashes, input.requireTmdl, input.policy, input.version)
  if (record.reviewSha256 !== hashes.reviewSha256) throw new ForgeError('Review record SHA-256 differs from its contents')
  return record
}

async function replayReview(record, baselineDir, candidateDir, textState) {
  const result = await compareOutput({ ...record.policy, baselineDir, candidateDir,
    baselineReceiptSha256: record.baselineReceiptSha256, candidateReceiptSha256: record.candidateReceiptSha256, expectDataOnly: true }, textState)
  result.reviewReplayed = result.scope !== undefined
  result.requireTmdl = record.requireTmdl
  if (result.ok) result.evidence = { ...result.evidence, reviewSha256: record.reviewSha256 }
  return result
}

export async function verifyReview(args) {
  try {
    if (!isObject(args)) throw new ForgeError('Provide a review verification request object')
    const unknown = Object.keys(args).find(key => !Object.hasOwn(verifyReviewTool.inputSchema.properties, key))
    if (unknown !== undefined) throw new ForgeError(`Unknown review verification option: ${unknown}`)
    const { reviewRecord, includeReviewMarkdown = false } = args
    if (typeof includeReviewMarkdown !== 'boolean') throw new ForgeError('includeReviewMarkdown must be a boolean')
    const record = normalizeRecord(reviewRecord)
    const expected = normalizeReceiptSha256(args.expectedReviewSha256, 'expectedReviewSha256')
    if (expected !== undefined && expected !== record.reviewSha256) {
      throw new ForgeError('Review record SHA-256 differs from the accepted fingerprint')
    }

    const result = await replayReview(record, args.baselineDir, args.candidateDir)
    return includeReviewMarkdown ? { ...result, reviewMarkdown: renderReviewMarkdown(result, { expectDataOnly: true }) } : result
  } catch (error) {
    return { ok: false, error: error.message }
  }
}

function chainFingerprint(records) {
  return createHash('sha256').update(JSON.stringify({ schema: CHAIN_SCHEMA,
    reviewSha256s: records.map(record => record.reviewSha256) })).digest('hex')
}

async function replayChain(args) {
  try {
    if (!isObject(args)) throw new ForgeError('Provide a review chain request object')
    const unknown = Object.keys(args).find(key => !Object.hasOwn(verifyReviewChainTool.inputSchema.properties, key))
    if (unknown !== undefined) throw new ForgeError(`Unknown review chain option: ${unknown}`)
    const { reviewRecords, deliveries, previousLinkCount } = args
    if (!Array.isArray(reviewRecords) || !reviewRecords.length || !Array.isArray(deliveries)
      || deliveries.length !== reviewRecords.length + 1) {
      throw new ForgeError('Provide at least one review record and one more delivery than review records')
    }
    for (const directory of deliveries) {
      if (typeof directory !== 'string' || !directory.trim()) throw new ForgeError('Every delivery must be a directory path')
    }
    const expected = normalizeReceiptSha256(args.expectedChainSha256, 'expectedChainSha256')
    const previousDigest = normalizeReceiptSha256(args.previousChainSha256, 'previousChainSha256')
    if ((previousDigest === undefined) !== (previousLinkCount === undefined)) {
      throw new ForgeError('previousChainSha256 and previousLinkCount must be supplied together')
    }
    if (previousLinkCount !== undefined) {
      if (!Number.isSafeInteger(previousLinkCount) || previousLinkCount < 1) throw new ForgeError('previousLinkCount must be a positive integer')
      if (previousLinkCount >= reviewRecords.length) throw new ForgeError('Provide at least one new review after the previously accepted chain')
    }
    const records = []
    for (const [index, input] of reviewRecords.entries()) {
      let record
      try {
        record = normalizeRecord(input)
      } catch (error) {
        return { ok: false, failedLink: index + 1, error: error.message }
      }
      const previous = records.at(-1)
      if (previous && previous.candidateReceiptSha256 !== record.baselineReceiptSha256) {
        return { ok: false, failedLink: index + 1, error: 'Adjacent review records do not connect',
          expectedBaselineReceiptSha256: previous.candidateReceiptSha256, observedBaselineReceiptSha256: record.baselineReceiptSha256 }
      }
      records.push(record)
    }
    const start = previousLinkCount ?? 0
    if (start) {
      const observedPreviousChainSha256 = chainFingerprint(records.slice(0, start))
      if (observedPreviousChainSha256 !== previousDigest) {
        return { ok: false, error: 'The earlier reviews do not match the accepted chain fingerprint',
          expectedPreviousChainSha256: previousDigest, observedPreviousChainSha256 }
      }
    }
    const history = start ? { previousLinkCount, linkCount: records.length } : {}
    const chainSha256 = chainFingerprint(records)
    if (expected !== undefined && chainSha256 !== expected) {
      return { ok: false, error: 'Review chain SHA-256 differs from the accepted fingerprint',
        expectedChainSha256: expected, observedChainSha256: chainSha256, ...history }
    }
    const links = []
    const textState = {}
    for (let index = start; index < records.length; index++) {
      const review = await replayReview(records[index], deliveries[index], deliveries[index + 1], textState)
      const link = index + 1
      if (!review.ok) return { ok: false, failedLink: link, error: review.error, links, review, ...history }
      links.push({ link, scope: review.scope, ...review.evidence })
    }
    return { ok: true, chainSha256, links, ...history }
  } catch (error) {
    return { ok: false, error: error.message }
  }
}

export async function verifyReviewChain(args) {
  const { includeReviewMarkdown: include = false } = args ?? {}
  if (typeof include !== 'boolean') return { ok: false, error: 'includeReviewMarkdown must be a boolean' }
  const result = await replayChain(args)
  return include ? { ...result, reviewMarkdown: renderReviewChainMarkdown(result) } : result
}
