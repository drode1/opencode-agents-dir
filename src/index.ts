import { spawn } from "node:child_process"
import { loadAgentsAndCommands, projectDirectories, type DiscoveryOptions } from "./discovery.js"
import { asString, ensureSidecar, type MarkdownDocument } from "./frontmatter.js"
import type { McpServerConfig } from "./mcp.js"
import { permissionsFor } from "./permissions.js"
import { matchingRules, renderRules, rulesInMessages, rulesMetadata, touchedFiles, type Rule } from "./rules.js"

export interface ConcreteModel {
  providerID: string
  id: string
  variant?: string
}

export interface NativeAgent {
  name?: string
  mode?: string
  description?: string
  system?: string
  model?: ConcreteModel
  permissions?: unknown[]
  hidden?: boolean
  disabled?: boolean
  steps?: number
  color?: string
  [key: string]: unknown
}

export interface PromptInput {
  text?: string
  attachments?: unknown
  [key: string]: unknown
}

export interface CommandExecutionInput {
  sessionID: string
  prompt: PromptInput
  delivery?: string
}

export interface Command {
  name: string
  description?: string
  execute(input: CommandExecutionInput): Promise<void>
}

export interface SkillInfo {
  id: string
  name: string
  description: string
  autoinvoke?: boolean
  path: string
  content: string
  [key: string]: unknown
}

export interface Registration {
  dispose?: () => void | Promise<void>
}

interface AgentEditor {
  get(name: string): unknown
  update(name: string, update: (agent: NativeAgent) => void): void
}

interface CommandEditor {
  add(command: Command): void
}

interface SkillEditor {
  get(id: string): SkillInfo | undefined
  add(skill: SkillInfo): void
}

interface McpEditor {
  list(): readonly (readonly [string, McpServerConfig])[]
  get(name: string): McpServerConfig | undefined
  set(name: string, config: McpServerConfig): void
  update(name: string, update: (config: McpServerConfig) => void): void
  remove(name: string): void
}

interface Session {
  create?(input: {
    parentID?: string
    title?: string
    agent?: string
    model?: ConcreteModel
  }): Promise<{ id: string }>
  switchAgent?(input: { sessionID: string; agent: string }): Promise<unknown>
  switchModel?(input: { sessionID: string; model: ConcreteModel }): Promise<unknown>
  prompt(input: PromptInput & { sessionID: string }): Promise<unknown>
  context?(input: { sessionID: string }): Promise<unknown>
  hook?<Name extends keyof SessionHooks>(
    name: Name,
    callback: (event: SessionHooks[Name]) => void | Promise<void>,
  ): Promise<Registration | undefined>
}

interface SessionRequest {
  readonly sessionID: string
  system: { type: string; text?: string; [key: string]: unknown }[]
}

interface SessionHooks {
  context: SessionRequest
  compaction: SessionRequest
  generate: SessionRequest
  "experimental.step": {
    readonly sessionID: string
    readonly messages: { text: string; description?: string; metadata?: Record<string, unknown> }[]
  }
}

interface ToolResultEvent {
  readonly tool: string
  readonly sessionID: string
  readonly input: unknown
  readonly status: string
  readonly result?: unknown
}

interface PluginContext {
  location: { directory: string; project?: { directory: string } }
  options?: DiscoveryOptions
  agent: {
    transform(update: (editor: AgentEditor) => void): Promise<Registration | undefined>
  }
  command: {
    list(): Promise<unknown>
    transform(update: (editor: CommandEditor) => void): Promise<Registration | undefined>
  }
  skill: {
    transform(update: (editor: SkillEditor) => void): Promise<Registration | undefined>
  }
  mcp?: {
    transform(update: (editor: McpEditor) => void): Promise<Registration | undefined>
    reload?(): Promise<void>
  }
  session: Session
  tool?: {
    hook(
      name: "execute.after",
      callback: (event: ToolResultEvent) => void | Promise<void>,
    ): Promise<Registration | undefined>
  }
}

function concreteModel(value: unknown): ConcreteModel | undefined {
  const model = asString(value)
  if (!model || model.startsWith("@")) return
  const slash = model.indexOf("/")
  if (slash <= 0 || slash === model.length - 1) return
  const providerID = model.slice(0, slash)
  const rest = model.slice(slash + 1)
  const hash = rest.indexOf("#")
  const id = hash < 0 ? rest : rest.slice(0, hash)
  const variant = hash < 0 ? undefined : rest.slice(hash + 1)
  if (!id || (hash >= 0 && !variant)) return
  return { providerID, id, ...(variant ? { variant } : {}) }
}

function applyAgent(agent: NativeAgent, document: MarkdownDocument, name: string): void {
  const metadata = document.metadata
  const model = concreteModel(metadata.model)
  agent.name = name
  agent.mode = asString(metadata.mode) || "subagent"
  const description = asString(metadata.description)
  if (description) agent.description = description
  agent.system = document.body
  agent.model = model
  const permissions = permissionsFor(metadata)
  if (permissions) agent.permissions = permissions
  for (const field of ["hidden", "disabled"] as const) {
    const value = metadata[field]
    if (typeof value === "boolean") agent[field] = value
  }
  const steps = metadata.steps
  if (typeof steps === "number" && Number.isInteger(steps) && steps > 0) agent.steps = steps
  const color = asString(metadata.color)
  if (color) agent.color = color
  const request = metadata.request
  if (isRecord(request)) {
    const current = isRecord(agent.request) ? agent.request : {}
    const next: Record<string, unknown> = { ...current, ...request }
    if (isRecord(request.headers)) {
      next.headers = { ...(isRecord(current.headers) ? current.headers : {}), ...request.headers }
    }
    if (isRecord(request.body)) {
      next.body = { ...(isRecord(current.body) ? current.body : {}), ...request.body }
    }
    agent.request = next
  }
}

const argumentPlaceholder = /\$([1-9]\d*)/g
const argumentReference = /\$(?:ARGUMENTS|([1-9]\d*))/g
const shellBlock = /!`([^`]+)`/g
const argumentToken = /\[Image\s+\d+\]|(?<!\S)"[^"]*"(?!\S)|(?<!\S)'[^']*'(?!\S)|\S+/gi
const quotedArgument = /^(["'])([^]*)\1$/

function parseArguments(input: string): string[] {
  return (input.match(argumentToken) ?? []).map((argument) => argument.replace(quotedArgument, "$2"))
}

function lastPlaceholder(template: string): number {
  const placeholders = template.match(argumentPlaceholder) ?? []
  return Math.max(0, ...placeholders.map((item) => Number(item.slice(1))))
}

function substituteArguments(template: string, input: string, args: string[], last: number): string {
  return template.replace(argumentReference, (match, index: string | undefined) => {
    if (match === "$ARGUMENTS") return input
    const position = Number(index)
    const argumentIndex = position - 1
    if (argumentIndex >= args.length) return ""
    if (position === last) return args.slice(argumentIndex).join(" ")
    return args[argumentIndex]
  })
}

function commandText(document: Pick<MarkdownDocument, "body">, argumentsText: string): string {
  const args = parseArguments(argumentsText)
  const last = lastPlaceholder(document.body)
  const withArguments = substituteArguments(document.body, argumentsText, args, last)
  return last === 0 && !document.body.includes("$ARGUMENTS") && argumentsText.trim()
    ? `${withArguments}\n\n${argumentsText}`.trim()
    : withArguments.trim()
}

async function runShell(source: string, cwd: string): Promise<string> {
  const shell = process.env.SHELL || (process.platform === "win32" ? process.env.ComSpec || "cmd.exe" : "/bin/sh")
  const args = process.platform === "win32" ? ["/d", "/s", "/c", source] : ["-c", source]
  return await new Promise<string>((resolve, reject) => {
    const child = spawn(shell, args, { cwd, stdio: ["ignore", "pipe", "pipe"] })
    let output = ""
    child.stdout.setEncoding("utf8")
    child.stderr.setEncoding("utf8")
    child.stdout.on("data", (chunk: string) => (output += chunk))
    child.stderr.on("data", (chunk: string) => (output += chunk))
    child.on("error", (error) => reject(error))
    child.on("close", (code) => {
      if (code === 0) resolve(output)
      else reject(new Error(`Shell interpolation failed for ${JSON.stringify(source)}: exit ${code}`))
    })
  })
}

async function evaluateCommandTemplate(template: string, input: string, cwd: string): Promise<string> {
  const args = parseArguments(input)
  const last = lastPlaceholder(template)
  const blocks = [...template.matchAll(shellBlock)]
  const sources = blocks.map((match) => substituteArguments(match[1] ?? "", input, args, last))
  const outputs = await Promise.all(sources.map((source) => runShell(source, cwd)))
  const parts = template.split(shellBlock)
  const withArguments = parts
    .map((part, index) => (index % 2 === 1 ? (outputs[(index - 1) / 2] ?? "") : substituteArguments(part, input, args, last)))
    .join("")
  return last === 0 && !template.includes("$ARGUMENTS") && input.trim()
    ? `${withArguments}\n\n${input}`.trim()
    : withArguments.trim()
}

function skillName(document: MarkdownDocument, id: string): string {
  return asString(document.metadata.name) || id
}

function booleanValue(value: unknown): boolean | undefined {
  if (typeof value === "boolean") return value
  if (typeof value === "number") return value === 1 ? true : value === 0 ? false : undefined
  if (typeof value !== "string") return undefined
  const normalized = value.trim().toLowerCase()
  if (["true", "yes", "on", "1"].includes(normalized)) return true
  if (["false", "no", "off", "0"].includes(normalized)) return false
  return undefined
}

function skillAutoinvoke(document: MarkdownDocument): boolean | undefined {
  const nested = isRecord(document.metadata.metadata) ? document.metadata.metadata : undefined
  const autoinvoke = booleanValue(document.metadata["opencode/autoinvoke"] ?? nested?.["opencode/autoinvoke"])
  if (autoinvoke !== undefined) return autoinvoke
  return booleanValue(document.metadata["disable-model-invocation"]) === true ? false : undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

async function existingCommandNames(ctx: PluginContext): Promise<Set<string>> {
  try {
    const listed = await ctx.command.list()
    const data = isRecord(listed) ? listed.data ?? listed.commands ?? listed : listed
    if (!Array.isArray(data)) return new Set()
    return new Set(
      data
        .map((item) => (isRecord(item) && typeof item.name === "string" ? item.name : undefined))
        .filter((name): name is string => Boolean(name)),
    )
  } catch {
    return new Set()
  }
}

/**
 * Session-wide rules join the system prompt with the same text on every request. A rule for certain files arrives as a
 * new message before the model step that follows the read or edit, so the prompt prefix stays cached.
 */
async function registerRules(
  ctx: PluginContext,
  rules: readonly Rule[],
  registrations: (Registration | undefined)[],
): Promise<void> {
  const { session, tool } = ctx
  if (rules.length === 0 || !session.hook) return
  const always = rules.filter((rule) => !rule.patterns)
  const scoped = rules.filter((rule) => rule.patterns)
  /** Rules OpenCode already sends itself, for example from `instructions` in its config. */
  const native = new Map<string, Set<Rule>>()
  const touched = new Map<string, Set<Rule>>()

  const request = (event: SessionRequest): void => {
    const text = event.system.map((part) => part.text ?? "").join("\n")
    const known = scoped.filter((rule) => text.includes(rule.body))
    if (known.length > 0) native.set(event.sessionID, new Set(known))
    else native.delete(event.sessionID)
    const missing = always.filter((rule) => !text.includes(rule.body))
    if (missing.length > 0) event.system.push({ type: "text", text: renderRules(missing) })
  }
  for (const name of ["context", "compaction", "generate"] as const) {
    registrations.push(await session.hook(name, request))
  }
  if (scoped.length === 0 || !tool || !session.context) return

  registrations.push(
    await tool.hook("execute.after", async (event) => {
      if (event.status !== "completed") return
      const files = touchedFiles(event.tool, event.input, event.result, ctx.location.directory)
      const matched = (await Promise.all(files.map((file) => matchingRules(scoped, file)))).flat()
      const added = matched.filter((rule) => !native.get(event.sessionID)?.has(rule))
      if (added.length > 0) touched.set(event.sessionID, new Set([...(touched.get(event.sessionID) ?? []), ...added]))
    }),
  )
  registrations.push(
    await session.hook("experimental.step", async (event) => {
      const pending = touched.get(event.sessionID)
      if (!pending) return
      touched.delete(event.sessionID)
      // The context starts at the last compaction, so a rule that compaction removed comes back with the next file.
      const shown = rulesInMessages(await session.context!({ sessionID: event.sessionID }).catch(() => undefined))
      const added = [...pending].filter((rule) => !shown.has(rule.path))
      if (added.length === 0) return
      event.messages.push({
        text: renderRules(added),
        description: `Loaded ${added.map((rule) => rule.path).join(", ")}`,
        metadata: rulesMetadata(added),
      })
    }),
  )
}

export { applyAgent, commandText, concreteModel, evaluateCommandTemplate }

export default {
  id: "agents-dir",
  async setup(ctx: PluginContext): Promise<() => Promise<void>> {
    await ensureSidecar()
    const { agents, commands, skills, mcp, rules } = await loadAgentsAndCommands(
      await projectDirectories(ctx.location.directory, ctx.location.project?.directory),
      undefined,
      undefined,
      ctx.options,
    )
    const mcpRegistration = await ctx.mcp?.transform((editor) => {
      for (const [name, config] of mcp) {
        // Native OpenCode MCP servers already present in the editor take precedence.
        if (editor.get(name)) continue
        editor.set(name, config)
      }
    })
    const agentRegistration = await ctx.agent.transform((editor) => {
      for (const [name, document] of agents) {
        // Native .opencode agents already exist in the editor and take precedence.
        if (editor.get(name)) continue
        editor.update(name, (agent) => applyAgent(agent, document, name))
      }
    })
    const existing = await existingCommandNames(ctx)
    const commandRegistration = await ctx.command.transform((editor) => {
      for (const [name, document] of commands) {
        if (existing.has(name)) continue
        if (document.metadata["user-invocable"] === false) continue
        editor.add({
          name,
          description: asString(document.metadata.description),
          async execute({ sessionID, prompt, delivery }) {
            const input = prompt.text ?? ""
            const text = await evaluateCommandTemplate(document.body, input, ctx.location.directory)
            const metadata = document.metadata
            const agent = asString(metadata.agent)
            const model = concreteModel(metadata.model)
            const subagent = booleanValue(metadata.subagent) === true || booleanValue(metadata.subtask) === true
            if (subagent) {
              if (!ctx.session.create) {
                throw new Error("opencode-agents-dir requires session.create for subagent commands")
              }
              const child = await ctx.session.create({
                parentID: sessionID,
                title: asString(metadata.description) || name,
                ...(agent ? { agent } : {}),
                ...(model ? { model } : {}),
              })
              await ctx.session.prompt({
                ...prompt,
                sessionID: child.id,
                text: ["You are a subagent spawned by another session.", text].join("\n"),
                resume: false,
              })
              return
            }
            if (agent) await ctx.session.switchAgent?.({ sessionID, agent })
            if (model) await ctx.session.switchModel?.({ sessionID, model })
            await ctx.session.prompt({
              ...prompt,
              sessionID,
              text,
              delivery,
            })
          },
        })
      }
    })
    const skillRegistration = await ctx.skill.transform((editor) => {
      for (const [id, document] of skills) {
        if (editor.get(id)) continue
        const name = skillName(document, id)
        const description = asString(document.metadata.description) || name
        const autoinvoke = skillAutoinvoke(document)
        editor.add({
          id,
          name,
          description,
          ...(autoinvoke === undefined ? {} : { autoinvoke }),
          path: document.source,
          content: document.body,
        })
      }
    })
    const ruleRegistrations: (Registration | undefined)[] = []
    await registerRules(ctx, rules, ruleRegistrations).catch((error: unknown) => {
      // Rules are an addition: agents, commands and skills keep working on an OpenCode without these hooks.
      const missing = ruleRegistrations.length > 0 ? "rules for files" : "rules"
      console.warn(`agents-dir: ${missing} are off: ${error instanceof Error ? error.message : String(error)}`)
    })
    return async () => {
      for (const registration of ruleRegistrations.reverse()) await registration?.dispose?.()
      await skillRegistration?.dispose?.()
      await commandRegistration?.dispose?.()
      await agentRegistration?.dispose?.()
      await mcpRegistration?.dispose?.()
    }
  },
}
