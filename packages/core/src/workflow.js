import { readFile } from "node:fs/promises";
import { parse as parseYaml } from "yaml";
import { WorkflowError } from "./errors.js";
function isMap(value) {
    return (typeof value === "object" &&
        value !== null &&
        !Array.isArray(value));
}
export function parseWorkflow(content) {
    const text = content.startsWith("\uFEFF") ? content.slice(1) : content;
    const lines = text.split(/\r\n|\n|\r/);
    if (lines.length === 0 || lines[0]?.trim() !== "---") {
        return { config: {}, promptTemplate: text.trim() };
    }
    let closingIndex = -1;
    for (let i = 1; i < lines.length; i++) {
        if (lines[i]?.trim() === "---") {
            closingIndex = i;
            break;
        }
    }
    if (closingIndex === -1) {
        throw new WorkflowError("workflow_parse_error", "Workflow front matter is missing its closing '---' delimiter");
    }
    const frontMatter = lines.slice(1, closingIndex).join("\n");
    let parsed;
    try {
        parsed = parseYaml(frontMatter);
    }
    catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        throw new WorkflowError("workflow_parse_error", `Failed to parse workflow front matter: ${detail}`);
    }
    if (parsed === null || parsed === undefined) {
        return {
            config: {},
            promptTemplate: lines.slice(closingIndex + 1).join("\n").trim(),
        };
    }
    if (!isMap(parsed)) {
        throw new WorkflowError("workflow_front_matter_not_a_map", "Workflow front matter must be a YAML map/object");
    }
    return {
        config: parsed,
        promptTemplate: lines.slice(closingIndex + 1).join("\n").trim(),
    };
}
export async function loadWorkflowFile(path) {
    let content;
    try {
        content = await readFile(path, "utf8");
    }
    catch (err) {
        const code = err.code;
        const detail = err instanceof Error ? err.message : String(err);
        if (code === "ENOENT") {
            throw new WorkflowError("missing_workflow_file", `Workflow file not found: ${path}`);
        }
        throw new WorkflowError("workflow_parse_error", `Failed to read workflow file ${path}: ${detail}`);
    }
    return parseWorkflow(content);
}
//# sourceMappingURL=workflow.js.map