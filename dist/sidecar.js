import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
function binaryName() {
    return process.platform === "win32" ? "agents-dir-sidecar.exe" : "agents-dir-sidecar";
}
export function resolveSidecarPath() {
    const configured = process.env.OPENCODE_AGENTS_DIR_SIDECAR?.trim();
    if (configured)
        return configured;
    const moduleDirectory = dirname(fileURLToPath(import.meta.url));
    const packaged = join(moduleDirectory, "sidecar", `${process.platform}-${process.arch}`, binaryName());
    if (existsSync(packaged))
        return packaged;
    const localDebug = join(moduleDirectory, "..", "rust", "agents-dir-core", "target", "debug", binaryName());
    if (existsSync(localDebug))
        return localDebug;
    throw new Error("opencode-agent-files Rust sidecar is unavailable; set OPENCODE_AGENTS_DIR_SIDECAR or install a package containing the platform binary");
}
