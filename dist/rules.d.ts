import type { Metadata } from "./frontmatter.js";
export interface Rule {
    /** Real path of the rule file, so one file reached through two roots counts once. */
    path: string;
    body: string;
    /** Files the rule applies to. A rule without them applies to the whole session. */
    patterns?: RegExp[];
    /** Directories the patterns are relative to. */
    bases: string[];
}
export declare function compilePatterns(patterns: string[]): RegExp[];
export type RuleScope = {
    kind: "always";
} | {
    kind: "files";
    patterns: RegExp[];
} | {
    kind: "manual";
} | {
    kind: "invalid";
};
/**
 * `paths` is the Claude Code field, `globs` and `alwaysApply` are the Cursor ones. A rule with none of them loads
 * always, as in Claude Code. `alwaysApply: false` alone marks a rule that something else has to point to.
 */
export declare function ruleScope(metadata: Metadata): RuleScope;
export declare function insideDirectory(directory: string, path: string): boolean;
export declare function matchingRules(rules: readonly Rule[], path: string): Promise<Rule[]>;
/** Files a finished tool call read or changed. */
export declare function touchedFiles(tool: string, input: unknown, result: unknown, directory: string): string[];
export declare function renderRules(rules: readonly Rule[]): string;
export declare function rulesMetadata(rules: readonly Rule[]): Record<string, unknown>;
/** Paths of the rules that messages still in the session's context already carry. */
export declare function rulesInMessages(messages: unknown): Set<string>;
