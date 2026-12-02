import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const here = path.dirname(fileURLToPath(import.meta.url))

async function standaloneLibrary() {
  const configured = process.env.PBIP_FORGE_TMDL_DIR?.trim()
  if (configured) return path.resolve(configured)
  const local = path.resolve(here, '..', '.tmdl-validator')
  try {
    await access(path.join(local, 'Microsoft.AnalysisServices.Tabular.dll'))
    return local
  } catch {
    return undefined
  }
}

function candidateShells() {
  const list = []
  if (process.env.PBIP_FORGE_PWSH) list.push(process.env.PBIP_FORGE_PWSH)
  list.push('pwsh', 'powershell')
  return [...new Set(list)]
}

async function runPowerShell(script, args, options = {}) {
  let lastError
  for (const shell of options.shells ?? candidateShells()) {
    try {
      const { stdout, stderr } = await execFileAsync(
        shell,
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
        { timeout: options.timeoutMs ?? 60_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true },
      )
      return { stdout, stderr, shell }
    } catch (error) {
      lastError = error
      if (error.code !== 'ENOENT') break
    }
  }
  throw lastError ?? new Error('PowerShell was not found')
}

function parseJsonOutput(stdout) {
  const lines = String(stdout).trim().split(/\r?\n/).filter(Boolean)
  for (let index = lines.length - 1; index >= 0; index--) {
    try {
      return JSON.parse(lines[index])
    } catch {
      // keep looking
    }
  }
  return undefined
}

export async function validateTmdl(modelDefinitionDir, { includeFields = false } = {}) {
  const library = await standaloneLibrary()
  if (!library && process.platform !== 'win32') {
    return { status: 'skipped', reason: 'Install the standalone serializer or set PBIP_FORGE_TMDL_DIR' }
  }
  try {
    const args = ['-ModelFolder', path.resolve(modelDefinitionDir)]
    if (library) args.push('-LibraryFolder', library)
    if (includeFields) args.push('-IncludeFields')
    const shells = library ? [...new Set([process.env.PBIP_FORGE_PWSH, 'pwsh'].filter(Boolean))] : undefined
    const result = await runPowerShell(path.join(here, 'validate-tmdl.ps1'), args, { timeoutMs: 90_000, shells })
    const parsed = parseJsonOutput(result.stdout)
    if (!parsed) return { status: 'skipped', reason: 'The validator returned no JSON' }
    if (parsed.skipped) return { status: 'skipped', reason: parsed.reason }
    if (parsed.ok) {
      return {
        status: 'passed',
        tables: Number(parsed.tables ?? 0),
        relationships: Number(parsed.relationships ?? 0),
        validator: parsed.validator ?? 'Power BI TMDL serializer',
        validatorVersion: parsed.validatorVersion,
        ...(includeFields && Array.isArray(parsed.fields) ? { fields: parsed.fields } : {}),
      }
    }
    return { status: 'failed', error: parsed.error ?? 'TMDL validation failed' }
  } catch (error) {
    const detail = String(error?.stderr ?? error?.message ?? error).trim()
    return { status: 'skipped', reason: `Could not run the Power BI TMDL validator: ${detail}` }
  }
}

export function tmdlValidationError(result, requireTmdl) {
  if (result.status === 'failed') return `TMDL validation failed: ${result.error}`
  if (requireTmdl && result.status !== 'passed') return `TMDL engine validation is required: ${result.reason}`
}

export async function openInPowerBi(pbipPath) {
  if (process.platform !== 'win32') {
    return { opened: false, reason: 'Power BI Desktop is Windows-only' }
  }
  if (isHeadless()) {
    return {
      opened: false,
      headless: true,
      reason: 'Headless mode is active (PBIP_FORGE_HEADLESS); Power BI Desktop was not launched.',
    }
  }
  const escaped = String(pbipPath).replaceAll("'", "''")
  let lastError
  for (const shell of candidateShells()) {
    try {
      await execFileAsync(
        shell,
        ['-NoProfile', '-NonInteractive', '-Command', `Start-Process -FilePath '${escaped}'`],
        { timeout: 30_000, windowsHide: true },
      )
      return { opened: true }
    } catch (error) {
      lastError = error
      if (error.code !== 'ENOENT') break
    }
  }
  return { opened: false, reason: String(lastError?.message ?? lastError ?? 'PowerShell was not found') }
}

export function isHeadless() {
  const value = String(process.env.PBIP_FORGE_HEADLESS ?? '').trim().toLowerCase()
  return value === '1' || value === 'true' || value === 'yes' || value === 'on'
}
