export type MetadataValue = string | number | boolean | null | MetadataValue[]
export type Metadata = Record<string, MetadataValue>

export interface MarkdownDocument {
  source: string
  metadata: Metadata
  body: string
}

function stripComment(value: string): string {
  let quote = ""
  for (let index = 0; index < value.length - 1; index += 1) {
    const char = value[index]
    if ((char === "\"" || char === "'") && value[index - 1] !== "\\") {
      if (!quote) quote = char
      else if (quote === char) quote = ""
    }
    if (char === "#" && !quote && /\s/.test(value[index - 1] ?? "")) return value.slice(0, index).trim()
  }
  return value.trim()
}

function scalar(value: string): MetadataValue {
  const trimmed = stripComment(value)
  if (!trimmed) return ""
  if (trimmed === "null" || trimmed === "~") return null
  if (trimmed === "true") return true
  if (trimmed === "false") return false
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed)
  if (trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
    try {
      return JSON.parse(trimmed) as string
    } catch {
      return trimmed.slice(1, -1)
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) return trimmed.slice(1, -1).replace(/''/g, "'")
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return splitInline(trimmed.slice(1, -1)).filter(Boolean).map(scalar)
  }
  return trimmed
}

function splitInline(value: string): string[] {
  const result: string[] = []
  let start = 0
  let quote = ""
  let depth = 0
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if ((char === "\"" || char === "'") && value[index - 1] !== "\\") {
      if (!quote) quote = char
      else if (quote === char) quote = ""
    } else if (!quote && (char === "[" || char === "{")) depth += 1
    else if (!quote && (char === "]" || char === "}")) depth -= 1
    else if (!quote && char === "," && depth === 0) {
      result.push(value.slice(start, index).trim())
      start = index + 1
    }
  }
  result.push(value.slice(start).trim())
  return result
}

function parseHeader(header: string): Metadata {
  const result: Metadata = {}
  let currentKey: string | undefined
  for (const rawLine of header.split(/\r?\n/)) {
    if (!rawLine.trim() || rawLine.trim().startsWith("#")) continue
    const list = /^\s*-\s+(.*)$/.exec(rawLine)
    if (list && currentKey) {
      if (!Array.isArray(result[currentKey])) result[currentKey] = []
      ;(result[currentKey] as MetadataValue[]).push(scalar(list[1]))
      continue
    }
    const field = /^([A-Za-z0-9_-]+)\s*:\s*(.*?)\s*$/.exec(rawLine)
    if (!field) continue
    currentKey = field[1]
    result[currentKey] = field[2] ? scalar(field[2]) : []
  }
  return result
}

export function parseMarkdownDocument(content: string, source = ""): MarkdownDocument | undefined {
  const match = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(content)
  if (!match) return
  return {
    source,
    metadata: parseHeader(match[1]),
    body: content.slice(match[0].length).trim(),
  }
}

export function parseFrontmatter(content: string): Metadata | undefined {
  return parseMarkdownDocument(content)?.metadata
}

export function asString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined
}

export function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
}