import { loadAgentsAndCommands } from "./discovery.js";
import { asString } from "./frontmatter.js";
import { permissionsFor } from "./permissions.js";
function concreteModel(value) {
    const model = asString(value);
    if (!model || model.startsWith("@"))
        return;
    const slash = model.indexOf("/");
    if (slash <= 0 || slash === model.length - 1)
        return;
    const providerID = model.slice(0, slash);
    const rest = model.slice(slash + 1);
    const hash = rest.indexOf("#");
    const id = hash < 0 ? rest : rest.slice(0, hash);
    const variant = hash < 0 ? undefined : rest.slice(hash + 1);
    if (!id || (hash >= 0 && !variant))
        return;
    return { providerID, id, ...(variant ? { variant } : {}) };
}
function applyAgent(agent, document, name) {
    const metadata = document.metadata;
    const model = concreteModel(metadata.model);
    agent.name = name;
    agent.mode = asString(metadata.mode) || "subagent";
    const description = asString(metadata.description);
    if (description)
        agent.description = description;
    agent.system = document.body;
    agent.model = model;
    const permissions = permissionsFor(metadata);
    if (permissions)
        agent.permissions = permissions;
    for (const field of ["hidden", "disabled"]) {
        const value = metadata[field];
        if (typeof value === "boolean")
            agent[field] = value;
    }
    const steps = metadata.steps;
    if (typeof steps === "number" && Number.isInteger(steps) && steps > 0)
        agent.steps = steps;
    const color = asString(metadata.color);
    if (color)
        agent.color = color;
}
function commandText(document, argumentsText) {
    return document.body.replaceAll("$ARGUMENTS", argumentsText);
}
function skillName(document, id) {
    return asString(document.metadata.name) || id;
}
function skillAutoinvoke(document) {
    const autoinvoke = document.metadata["opencode/autoinvoke"];
    if (typeof autoinvoke === "boolean")
        return autoinvoke;
    return document.metadata["disable-model-invocation"] === true ? false : undefined;
}
function isRecord(value) {
    return typeof value === "object" && value !== null;
}
async function existingCommandNames(ctx) {
    try {
        const listed = await ctx.command.list();
        const data = isRecord(listed) ? listed.data ?? listed.commands ?? listed : listed;
        if (!Array.isArray(data))
            return new Set();
        return new Set(data
            .map((item) => (isRecord(item) && typeof item.name === "string" ? item.name : undefined))
            .filter((name) => Boolean(name)));
    }
    catch {
        return new Set();
    }
}
export { applyAgent, commandText, concreteModel };
export default {
    id: "agents-dir",
    async setup(ctx) {
        const { agents, commands, skills, mcp } = await loadAgentsAndCommands(ctx.location.directory, undefined, undefined, ctx.options);
        const mcpRegistration = await ctx.mcp?.transform((editor) => {
            for (const [name, config] of mcp) {
                // Native OpenCode MCP servers already present in the editor take precedence.
                if (editor.get(name))
                    continue;
                editor.set(name, config);
            }
        });
        const agentRegistration = await ctx.agent.transform((editor) => {
            for (const [name, document] of agents) {
                // Native .opencode agents already exist in the editor and take precedence.
                if (editor.get(name))
                    continue;
                editor.update(name, (agent) => applyAgent(agent, document, name));
            }
        });
        const existing = await existingCommandNames(ctx);
        const commandRegistration = await ctx.command.transform((editor) => {
            for (const [name, document] of commands) {
                if (existing.has(name))
                    continue;
                if (document.metadata["user-invocable"] === false)
                    continue;
                editor.add({
                    name,
                    description: asString(document.metadata.description),
                    async execute({ sessionID, prompt, delivery }) {
                        await ctx.session.prompt({
                            ...prompt,
                            sessionID,
                            text: commandText(document, prompt.text ?? ""),
                            delivery,
                        });
                    },
                });
            }
        });
        const skillRegistration = await ctx.skill.transform((editor) => {
            for (const [id, document] of skills) {
                if (editor.get(id))
                    continue;
                const name = skillName(document, id);
                const description = asString(document.metadata.description) || name;
                const autoinvoke = skillAutoinvoke(document);
                editor.add({
                    id,
                    name,
                    description,
                    ...(autoinvoke === undefined ? {} : { autoinvoke }),
                    path: document.source,
                    content: document.body,
                });
            }
        });
        return async () => {
            await skillRegistration?.dispose?.();
            await commandRegistration?.dispose?.();
            await agentRegistration?.dispose?.();
            await mcpRegistration?.dispose?.();
        };
    },
};
