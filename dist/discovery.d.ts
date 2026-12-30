import { type MarkdownDocument } from "./frontmatter.js";
import { type McpServerMap } from "./mcp.js";
type Environment = Record<string, string | undefined>;
export interface DiscoveryOptions {
    global?: boolean;
}
export interface DiscoveryResult {
    agents: Map<string, MarkdownDocument>;
    commands: Map<string, MarkdownDocument>;
    skills: Map<string, MarkdownDocument>;
    mcp: McpServerMap;
}
export declare function sourceRoots(projectDirectory: string, homeDirectory?: string, environment?: Environment, includeGlobal?: boolean): string[];
export declare function loadAgentsAndCommands(projectDirectory: string, homeDirectory?: string, environment?: Environment, options?: DiscoveryOptions): Promise<DiscoveryResult>;
export {};
