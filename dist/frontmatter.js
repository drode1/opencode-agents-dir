function stripComment(value) {
    let quote = "";
    for (let index = 0; index < value.length - 1; index += 1) {
        const char = value[index];
        if ((char === "\"" || char === "'") && value[index - 1] !== "\\") {
            if (!quote)
                quote = char;
            else if (quote === char)
                quote = "";
        }
        if (char === "#" && !quote && /\s/.test(value[index - 1] ?? ""))
            return value.slice(0, index).trim();
    }
    return value.trim();
}
function scalar(value) {
    const trimmed = stripComment(value);
    if (!trimmed)
        return "";
    if (trimmed === "null" || trimmed === "~")
        return null;
    if (trimmed === "true")
        return true;
    if (trimmed === "false")
        return false;
    if (/^-?\d+(?:\.\d+)?$/.test(trimmed))
        return Number(trimmed);
    if (trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
        try {
            return JSON.parse(trimmed);
        }
        catch {
            return trimmed.slice(1, -1);
        }
    }
    if (trimmed.startsWith("'") && trimmed.endsWith("'"))
        return trimmed.slice(1, -1).replace(/''/g, "'");
    if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
        return splitInline(trimmed.slice(1, -1)).filter(Boolean).map(scalar);
    }
    return trimmed;
}
function splitInline(value) {
    const result = [];
    let start = 0;
    let quote = "";
    let depth = 0;
    for (let index = 0; index < value.length; index += 1) {
        const char = value[index];
        if ((char === "\"" || char === "'") && value[index - 1] !== "\\") {
            if (!quote)
                quote = char;
            else if (quote === char)
                quote = "";
        }
        else if (!quote && (char === "[" || char === "{"))
            depth += 1;
        else if (!quote && (char === "]" || char === "}"))
            depth -= 1;
        else if (!quote && char === "," && depth === 0) {
            result.push(value.slice(start, index).trim());
            start = index + 1;
        }
    }
    result.push(value.slice(start).trim());
    return result;
}
// Supports the block scalars used for long descriptions: ">" and "|" with optional chomping.
function blockScalar(style, lines) {
    const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => line.search(/\S/)));
    const content = lines.map((line) => line.slice(indent).trimEnd()).join("\n").replace(/\n+$/, "");
    const text = style.startsWith(">")
        ? content.replace(/([^\n])\n(\n*)(?=[^\n])/g, (_, char, breaks) => char + (breaks || " "))
        : content;
    return style.endsWith("-") || !text ? text : `${text}\n`;
}
function parseHeader(header) {
    const result = {};
    const lines = header.split(/\r?\n/);
    let currentKey;
    for (let index = 0; index < lines.length; index += 1) {
        const rawLine = lines[index];
        if (!rawLine.trim() || rawLine.trim().startsWith("#"))
            continue;
        const list = /^\s*-\s+(.*)$/.exec(rawLine);
        if (list && currentKey) {
            if (!Array.isArray(result[currentKey]))
                result[currentKey] = [];
            result[currentKey].push(scalar(list[1]));
            continue;
        }
        const autoinvoke = /^\s+["']?opencode\/autoinvoke["']?\s*:\s*(.*?)\s*$/.exec(rawLine);
        if (autoinvoke && currentKey === "metadata") {
            result["opencode/autoinvoke"] = scalar(autoinvoke[1]);
            continue;
        }
        const field = /^([A-Za-z0-9_-]+)\s*:\s*(.*?)\s*$/.exec(rawLine);
        if (!field)
            continue;
        currentKey = field[1];
        const style = stripComment(field[2]);
        if (/^[>|][+-]?$/.test(style)) {
            const block = [];
            while (index + 1 < lines.length && (!lines[index + 1].trim() || /^\s/.test(lines[index + 1]))) {
                index += 1;
                block.push(lines[index]);
            }
            result[currentKey] = blockScalar(style, block);
            continue;
        }
        result[currentKey] = field[2] ? scalar(field[2]) : [];
    }
    return result;
}
export function parseMarkdownDocument(content, source = "") {
    const match = /^---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?:\r?\n|$)/.exec(content);
    if (!match)
        return;
    return {
        source,
        metadata: parseHeader(match[1]),
        body: content.slice(match[0].length).trim(),
    };
}
export function parseFrontmatter(content) {
    return parseMarkdownDocument(content)?.metadata;
}
export function asString(value) {
    return typeof value === "string" && value.trim() ? value.trim() : undefined;
}
export function asStringArray(value) {
    if (!Array.isArray(value))
        return [];
    return value
        .filter((item) => typeof item === "string")
        .map((item) => item.trim())
        .filter(Boolean);
}
