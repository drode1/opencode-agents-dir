import { strict as assert } from "node:assert"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import plugin, { applyAgent, commandText, concreteModel } from "../dist/index.js"
import { loadAgentsAndCommands } from "../dist/discovery.js"
import { parseFrontmatter, parseMarkdownDocument } from "../dist/frontmatter.js"
import { parseMcpDocument } from "../dist/mcp.js"
import { resolveSidecarPath } from "../dist/sidecar.js"
import { permissionsFor } from "../dist/permissions.js"

test("parses Markdown frontmatter and keeps the body as the system prompt", async () => {
  const document = await parseMarkdownDocument([
    "---",
    "name: reviewer",
    'description: "Review: carefully"',
    "model: '@review'",
    "mode: subagent",
    "tools:",
    "  - read",
    "  - task",
    "spawns:",
    "  - child-agent",
    "---",
    "# Review",
    "",
    "Inspect the patch.",
  ].join("\n"), "/project/.agents/agents/reviewer.md")

  assert.deepEqual(document.metadata, {
    name: "reviewer",
    description: "Review: carefully",
    model: "@review",
    mode: "subagent",
    tools: ["read", "task"],
    spawns: ["child-agent"],
  })
  assert.equal(document.body, "# Review\n\nInspect the patch.")
  assert.deepEqual(await parseFrontmatter("no frontmatter"), undefined)
})

test("parses block scalar descriptions", async () => {
  const parse = async (style) => parseFrontmatter(`---\ndescription: ${style}\n  First line\n  second: line\n\n  Next\nname: demo\n---\n`)
  assert.deepEqual(await parse(">"), { description: "First line second: line\nNext\n", name: "demo" })
  assert.deepEqual(await parse(">-"), { description: "First line second: line\nNext", name: "demo" })
  assert.deepEqual(await parse("|"), { description: "First line\nsecond: line\n\nNext\n", name: "demo" })
})

test("keeps skills hidden from automatic invocation", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-autoinvoke-"))
  const headers = {
    disabled: "disable-model-invocation: true",
    metadata: "metadata:\n  opencode/autoinvoke: false",
    override: "disable-model-invocation: true\nmetadata:\n  opencode/autoinvoke: true",
    plain: "license: MIT",
  }
  const skills = {}
  const empty = { list: async () => [], transform: async () => undefined }
  try {
    for (const [name, header] of Object.entries(headers)) {
      await mkdir(join(root, ".agents", "skills", name), { recursive: true })
      await writeFile(join(root, ".agents", "skills", name, "SKILL.md"), `---\nname: ${name}\n${header}\n---\nBody`)
    }
    await plugin.setup({
      location: { directory: root },
      options: { global: false },
      agent: empty,
      command: empty,
      session: {},
      skill: {
        transform: async (callback) => {
          callback({ get: () => undefined, add: (skill) => (skills[skill.name] = skill.autoinvoke) })
        },
      },
    })
    assert.deepEqual(skills, { disabled: false, metadata: false, override: true, plain: undefined })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("project sources override global .agents sources", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-"))
  const home = join(root, "home")
  const config = join(home, ".config")
  const project = join(root, "project")
  try {
    await mkdir(join(config, ".agents", "agents"), { recursive: true })
    await mkdir(join(project, ".agents", "agents"), { recursive: true })
    await mkdir(join(project, ".agents", "commands"), { recursive: true })
    await mkdir(join(project, ".agents", "skills", "review"), { recursive: true })
    await writeFile(join(config, ".agents", "agents", "reviewer.md"), "---\nname: reviewer\nmodel: '@light'\n---\nglobal")
    await writeFile(join(project, ".agents", "agents", "reviewer.md"), "---\nname: reviewer\nmodel: '@review'\n---\nproject")
    await writeFile(join(project, ".agents", "commands", "check.md"), "---\nname: check\ndescription: Check\n---\nRun $ARGUMENTS")
    await writeFile(join(project, ".agents", "skills", "review", "SKILL.md"), "---\nname: review\ndescription: Review skill\n---\nUse this skill")
    const loaded = await loadAgentsAndCommands(project, home, { XDG_CONFIG_HOME: config })
    assert.equal(loaded.agents.get("reviewer").body, "project")
    assert.equal(loaded.commands.get("check").body, "Run $ARGUMENTS")
    assert.equal(loaded.skills.get("review").body, "Use this skill")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("parses current MCP shapes, JSONC syntax, and timeout defaults", () => {
  const servers = parseMcpDocument(`
    {
      // Defaults apply only when a server does not override a value.
      "mcp": {
        "timeout": { "startup": 45000, "catalog": 30000, },
        "servers": {
          "local-tools": {
            "type": "local",
            "command": ["node", "server.js"],
            "cwd": "./tools",
            "environment": { "MODE": "test" },
            "disabled": false,
            "codemode": true,
            "timeout": { "execution": 600000 },
            "protocol": "auto",
            "pool": false,
          },
          "remote-tools": {
            "type": "remote",
            "url": "https://example.test/mcp",
            "headers": { "X-Test": "yes" },
            "oauth": {
              "client_id": "client",
              "client_secret": "secret",
              "scope": "tools",
              "callback_port": 43123,
              "redirect_uri": "http://127.0.0.1/callback",
              "auth_server_metadata_url": "https://example.test/.well-known/oauth",
            },
            "identity": "work",
            "disabled": true,
            "codemode": false,
            "protocol": "2026-07-28",
            "pool": true,
          },
        },
      },
    }
  `)
  assert.deepEqual(servers.get("local-tools"), {
    type: "local",
    command: ["node", "server.js"],
    cwd: "./tools",
    environment: { MODE: "test" },
    disabled: false,
    codemode: true,
    timeout: { startup: 45000, catalog: 30000, execution: 600000 },
    protocol: "auto",
    pool: false,
  })
  assert.equal(servers.get("remote-tools")?.oauth?.client_id, "client")
  assert.deepEqual(servers.get("remote-tools")?.timeout, { startup: 45000, catalog: 30000 })

  const section = parseMcpDocument('{ "servers": { "section": { "type": "local", "command": ["section"] } } }')
  assert.deepEqual(section.get("section")?.command, ["section"])

  const direct = parseMcpDocument('{ "direct": { "type": "local", "command": ["direct"] } }')
  assert.deepEqual(direct.get("direct")?.command, ["direct"])

  const legacy = parseMcpDocument('{ "mcp": { "legacy": { "type": "local", "command": ["legacy"] } } }')
  assert.deepEqual(legacy.get("legacy")?.command, ["legacy"])
})

test("loads MCP files with project-over-global precedence", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-mcp-"))
  const home = join(root, "home")
  const config = join(home, ".config")
  const project = join(root, "project")
  try {
    await mkdir(join(config, "opencode"), { recursive: true })
    await mkdir(project, { recursive: true })
    await writeFile(
      join(config, "opencode", "mcp.json"),
      JSON.stringify({
        servers: {
          shared: { type: "remote", url: "https://global.test/mcp" },
          globalOnly: { type: "local", command: ["global"] },
        },
      }),
    )
    await writeFile(
      join(project, "mcp.jsonc"),
      '{\n  // Project config wins over the global source.\n  "servers": {\n    "shared": { "type": "remote", "url": "https://project.test/mcp", },\n    "projectOnly": { "type": "local", "command": ["project"], },\n  },\n}',
    )
    const loaded = await loadAgentsAndCommands(project, home, { XDG_CONFIG_HOME: config })
    assert.equal(loaded.mcp.get("shared")?.url, "https://project.test/mcp")
    assert.deepEqual(loaded.mcp.get("globalOnly")?.command, ["global"])
    assert.deepEqual(loaded.mcp.get("projectOnly")?.command, ["project"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("ignores AGENTS.md at the root of every .agents source", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-root-"))
  const home = join(root, "home")
  const config = join(home, ".config")
  const project = join(root, "project")
  try {
    for (const source of [join(home, ".agents"), join(config, ".agents"), join(project, ".agents")]) {
      await mkdir(join(source, "agents"), { recursive: true })
      await writeFile(join(source, "AGENTS.md"), "---\ndescription: Shared instructions\n---\nNot an agent")
    }
    await writeFile(join(project, ".agents", "agents", "reviewer.md"), "---\nname: reviewer\n---\nReview")
    const loaded = await loadAgentsAndCommands(project, home, { XDG_CONFIG_HOME: config })
    assert.deepEqual([...loaded.agents.keys()], ["reviewer"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("converts tools and concrete model metadata into native agent fields", () => {
  const agent = {}
  applyAgent(agent, {
    metadata: { mode: "subagent", model: "anthropic/claude-sonnet#low", tools: ["read", "write"] },
    body: "Instructions",
  }, "reviewer")
  assert.deepEqual(agent.model, { providerID: "anthropic", id: "claude-sonnet", variant: "low" })
  assert.equal(agent.system, "Instructions")
  assert.equal(agent.mode, "subagent")
  assert.equal(agent.permissions[0].effect, "deny")
  assert.equal(agent.permissions.some((item) => item.action === "edit" && item.effect === "allow"), true)
  assert.equal(concreteModel("@review"), undefined)
  assert.equal(commandText({ body: "Review $ARGUMENTS" }, "the diff"), "Review the diff")
})

test("registers .agents agents and commands through the OpenCode plugin API", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-plugin-"))
  const calls = []
  const addedAgents = []
  const addedCommands = []
  const addedSkills = []
  const registrations = []
  try {
    await mkdir(join(root, ".agents", "agents"), { recursive: true })
    await mkdir(join(root, ".agents", "commands"), { recursive: true })
    await mkdir(join(root, ".agents", "skills", "review"), { recursive: true })
    await writeFile(join(root, ".agents", "agents", "reviewer.md"), "---\nname: reviewer\nmodel: '@review'\n---\nReview")
    await writeFile(join(root, ".agents", "commands", "check.md"), "---\nname: check\n---\nRun $ARGUMENTS")
    await writeFile(join(root, ".agents", "skills", "review", "SKILL.md"), "---\nname: review\ndescription: Review skill\n---\nUse this skill")
    const cleanup = await plugin.setup({
      location: { directory: root },
      options: { global: false },
      agent: {
        transform: async (callback) => {
          callback({
            get: () => undefined,
            update: (name, update) => {
              const agent = { id: name }
              update(agent)
              addedAgents.push(agent)
            },
          })
          const registration = { dispose: async () => registrations.push("agent") }
          registrations.push(registration)
          return registration
        },
      },
      command: {
        list: async () => ({ data: [] }),
        transform: async (callback) => {
          callback({ add: (command) => addedCommands.push(command) })
          const registration = { dispose: async () => registrations.push("command") }
          registrations.push(registration)
          return registration
        },
      },
      skill: {
        transform: async (callback) => {
          callback({ get: () => undefined, add: (skill) => addedSkills.push(skill) })
          return { dispose: async () => registrations.push("skill") }
        },
      },
      session: {
        prompt: async (input) => calls.push(input),
      },
    })
    assert.deepEqual(addedAgents, [{
      id: "reviewer",
      name: "reviewer",
      mode: "subagent",
      system: "Review",
      model: undefined,
    }])
    await addedCommands[0].execute({
      sessionID: "ses_1",
      prompt: { text: "the diff", attachments: ["file"] },
      delivery: "steer",
    })
    assert.deepEqual(calls, [{
      text: "Run the diff",
      attachments: ["file"],
      sessionID: "ses_1",
      delivery: "steer",
    }])
    assert.deepEqual(addedSkills, [{
      id: "review",
      name: "review",
      description: "Review skill",
      path: join(root, ".agents", "skills", "review", "SKILL.md"),
      content: "Use this skill",
    }])
    await cleanup()
    assert.deepEqual(registrations.slice(-3), ["skill", "command", "agent"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("registers mcp.json servers through the public MCP transform", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-mcp-plugin-"))
  const addedServers = []
  try {
    await writeFile(
      join(root, "mcp.json"),
      JSON.stringify({
        servers: {
          bridge: { type: "local", command: ["bridge-server"] },
          native: { type: "remote", url: "https://bridge.test/mcp" },
        },
      }),
    )
    const empty = { list: async () => [], transform: async () => undefined }
    await plugin.setup({
      location: { directory: root },
      options: { global: false },
      agent: empty,
      command: empty,
      skill: empty,
      mcp: {
        transform: async (callback) => {
          callback({
            list: () => [],
            get: (name) => name === "native" ? { type: "remote", url: "https://native.test/mcp" } : undefined,
            set: (name, config) => addedServers.push([name, config]),
            update: () => undefined,
            remove: () => undefined,
          })
          return undefined
        },
      },
      session: {},
    })
    assert.deepEqual(addedServers, [["bridge", { type: "local", command: ["bridge-server"] }]])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})


test("dist runtime invokes the packaged Rust sidecar", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-sidecar-"))
  const executable = process.platform === "win32" ? "agents-dir-sidecar.exe" : "agents-dir-sidecar"
  const binary = join(process.cwd(), "dist", "sidecar", `${process.platform}-${process.arch}`, executable)
  const previous = process.env.OPENCODE_AGENTS_DIR_SIDECAR
  delete process.env.OPENCODE_AGENTS_DIR_SIDECAR
  try {
    assert.equal(resolveSidecarPath(), binary)
    await mkdir(join(root, ".agents", "agents"), { recursive: true })
    await writeFile(
      join(root, ".agents", "agents", "reviewer.md"),
      "---\nname: reviewer\ndescription: Rust sidecar\n---\nLoaded through the packaged Rust parser",
    )
    const loaded = await loadAgentsAndCommands(root, root, { XDG_CONFIG_HOME: join(root, "config") }, { global: false })
    assert.equal(loaded.agents.get("reviewer")?.metadata.description, "Rust sidecar")
    assert.equal(loaded.agents.get("reviewer")?.body, "Loaded through the packaged Rust parser")
  } finally {
    if (previous === undefined) delete process.env.OPENCODE_AGENTS_DIR_SIDECAR
    else process.env.OPENCODE_AGENTS_DIR_SIDECAR = previous
    await rm(root, { recursive: true, force: true })
  }
})
