# Agent Files for OpenCode

<p align="center">
  <a href="README.md"><strong>English</strong></a> |
  <a href="README_RU.md">Русский</a>
</p>

> **Disclaimer.** This is an independent plugin. It is not affiliated with, endorsed by or maintained by the OpenCode project or Anomaly.

## Why

This plugin makes an existing `.agents` layout available in OpenCode without moving agent and command files. It keeps project and global sources familiar, while `model: "@role"` aliases remain available for `opencode-roles` to resolve.

It provides:

- registration through the public agent, command, skill, and MCP plugin APIs
- registration of standalone `mcp.json` and `mcp.jsonc` server files through the public MCP transform API
- rules from `.agents/rules`, including rules that load when the model opens or changes a matching file
- project-over-global source precedence
- precedence for native `.opencode` agents, commands, and MCP servers
- command argument substitution, including `$ARGUMENTS`, positional `$1`-`$N`, fallback input append, and `!` shell interpolation
- generated permissions from the declared tool set and pass-through of explicit OpenCode permission rules

## Install

Release packages and immutable tags are published in [GitHub Releases](https://github.com/drode1/opencode-agent-files/releases).

Add a versioned `git+ssh` plugin reference to the global `~/.config/opencode/opencode.json` `plugins` list:

```json
{
  "plugins": [
    {
      "package": "git+ssh://git@github.com/drode1/opencode-agent-files.git#v1.4.0"
    }
  ]
}
```

The tag holds the sidecar for macOS on Apple Silicon and for Linux x64. On another platform the plugin does not load; take the package archive from the release there.

Restart OpenCode after changing the plugin configuration. Put this plugin before `opencode-roles` when agents use model aliases:

```md
---
name: code-review-agent
model: "@review"
---
```

The bridge omits an `@role` alias from the native model field until `opencode-roles` resolves it. Without `opencode-roles`, that agent uses OpenCode's default model.

The public repository is [github.com/drode1/opencode-agent-files](https://github.com/drode1/opencode-agent-files).

Up to version 1.3.0 the plugin was called `opencode-agents-dir`. An entry with the old address keeps working because GitHub redirects it, but use the new one. The options are the same; the plugin id changed from `agents-dir` to `agent-files`. The sidecar binary keeps its old name.

## Rollback

Rollback changes only the versioned `git+ssh` ref in the global `~/.config/opencode/opencode.json` `plugins` list. Select an earlier immutable release tag and restart OpenCode. Versions 1.1.0 to 1.2.1 have no sidecar in the tag and do not work from Git:

```json
{
  "plugins": [
    {
      "package": "git+ssh://git@github.com/drode1/opencode-agent-files.git#v1.2.2"
    }
  ]
}
```

## What it loads

- project and global `.agents/agent` and `.agents/agents` Markdown files, including nested files
- project and global `.agents/command` and `.agents/commands` Markdown files, including nested files
- project and global `.agents/skill` and `.agents/skills` roots, including flat `.md` skills and nested `SKILL.md` files up to six directory levels
- project and global `.agents/rule` and `.agents/rules` Markdown files (`.md`, `.mdc`), including nested files
- global roots `~/.agents/` and `$XDG_CONFIG_HOME/.agents/`
- MCP files from global `~/.agents/mcp.json`, `$XDG_CONFIG_HOME/.agents/mcp.json`, `$XDG_CONFIG_HOME/opencode/mcp.json`, and project `.agents/mcp.json`, `.opencode/mcp.json`, or `mcp.json`

`AGENTS.md` is read by OpenCode itself, so the plugin does not load it a second time.

"Project" is every directory from the project root down to the one the session was opened in, so a session in a subdirectory gets the project's agents, commands, skills and rules. The project root is the Git (or Mercurial) checkout, a linked worktree included. Outside a repository only the session's own directory counts, and nothing above the project root is read. MCP files are read from the session's own directory only.

When names clash, the file nearest to the session's directory wins, and project files override global files. Native `.opencode` agents, commands, and MCP servers already loaded by OpenCode keep priority over bridge entries. Skill IDs come from the skill path, as in OpenCode, while the frontmatter `name` remains the display name.

For MCP, project files override global files and `mcp.jsonc` takes priority over `mcp.json` in the same directory. Native MCP servers already present in OpenCode keep priority over bridge entries. The plugin accepts a full OpenCode config shape (`{ "mcp": { "servers": {...}, "timeout": {...} } }`), an MCP section (`{ "servers": {...}, "timeout": {...} }`), or a direct server map. Comments and trailing commas are supported in JSONC. Root timeout defaults are merged into each server timeout when a server leaves a value unspecified.

The current OpenCode MCP server fields are passed through, including local `command`, `cwd`, and `environment`; remote `url`, `headers`, `oauth`, and `identity`; and shared fields `disabled`, `codemode`, `timeout`, `protocol`, and `pool`. Unknown fields are preserved as well.

The bridge accepts the agent fields used by current OpenCode configuration:

- `name`, `description`, `mode`, `model`, `tools`, `spawns`
- `hidden`, `disabled`, `steps`, `color`
- `permissions` as OpenCode rules, including block YAML lists of rule maps
- `request` with nested `headers` and `body` maps

`tools` and `spawns` must be YAML lists. A plain string such as `tools: read, grep` sets no restrictions.

Commands accept `name`, `description`, `agent`, `model`, `subtask` or `subagent`, and `user-invocable`. In command bodies, `$ARGUMENTS` inserts the full argument text, `$1` through `$N` insert positional arguments, the highest placeholder captures the remaining arguments, and the raw input is appended when a template has no placeholders. `!` followed by a backtick-quoted shell command is evaluated in the project directory after argument substitution. A command with `subtask: true` or `subagent: true` creates a child session through the public session API, and `agent` and `model` switch the active session before prompting.

Skills accept `name`, `description`, `disable-model-invocation`, and `metadata.opencode/autoinvoke`. Boolean-like values `true`, `yes`, `on`, and `1` are handled as true, and `false`, `no`, `off`, and `0` as false.

### Rules

| Frontmatter | When the rule loads |
| --- | --- |
| `alwaysApply: true` | always |
| `paths` or `globs` | when the model reads or changes a matching file |
| `alwaysApply: false` without patterns | never by itself: point to it from `AGENTS.md` or a skill |
| none of these fields, or no frontmatter | always |

`paths` is the Claude Code field, `globs` and `alwaysApply` are the Cursor ones. Patterns can be a YAML list or a comma-separated string:

```md
---
paths:
  - "src/api/**/*.ts"
  - "*.sql"
---

Validate every endpoint input.
```

- Patterns support `*`, `**`, `?`, `[abc]` and `{a,b}`. A pattern without a slash matches at any depth, a leading `/` ties it to the base directory, and a plain directory name covers everything below it.
- The base is the directory that holds the rule's `.agents`. A global rule matches files of the current project and files next to its own `.agents`.
- A matching rule arrives as a message right after the `read`, `edit`, `write` or `patch` call, once per session, in subagents too. After a compaction it comes back with the next matching file. Shell commands and searches do not load rules.
- Rules that load always are added to the system prompt with the same text on every request, and rules for files never change it, so the prompt cache stays valid. A rule that OpenCode already sends, for example from `instructions` in its config, is not repeated.
- A rule without a single usable pattern is skipped with a line in the server log.

Set `"options": { "rules": false }` on the plugin entry to leave rules alone. File rules need an OpenCode with the `experimental.step` session hook (checked on 2.7.0).

Files are loaded when the OpenCode server starts. Restart the server after changing a source file. A file that cannot be read is skipped with a line in the server log.

Frontmatter is read as YAML without anchors, tags and lists nested on one line (`- - item`).

OpenCode-native `.opencode` features stay outside this bridge: native agents, commands, and config keep precedence, while themes, `tui.json`, glossaries, `tool/`, `plugins/`, `env.d.ts`, system and managed configuration, URL skill sources, and live reload are handled by OpenCode or not provided by this plugin.

## Permissions and trust

Project and global `.agents` content is treated as trusted executable agent instructions. Review the sources before enabling the plugin.

When a file contains `permissions`, the plugin passes those OpenCode rules through unchanged. Otherwise it generates rules from the declared tools and child agents. The generated rules include the default deny rule, so review the resulting behavior in the agent source before use.

## Checks

```bash
npm run check
```

This checks that the sidecars in Git match the Rust sources, compiles the TypeScript source, runs the Node and Rust tests and clippy, and verifies that the release version manifest matches `package.json` and `package-lock.json`.

## Release

Releases use immutable `vX.Y.Z` tags. The release workflow builds one sidecar artifact per supported target and publishes the verified npm package archive as a release asset.

The common sidecar matrix is:

| Runtime directory | Rust target | Release artifact |
| --- | --- | --- |
| `darwin-arm64` | `aarch64-apple-darwin` | `agents-dir-sidecar-darwin-arm64` |
| `darwin-x64` | `x86_64-apple-darwin` | `agents-dir-sidecar-darwin-x64` |
| `linux-x64` | `x86_64-unknown-linux-gnu` | `agents-dir-sidecar-linux-x64` |
| `linux-arm64` | `aarch64-unknown-linux-gnu` | `agents-dir-sidecar-linux-arm64` |
| `win32-x64` | `x86_64-pc-windows-msvc` | `agents-dir-sidecar-win32-x64` |
| `win32-arm64` | `aarch64-pc-windows-msvc` | `agents-dir-sidecar-win32-arm64` |

The GitHub Actions release workflow builds all six sidecars, restores their executable modes after artifact upload, runs `.deploy/verify-sidecar-layout.mjs`, and publishes the verified npm archive on GitHub Releases. The Forgejo CI workflow checks every push to `main` and creates the tag and the Forgejo release of a new version. It builds no sidecars, because its runner provides `ubuntu-latest` but no macOS, Windows, or ARM runners.

## Runtime architecture

The OpenCode adapter keeps registration, file discovery, and process transport in TypeScript. Frontmatter parsing runs in the packaged Rust `agents-dir-sidecar` executable over a line-oriented stdio protocol. The adapter fails fast when the sidecar is unavailable; it does not silently run a duplicate JavaScript parser.

One sidecar process reads all files of a session's sources, one request at a time, and exits. If it dies or does not answer within 30 seconds, only the current file is skipped and the next one gets a new process.

`npm run bundle:sidecar` makes a release build for this machine and places it at `dist/sidecar/<platform>-<arch>/agents-dir-sidecar`. The resolver selects the matching `process.platform-process.arch` directory. Release packaging uses the six-target matrix above and fails closed if a matrix path is absent.

The executable can still be selected explicitly with `OPENCODE_AGENTS_DIR_SIDECAR` for development and tests. Release packaging merges the six matrix artifacts before `npm pack --ignore-scripts`; the local bundle command is for development checks.

The protocol uses one UTF-8 line per request:

```text
v1<TAB>parse<TAB>base64(source)<TAB>base64(content)
```

The response is `v1<TAB>ok<TAB>base64(source)<TAB>base64(body)<TAB>base64(metadata-json)`, `v1<TAB>none`, or a base64-encoded error response. This keeps arbitrary Markdown and paths out of the transport delimiters.

## License

MIT, see [LICENSE](LICENSE).
