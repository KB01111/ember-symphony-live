import { readFile } from "node:fs/promises";
import { parse as parseYaml } from "yaml";
import { WorkflowError } from "./errors.js";

export interface WorkflowDefinition {
  config: Record<string, unknown>;
  promptTemplate: string;
}

function isMap(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

export function parseWorkflow(content: string): WorkflowDefinition {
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
    throw new WorkflowError(
      "workflow_parse_error",
      "Workflow front matter is missing its closing '---' delimiter",
    );
  }

  const frontMatter = lines.slice(1, closingIndex).join("\n");

  let parsed: unknown;
  try {
    parsed = parseYaml(frontMatter) as unknown;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new WorkflowError(
      "workflow_parse_error",
      `Failed to parse workflow front matter: ${detail}`,
    );
  }

  if (parsed === null || parsed === undefined) {
    return {
      config: {},
      promptTemplate: lines.slice(closingIndex + 1).join("\n").trim(),
    };
  }

  if (!isMap(parsed)) {
    throw new WorkflowError(
      "workflow_front_matter_not_a_map",
      "Workflow front matter must be a YAML map/object",
    );
  }

  return {
    config: parsed,
    promptTemplate: lines.slice(closingIndex + 1).join("\n").trim(),
  };
}

export async function loadWorkflowFile(
  path: string,
): Promise<WorkflowDefinition> {
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch (err) {
    const code = (err as { code?: unknown }).code;
    const detail = err instanceof Error ? err.message : String(err);
    if (code === "ENOENT") {
      throw new WorkflowError(
        "missing_workflow_file",
        `Workflow file not found: ${path}`,
      );
    }
    throw new WorkflowError(
      "workflow_parse_error",
      `Failed to read workflow file ${path}: ${detail}`,
    );
  }
  return parseWorkflow(content);
}
