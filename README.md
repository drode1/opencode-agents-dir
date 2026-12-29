# opencode-agents-dir

**English** | [Русский](README_RU.md)

> **Disclaimer.** This is an independent plugin. It is not affiliated with, endorsed by or maintained by the OpenCode project or Anomaly.

## Why

This plugin lets an existing `.agents` layout work in OpenCode without moving agent and command files. It keeps the project and global sources familiar while handing `model: "@role"` aliases to `opencode-roles` for concrete model selection.

It provides:

- public-API registration for agents and commands
- project-over-global source precedence
- native `.opencode` precedence
- command argument substitution and permission conversion

Loads the existing `.agents/` layout into OpenCode through its public plugin API.

The plugin registers:

- project `.agents/agents/*.md`
- project `.agents/commands/*.md`
- global `$XDG_CONFIG_HOME/.agents/` and `~/.agents/` agent and command directories.

Project files override global files with the same name. Native `.opencode/agents` and `.opencode/commands` entries already loaded by OpenCode keep priority over bridge entries.

## Install once

Add the plugin to the global `~/.config/opencode/opencode.json` `plugins` list. A local development entry can point at this checkout:

```json
{
  "package": "/path/to/opencode-agents-dir"
}
```

For a published repository, use its SSH Git URL and an immutable release tag.

The source repository is `https://github.com/drode1/opencode-agents-dir`. Its GitHub mirror is `git@github.com:drode1/opencode-agents-dir.git`.

Place this plugin before `opencode-roles` in the global plugin list. Roles then sees the agents created from `.agents/agents` and can resolve:

```md
---
name: code-review-agent
model: "@review"
---
```

The bridge removes the alias from the native agent model field until `opencode-roles` resolves it. Without `opencode-roles`, that agent uses OpenCode's default model.

## Compatibility

The bridge accepts the OMP-style fields used by the existing `.agents` files:

- `name`, `description`, `mode`, `model`, `tools`, `spawns`
- `hidden`, `disabled`, `steps`, `color`
- `permissions` when already expressed as OpenCode rules.

`$ARGUMENTS` in command bodies is replaced by the command arguments. Files are loaded when the OpenCode server starts. Restart the server after changing a file.

Treat project and global `.agents` content as trusted executable agent instructions. If a file contains `permissions`, the plugin passes those OpenCode rules through unchanged; review the sources before enabling the plugin.

Run:

```sh
npm run check
```
