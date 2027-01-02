import { spawn } from "node:child_process";
import { resolveSidecarPath } from "./sidecar.js";
const protocol = "v1";
/** Long enough for macOS to check a new program before its first run. */
const responseTimeout = 30_000;
function encode(value) {
    return Buffer.from(value, "utf8").toString("base64");
}
function decode(value) {
    return Buffer.from(value, "base64").toString("utf8");
}
function parseResponse(line) {
    const fields = line.split("\t");
    if (fields[0] !== protocol)
        throw new Error("opencode-agent-files sidecar returned an invalid protocol version");
    if (fields[1] === "none" && fields.length === 2)
        return;
    if (fields[1] === "error" && fields.length === 3) {
        throw new Error(`opencode-agent-files Rust sidecar rejected the request: ${decode(fields[2])}`);
    }
    if (fields[1] !== "ok" || fields.length !== 5) {
        throw new Error("opencode-agent-files sidecar returned an invalid response");
    }
    return { source: decode(fields[2]), body: decode(fields[3]), metadata: JSON.parse(decode(fields[4])) };
}
/** Reads documents one by one in a single sidecar process. After a failure the next document gets a new process. */
export class DocumentParser {
    #child;
    #pending;
    #last = Promise.resolve();
    parse(content, source = "") {
        const response = this.#last.then(() => this.#request(`${protocol}\tparse\t${encode(source)}\t${encode(content)}\n`));
        this.#last = response.catch(() => undefined);
        return response.then(parseResponse);
    }
    close() {
        this.#child?.stdin?.end();
        this.#child = undefined;
    }
    #request(line) {
        const child = (this.#child ??= this.#start());
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => this.#fail(child, "did not answer in time"), responseTimeout);
            this.#pending = { resolve, reject, timer, chunks: [] };
            child.stdin.write(line);
        });
    }
    #start() {
        const child = spawn(resolveSidecarPath(), [], { stdio: ["pipe", "pipe", "ignore"] });
        child.on("error", () => this.#fail(child, "failed to start"));
        child.on("close", () => this.#fail(child, "exited unexpectedly"));
        child.stdin.on("error", () => this.#fail(child, "stopped reading"));
        child.stdout.setEncoding("utf8").on("data", (chunk) => {
            const pending = this.#pending;
            if (!pending || this.#child !== child)
                return;
            pending.chunks.push(chunk);
            if (!chunk.endsWith("\n"))
                return;
            this.#settle();
            pending.resolve(pending.chunks.join("").trimEnd());
        });
        return child;
    }
    #settle() {
        clearTimeout(this.#pending?.timer);
        this.#pending = undefined;
    }
    #fail(child, reason) {
        if (this.#child !== child)
            return;
        this.#child = undefined;
        child.kill("SIGKILL");
        const pending = this.#pending;
        this.#settle();
        pending?.reject(new Error(`opencode-agent-files Rust sidecar ${reason}`));
    }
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
