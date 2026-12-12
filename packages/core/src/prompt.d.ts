import type { Issue } from "./domain.js";
export declare const DEFAULT_PROMPT = "You are working on an issue from the configured tracker.";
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
export declare function issueTemplateContext(issue: Issue): IssueTemplateContext;
export declare function renderPrompt(template: string, input: {
    issue: Issue;
    attempt: number | null;
}): string;
