import { readdir, readFile, realpath, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, join, relative, sep } from "node:path"
import { asString, DocumentParser, type MarkdownDocument } from "./frontmatter.js"
import { loadMcpServers, type McpServerMap } from "./mcp.js"
import { reportSkipped } from "./report.js"
import { insideDirectory, ruleScope, type Rule } from "./rules.js"

type Environment = Record<string, string | undefined>

export interface DiscoveryOptions {
  global?: boolean
  /** Set to false to leave `.agents/rules` alone. */
  rules?: boolean
}

export interface DiscoveryResult {
  agents: Map<string, MarkdownDocument>
  commands: Map<string, MarkdownDocument>
  skills: Map<string, MarkdownDocument>
  mcp: McpServerMap
  rules: Rule[]
}

const ignoredDirectories = new Set(["node_modules"])

function unique(values: string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) === index)
}

/**
 * Directories whose `.agents` belong to the session: from the project root down to the session's own directory, so the
 * nearest one wins a name clash. Outside a project only the session's directory counts.
 */
export async function projectDirectories(directory: string, projectDirectory = directory): Promise<string[]> {
  let start = directory
  let root = projectDirectory
  if (!insideDirectory(root, start)) {
    try {
      ;[start, root] = await Promise.all([realpath(start), realpath(root)])
    } catch {
      return [directory]
    }
    if (!insideDirectory(root, start)) return [directory]
  }
  const directories = [directory]
  while (relative(root, start) !== "" && dirname(start) !== start) {
    start = dirname(start)
    directories.unshift(start)
  }
  return directories
}

function globalRoots(homeDirectory: string, environment: Environment): string[] {
  const configDirectory = environment.XDG_CONFIG_HOME || join(homeDirectory, ".config")
  return [join(homeDirectory, ".agents"), join(configDirectory, ".agents")]
}

export function sourceRoots(
  projectDirectory: string | string[],
  homeDirectory = homedir(),
  environment: Environment = process.env,
  includeGlobal = true,
): string[] {
  return unique([
    ...(includeGlobal ? globalRoots(homeDirectory, environment) : []),
    ...[projectDirectory].flat().map((directory) => join(directory, ".agents")),
  ])
}

interface DirectoryEntry {
  name: string
  path: string
  type: "file" | "directory"
}

async function children(directory: string): Promise<DirectoryEntry[]> {
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return []
  }
  const result: DirectoryEntry[] = []
  for (const entry of entries) {
    if (entry.name.startsWith(".") || ignoredDirectories.has(entry.name)) continue
    const path = join(directory, entry.name)
    let type: "file" | "directory" | undefined
    if (entry.isSymbolicLink()) {
      try {
        const info = await stat(path)
        type = info.isFile() ? "file" : info.isDirectory() ? "directory" : undefined
      } catch {
        type = undefined
      }
    } else if (entry.isFile()) {
      type = "file"
    } else if (entry.isDirectory()) {
      type = "directory"
    }
    if (type) result.push({ name: entry.name, path, type })
  }
  return result.sort((a, b) => a.name.localeCompare(b.name))
}

async function markdownFiles(root: string, extension = /\.md$/i): Promise<string[]> {
  const files: string[] = []
  const queue: { directory: string; parents: string[] }[] = [{ directory: root, parents: [] }]
  for (const { directory, parents } of queue) {
    const real = await realpath(directory).catch(() => directory)
    // A link to a directory above would otherwise repeat every file until the system refuses the path.
    if (parents.includes(real)) continue
    for (const entry of await children(directory)) {
      if (entry.type === "directory") queue.push({ directory: entry.path, parents: [...parents, real] })
      else if (extension.test(entry.name)) files.push(entry.path)
    }
  }
  return files.sort((a, b) => relative(root, a).localeCompare(relative(root, b)))
}

function relativeDocumentName(root: string, path: string): string {
  const value = relative(root, path).replaceAll(sep, "/")
  return value.replace(/\.md$/i, "")
}

async function readDocuments(parser: DocumentParser, directory: string): Promise<{ name: string; document: MarkdownDocument }[]> {
  const documents: { name: string; document: MarkdownDocument }[] = []
  for (const path of await markdownFiles(directory)) {
    try {
      const document = await parser.parse(await readFile(path, "utf8"), path)
      if (!document) continue
      const name = asString(document.metadata.name) || relativeDocumentName(directory, path)
      documents.push({ name, document })
    } catch (error) {
      reportSkipped(path, error)
    }
  }
  return documents
}

async function readRules(parser: DocumentParser, root: string, bases: string[]): Promise<Rule[]> {
  const rules: Rule[] = []
  for (const directory of ["rule", "rules"]) {
    for (const file of await markdownFiles(join(root, directory), /\.mdc?$/i)) {
      try {
        const content = await readFile(file, "utf8")
        const document = await parser.parse(content, file)
        const body = document ? document.body : content.trim()
        const scope = ruleScope(document?.metadata ?? {})
        if (scope.kind === "invalid") console.warn(`agent-files: skipped ${file}: no usable pattern in paths or globs`)
        if (!body || scope.kind === "invalid" || scope.kind === "manual") continue
        rules.push({
          path: await realpath(file),
          body,
          bases,
          ...(scope.kind === "files" ? { patterns: scope.patterns } : {}),
        })
      } catch (error) {
        reportSkipped(file, error)
      }
    }
  }
  return rules
}

interface SkillDocument {
  id: string
  document: MarkdownDocument
}

async function skillDocuments(parser: DocumentParser, root: string): Promise<SkillDocument[]> {
  const files: { id: string; path: string }[] = []
  const queue: { directory: string; depth: number }[] = [{ directory: root, depth: 0 }]
  for (const item of queue) {
    const entries = await children(item.directory)
    const skill = entries.find((entry) => entry.type === "file" && entry.name === "SKILL.md")
    if (skill) {
      files.push({ id: basename(item.directory), path: skill.path })
      continue
    }
    if (item.depth === 0) {
      for (const entry of entries) {
        if (entry.type === "file" && entry.name.toLowerCase().endsWith(".md")) {
          files.push({ id: basename(entry.name, ".md"), path: entry.path })
        }
      }
    }
    if (item.depth < 6) {
      for (const entry of entries) {
        if (entry.type === "directory") queue.push({ directory: entry.path, depth: item.depth + 1 })
      }
    }
  }
  const documents: SkillDocument[] = []
  for (const file of files.sort((a, b) => a.path.localeCompare(b.path))) {
    try {
      const document = await parser.parse(await readFile(file.path, "utf8"), file.path)
      if (document) documents.push({ id: file.id, document })
    } catch (error) {
      reportSkipped(file.path, error)
    }
  }
  return documents
}

export async function loadAgentsAndCommands(
  /** One directory, or the list from `projectDirectories`. */
  projectDirectory: string | string[],
  homeDirectory = homedir(),
  environment: Environment = process.env,
  options: DiscoveryOptions = {},
): Promise<DiscoveryResult> {
  const directories = [projectDirectory].flat()
  const shared = new Set(globalRoots(homeDirectory, environment))
  const rules = new Map<string, Rule>()
  const agents = new Map<string, MarkdownDocument>()
  const commands = new Map<string, MarkdownDocument>()
  const skills = new Map<string, MarkdownDocument>()
  const parser = new DocumentParser()
  try {
    // Fails when the sidecar is missing or cannot run, so the plugin does not load with every file skipped.
    await parser.parse("")
    for (const root of sourceRoots(directories, homeDirectory, environment, options.global !== false)) {
      if (options.rules !== false) {
        // A global rule describes files of any project, or files kept next to its own `.agents`.
        const owners = shared.has(root) ? [directories[0]!, dirname(root)] : [dirname(root)]
        const real = await Promise.all(owners.map((owner) => realpath(owner).catch(() => owner)))
        for (const rule of await readRules(parser, root, unique([...owners, ...real]))) if (!rules.has(rule.path)) rules.set(rule.path, rule)
      }
      for (const directory of ["agent", "agents"]) {
        for (const item of await readDocuments(parser, join(root, directory))) agents.set(item.name, item.document)
      }
      for (const directory of ["command", "commands"]) {
        for (const item of await readDocuments(parser, join(root, directory))) commands.set(item.name, item.document)
      }
      for (const directory of ["skill", "skills"]) {
        for (const item of await skillDocuments(parser, join(root, directory))) skills.set(item.id, item.document)
      }
    }
  } finally {
    parser.close()
  }
  const mcp = await loadMcpServers(
    directories.at(-1)!,
    homeDirectory,
    environment,
    options.global !== false,
  )
  return { agents, commands, skills, mcp, rules: [...rules.values()] }
}
