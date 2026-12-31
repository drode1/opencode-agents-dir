import { type DiscoveryOptions } from "./discovery.js";
import { type MarkdownDocument } from "./frontmatter.js";
import type { McpServerConfig } from "./mcp.js";
export interface ConcreteModel {
    providerID: string;
    id: string;
    variant?: string;
}
export interface NativeAgent {
    name?: string;
    mode?: string;
    description?: string;
    system?: string;
    model?: ConcreteModel;
    permissions?: unknown[];
    hidden?: boolean;
    disabled?: boolean;
    steps?: number;
    color?: string;
    [key: string]: unknown;
}
export interface PromptInput {
    text?: string;
    attachments?: unknown;
    [key: string]: unknown;
}
export interface CommandExecutionInput {
    sessionID: string;
    prompt: PromptInput;
    delivery?: string;
}
export interface Command {
    name: string;
    description?: string;
    execute(input: CommandExecutionInput): Promise<void>;
}
export interface SkillInfo {
    id: string;
    name: string;
    description: string;
    autoinvoke?: boolean;
    path: string;
    content: string;
    [key: string]: unknown;
}
export interface Registration {
    dispose?: () => void | Promise<void>;
}
interface AgentEditor {
    get(name: string): unknown;
    update(name: string, update: (agent: NativeAgent) => void): void;
}
interface CommandEditor {
    add(command: Command): void;
}
interface SkillEditor {
    get(id: string): SkillInfo | undefined;
    add(skill: SkillInfo): void;
}
interface McpEditor {
    list(): readonly (readonly [string, McpServerConfig])[];
    get(name: string): McpServerConfig | undefined;
    set(name: string, config: McpServerConfig): void;
    update(name: string, update: (config: McpServerConfig) => void): void;
    remove(name: string): void;
}
interface Session {
    create?(input: {
        parentID?: string;
        title?: string;
        agent?: string;
        model?: ConcreteModel;
    }): Promise<{
        id: string;
    }>;
    switchAgent?(input: {
        sessionID: string;
        agent: string;
    }): Promise<unknown>;
    switchModel?(input: {
        sessionID: string;
        model: ConcreteModel;
    }): Promise<unknown>;
    prompt(input: PromptInput & {
        sessionID: string;
    }): Promise<unknown>;
    context?(input: {
        sessionID: string;
    }): Promise<unknown>;
    hook?<Name extends keyof SessionHooks>(name: Name, callback: (event: SessionHooks[Name]) => void | Promise<void>): Promise<Registration | undefined>;
}
interface SessionRequest {
    readonly sessionID: string;
    system: {
        type: string;
        text?: string;
        [key: string]: unknown;
    }[];
}
interface SessionHooks {
    context: SessionRequest;
    compaction: SessionRequest;
    generate: SessionRequest;
    "experimental.step": {
        readonly sessionID: string;
        readonly messages: {
            text: string;
            description?: string;
            metadata?: Record<string, unknown>;
        }[];
    };
}
interface ToolResultEvent {
    readonly tool: string;
    readonly sessionID: string;
    readonly input: unknown;
    readonly status: string;
    readonly result?: unknown;
}
interface PluginContext {
    location: {
        directory: string;
        project?: {
            directory: string;
        };
    };
    options?: DiscoveryOptions;
    agent: {
        transform(update: (editor: AgentEditor) => void): Promise<Registration | undefined>;
    };
    command: {
        list(): Promise<unknown>;
        transform(update: (editor: CommandEditor) => void): Promise<Registration | undefined>;
    };
    skill: {
        transform(update: (editor: SkillEditor) => void): Promise<Registration | undefined>;
    };
    mcp?: {
        transform(update: (editor: McpEditor) => void): Promise<Registration | undefined>;
        reload?(): Promise<void>;
    };
    session: Session;
    tool?: {
        hook(name: "execute.after", callback: (event: ToolResultEvent) => void | Promise<void>): Promise<Registration | undefined>;
    };
}
declare function concreteModel(value: unknown): ConcreteModel | undefined;
declare function applyAgent(agent: NativeAgent, document: MarkdownDocument, name: string): void;
declare function commandText(document: Pick<MarkdownDocument, "body">, argumentsText: string): string;
declare function evaluateCommandTemplate(template: string, input: string, cwd: string): Promise<string>;
export { applyAgent, commandText, concreteModel, evaluateCommandTemplate };
declare const _default: {
    id: string;
    setup(ctx: PluginContext): Promise<() => Promise<void>>;
};
export default _default;
