import { cp, lstat, readFile, readdir, realpath, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { readTmdlTableName } from './review.mjs'
import { ForgeError } from './util.mjs'

const sourceBlock = /^(\t\tsource =[ \t]*\r?\n)((?:\t{3,}[^\r\n]*\r?\n(?:\r?\n(?=\t{3,}))?)+)/m

async function plainEntry(file, directory = false) {
  const entry = await lstat(file)
  if (directory ? !entry.isDirectory() : !entry.isFile()) {
    throw new ForgeError(`Expected a regular ${directory ? 'directory' : 'file'}: ${file}`)
  }
  return file
}

async function json(file) {
  return JSON.parse((await readFile(await plainEntry(file), 'utf8')).replace(/^\uFEFF/, ''))
}

function sibling(root, from, relative, suffix) {
  if (typeof relative !== 'string' || path.win32.isAbsolute(relative)) throw new ForgeError(`Provide a local ${suffix} reference`)
  const dir = path.resolve(from, relative.replaceAll('\\', '/'))
  if (path.dirname(dir) !== root || !dir.endsWith(suffix)) throw new ForgeError(`The ${suffix} directory must sit next to the PBIP file`)
  return dir
}

function columnSignature(text) {
  return text.split(/^\t(?=\S)/m).flatMap(block => {
    if (!block.startsWith('column ')) return []
    const name = /^column (?:'(?:[^'\r\n]|'')*'|[^\r\n=]+)\r?$/m.exec(block)?.[0]
    if (!name) return [] // Calculated columns do not bind to the source.
    const source = /^\t\tsourceColumn: (.+)\r?$/m.exec(block)?.[1]
    const type = /^\t\tdataType: (\w+)\r?$/m.exec(block)?.[1]
    if (!source || !type) throw new ForgeError('Every imported column must declare its source column and data type')
    return [JSON.stringify([source.replace(/\r$/, ''), type])]
  }).sort().join('\n')
}

function importSource(text) {
  const partitions = [...text.matchAll(/^\tpartition .+$/gm)]
  if (partitions.length !== 1 || !/ = m\r?$/.test(partitions[0][0])) {
    throw new ForgeError('The target table must have exactly one M partition')
  }
  const offset = partitions[0].index
  const section = text.slice(offset).split(/\r?\n(?=\t\S)/)[0] + '\n'
  const match = sourceBlock.exec(section)
  if (!/^\t\tmode: import\r?$/m.test(section) || !match) {
    throw new ForgeError('The target partition must use import mode and a multiline M source')
  }
  return { start: offset + match.index + match[1].length, body: match[2] }
}

export async function loadExistingProject(projectFile, tableName) {
  await plainEntry(projectFile)
  const project = await realpath(projectFile)
  if (path.extname(project).toLowerCase() !== '.pbip') throw new ForgeError('projectPath must point to a .pbip file')
  const root = path.dirname(project)
  const { artifacts } = await json(project)
  if (!Array.isArray(artifacts) || artifacts.length !== 1) throw new ForgeError('Expected exactly one report artifact in the PBIP')
  const report = await plainEntry(sibling(root, root, artifacts[0]?.report?.path, '.Report'), true)
  const { datasetReference } = await json(path.join(report, 'definition.pbir'))
  const model = await plainEntry(sibling(root, report, datasetReference?.byPath?.path, '.SemanticModel'), true)
  const definition = await plainEntry(path.join(model, 'definition'), true)
  const tables = await plainEntry(path.join(definition, 'tables'), true)
  const matches = []
  for (const entry of await readdir(tables, { withFileTypes: true })) {
    if (!entry.name.endsWith('.tmdl')) continue
    const file = await plainEntry(path.join(tables, entry.name))
    const text = await readFile(file, 'utf8')
    if (readTmdlTableName(text.replace(/^\uFEFF/, '')) === tableName) matches.push(file)
  }
  if (matches.length !== 1) throw new ForgeError(`Expected one TMDL table named "${tableName}"`)
  importSource(await readFile(matches[0], 'utf8'))
  return { project, report, model, tableName, table: path.relative(root, matches[0]) }
}

export async function copyWithImport(source, directory, replacement) {
  const parent = await realpath(path.dirname(directory))
  for (const artifact of [source.report, source.model]) {
    const relative = path.relative(artifact, parent)
    if (!relative || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))) {
      throw new ForgeError('Batch staging must be outside the source report and semantic model')
    }
  }
  for (const item of [source.project, source.report, source.model]) {
    await cp(item, path.join(directory, path.basename(item)), { recursive: true, errorOnExist: true, force: false,
      filter: async file => {
        const entry = await lstat(file)
        if (!entry.isDirectory() && !entry.isFile()) throw new ForgeError(`Source project contains a link or unsupported file: ${path.basename(file)}`)
        if (path.basename(path.dirname(file)) !== '.pbi') return true
        const name = path.basename(file)
        if (name === 'unappliedChanges.json') {
          throw new ForgeError('Apply the pending Power Query changes in the source project before copying it')
        }
        return name !== 'cache.abf' && name !== 'localSettings.json'
      } })
  }
  const project = path.join(directory, path.basename(source.project))
  const staged = await loadExistingProject(project, source.tableName)
  if (staged.table !== source.table) throw new ForgeError('Source project references changed during the copy')
  const target = path.join(directory, staged.table)
  const text = await readFile(target, 'utf8')
  if (columnSignature(text) !== columnSignature(replacement)) {
    throw new ForgeError('Imported source columns or types differ from the CSV template contract')
  }
  const { start, body } = importSource(text)
  const next = importSource(replacement).body.trimEnd() + '\n'
  await writeFile(target, text.slice(0, start) + (body.includes('\r\n') ? next.replaceAll('\n', '\r\n') : next)
    + text.slice(start + body.length), 'utf8')
  return project
}
