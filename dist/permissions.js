import { asStringArray } from "./frontmatter.js";
function rule(action, effect, resource = "*") {
    return { action, resource, effect };
}
const readOnlyMcpTools = {
    "collab-mcp": ["get_*", "list_*", "search_*", "help"],
    "gitlab-mcp": ["get_*", "list_*", "search_*", "discover_tools", "mr_discussions", "health_check"],
};
const writeMcpTools = {
    "collab-mcp": ["add_comment", "get_task", "create_task", "update_task"],
    "gitlab-mcp": [
        "create_merge_request",
        "create_merge_request_thread",
        "create_merge_request_discussion_note",
        "bulk_publish_draft_notes",
        "resolve_merge_request_thread",
        "update_merge_request",
        "approve_merge_request",
        "unapprove_merge_request",
        "play_pipeline_job",
    ],
};
function toolPermissions(metadata) {
    const tools = new Set(asStringArray(metadata.tools));
    const permissions = [rule("*", "deny"), rule("external_directory", "allow")];
    for (const tool of ["read", "grep", "glob", "time_list", "time_last", "execute"]) {
        if (tools.has(tool))
            permissions.push(rule(tool, "allow"));
    }
    if (tools.has("write") || tools.has("edit"))
        permissions.push(rule("edit", "allow"));
    if (tools.has("bash") && !tools.has("mcp:collab-mcp"))
        permissions.push(rule("shell", "ask"));
    if (tools.has("task")) {
        for (const child of asStringArray(metadata.spawns))
            permissions.push(rule("subagent", "allow", child));
    }
    for (const tool of tools) {
        if (!tool.startsWith("mcp:"))
            continue;
        const namespace = tool.slice("mcp:".length);
        for (const name of readOnlyMcpTools[namespace] ?? ["*"]) {
            permissions.push(rule(`${namespace}_${name}`, "allow"));
        }
        for (const name of writeMcpTools[namespace] ?? []) {
            permissions.push(rule(`${namespace}_${name}`, "ask"));
        }
    }
    return permissions;
}
export function permissionsFor(metadata) {
    if (Array.isArray(metadata.permissions))
        return metadata.permissions;
    if (Array.isArray(metadata.tools) || Array.isArray(metadata.spawns))
        return toolPermissions(metadata);
    return undefined;
}
