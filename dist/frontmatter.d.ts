export type MetadataValue = string | number | boolean | null | MetadataValue[] | {
    [key: string]: MetadataValue;
};
export type Metadata = Record<string, MetadataValue>;
export interface MarkdownDocument {
    source: string;
    metadata: Metadata;
    body: string;
}
/** Fails when the sidecar is missing or cannot run, so the plugin does not load with every file skipped. */
export declare function ensureSidecar(): Promise<void>;
export declare function parseMarkdownDocument(content: string, source?: string): Promise<MarkdownDocument | undefined>;
export declare function parseFrontmatter(content: string): Promise<Metadata | undefined>;
export declare function asString(value: unknown): string | undefined;
export declare function asStringArray(value: unknown): string[];
