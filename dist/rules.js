import { realpath } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
const maximumExpandedPatterns = 1000;
/** Splits on commas outside braces: `*.ts, *.{js,jsx}` holds two patterns. */
function splitPatterns(value) {
    const parts = [""];
    let depth = 0;
    for (const character of value) {
        if (character === "{")
            depth++;
        else if (character === "}")
            depth--;
        if (character === "," && depth <= 0)
            parts.push("");
        else
            parts[parts.length - 1] += character;
    }
    return parts.map((part) => part.trim()).filter(Boolean);
}
function patternList(value) {
    if (typeof value === "string")
        return splitPatterns(value);
    if (!Array.isArray(value))
        return [];
    return value
        .filter((item) => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean);
}
function expandBraces(pattern) {
    const done = [];
    const queue = [pattern];
    while (queue.length > 0) {
        if (queue.length + done.length > maximumExpandedPatterns)
            return [];
        const value = queue.shift();
        const group = /\{([^{}]*,[^{}]*)\}/.exec(value);
        if (!group) {
            done.push(value);
            continue;
        }
        const before = value.slice(0, group.index);
        const after = value.slice(group.index + group[0].length);
        for (const choice of group[1].split(","))
            queue.push(before + choice.trim() + after);
    }
    return done;
}
/** Regular expression source for one path segment, or nothing when a bracket is left open. */
function segmentSource(segment) {
    let source = "";
    for (let index = 0; index < segment.length; index++) {
        const character = segment[index];
        if (character === "*") {
            while (segment[index + 1] === "*")
                index++;
            source += "[^/]*";
        }
        else if (character === "?") {
            source += "[^/]";
        }
        else if (character === "[") {
            const end = segment.indexOf("]", index + 2);
            if (end < 0)
                return;
            const negated = segment[index + 1] === "!" || segment[index + 1] === "^";
            const members = segment.slice(index + (negated ? 2 : 1), end).replace(/[\\\]^[]/g, "\\$&");
            if (!members)
                return;
            source += `(?!/)[${negated ? "^" : ""}${members}]`;
            index = end;
        }
        else {
            const literal = character === "\\" && index + 1 < segment.length ? segment[++index] : character;
            source += literal.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
        }
    }
    return source;
}
function compilePattern(pattern) {
    const value = pattern.replace(/^\.\//, "");
    if (!/[^/]/.test(value) || value.startsWith("!"))
        return;
    // As in .gitignore, a pattern without an inner slash matches at any depth.
    const anywhere = !value.replace(/\/$/, "").includes("/");
    const segments = value.split("/").filter(Boolean);
    if (anywhere)
        segments.unshift("**");
    let source = "^";
    for (const [index, segment] of segments.entries()) {
        const last = index === segments.length - 1;
        if (segment === "**") {
            source += last ? ".+" : segments[index - 1] === "**" ? "" : "(?:[^/]+/)*";
            continue;
        }
        const part = segmentSource(segment);
        if (part === undefined)
            return;
        source += last ? part : `${part}/`;
    }
    const name = segments.at(-1);
    // A plain directory name covers everything below it.
    if (value.endsWith("/"))
        source += name === "**" ? "" : "/.+";
    else if (!/[*?[]/.test(name))
        source += "(?:/.+)?";
    try {
        return new RegExp(`${source}$`, "u");
    }
    catch {
        return;
    }
}
export function compilePatterns(patterns) {
    return patterns
        .flatMap(expandBraces)
        .map(compilePattern)
        .filter((pattern) => pattern !== undefined);
}
/**
 * `paths` is the Claude Code field, `globs` and `alwaysApply` are the Cursor ones. A rule with none of them loads
 * always, as in Claude Code. `alwaysApply: false` alone marks a rule that something else has to point to.
 */
export function ruleScope(metadata) {
    const always = typeof metadata.alwaysApply === "string" ? metadata.alwaysApply.toLowerCase() : metadata.alwaysApply;
    if (always === true || always === "true")
        return { kind: "always" };
    const listed = [...patternList(metadata.paths), ...patternList(metadata.globs)];
    if (listed.length > 0) {
        const patterns = compilePatterns(listed);
        return patterns.length > 0 ? { kind: "files", patterns } : { kind: "invalid" };
    }
    return always === undefined || always === null ? { kind: "always" } : { kind: "manual" };
}
export function insideDirectory(directory, path) {
    const value = relative(directory, path);
    return value === "" || (value !== ".." && !value.startsWith(`..${sep}`) && !isAbsolute(value));
}
/** Resolves links in the longest part of the path that exists: a deleted file has no real path of its own. */
async function realPath(path) {
    try {
        return await realpath(path);
    }
    catch {
        const parent = join(path, "..");
        return parent === path ? path : join(await realPath(parent), relative(parent, path));
    }
}
export async function matchingRules(rules, path) {
    const candidates = new Set([path, await realPath(path)]);
    return rules.filter((rule) => rule.bases.some((base) => [...candidates].some((candidate) => {
        if (candidate === base || !insideDirectory(base, candidate))
            return false;
        const target = relative(base, candidate).replaceAll(sep, "/");
        return rule.patterns?.some((pattern) => pattern.test(target)) ?? false;
    })));
}
const fileTools = new Set(["read", "edit", "write", "patch"]);
function isRecord(value) {
    return typeof value === "object" && value !== null;
}
/** Files a finished tool call read or changed. */
export function touchedFiles(tool, input, result, directory) {
    if (!fileTools.has(tool))
        return [];
    const output = isRecord(result) ? result.output : undefined;
    if (isRecord(output) && output.type === "directory")
        return [];
    const metadata = isRecord(result) ? result.metadata : undefined;
    const changed = isRecord(metadata) && Array.isArray(metadata.files) ? metadata.files : [];
    const paths = [
        ...(isRecord(input) ? [input.path] : []),
        ...changed.map((item) => (isRecord(item) ? item.file : undefined)),
    ];
    return [
        ...new Set(paths
            // An address such as skill://name/file is not a file on this machine.
            .filter((path) => typeof path === "string" && path !== "" && !/^[a-z][a-z0-9+.-]*:\/\//i.test(path))
            .map((path) => resolve(directory, path === "~" || path.startsWith("~/") ? join(homedir(), path.slice(1)) : path))),
    ];
}
export function renderRules(rules) {
    return rules.map((rule) => `Instructions from: ${rule.path}\n${rule.body}`).join("\n\n");
}
const metadataKey = "agents-dir";
export function rulesMetadata(rules) {
    return { [metadataKey]: { rules: rules.map((rule) => rule.path) } };
}
/** Paths of the rules that messages still in the session's context already carry. */
export function rulesInMessages(messages) {
    const paths = new Set();
    if (!Array.isArray(messages))
        return paths;
    for (const message of messages) {
        const metadata = isRecord(message) && isRecord(message.metadata) ? message.metadata[metadataKey] : undefined;
        const rules = isRecord(metadata) && Array.isArray(metadata.rules) ? metadata.rules : [];
        for (const path of rules)
            if (typeof path === "string")
                paths.add(path);
    }
    return paths;
}
