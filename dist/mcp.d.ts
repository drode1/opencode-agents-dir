export interface McpTimeoutConfig {
    startup?: number;
    catalog?: number;
    execution?: number;
    [key: string]: unknown;
}
export interface McpOAuthConfig {
    client_id?: string;
    client_secret?: string;
    scope?: string;
    callback_port?: number;
    redirect_uri?: string;
    auth_server_metadata_url?: string;
    [key: string]: unknown;
}
export interface McpServerConfig {
    type?: "local" | "remote" | string;
    command?: string[];
    cwd?: string;
    environment?: Record<string, string>;
    url?: string;
    headers?: Record<string, string>;
    oauth?: McpOAuthConfig | false;
    identity?: string;
    disabled?: boolean;
    codemode?: boolean;
    timeout?: McpTimeoutConfig | unknown;
    protocol?: "auto" | "legacy" | "2026-07-28" | string;
    pool?: boolean;
    [key: string]: unknown;
}
export type McpServerMap = Map<string, McpServerConfig>;
type JsonObject = Record<string, unknown>;
type Environment = Record<string, string | undefined>;
export declare function isRecord(value: unknown): value is JsonObject;
export declare function parseJsonc(input: string): unknown;
export declare function parseMcpDocument(input: string): McpServerMap;
export declare function mcpSourceFiles(projectDirectory: string, homeDirectory?: string, environment?: Environment, includeGlobal?: boolean): string[];
export declare function loadMcpServers(projectDirectory: string, homeDirectory?: string, environment?: Environment, includeGlobal?: boolean): Promise<McpServerMap>;
export {};
