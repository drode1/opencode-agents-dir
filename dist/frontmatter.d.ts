export type MetadataValue = string | number | boolean | null | MetadataValue[] | {
    [key: string]: MetadataValue;
};
export type Metadata = Record<string, MetadataValue>;
export interface MarkdownDocument {
    source: string;
    metadata: Metadata;
    body: string;
}
/** Reads documents one by one in a single sidecar process. After a failure the next document gets a new process. */
export declare class DocumentParser {
    #private;
    parse(content: string, source?: string): Promise<MarkdownDocument | undefined>;
    close(): void;
}
export declare function asString(value: unknown): string | undefined;
export declare function asStringArray(value: unknown): string[];
