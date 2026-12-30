export declare function resolveSidecarPath(): string;
export type MetadataValue = string | number | boolean | null | MetadataValue[] | {
    [key: string]: MetadataValue;
};
export type Metadata = Record<string, MetadataValue>;
export interface MarkdownDocument {
    source: string;
    metadata: Metadata;
    body: string;
}
export declare function parseMarkdownDocument(content: string, source?: string): Promise<MarkdownDocument | undefined>;
export declare function parseFrontmatter(content: string): Promise<Metadata | undefined>;
export declare function asString(value: unknown): string | undefined;
export declare function asStringArray(value: unknown): string[];
