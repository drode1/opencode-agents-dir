# opencode-agents-dir

<p align="center">
  <a href="README.md"><strong>English</strong></a> |
  <a href="README_RU.md">Русский</a>
</p>

> **Disclaimer.** This is an independent plugin. It is not affiliated with, endorsed by or maintained by the OpenCode project or Anomaly.

## Why

This plugin makes an existing `.agents` layout available in OpenCode without moving agent and command files. It keeps project and global sources familiar, while `model: "@role"` aliases remain available for `opencode-roles` to resolve.

It provides:

- registration through the public agent and command plugin APIs
- project-over-global source precedence
- precedence for native `.opencode` agents and commands
- command argument substitution
- generated permissions from the declared tool set

## Install

Release packages and immutable tags are published in [GitHub Releases](https://github.com/drode1/opencode-agents-dir/releases).

Clone a release tag:

```bash
git clone --branch v0.1.0 --depth 1 git@github.com:drode1/opencode-agents-dir.git
```

Add the checkout to the global `~/.config/opencode/opencode.json` `plugins` list:

```json
{
  "plugins": [
    {
      "package": "/path/to/opencode-agents-dir"
    }
  ]
}
```

For local development, point `package` at the checkout you are changing. Put this plugin before `opencode-roles` when agents use model aliases:

```md
---
name: code-review-agent
model: "@review"
---
```

The bridge omits an `@role` alias from the native model field until `opencode-roles` resolves it. Without `opencode-roles`, that agent uses OpenCode's default model.

The public mirror is [github.com/drode1/opencode-agents-dir](https://github.com/drode1/opencode-agents-dir). The source repository is `https://github.com/drode1/opencode-agents-dir`.

## What it loads

- project `.agents/agents/*.md`
- project `.agents/commands/*.md`
- global `~/.agents/` and `$XDG_CONFIG_HOME/.agents/` agent and command directories

Project files with the same name override global files. Native `.opencode/agents` and `.opencode/commands` entries already loaded by OpenCode keep priority over bridge entries.

The bridge accepts the fields used by the existing `.agents` files:

- `name`, `description`, `mode`, `model`, `tools`, `spawns`
- `hidden`, `disabled`, `steps`, `color`
- `permissions` when already expressed as OpenCode rules

`$ARGUMENTS` in command bodies is replaced with the command arguments. Files are loaded when the OpenCode server starts; restart the server after changing a source file.

## Permissions and trust

Project and global `.agents` content is treated as trusted executable agent instructions. Review the sources before enabling the plugin.

When a file contains `permissions`, the plugin passes those OpenCode rules through unchanged. Otherwise it generates rules from the declared tools and child agents. The generated rules include the default deny rule, so review the resulting behavior in the agent source before use.

## Checks

```bash
npm run check
```

This compiles the TypeScript source, runs the Node test suite, and verifies that the release version manifest matches `package.json` and `package-lock.json`.

## Release

Releases use immutable `vX.Y.Z` tags. The release workflow checks the tagged revision and publishes the npm package archive as a release asset.

## License

MIT, see [LICENSE](LICENSE).
