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
git clone --branch v1.0.1 --depth 1 git@github.com:drode1/opencode-agents-dir.git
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

The public repository is [github.com/drode1/opencode-agents-dir](https://github.com/drode1/opencode-agents-dir).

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

## Runtime architecture

The OpenCode adapter keeps registration, file discovery, and process transport in TypeScript. Frontmatter parsing runs in the packaged Rust `agents-dir-sidecar` executable over a line-oriented stdio protocol. The adapter fails fast when the sidecar is unavailable; it does not silently run a duplicate JavaScript parser.

`npm run bundle:sidecar` builds the debug executable and places it at `dist/sidecar/<platform>-<arch>/agents-dir-sidecar`. `npm run bundle:sidecar:release` does the same with a release build. The package file list includes `dist/sidecar`, so the release job creates a package containing the binary built for its runner platform and architecture. The resolver selects the matching `process.platform-process.arch` directory.

The executable can still be selected explicitly with `OPENCODE_AGENTS_DIR_SIDECAR` for development and tests. Release packaging runs `npm run bundle:sidecar:release` before `npm pack --ignore-scripts`.

The protocol uses one UTF-8 line per request:

```text
v1<TAB>parse<TAB>base64(source)<TAB>base64(content)
```

The response is `v1<TAB>ok<TAB>base64(source)<TAB>base64(body)<TAB>base64(metadata-json)`, `v1<TAB>none`, or a base64-encoded error response. This keeps arbitrary Markdown and paths out of the transport delimiters.
