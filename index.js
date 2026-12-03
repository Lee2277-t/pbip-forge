import { buildProject } from './src/forge.mjs'
import { HELP } from './src/help.mjs'
import { runValidateTool, validateTool } from './src/inspect.mjs'
import { openInPowerBi } from './src/desktop.mjs'
import { creationInput, templateCatalog, templateParameters } from './src/templates.mjs'
import { buildRetention, retentionTool } from './src/retention.mjs'
import { compareOutput, compareOutputTool, verifyOutput, verifyOutputTool } from './src/receipt.mjs'
import { batchTool, runBatchTool } from './src/batch.mjs'
import { refreshTool, runRefresh } from './src/refresh.mjs'
import { verifyReview, verifyReviewTool, verifyReviewChain, verifyReviewChainTool } from './src/review-record.mjs'

export const name = 'pbip-forge'
export const inject = ['tools']

function json(value) {
  return JSON.stringify(value, null, 2)
}

function defaultOutputDir(ctx, exec) {
  try {
    const session = exec?.agent?.session
    const workingDirectory = ctx.get('workingDirectory')
    if (session && workingDirectory?.get) return workingDirectory.get(session)
  } catch {
    // fall through
  }
  return exec?.agent?.cwd ?? process.cwd()
}

const CREATE_PARAMETERS = {
  type: 'object',
  properties: {
    spec: {
      type: 'object',
      additionalProperties: true,
      description: 'Project spec object. Either spec or specPath is required. Call powerbi_help for the shape.',
    },
    specPath: {
      type: 'string',
      description: 'Absolute path to a JSON spec file. Either spec or specPath is required.',
    },
    templateId: { type: 'string', description: 'Built-in template ID. Discover IDs with powerbi_templates.' },
    sample: { type: 'boolean', description: 'Set true to explicitly use the demo rows from the selected template.' },
    outputDir: {
      type: 'string',
      description: 'Output directory (absolute recommended), or a path ending in .pbip. Defaults to the session working directory.',
    },
    overwrite: {
      type: 'boolean',
      description: 'Replace an existing generated project with the same name.',
    },
    validate: {
      type: 'boolean',
      description: 'Parse the generated TMDL with the Power BI engine when Desktop is installed. Default true. This is a file-level check and does not open a Power BI window.',
    },
  },
  additionalProperties: false,
}

const PATH_PARAMETERS = {
  type: 'object',
  properties: {
    path: { type: 'string', description: 'Absolute path to the .pbip file.' },
  },
  required: ['path'],
  additionalProperties: false,
}

export function apply(ctx) {
  ctx.tools.register({
    name: refreshTool.name,
    description: refreshTool.description,
    parameters: refreshTool.inputSchema,
    timeoutMs: 300_000,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return json(await runRefresh(args))
    },
  })
  ctx.tools.register({
    name: verifyReviewTool.name,
    description: verifyReviewTool.description,
    parameters: verifyReviewTool.inputSchema,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return json(await verifyReview(args))
    },
  })
  ctx.tools.register({
    name: verifyReviewChainTool.name,
    description: verifyReviewChainTool.description,
    parameters: verifyReviewChainTool.inputSchema,
    timeoutMs: 300_000,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return json(await verifyReviewChain(args))
    },
  })
  ctx.tools.register({
    name: compareOutputTool.name,
    description: compareOutputTool.description,
    parameters: compareOutputTool.inputSchema,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return json(await compareOutput(args))
    },
  })
  ctx.tools.register({
    name: batchTool.name,
    description: batchTool.description,
    parameters: batchTool.inputSchema,
    timeoutMs: 300_000,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return json(await runBatchTool(args))
    },
  })
  ctx.tools.register({
    name: verifyOutputTool.name,
    description: verifyOutputTool.description,
    parameters: verifyOutputTool.inputSchema,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      try {
        return json(await verifyOutput(args.outputDir))
      } catch (error) {
        return json({ ok: false, error: error.message })
      }
    },
  })
  ctx.tools.register({
    name: retentionTool.name,
    description: retentionTool.description,
    parameters: retentionTool.inputSchema,
    timeoutMs: 300_000,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      try {
        return json(await buildRetention(args))
      } catch (error) {
        return json({ ok: false, error: error.message, details: error.details ?? [] })
      }
    },
  })
  ctx.tools.register({
    name: 'powerbi_create',
    description:
      'Create a complete Power BI project (.pbip) directly on disk — TMDL semantic model, ' +
      'DAX measures, relationships, RLS roles, PBIR pages and native visuals — without any ' +
      'Power BI Desktop UI automation. This tool NEVER launches Power BI Desktop and never ' +
      'opens a window; it only writes and validates files. Pass a project spec object, or a ' +
      'path to a JSON spec. Call powerbi_help first for the full spec reference. Returns the ' +
      'project/report/model paths, counts, warnings and validation status.',
    parameters: CREATE_PARAMETERS,
    timeoutMs: 300_000,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args, exec) {
      if (!args.spec && !args.specPath && !args.templateId) {
        return json({ ok: false, error: 'Provide "spec", "specPath", or a template ID with sample enabled.' })
      }
      try {
        const result = await buildProject(
          await creationInput(args),
          {
            outputDir: args.outputDir ?? defaultOutputDir(ctx, exec),
            overwrite: args.overwrite === true,
            open: false,
            validate: args.validate !== false,
          },
        )
        return json(result)
      } catch (error) {
        return json({
          ok: false,
          error: error.message,
          details: error.details ?? [],
          hint: 'Call powerbi_help for the spec reference, or fix the reported field/table/column names.',
        })
      }
    },
  })

  ctx.tools.register({
    name: 'powerbi_help',
    description:
      'Return the PBIP Forge spec reference: project/table/column/measure/relationship/role/page/visual ' +
      'shapes, field syntax, supported visual types and roles, data sources, themes, CLI and MCP usage. ' +
      'Call this before the first powerbi_create when the spec shape is unclear.',
    parameters: {
      type: 'object',
      properties: {
        topic: {
          type: 'string',
          description: 'Optional topic: spec, visuals, data, model, theme, cli, mcp.',
        },
      },
      additionalProperties: false,
    },
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute() {
      return HELP
    },
  })

  ctx.tools.register({
    name: 'powerbi_templates',
    description: 'List or inspect built-in report templates, including page names, required CSV fields, row grain, and runnable input examples.',
    parameters: templateParameters,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      try {
        return json(await templateCatalog(args.id))
      } catch (error) {
        return json({ ok: false, error: error.message })
      }
    },
  })

  ctx.tools.register({
    name: validateTool.name,
    description: validateTool.description,
    parameters: validateTool.inputSchema,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return json(await runValidateTool(args))
    },
  })

  ctx.tools.register({
    name: 'powerbi_open',
    description:
      'Open an existing .pbip file in Power BI Desktop. WARNING: this is the only tool here ' +
      'that launches a visible Power BI window; use it only when the user explicitly asks to ' +
      'open the report. Windows only.',
    parameters: PATH_PARAMETERS,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: value }],
    },
    async execute(args) {
      return json(await openInPowerBi(args.path))
    },
  })
}
