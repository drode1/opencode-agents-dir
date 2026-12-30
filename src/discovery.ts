import { readdir, readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, join, relative, sep } from "node:path"
import { asString, parseMarkdownDocument, type MarkdownDocument } from "./frontmatter.js"
import { loadMcpServers, type McpServerMap } from "./mcp.js"

type Environment = Record<string, string | undefined>

export interface DiscoveryOptions {
  global?: boolean
}

export interface DiscoveryResult {
  agents: Map<string, MarkdownDocument>
  commands: Map<string, MarkdownDocument>
  skills: Map<string, MarkdownDocument>
  mcp: McpServerMap
}

const ignoredDirectories = new Set(["node_modules"])

function unique(values: string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) === index)
}

export function sourceRoots(
  projectDirectory: string,
  homeDirectory = homedir(),
  environment: Environment = process.env,
  includeGlobal = true,
): string[] {
  const configDirectory = environment.XDG_CONFIG_HOME || join(homeDirectory, ".config")
  return unique([
    ...(includeGlobal ? [join(homeDirectory, ".agents"), join(configDirectory, ".agents")] : []),
    join(projectDirectory, ".agents"),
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

async function markdownFiles(root: string): Promise<string[]> {
  const files: string[] = []
  const queue = [root]
  while (queue.length > 0) {
    const directory = queue.shift()!
    const entries = await children(directory)
    for (const entry of entries) {
      if (entry.type === "directory") queue.push(entry.path)
      else if (entry.name.toLowerCase().endsWith(".md")) files.push(entry.path)
    }
  }
  return files.sort((a, b) => relative(root, a).localeCompare(relative(root, b)))
}

function relativeDocumentName(root: string, path: string): string {
  const value = relative(root, path).replaceAll(sep, "/")
  return value.replace(/\.md$/i, "")
}

/** One bad file must not stop the other sources, but it must not vanish silently either. */
function reportSkipped(path: string, error: unknown): void {
  if ((error as NodeJS.ErrnoException)?.code === "ENOENT") return
  console.warn(`agents-dir: skipped ${path}: ${error instanceof Error ? error.message : String(error)}`)
}

async function readDocuments(directory: string): Promise<{ name: string; document: MarkdownDocument }[]> {
  const documents: { name: string; document: MarkdownDocument }[] = []
  for (const path of await markdownFiles(directory)) {
    try {
      const document = await parseMarkdownDocument(await readFile(path, "utf8"), path)
      if (!document) continue
      const name = asString(document.metadata.name) || relativeDocumentName(directory, path)
      documents.push({ name, document })
    } catch (error) {
      reportSkipped(path, error)
    }
  }
  return documents
}

interface SkillDocument {
  id: string
  document: MarkdownDocument
}

async function skillDocuments(root: string): Promise<SkillDocument[]> {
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
      const document = await parseMarkdownDocument(await readFile(file.path, "utf8"), file.path)
      if (document) documents.push({ id: file.id, document })
    } catch (error) {
      reportSkipped(file.path, error)
    }
  }
  return documents
}

export async function loadAgentsAndCommands(
  projectDirectory: string,
  homeDirectory = homedir(),
  environment: Environment = process.env,
  options: DiscoveryOptions = {},
): Promise<DiscoveryResult> {
  const agents = new Map<string, MarkdownDocument>()
  const commands = new Map<string, MarkdownDocument>()
  const skills = new Map<string, MarkdownDocument>()
  for (const root of sourceRoots(projectDirectory, homeDirectory, environment, options.global !== false)) {
    for (const directory of ["agent", "agents"]) {
      for (const item of await readDocuments(join(root, directory))) agents.set(item.name, item.document)
    }
    for (const directory of ["command", "commands"]) {
      for (const item of await readDocuments(join(root, directory))) commands.set(item.name, item.document)
    }
    for (const directory of ["skill", "skills"]) {
      for (const item of await skillDocuments(join(root, directory))) skills.set(item.id, item.document)
    }
  }
  const mcp = await loadMcpServers(
    projectDirectory,
    homeDirectory,
    environment,
    options.global !== false,
  )
  return { agents, commands, skills, mcp }
}
