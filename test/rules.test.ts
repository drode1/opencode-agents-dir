import { strict as assert } from "node:assert"
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import { dirname, join } from "node:path"
import test from "node:test"
import plugin from "../dist/index.js"
import { loadAgentsAndCommands, projectDirectories } from "../dist/discovery.js"
import { compilePatterns, matchingRules, ruleScope, touchedFiles } from "../dist/rules.js"

async function tree(files) {
  const root = await realpath(await mkdtemp(join(tmpdir(), "opencode-agents-dir-rules-")))
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true })
    await writeFile(join(root, path), content)
  }
  return root
}

const matches = (pattern, path) => compilePatterns([pattern].flat()).some((item) => item.test(path))

test("matches rule patterns as .gitignore does", () => {
  const cases = [
    ["*.md", ["a.md", "docs/deep/a.md", ".hidden.md"], ["a.mdx", "a.md/b.txt"]],
    ["/*.md", ["a.md"], ["docs/a.md"]],
    ["**/*.ts", ["a.ts", "src/deep/a.ts"], ["a.tsx"]],
    ["src/**/*", ["src/a", "src/deep/a.ts"], ["lib/src/a", "src"]],
    ["src/**/*.{ts,tsx}", ["src/a.ts", "src/x/a.tsx"], ["src/a.js"]],
    ["src/components/*.tsx", ["src/components/a.tsx"], ["src/components/x/a.tsx"]],
    ["src/api", ["src/api", "src/api/a/b.go"], ["src/apis/a.go", "x/src/api/a.go"]],
    ["build/", ["build/a", "x/build/a/b"], ["build", "rebuild/a"]],
    ["./src/*.py", ["src/a.py"], ["a.py"]],
    ["**/test/**", ["test/a", "x/test/y/a"], ["test", "tests/a"]],
    ["file[0-9].[!t]s", ["file1.js"], ["file1.ts", "filea.js"]],
    ["{a,b{1,2}}.txt", ["a.txt", "b1.txt", "x/b2.txt"], ["b.txt"]],
    ["Makefile", ["Makefile", "sub/Makefile"], ["Makefile.am"]],
    ["файл?.txt", ["файл1.txt"], ["файл.txt"]],
    ["a+(b).txt", ["a+(b).txt"], ["aab.txt"]],
  ]
  for (const [pattern, yes, no] of cases) {
    for (const path of yes) assert.ok(matches(pattern, path), `${pattern} should match ${path}`)
    for (const path of no) assert.ok(!matches(pattern, path), `${pattern} should not match ${path}`)
  }
  assert.deepEqual(compilePatterns(["photos [2024/**", "!x", "/", ""]), [])
  assert.equal(compilePatterns(["{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}{a,b}"]).length, 0)
})

test("reads Claude Code and Cursor rule fields", () => {
  const kinds = [
    [{}, "always"],
    [{ description: "x" }, "always"],
    [{ alwaysApply: true, globs: "*.ts" }, "always"],
    [{ alwaysApply: "true" }, "always"],
    [{ alwaysApply: false }, "manual"],
    [{ alwaysApply: false, globs: [] }, "manual"],
    [{ alwaysApply: false, globs: "*.ts, *.{js,jsx}" }, "files"],
    [{ paths: ["src/**"] }, "files"],
    [{ paths: "src/**" }, "files"],
    [{ paths: "[a" }, "invalid"],
  ]
  for (const [metadata, kind] of kinds) assert.equal(ruleScope(metadata).kind, kind, JSON.stringify(metadata))
  assert.equal(ruleScope({ globs: "*.ts, *.{js,jsx}" }).patterns.length, 3)
})

test("finds the files a tool call touched", () => {
  const files = (tool, input, result = {}) => touchedFiles(tool, input, result, "/work")
  assert.deepEqual(files("read", { path: "a.ts" }), ["/work/a.ts"])
  assert.deepEqual(files("read", { path: "~/a.ts" }), [join(homedir(), "a.ts")])
  assert.deepEqual(files("read", { path: "src" }, { output: { type: "directory" } }), [])
  assert.deepEqual(files("read", { path: "skill://name/a.ts" }), [])
  assert.deepEqual(files("edit", { path: "a.ts" }, { metadata: { files: [{ file: "/work/a.ts" }] } }), ["/work/a.ts"])
  assert.deepEqual(files("patch", { patchText: "…" }, { metadata: { files: [{ file: "a" }, { file: "/b" }] } }), ["/work/a", "/b"])
  assert.deepEqual(files("grep", { path: "a.ts" }), [])
  assert.deepEqual(files("read", undefined, undefined), [])
})

test("loads rules relative to the directory that holds their .agents", async () => {
  const root = await tree({
    "home/.agents/rules/shared.md": "---\nglobs: jobs/*.yaml\n---\nShared",
    "home/jobs/a.yaml": "",
    "project/.agents/rules/api.md": "---\npaths:\n  - src/*.ts\n---\nApi",
    "project/.agents/rules/deep/style.mdc": "---\nglobs: *.css,*.scss\nalwaysApply: false\n---\nStyle",
    "project/.agents/rules/plain.md": "\uFEFFNo frontmatter",
    "project/.agents/rules/manual.md": "---\ndescription: On request\nalwaysApply: false\n---\nManual",
    "project/.agents/rules/open.md": "---\npaths: src/**\nNever closed",
    "project/.agents/rules/empty.md": "---\npaths: src/**\n---\n",
    "project/packages/web/.agents/rules/web.md": "---\npaths: src/*.ts\n---\nWeb",
    "project/packages/web/src/a.ts": "",
    "outside/.agents/rules/no.md": "Outside",
  })
  try {
    const home = join(root, "home")
    const project = join(root, "project")
    const web = join(project, "packages/web")
    await symlink(join(project, ".agents/rules/api.md"), join(web, ".agents/rules/link.md"))
    await symlink(project, join(root, "linked"))
    const load = async (options = {}) =>
      (await loadAgentsAndCommands(await projectDirectories(web, project), home, { XDG_CONFIG_HOME: join(home, "none") }, options)).rules
    const rules = await load()
    assert.deepEqual(rules.map((rule) => rule.body), [
      "Shared", "Api", "Style", "---\npaths: src/**\nNever closed", "No frontmatter", "Web",
    ])
    assert.deepEqual(rules.filter((rule) => !rule.patterns).length, 2)
    const names = async (path) => (await matchingRules(rules, path)).map((rule) => rule.body)
    assert.deepEqual(await names(join(project, "src/a.ts")), ["Api"])
    assert.deepEqual(await names(join(web, "src/a.ts")), ["Web"])
    assert.deepEqual(await names(join(root, "linked/packages/web/src/a.ts")), ["Web"])
    assert.deepEqual(await names(join(project, "jobs/new.yaml")), ["Shared"])
    assert.deepEqual(await names(join(home, "jobs/a.yaml")), ["Shared"])
    assert.deepEqual(await names(join(web, "x/a.scss")), ["Style"])
    assert.deepEqual(await names(join(root, "outside/src/a.ts")), [])
    assert.deepEqual(await load({ rules: false }), [])
    assert.ok(!(await load({ global: false })).some((rule) => rule.body === "Shared"))
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("a session in a subdirectory gets the project's agents and commands, the nearest first", async () => {
  const root = await tree({
    ".agents/agents/outsider.md": "---\nname: outsider\n---\nOutside",
    "project/.agents/agents/reviewer.md": "---\nname: reviewer\n---\nRoot",
    "project/.agents/agents/planner.md": "---\nname: planner\n---\nPlan",
    "project/.agents/commands/check.md": "---\nname: check\n---\nRoot",
    "project/.agents/mcp.json": '{ "root": { "type": "local", "command": ["x"] } }',
    "project/web/.agents/agents/reviewer.md": "---\nname: reviewer\n---\nWeb",
    "project/web/src/a.ts": "",
    "project/api/.agents/agents/sibling.md": "---\nname: sibling\n---\nApi",
  })
  try {
    const project = join(root, "project")
    const load = async (directory, top) =>
      loadAgentsAndCommands(await projectDirectories(directory, top), root, {}, { global: false })
    const inside = await load(join(project, "web/src"), project)
    assert.deepEqual([...inside.agents.keys()].sort(), ["planner", "reviewer"])
    assert.equal(inside.agents.get("reviewer").body, "Web")
    assert.equal(inside.commands.get("check").body, "Root")
    assert.equal(inside.mcp.size, 0)
    assert.equal((await load(project, project)).agents.get("reviewer").body, "Root")
    // Without a project above, for example outside Git, only the session's own directory counts.
    assert.equal((await load(join(project, "web/src"), undefined)).agents.size, 0)
    assert.equal((await load(join(project, "web/src"), join(root, "other"))).agents.size, 0)
    await symlink(project, join(root, "linked"))
    assert.equal((await load(join(root, "linked/web/src"), project)).agents.get("reviewer").body, "Web")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("sends each rule once per session and again after compaction", async () => {
  const root = await tree({
    ".agents/rules/always.md": "---\nalwaysApply: true\n---\nAlways text",
    ".agents/rules/known.md": "Known text",
    ".agents/rules/ts.md": "---\npaths: '*.ts'\n---\nTypeScript text",
    ".agents/rules/src.md": "---\nglobs: src/**\n---\nSource text",
    ".agents/rules/native.md": "---\nglobs: src/**\n---\nNative text",
  })
  const hooks = {}
  let history = []
  let disposed = 0
  const hook = async (name, callback) => {
    hooks[name] = callback
    return { dispose: () => void disposed++ }
  }
  const none = { list: async () => [], transform: async () => undefined }
  try {
    const dispose = await plugin.setup({
      location: { directory: root, project: { directory: root } },
      options: { global: false },
      agent: none,
      command: none,
      skill: none,
      tool: { hook },
      session: { hook, context: async () => history },
    })
    const base = "Base prompt\nKnown text\nNative text"
    const request = (name, sessionID = "s1") => {
      const event = { sessionID, system: [{ type: "text", text: base }] }
      hooks[name](event)
      return event.system.map((part) => part.text)
    }
    const expected = [base, `Instructions from: ${join(root, ".agents/rules/always.md")}\nAlways text`]
    for (const name of ["context", "context", "compaction", "generate"]) assert.deepEqual(request(name), expected)

    const run = (path, { sessionID = "s1", tool = "read", status = "completed" } = {}) =>
      hooks["execute.after"]({ tool, sessionID, status, input: { path }, result: {} })
    const step = async (sessionID = "s1") => {
      const event = { sessionID, messages: [] }
      await hooks["experimental.step"](event)
      return event.messages
    }
    await run("missing.ts", { status: "error" })
    assert.deepEqual(await step(), [])
    await Promise.all([run("a.ts"), run("b.ts"), run("src/a.css", { tool: "edit" })])
    const [message, ...rest] = await step()
    assert.equal(rest.length, 0)
    assert.equal(message.text.match(/TypeScript text/g).length, 1)
    assert.equal(message.text.match(/Source text/g).length, 1)
    assert.ok(!message.text.includes("Native text"))
    assert.match(message.description, /^Loaded .*ts\.md/)

    history = [{ type: "synthetic", ...message }]
    await run("src/c.ts", { tool: "write" })
    assert.deepEqual(await step(), [])
    request("context", "child")
    await run("a.ts", { sessionID: "child" })
    history = []
    assert.match((await step("child"))[0].text, /TypeScript text/)
    // Compaction removed the message, so the next matching file brings the rule back.
    await run("a.ts")
    assert.match((await step())[0].text, /TypeScript text/)

    await dispose()
    assert.equal(disposed, 5)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test("keeps agents when OpenCode has no hooks for rules", async (t) => {
  const root = await tree({ ".agents/rules/a.md": "Text", ".agents/rules/ts.md": "---\npaths: '*.ts'\n---\nTs", ".agents/agents/one.md": "---\nname: one\n---\nOne" })
  const agents = []
  const none = { list: async () => [], transform: async () => undefined }
  t.mock.method(console, "warn", () => {})
  try {
    let disposed = 0
    const partial = async (name) => {
      if (name === "experimental.step") throw new Error("unknown hook")
      return { dispose: () => void disposed++ }
    }
    for (const session of [
      {},
      { hook: async () => Promise.reject(new Error("unknown hook")) },
      { hook: partial, context: async () => [] },
    ]) {
      const dispose = await plugin.setup({
        location: { directory: root },
        options: { global: false },
        agent: { transform: async (callback) => callback({ get: () => undefined, update: (name) => agents.push(name) }) },
        command: none,
        skill: none,
        tool: { hook: partial },
        session,
      })
      await dispose()
    }
    assert.deepEqual(agents, ["one", "one", "one"])
    assert.equal(console.warn.mock.callCount(), 2)
    // The hooks that did register go away with the plugin.
    assert.equal(disposed, 4)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
