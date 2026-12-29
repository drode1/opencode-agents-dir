import { readdir, readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, join } from "node:path"
import { asString, parseMarkdownDocument, type MarkdownDocument } from "./frontmatter.js"

type Environment = Record<string, string | undefined>

export interface DiscoveryOptions {
  global?: boolean
}

export interface DiscoveryResult {
  agents: Map<string, MarkdownDocument>
  commands: Map<string, MarkdownDocument>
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
      const document = parseMarkdownDocument(await readFile(path, "utf8"), path)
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
  for (const root of sourceRoots(projectDirectory, homeDirectory, environment, options.global !== false)) {
    for (const document of await readAgentDocuments(root)) agents.set(documentName(document), document)
    for (const document of await readCommandDocuments(root)) {
      const name = asString(document.metadata.name) || basename(document.source, ".md")
      commands.set(name, document)
    }
  }
  return { agents, commands }
}
