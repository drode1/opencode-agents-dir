# opencode-agents-dir

This plugin bridges project and global `.agents` Markdown files into OpenCode. Keep the source-only runtime small and use only the public `agent.transform` and `command.transform` APIs.

## Rules

- Native `.opencode` agents and commands take precedence over bridge entries.
- Project `.agents` files override global `.agents` files.
- `model: "@role"` is intentionally omitted from the native agent model field. `opencode-roles` resolves it to a concrete model.
- Do not read or log secrets from agent files.
- Run `npm run check` before delivery.
