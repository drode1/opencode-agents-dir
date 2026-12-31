import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { reportSkipped } from "./report.js";
export function isRecord(value) {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}
function stripJsonComments(input) {
    let output = "";
    let inString = false;
    let escaped = false;
    let inLineComment = false;
    let inBlockComment = false;
    for (let index = 0; index < input.length; index += 1) {
        const character = input[index];
        const next = input[index + 1];
        if (inLineComment) {
            if (character === "\n" || character === "\r") {
                inLineComment = false;
                output += character;
            }
            else {
                output += " ";
            }
            continue;
        }
        if (inBlockComment) {
            if (character === "*" && next === "/") {
                inBlockComment = false;
                output += "  ";
                index += 1;
            }
            else {
                output += character === "\n" || character === "\r" ? character : " ";
            }
            continue;
        }
        if (inString) {
            output += character;
            if (escaped)
                escaped = false;
            else if (character === "\\")
                escaped = true;
            else if (character === '"')
                inString = false;
            continue;
        }
        if (character === '"') {
            inString = true;
            output += character;
        }
        else if (character === "/" && next === "/") {
            inLineComment = true;
            output += "  ";
            index += 1;
        }
        else if (character === "/" && next === "*") {
            inBlockComment = true;
            output += "  ";
            index += 1;
        }
        else {
            output += character;
        }
    }
    return output;
}
function stripTrailingCommas(input) {
    let output = "";
    let inString = false;
    let escaped = false;
    for (let index = 0; index < input.length; index += 1) {
        const character = input[index];
        if (inString) {
            output += character;
            if (escaped)
                escaped = false;
            else if (character === "\\")
                escaped = true;
            else if (character === '"')
                inString = false;
            continue;
        }
        if (character === '"') {
            inString = true;
            output += character;
            continue;
        }
        if (character === ",") {
            let next = index + 1;
            while (/\s/.test(input[next] ?? ""))
                next += 1;
            if (input[next] === "]" || input[next] === "}") {
                output += " ";
                continue;
            }
        }
        output += character;
    }
    return output;
}
export function parseJsonc(input) {
    const json = stripTrailingCommas(stripJsonComments(input.replace(/^\uFEFF/, "")));
    try {
        return JSON.parse(json);
    }
    catch {
        // The parser's own message quotes the text around the mistake, and that can be a token.
        throw new Error("it is not valid JSON");
    }
}
const reservedDirectKeys = new Set(["$schema", "mcp", "servers", "timeout"]);
function serverEntries(value) {
    if (!isRecord(value))
        return [];
    return Object.entries(value)
        .filter(([name, config]) => name.length > 0 && !reservedDirectKeys.has(name) && isRecord(config))
        .map(([name, config]) => [name, config]);
}
function sectionServers(section) {
    const timeout = isRecord(section.timeout) ? section.timeout : undefined;
    if (isRecord(section.servers)) {
        return { servers: serverEntries(section.servers), timeout };
    }
    return { servers: serverEntries(section), timeout };
}
function withDefaultTimeout(config, defaultTimeout) {
    if (!defaultTimeout)
        return { ...config };
    if (!Object.hasOwn(config, "timeout"))
        return { ...config, timeout: { ...defaultTimeout } };
    if (isRecord(config.timeout))
        return { ...config, timeout: { ...defaultTimeout, ...config.timeout } };
    return { ...config };
}
export function parseMcpDocument(input) {
    const parsed = parseJsonc(input);
    if (!isRecord(parsed))
        return new Map();
    const section = isRecord(parsed.mcp) ? sectionServers(parsed.mcp) : sectionServers(parsed);
    return new Map(section.servers.map(([name, config]) => [name, withDefaultTimeout(config, section.timeout)]));
}
function unique(values) {
    return values.filter((value, index) => values.indexOf(value) === index);
}
function configFiles(directory) {
    return [join(directory, "mcp.json"), join(directory, "mcp.jsonc")];
}
export function mcpSourceFiles(projectDirectory, homeDirectory = homedir(), environment = process.env, includeGlobal = true) {
    const configDirectory = environment.XDG_CONFIG_HOME || join(homeDirectory, ".config");
    const locations = [
        ...(includeGlobal
            ? [
                join(homeDirectory, ".agents"),
                join(configDirectory, ".agents"),
                join(configDirectory, "opencode"),
            ]
            : []),
        join(projectDirectory, ".agents"),
        join(projectDirectory, ".opencode"),
        projectDirectory,
    ];
    return unique(locations.flatMap(configFiles));
}
async function readMcpFile(path) {
    try {
        return parseMcpDocument(await readFile(path, "utf8"));
    }
    catch (error) {
        reportSkipped(path, error);
        return new Map();
    }
}
export async function loadMcpServers(projectDirectory, homeDirectory = homedir(), environment = process.env, includeGlobal = true) {
    const servers = new Map();
    for (const path of mcpSourceFiles(projectDirectory, homeDirectory, environment, includeGlobal)) {
        for (const [name, config] of await readMcpFile(path))
            servers.set(name, config);
    }
    return servers;
}
