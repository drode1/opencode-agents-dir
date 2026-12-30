import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

import { resolveSidecarPath } from "./sidecar.js"

export type MetadataValue = string | number | boolean | null | MetadataValue[] | { [key: string]: MetadataValue }
export type Metadata = Record<string, MetadataValue>

export interface MarkdownDocument {
  source: string
  metadata: Metadata
  body: string
}

interface SidecarResult {
  kind: "ok" | "none"
  source?: string
  body?: string
  metadata?: Metadata
}

const protocol = "v1"
const maximumOutputBytes = 16 * 1024 * 1024

function encode(value: string): string {
  return Buffer.from(value, "utf8").toString("base64")
}

function decode(value: string): string {
  return Buffer.from(value, "base64").toString("utf8")
}

function parseResponse(output: string): SidecarResult {
  const lines = output.trimEnd().split(/\r?\n/)
  if (lines.length !== 1) throw new Error("opencode-agents-dir sidecar returned an invalid response")
  const fields = lines[0].split("\t")
  if (fields[0] !== protocol) throw new Error("opencode-agents-dir sidecar returned an invalid protocol version")

  if (fields[1] === "none" && fields.length === 2) return { kind: "none" }
  if (fields[1] === "error" && fields.length === 3) {
    throw new Error("opencode-agents-dir Rust sidecar rejected the request")
  }
  if (fields[1] !== "ok" || fields.length !== 5) {
    throw new Error("opencode-agents-dir sidecar returned an invalid response")
  }

  const metadata = JSON.parse(decode(fields[4])) as unknown
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
    throw new Error("opencode-agents-dir sidecar returned invalid metadata")
  }
  return {
    kind: "ok",
    source: decode(fields[2]),
    body: decode(fields[3]),
    metadata: metadata as Metadata,
  }
}

async function invokeSidecar(content: string, source: string): Promise<SidecarResult> {
  const child = spawn(resolveSidecarPath(), [], { stdio: ["pipe", "pipe", "pipe"] })
  return await new Promise<SidecarResult>((resolve, reject) => {
    let output = ""
    let settled = false

    const fail = (error: Error) => {
      if (settled) return
      settled = true
      child.kill()
      reject(error)
    }

    child.on("error", () => fail(new Error("opencode-agents-dir Rust sidecar failed to start")))
    child.stdout.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => {
      output += chunk
      if (Buffer.byteLength(output, "utf8") > maximumOutputBytes) {
        fail(new Error("opencode-agents-dir sidecar response is too large"))
      }
    })
    child.stderr.resume()
    child.on("close", (code) => {
      if (settled) return
      if (code !== 0) {
        fail(new Error("opencode-agents-dir Rust sidecar exited unexpectedly"))
        return
      }
      try {
        settled = true
        resolve(parseResponse(output))
      } catch (error) {
        settled = true
        reject(error instanceof Error ? error : new Error("invalid sidecar response"))
      }
    })

    child.stdin.on("error", () => fail(new Error("opencode-agents-dir Rust sidecar stopped reading")))
    child.stdin.end(`${protocol}\tparse\t${encode(source)}\t${encode(content)}\n`)
  })
}

/** Fails when the sidecar is missing or cannot run, so the plugin does not load with every file skipped. */
export async function ensureSidecar(): Promise<void> {
  await invokeSidecar("", "")
}

export async function parseMarkdownDocument(content: string, source = ""): Promise<MarkdownDocument | undefined> {
  const result = await invokeSidecar(content, source)
  if (result.kind === "none") return
  return {
    source: result.source ?? source,
    metadata: result.metadata ?? {},
    body: result.body ?? "",
  }
}

export async function parseFrontmatter(content: string): Promise<Metadata | undefined> {
  return (await parseMarkdownDocument(content))?.metadata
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
