import { readdir, readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, dirname, join } from "node:path"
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

async function markdownFiles(directory: string): Promise<string[]> {
  try {
    const entries = await readdir(directory, { withFileTypes: true })
    return entries
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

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

async function readDocuments(directory: string): Promise<MarkdownDocument[]> {
  const documents: MarkdownDocument[] = []
  for (const file of await markdownFiles(directory)) {
    const path = join(directory, file)
    try {
      const document = await parseMarkdownDocument(await readFile(path, "utf8"), path)
      if (document) documents.push(document)
    } catch {
      // A deleted or unreadable file must not stop the other sources.
    }
  }
  return documents
}

async function readAgentDocuments(root: string): Promise<MarkdownDocument[]> {
  return readDocuments(join(root, "agents"))
}

async function readCommandDocuments(root: string): Promise<MarkdownDocument[]> {
  return readDocuments(join(root, "commands"))
}

async function readSkillDocuments(root: string): Promise<MarkdownDocument[]> {
  const directory = join(root, "skills")
  let entries
  try {
    entries = await readdir(directory, { withFileTypes: true })
  } catch {
    return []
  }
  const documents: MarkdownDocument[] = []
  for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const path = join(directory, entry.name, "SKILL.md")
    try {
      const document = await parseMarkdownDocument(await readFile(path, "utf8"), path)
      if (document) documents.push(document)
    } catch {
      // A deleted or unreadable file must not stop the other sources.
    }
  }
  return documents
}

function documentName(document: MarkdownDocument): string {
  return asString(document.metadata.name) || basename(document.source, ".md")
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
    for (const document of await readAgentDocuments(root)) agents.set(documentName(document), document)
    for (const document of await readCommandDocuments(root)) {
      const name = asString(document.metadata.name) || basename(document.source, ".md")
      commands.set(name, document)
    }
    for (const document of await readSkillDocuments(root)) {
      const id = asString(document.metadata.name) || basename(dirname(document.source))
      skills.set(id, document)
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
