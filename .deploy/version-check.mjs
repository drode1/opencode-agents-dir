import { readFile } from "node:fs/promises"
import process from "node:process"

const [manifestPath] = process.argv.slice(2)
if (!manifestPath) throw new Error("version manifest is required")
const manifest = JSON.parse(await readFile(manifestPath, "utf8"))
const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"))
if (packageJson.version !== manifest.version) {
  throw new Error(`package.json version ${packageJson.version} does not match manifest ${manifest.version}`)
}
