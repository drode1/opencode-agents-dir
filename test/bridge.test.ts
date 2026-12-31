import { strict as assert } from "node:assert"
import { chmod, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import test from "node:test"
import plugin, { applyAgent, commandText, concreteModel, evaluateCommandTemplate } from "../dist/index.js"
import { loadAgentsAndCommands } from "../dist/discovery.js"
import { DocumentParser } from "../dist/frontmatter.js"
import { parseMcpDocument } from "../dist/mcp.js"
import { resolveSidecarPath } from "../dist/sidecar.js"
import { permissionsFor } from "../dist/permissions.js"

const sidecar = resolveSidecarPath()

/** Runs with a shell script in place of the sidecar. */
async function withSidecarScript(script, run) {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-script-"))
  const path = join(root, "sidecar.sh")
  await writeFile(path, `#!/bin/sh\n${script}\n`)
  await chmod(path, 0o755)
  process.env.OPENCODE_AGENTS_DIR_SIDECAR = path
  try {
    await run(root)
  } finally {
    delete process.env.OPENCODE_AGENTS_DIR_SIDECAR
    await rm(root, { recursive: true, force: true })
  }
}

test("reads documents of any size in one process and in order", async () => {
  await withSidecarScript(`echo started >> "$0.log"\nexec "${sidecar}"`, async (root) => {
    const parser = new DocumentParser()
    const body = "Тело 😀\0\t\r\n".repeat(60_000) + "end"
    const documents = await Promise.all([
      parser.parse("---\nname: a\n---\nA", "/a.md"),
      parser.parse("no frontmatter", "/none.md"),
      parser.parse(`---\nname: big\n---\n${body}`, "/папка/b.md"),
      parser.parse("---\nname: c\n---\nC", "/c.md"),
    ])
    parser.close()
    assert.deepEqual(documents, [
      { source: "/a.md", metadata: { name: "a" }, body: "A" },
      undefined,
      { source: "/папка/b.md", metadata: { name: "big" }, body },
      { source: "/c.md", metadata: { name: "c" }, body: "C" },
    ])
    assert.equal(await readFile(join(root, "sidecar.sh.log"), "utf8"), "started\n")
  })
})

test("a crash of the sidecar costs one document", async () => {
  await withSidecarScript(`if mkdir "$0.crashed" 2>/dev/null; then read line; exit 3; fi\nexec "${sidecar}"`, async () => {
    const parser = new DocumentParser()
    const first = parser.parse("---\nname: a\n---\nA")
    const second = parser.parse("---\nname: b\n---\nB")
    await assert.rejects(first, /exited unexpectedly/)
    assert.equal((await second)?.body, "B")
    parser.close()
  })
})

test("a comment after `tools:` keeps the agent restricted", async () => {
  const parser = new DocumentParser()
  const document = await parser.parse("---\nname: reviewer\ntools: # read only\n  - read\n---\nReview")
  parser.close()
  const agent = {}
  applyAgent(agent, document, "reviewer")
  assert.deepEqual(agent.permissions, [
    { action: "*", resource: "*", effect: "deny" },
    { action: "external_directory", resource: "*", effect: "allow" },
    { action: "read", resource: "*", effect: "allow" },
  ])
})

test("a link to a directory above does not repeat its files", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-loop-"))
  try {
    const agents = join(root, ".agents", "agents")
    await mkdir(join(agents, "team"), { recursive: true })
    await writeFile(join(agents, "team", "one.md"), "---\ndescription: One\n---\nOne")
    await symlink(agents, join(agents, "up"))
    await symlink("..", join(agents, "team", "up"))
    await symlink("team", join(agents, "same"))
    const loaded = await loadAgentsAndCommands(root, root, {}, { global: false })
    assert.deepEqual([...loaded.agents.keys()], ["same/one", "team/one"])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("keeps skills hidden from automatic invocation", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-autoinvoke-"))
  const headers = {
    disabled: "disable-model-invocation: true",
    metadata: "metadata:\n  opencode/autoinvoke: false",
    override: "disable-model-invocation: true\nmetadata:\n  opencode/autoinvoke: true",
    yamlYes: "disable-model-invocation: yes",
    quotedFalse: 'disable-model-invocation: "false"',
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
    assert.deepEqual(skills, { disabled: false, metadata: false, override: true, yamlYes: false, quotedFalse: undefined, plain: undefined })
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

test("discovers singular and plural directories, nested files, and path-based skill IDs", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-layout-"))
  const project = join(root, "project")
  try {
    await mkdir(join(project, ".agents", "agent", "team"), { recursive: true })
    await mkdir(join(project, ".agents", "commands"), { recursive: true })
    await mkdir(join(project, ".agents", "skill"), { recursive: true })
    await mkdir(join(project, ".agents", "skills", "group", "nested"), { recursive: true })
    await writeFile(join(project, ".agents", "agent", "team", "reviewer.md"), "---\ndescription: Team reviewer\n---\nReview")
    await writeFile(join(project, ".agents", "commands", "check.md"), "---\ndescription: Check\n---\nRun $1")
    await writeFile(join(project, ".agents", "skill", "flat.md"), "---\nname: Flat Display\ndescription: Flat\n---\nFlat body")
    await writeFile(
      join(project, ".agents", "skills", "group", "nested", "SKILL.md"),
      "---\nname: Nested Display\ndescription: Nested\n---\nNested body",
    )
    const loaded = await loadAgentsAndCommands(project, project, { XDG_CONFIG_HOME: join(project, "config") }, { global: false })
    assert.equal(loaded.agents.get("team/reviewer")?.body, "Review")
    assert.equal(loaded.commands.get("check")?.body, "Run $1")
    assert.equal(loaded.skills.get("flat")?.metadata.name, "Flat Display")
    assert.equal(loaded.skills.get("nested")?.metadata.name, "Nested Display")
    assert.equal(loaded.skills.get("nested")?.body, "Nested body")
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

test("names a broken MCP file in the log without its contents", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-mcp-broken-"))
  const warn = t.mock.method(console, "warn", () => {})
  try {
    await writeFile(join(root, "mcp.json"), '{ "servers": { "a": { "headers": { "Authorization": SECRET } } } }')
    await writeFile(join(root, "mcp.jsonc"), '\uFEFF{ "b": { "type": "local", "command": ["b"] } }')
    const loaded = await loadAgentsAndCommands(root, root, {}, { global: false })
    assert.deepEqual([...loaded.mcp.keys()], ["b"])
    const lines = warn.mock.calls.map((call) => call.arguments.join(" "))
    assert.equal(lines.length, 1)
    assert.ok(lines[0].includes(join(root, "mcp.json")))
    assert.ok(!lines[0].includes("SECRET"))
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
  assert.equal(commandText({ body: "Run $1 and $2" }, "first second third"), "Run first and second third")
  assert.equal(commandText({ body: "Run $1" }, "first second"), "Run first second")
  assert.equal(commandText({ body: "Run $1 and $2" }, "first"), "Run first and")
  assert.equal(commandText({ body: "Plain body" }, "extra arguments"), "Plain body\n\nextra arguments")
  assert.equal(commandText({ body: "Plain body" }, "   "), "Plain body")
})

test("evaluates shell blocks after argument substitution", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-shell-"))
  try {
    if (process.platform !== "win32") {
      const result = await evaluateCommandTemplate("Before !`printf shell` $ARGUMENTS", "args", root)
      assert.equal(result, "Before shell args")
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("applies request settings and explicit permission rules from nested frontmatter", async () => {
  const parser = new DocumentParser()
  const document = await parser.parse([
    "---",
    "name: reviewer",
    "permissions:",
    "  - action: read",
    '    resource: "*"',
    "    effect: allow",
    "  - action: edit",
    '    resource: "src/**"',
    "    effect: ask",
    "request:",
    "  headers:",
    "    X-Test: yes",
    "  body:",
    "    model: test",
    "---",
    "Instructions",
  ].join("\n"), "/project/.agents/agents/reviewer.md")
  parser.close()
  const agent = { request: { settings: {}, headers: { Existing: "1" }, body: { keep: true } } }
  applyAgent(agent, document, "reviewer")
  assert.deepEqual(agent.permissions, [
    { action: "read", resource: "*", effect: "allow" },
    { action: "edit", resource: "src/**", effect: "ask" },
  ])
  assert.deepEqual(agent.request, {
    settings: {},
    headers: { Existing: "1", "X-Test": "yes" },
    body: { keep: true, model: "test" },
  })
})

test("applies command agent, model, and subagent frontmatter through the public session API", async () => {
  const root = await mkdtemp(join(tmpdir(), "opencode-agents-dir-command-meta-"))
  const calls = []
  const switched = []
  const created = []
  const addedCommands = []
  const empty = { list: async () => [], transform: async () => undefined }
  try {
    await mkdir(join(root, ".agents", "commands"), { recursive: true })
    await writeFile(
      join(root, ".agents", "commands", "meta.md"),
      "---\ndescription: Meta\nagent: reviewer\nmodel: anthropic/claude#low\n---\nDo $ARGUMENTS",
    )
    await writeFile(
      join(root, ".agents", "commands", "sub.md"),
      "---\ndescription: Child\nagent: reviewer\nmodel: anthropic/claude#low\nsubtask: true\n---\nDo $ARGUMENTS",
    )
    await plugin.setup({
      location: { directory: root },
      options: { global: false },
      agent: empty,
      skill: empty,
      command: {
        list: async () => [],
        transform: async (callback) => {
          callback({ add: (command) => addedCommands.push(command) })
          return undefined
        },
      },
      session: {
        create: async (input) => {
          created.push(input)
          return { id: "ses_child" }
        },
        switchAgent: async (input) => switched.push(["agent", input]),
        switchModel: async (input) => switched.push(["model", input]),
        prompt: async (input) => calls.push(input),
      },
    })
    const meta = addedCommands.find((command) => command.name === "meta")
    const sub = addedCommands.find((command) => command.name === "sub")
    await meta.execute({ sessionID: "ses_1", prompt: { text: "work" }, delivery: "steer" })
    assert.deepEqual(switched, [
      ["agent", { sessionID: "ses_1", agent: "reviewer" }],
      ["model", { sessionID: "ses_1", model: { providerID: "anthropic", id: "claude", variant: "low" } }],
    ])
    assert.deepEqual(calls[0], { text: "Do work", sessionID: "ses_1", delivery: "steer" })
    await sub.execute({ sessionID: "ses_1", prompt: { text: "work", files: [] }, delivery: "queue" })
    assert.deepEqual(created, [{
      parentID: "ses_1",
      title: "Child",
      agent: "reviewer",
      model: { providerID: "anthropic", id: "claude", variant: "low" },
    }])
    assert.deepEqual(calls[1], {
      text: "You are a subagent spawned by another session.\nDo work",
      files: [],
      sessionID: "ses_child",
      resume: false,
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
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

test("does not load without a working sidecar", async (t) => {
  process.env.OPENCODE_AGENTS_DIR_SIDECAR = "/nonexistent/agents-dir-sidecar"
  t.after(() => { delete process.env.OPENCODE_AGENTS_DIR_SIDECAR })
  await assert.rejects(plugin.setup({ location: { directory: "/nonexistent" } } as never), /failed to start/)
})
