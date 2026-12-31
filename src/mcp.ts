import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { reportSkipped } from "./report.js"

export interface McpTimeoutConfig {
  startup?: number
  catalog?: number
  execution?: number
  [key: string]: unknown
}

export interface McpOAuthConfig {
  client_id?: string
  client_secret?: string
  scope?: string
  callback_port?: number
  redirect_uri?: string
  auth_server_metadata_url?: string
  [key: string]: unknown
}

export interface McpServerConfig {
  type?: "local" | "remote" | string
  command?: string[]
  cwd?: string
  environment?: Record<string, string>
  url?: string
  headers?: Record<string, string>
  oauth?: McpOAuthConfig | false
  identity?: string
  disabled?: boolean
  codemode?: boolean
  timeout?: McpTimeoutConfig | unknown
  protocol?: "auto" | "legacy" | "2026-07-28" | string
  pool?: boolean
  [key: string]: unknown
}

export type McpServerMap = Map<string, McpServerConfig>

type JsonObject = Record<string, unknown>
type Environment = Record<string, string | undefined>

export function isRecord(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function stripJsonComments(input: string): string {
  let output = ""
  let inString = false
  let escaped = false
  let inLineComment = false
  let inBlockComment = false

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]
    const next = input[index + 1]

    if (inLineComment) {
      if (character === "\n" || character === "\r") {
        inLineComment = false
        output += character
      } else {
        output += " "
      }
      continue
    }

    if (inBlockComment) {
      if (character === "*" && next === "/") {
        inBlockComment = false
        output += "  "
        index += 1
      } else {
        output += character === "\n" || character === "\r" ? character : " "
      }
      continue
    }

    if (inString) {
      output += character
      if (escaped) escaped = false
      else if (character === "\\") escaped = true
      else if (character === '"') inString = false
      continue
    }

    if (character === '"') {
      inString = true
      output += character
    } else if (character === "/" && next === "/") {
      inLineComment = true
      output += "  "
      index += 1
    } else if (character === "/" && next === "*") {
      inBlockComment = true
      output += "  "
      index += 1
    } else {
      output += character
    }
  }

  return output
}

function stripTrailingCommas(input: string): string {
  let output = ""
  let inString = false
  let escaped = false

  for (let index = 0; index < input.length; index += 1) {
    const character = input[index]

    if (inString) {
      output += character
      if (escaped) escaped = false
      else if (character === "\\") escaped = true
      else if (character === '"') inString = false
      continue
    }

    if (character === '"') {
      inString = true
      output += character
      continue
    }

    if (character === ",") {
      let next = index + 1
      while (/\s/.test(input[next] ?? "")) next += 1
      if (input[next] === "]" || input[next] === "}") {
        output += " "
        continue
      }
    }

    output += character
  }

  return output
}

export function parseJsonc(input: string): unknown {
  const json = stripTrailingCommas(stripJsonComments(input.replace(/^\uFEFF/, "")))
  try {
    return JSON.parse(json) as unknown
  } catch {
    // The parser's own message quotes the text around the mistake, and that can be a token.
    throw new Error("it is not valid JSON")
  }
}

const reservedDirectKeys = new Set(["$schema", "mcp", "servers", "timeout"])

function serverEntries(value: unknown): [string, McpServerConfig][] {
  if (!isRecord(value)) return []
  return Object.entries(value)
    .filter(([name, config]) => name.length > 0 && !reservedDirectKeys.has(name) && isRecord(config))
    .map(([name, config]) => [name, config as McpServerConfig])
}

function sectionServers(section: JsonObject): { servers: [string, McpServerConfig][]; timeout?: McpTimeoutConfig } {
  const timeout = isRecord(section.timeout) ? section.timeout as McpTimeoutConfig : undefined
  if (isRecord(section.servers)) {
    return { servers: serverEntries(section.servers), timeout }
  }
  return { servers: serverEntries(section), timeout }
}

function withDefaultTimeout(config: McpServerConfig, defaultTimeout?: McpTimeoutConfig): McpServerConfig {
  if (!defaultTimeout) return { ...config }
  if (!Object.hasOwn(config, "timeout")) return { ...config, timeout: { ...defaultTimeout } }
  if (isRecord(config.timeout)) return { ...config, timeout: { ...defaultTimeout, ...config.timeout } }
  return { ...config }
}

export function parseMcpDocument(input: string): McpServerMap {
  const parsed = parseJsonc(input)
  if (!isRecord(parsed)) return new Map()

  const section = isRecord(parsed.mcp) ? sectionServers(parsed.mcp) : sectionServers(parsed)

  return new Map(section.servers.map(([name, config]) => [name, withDefaultTimeout(config, section.timeout)]))
}

function unique(values: string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) === index)
}

function configFiles(directory: string): string[] {
  return [join(directory, "mcp.json"), join(directory, "mcp.jsonc")]
}

export function mcpSourceFiles(
  projectDirectory: string,
  homeDirectory = homedir(),
  environment: Environment = process.env,
  includeGlobal = true,
): string[] {
  const configDirectory = environment.XDG_CONFIG_HOME || join(homeDirectory, ".config")
  const locations = [
    ...(includeGlobal
      ? [
          join(homeDirectory, ".agents"),
          join(configDirectory, ".agents"),
          join(configDirectory, "opencode"),
        ]
      : []),
    join(projectDirectory, ".agents"),
    join(projectDirectory, ".opencode"),
    projectDirectory,
  ]
  return unique(locations.flatMap(configFiles))
}

async function readMcpFile(path: string): Promise<McpServerMap> {
  try {
    return parseMcpDocument(await readFile(path, "utf8"))
  } catch (error) {
    reportSkipped(path, error)
    return new Map()
  }
}

export async function loadMcpServers(
  projectDirectory: string,
  homeDirectory = homedir(),
  environment: Environment = process.env,
  includeGlobal = true,
): Promise<McpServerMap> {
  const servers = new Map<string, McpServerConfig>()
  for (const path of mcpSourceFiles(projectDirectory, homeDirectory, environment, includeGlobal)) {
    for (const [name, config] of await readMcpFile(path)) servers.set(name, config)
  }
  return servers
}
