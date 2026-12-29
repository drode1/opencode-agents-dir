import { type DiscoveryOptions } from "./discovery.js";
import { type MarkdownDocument } from "./frontmatter.js";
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
interface PluginContext {
    location: {
        directory: string;
    };
    options?: DiscoveryOptions;
    agent: {
        transform(update: (editor: AgentEditor) => void): Promise<Registration | undefined>;
    };
    command: {
        list(): Promise<unknown>;
        transform(update: (editor: CommandEditor) => void): Promise<Registration | undefined>;
    };
    session: {
        prompt(input: PromptInput & {
            sessionID: string;
        }): Promise<unknown>;
    };
}
declare function concreteModel(value: unknown): ConcreteModel | undefined;
declare function applyAgent(agent: NativeAgent, document: MarkdownDocument, name: string): void;
declare function commandText(document: Pick<MarkdownDocument, "body">, argumentsText: string): string;
export { applyAgent, commandText, concreteModel };
declare const _default: {
    id: string;
    setup(ctx: PluginContext): Promise<() => Promise<void>>;
};
export default _default;
