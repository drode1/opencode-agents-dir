import { loadAgentsAndCommands } from "./discovery.js"
import { asString, asStringArray } from "./frontmatter.js"
import { permissionsFor } from "./permissions.js"

function concreteModel(value) {
  const model = asString(value)
  if (!model || model.startsWith("@")) return
  const slash = model.indexOf("/")
  if (slash <= 0 || slash === model.length - 1) return
  const providerID = model.slice(0, slash)
  const rest = model.slice(slash + 1)
  const hash = rest.indexOf("#")
  const id = hash < 0 ? rest : rest.slice(0, hash)
  const variant = hash < 0 ? undefined : rest.slice(hash + 1)
  if (!id || (hash >= 0 && !variant)) return
  return { providerID, id, ...(variant ? { variant } : {}) }
}

function applyAgent(agent, document, name) {
  const metadata = document.metadata
  const model = concreteModel(metadata.model)
  agent.name = name
  agent.mode = asString(metadata.mode) || "subagent"
  const description = asString(metadata.description)
  if (description) agent.description = description
  agent.system = document.body
  agent.model = model
  const permissions = permissionsFor(metadata)
  if (permissions) agent.permissions = permissions
  for (const field of ["hidden", "disabled"]) {
    if (typeof metadata[field] === "boolean") agent[field] = metadata[field]
  }
  if (Number.isInteger(metadata.steps) && metadata.steps > 0) agent.steps = metadata.steps
  if (asString(metadata.color)) agent.color = asString(metadata.color)
}

function commandText(document, argumentsText) {
  return document.body.replaceAll("$ARGUMENTS", argumentsText)
}

async function existingCommandNames(ctx) {
  try {
    const listed = await ctx.command.list()
    const data = listed?.data ?? listed?.commands ?? listed
    return new Set(Array.isArray(data) ? data.map((item) => item.name).filter(Boolean) : [])
  } catch {
    return new Set()
  }
}

export { applyAgent, commandText, concreteModel }

export default {
  id: "agents-dir",
  async setup(ctx) {
    const { agents, commands } = await loadAgentsAndCommands(ctx.location.directory, undefined, undefined, ctx.options)
    const agentRegistration = await ctx.agent.transform((editor) => {
      for (const [name, document] of agents) {
        // Native .opencode agents already exist in the editor and take precedence.
        if (editor.get(name)) continue
        editor.update(name, (agent) => applyAgent(agent, document, name))
      }
    })
    const existing = await existingCommandNames(ctx)
    const commandRegistration = await ctx.command.transform((editor) => {
      for (const [name, document] of commands) {
        if (existing.has(name)) continue
        if (document.metadata["user-invocable"] === false) continue
        editor.add({
          name,
          description: asString(document.metadata.description),
          async execute({ sessionID, prompt, delivery }) {
            await ctx.session.prompt({
              ...prompt,
              sessionID,
              text: commandText(document, prompt.text ?? ""),
              delivery,
            })
          },
        })
      }
    })
    return async () => {
      await commandRegistration?.dispose?.()
      await agentRegistration?.dispose?.()
    }
  },
}
