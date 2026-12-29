import { type Metadata, type MetadataValue } from "./frontmatter.js";
export interface PermissionRule {
    action: string;
    resource: string;
    effect: string;
}
export declare function permissionsFor(metadata: Metadata): (MetadataValue | PermissionRule)[] | undefined;
