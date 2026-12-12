import { describe, expect, it } from "vitest";
import {
  WorkflowError,
  renderPrompt,
  type Issue,
} from "../src/index.js";

function makeIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    id: "issue-1",
    identifier: "ABC-123",
    title: "Fix the thing",
    description: "Something broke",
    priority: 1,
    state: "Todo",
    branchName: "fix/abc-123",
    url: "https://tracker.example/ABC-123",
    assigneeId: "user-9",
    labels: ["bug", "urgent"],
    blockedBy: [{ id: "issue-0", identifier: "ABC-1", state: "In Progress" }],
    dispatchable: true,
    nativeRef: { number: 123 },
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-02T00:00:00Z",
    ...overrides,
  };
}

describe("renderPrompt", () => {
  it("returns the default prompt for an empty template", () => {
    expect(renderPrompt("", { issue: makeIssue(), attempt: null })).toBe(
      "You are working on an issue from the configured tracker.",
    );
    expect(renderPrompt("   \n ", { issue: makeIssue(), attempt: null })).toBe(
      "You are working on an issue from the configured tracker.",
    );
  });

  it("renders snake_case and camelCase issue fields", () => {
    const out = renderPrompt(
      "{{ issue.identifier }} {{ issue.branch_name }} {{ issue.branchName }} " +
        "{{ issue.assignee_id }} {{ issue.assigneeId }} " +
        "{{ issue.priority }} {{ issue.state }} {{ issue.url }}",
      { issue: makeIssue(), attempt: null },
    );
    expect(out).toBe(
      "ABC-123 fix/abc-123 fix/abc-123 user-9 user-9 1 Todo https://tracker.example/ABC-123",
    );
  });

  it("exposes labels and blockers under both key styles and attempt", () => {
    const out = renderPrompt(
      "{% for l in issue.labels %}{{ l }};{% endfor %}" +
        "{% for b in issue.blocked_by %}{{ b.identifier }}:{{ b.state }}{% endfor %}" +
        "|{{ issue.blockedBy[0].identifier }}|attempt={{ attempt }}",
      { issue: makeIssue(), attempt: 3 },
    );
    expect(out).toBe("bug;urgent;ABC-1:In Progress|ABC-1|attempt=3");
  });

  it("exposes created_at/createdAt and native_ref/nativeRef", () => {
    const out = renderPrompt(
      "{{ issue.created_at }} {{ issue.createdAt }} {{ issue.native_ref.number }} {{ issue.nativeRef.number }}",
      { issue: makeIssue(), attempt: null },
    );
    expect(out).toBe(
      "2026-01-01T00:00:00Z 2026-01-01T00:00:00Z 123 123",
    );
  });

  it("throws on an unknown variable", () => {
    expect(() =>
      renderPrompt("{{ no_such_var }}", { issue: makeIssue(), attempt: null }),
    ).toThrow(WorkflowError);
    try {
      renderPrompt("{{ issue.nope_field }}", {
        issue: makeIssue(),
        attempt: null,
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(WorkflowError);
      expect((err as WorkflowError).code).toBe("template_render_error");
    }
  });

  it("throws on an unknown filter", () => {
    expect(() =>
      renderPrompt("{{ issue.title | no_such_filter }}", {
        issue: makeIssue(),
        attempt: null,
      }),
    ).toThrow(WorkflowError);
    try {
      renderPrompt("{{ issue.title | no_such_filter }}", {
        issue: makeIssue(),
        attempt: null,
      });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(WorkflowError);
      expect(["template_render_error", "template_parse_error"]).toContain(
        (err as WorkflowError).code,
      );
    }
  });

  it("throws template_parse_error for malformed syntax", () => {
    try {
      renderPrompt("{{ issue.title ", { issue: makeIssue(), attempt: null });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(WorkflowError);
      expect((err as WorkflowError).code).toBe("template_parse_error");
    }
  });
});
