# opencode-agent-files

This plugin bridges agents, commands, skills and MCP servers from project and global `.agents` into OpenCode. Keep the runtime small and use only the public plugin API: the `agent`, `command`, `skill` and `mcp` transforms and `session`.

## Rules

- Native `.opencode` agents and commands take precedence over bridge entries.
- Project `.agents` files override global `.agents` files.
- `model: "@role"` is intentionally omitted from the native agent model field. `opencode-roles` resolves it to a concrete model.
- Do not read or log secrets from agent files.
- Rules use the `session` and `tool` hooks. Session-wide rules are a fixed system part, rules for files are new messages. Never let the system prompt differ between requests, and never rewrite past messages.
- The plugin was called `opencode-agents-dir` up to 1.3.0. Keep the old name in the message metadata key `agents-dir` (`src/rules.ts`), in `OPENCODE_AGENTS_DIR_SIDECAR` and in the sidecar binary: open sessions, settings and built binaries use them.
- Run `npm run check` before delivery.

## Sidecars in the release tag

OpenCode installs a Git plugin without building it, so the tagged commit must hold `dist/sidecar/darwin-arm64` and `dist/sidecar/linux-x64`. After any change in `rust/`, run `node .deploy/tag-sidecars.mjs build` on a Mac and commit the staged files. The release stops at `node .deploy/tag-sidecars.mjs check` when a sidecar is missing or older than the Rust sources.
