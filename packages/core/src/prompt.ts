import { Liquid } from "liquidjs";
import type { Issue } from "./domain.js";
import { WorkflowError } from "./errors.js";

export const DEFAULT_PROMPT =
  "You are working on an issue from the configured tracker.";

const liquid = new Liquid({
  strictVariables: true,
  strictFilters: true,
});

export interface IssueTemplateContext {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  priority: number | null;
  state: string;
  branch_name: string | null;
  branchName: string | null;
  url: string | null;
  assignee_id: string | null;
  assigneeId: string | null;
  labels: string[];
  blocked_by: Array<{
    id: string | null;
    identifier: string | null;
    state: string | null;
  }>;
  blockedBy: Array<{
    id: string | null;
    identifier: string | null;
    state: string | null;
  }>;
  dispatchable: boolean;
  created_at: string | null;
  createdAt: string | null;
  updated_at: string | null;
  updatedAt: string | null;
  native_ref: unknown;
  nativeRef: unknown;
}

export function issueTemplateContext(issue: Issue): IssueTemplateContext {
  const blocked = (issue.blockedBy ?? []).map((b) => ({
    id: b.id ?? null,
    identifier: b.identifier ?? null,
    state: b.state ?? null,
  }));
  return {
    id: issue.id,
    identifier: issue.identifier,
    title: issue.title,
    description: issue.description ?? null,
    priority: issue.priority ?? null,
    state: issue.state,
    branch_name: issue.branchName ?? null,
    branchName: issue.branchName ?? null,
    url: issue.url ?? null,
    assignee_id: issue.assigneeId ?? null,
    assigneeId: issue.assigneeId ?? null,
    labels: [...(issue.labels ?? [])],
    blocked_by: blocked.map((b) => ({ ...b })),
    blockedBy: blocked,
    dispatchable: issue.dispatchable,
    created_at: issue.createdAt ?? null,
    createdAt: issue.createdAt ?? null,
    updated_at: issue.updatedAt ?? null,
    updatedAt: issue.updatedAt ?? null,
    native_ref: issue.nativeRef ?? null,
    nativeRef: issue.nativeRef ?? null,
  };
}

export function renderPrompt(
  template: string,
  input: { issue: Issue; attempt: number | null },
): string {
  if (template.trim() === "") {
    return DEFAULT_PROMPT;
  }

  let parsed: ReturnType<Liquid["parse"]>;
  try {
    parsed = liquid.parse(template);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new WorkflowError(
      "template_parse_error",
      `Failed to parse prompt template: ${detail}`,
    );
  }

  try {
    return String(
      liquid.renderSync(parsed, {
        issue: issueTemplateContext(input.issue),
        attempt: input.attempt ?? null,
      }),
    );
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new WorkflowError(
      "template_render_error",
      `Failed to render prompt template: ${detail}`,
    );
  }
}
