# opencode-agents-dir

This plugin bridges project and global `.agents` Markdown files into OpenCode. Keep the source-only runtime small and use only the public `agent.transform` and `command.transform` APIs.

## Rules

- Native `.opencode` agents and commands take precedence over bridge entries.
- Project `.agents` files override global `.agents` files.
- `model: "@role"` is intentionally omitted from the native agent model field. `opencode-roles` resolves it to a concrete model.
- Do not read or log secrets from agent files.
- Run `npm run check` before delivery.

## Sidecars in the release tag

OpenCode installs a Git plugin without building it, so the tagged commit must hold `dist/sidecar/darwin-arm64` and `dist/sidecar/linux-x64`. After any change in `rust/`, run `node .deploy/tag-sidecars.mjs build` on a Mac and commit the staged files. The release stops at `node .deploy/tag-sidecars.mjs check` when a sidecar is missing or older than the Rust sources.
