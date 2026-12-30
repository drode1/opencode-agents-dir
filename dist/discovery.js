import { readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { asString, parseMarkdownDocument } from "./frontmatter.js";
import { loadMcpServers } from "./mcp.js";
async function markdownFiles(directory) {
    try {
        const entries = await readdir(directory, { withFileTypes: true });
        return entries
            .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(".md"))
            .map((entry) => entry.name)
            .sort();
    }
    catch {
        return [];
    }
}
function unique(values) {
    return values.filter((value, index) => values.indexOf(value) === index);
}
export function sourceRoots(projectDirectory, homeDirectory = homedir(), environment = process.env, includeGlobal = true) {
    const configDirectory = environment.XDG_CONFIG_HOME || join(homeDirectory, ".config");
    return unique([
        ...(includeGlobal ? [join(homeDirectory, ".agents"), join(configDirectory, ".agents")] : []),
        join(projectDirectory, ".agents"),
    ]);
}
async function readDocuments(directory) {
    const documents = [];
    for (const file of await markdownFiles(directory)) {
        const path = join(directory, file);
        try {
            const document = await parseMarkdownDocument(await readFile(path, "utf8"), path);
            if (document)
                documents.push(document);
        }
        catch {
            // A deleted or unreadable file must not stop the other sources.
        }
    }
    return documents;
}
async function readAgentDocuments(root) {
    return readDocuments(join(root, "agents"));
}
async function readCommandDocuments(root) {
    return readDocuments(join(root, "commands"));
}
async function readSkillDocuments(root) {
    const directory = join(root, "skills");
    let entries;
    try {
        entries = await readdir(directory, { withFileTypes: true });
    }
    catch {
        return [];
    }
    const documents = [];
    for (const entry of entries.filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
        const path = join(directory, entry.name, "SKILL.md");
        try {
            const document = await parseMarkdownDocument(await readFile(path, "utf8"), path);
            if (document)
                documents.push(document);
        }
        catch {
            // A deleted or unreadable file must not stop the other sources.
        }
    }
    return documents;
}
function documentName(document) {
    return asString(document.metadata.name) || basename(document.source, ".md");
}
export async function loadAgentsAndCommands(projectDirectory, homeDirectory = homedir(), environment = process.env, options = {}) {
    const agents = new Map();
    const commands = new Map();
    const skills = new Map();
    for (const root of sourceRoots(projectDirectory, homeDirectory, environment, options.global !== false)) {
        for (const document of await readAgentDocuments(root))
            agents.set(documentName(document), document);
        for (const document of await readCommandDocuments(root)) {
            const name = asString(document.metadata.name) || basename(document.source, ".md");
            commands.set(name, document);
        }
        for (const document of await readSkillDocuments(root)) {
            const id = asString(document.metadata.name) || basename(dirname(document.source));
            skills.set(id, document);
        }
    }
    const mcp = await loadMcpServers(projectDirectory, homeDirectory, environment, options.global !== false);
    return { agents, commands, skills, mcp };
}
