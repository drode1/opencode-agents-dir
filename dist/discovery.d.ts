import { type MarkdownDocument } from "./frontmatter.js";
import { type McpServerMap } from "./mcp.js";
import { type Rule } from "./rules.js";
type Environment = Record<string, string | undefined>;
export interface DiscoveryOptions {
    global?: boolean;
    /** Set to false to leave `.agents/rules` alone. */
    rules?: boolean;
}
export interface DiscoveryResult {
    agents: Map<string, MarkdownDocument>;
    commands: Map<string, MarkdownDocument>;
    skills: Map<string, MarkdownDocument>;
    mcp: McpServerMap;
    rules: Rule[];
}
/**
 * Directories whose `.agents` belong to the session: from the project root down to the session's own directory, so the
 * nearest one wins a name clash. Outside a project only the session's directory counts.
 */
export declare function projectDirectories(directory: string, projectDirectory?: string): Promise<string[]>;
export declare function sourceRoots(projectDirectory: string | string[], homeDirectory?: string, environment?: Environment, includeGlobal?: boolean): string[];
export declare function loadAgentsAndCommands(
/** One directory, or the list from `projectDirectories`. */
projectDirectory: string | string[], homeDirectory?: string, environment?: Environment, options?: DiscoveryOptions): Promise<DiscoveryResult>;
export {};
