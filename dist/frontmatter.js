import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveSidecarPath } from "./sidecar.js";
const protocol = "v1";
const maximumOutputBytes = 16 * 1024 * 1024;
function encode(value) {
    return Buffer.from(value, "utf8").toString("base64");
}
function decode(value) {
    return Buffer.from(value, "base64").toString("utf8");
}
function parseResponse(output) {
    const lines = output.trimEnd().split(/\r?\n/);
    if (lines.length !== 1)
        throw new Error("opencode-agents-dir sidecar returned an invalid response");
    const fields = lines[0].split("\t");
    if (fields[0] !== protocol)
        throw new Error("opencode-agents-dir sidecar returned an invalid protocol version");
    if (fields[1] === "none" && fields.length === 2)
        return { kind: "none" };
    if (fields[1] === "error" && fields.length === 3) {
        throw new Error("opencode-agents-dir Rust sidecar rejected the request");
    }
    if (fields[1] !== "ok" || fields.length !== 5) {
        throw new Error("opencode-agents-dir sidecar returned an invalid response");
    }
    const metadata = JSON.parse(decode(fields[4]));
    if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) {
        throw new Error("opencode-agents-dir sidecar returned invalid metadata");
    }
    return {
        kind: "ok",
        source: decode(fields[2]),
        body: decode(fields[3]),
        metadata: metadata,
    };
}
async function invokeSidecar(content, source) {
    const child = spawn(resolveSidecarPath(), [], { stdio: ["pipe", "pipe", "pipe"] });
    return await new Promise((resolve, reject) => {
        let output = "";
        let settled = false;
        const fail = (error) => {
            if (settled)
                return;
            settled = true;
            child.kill();
            reject(error);
        };
        child.on("error", () => fail(new Error("opencode-agents-dir Rust sidecar failed to start")));
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (chunk) => {
            output += chunk;
            if (Buffer.byteLength(output, "utf8") > maximumOutputBytes) {
                fail(new Error("opencode-agents-dir sidecar response is too large"));
            }
        });
        child.stderr.resume();
        child.on("close", (code) => {
            if (settled)
                return;
            if (code !== 0) {
                fail(new Error("opencode-agents-dir Rust sidecar exited unexpectedly"));
                return;
            }
            try {
                settled = true;
                resolve(parseResponse(output));
            }
            catch (error) {
                settled = true;
                reject(error instanceof Error ? error : new Error("invalid sidecar response"));
            }
        });
        child.stdin.on("error", () => fail(new Error("opencode-agents-dir Rust sidecar stopped reading")));
        child.stdin.end(`${protocol}\tparse\t${encode(source)}\t${encode(content)}\n`);
    });
}
/** Fails when the sidecar is missing or cannot run, so the plugin does not load with every file skipped. */
export async function ensureSidecar() {
    await invokeSidecar("", "");
}
export async function parseMarkdownDocument(content, source = "") {
    const result = await invokeSidecar(content, source);
    if (result.kind === "none")
        return;
    return {
        source: result.source ?? source,
        metadata: result.metadata ?? {},
        body: result.body ?? "",
    };
}
export async function parseFrontmatter(content) {
    return (await parseMarkdownDocument(content))?.metadata;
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
