import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  WorkflowError,
  loadWorkflowFile,
  parseWorkflow,
} from "../src/index.js";

describe("parseWorkflow", () => {
  it("parses front matter and trims the prompt body", () => {
    const wf = parseWorkflow(
      "---\ntracker:\n  kind: github\n---\n\n  Work on {{ issue.identifier }}  \n",
    );
    expect(wf.config).toEqual({ tracker: { kind: "github" } });
    expect(wf.promptTemplate).toBe("Work on {{ issue.identifier }}");
  });

  it("treats a file without front matter as prompt-only with empty config", () => {
    const wf = parseWorkflow("Just a prompt");
    expect(wf.config).toEqual({});
    expect(wf.promptTemplate).toBe("Just a prompt");
  });

  it("throws workflow_parse_error when the closing delimiter is missing", () => {
    expect(() => parseWorkflow("---\ntracker:\n  kind: github\nno close")).toThrow(
      WorkflowError,
    );
    try {
      parseWorkflow("---\ntracker:\n  kind: github\n");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(WorkflowError);
      expect((err as WorkflowError).code).toBe("workflow_parse_error");
    }
  });

  it("throws workflow_front_matter_not_a_map for a YAML list", () => {
    try {
      parseWorkflow("---\n- a\n- b\n---\nprompt");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(WorkflowError);
      expect((err as WorkflowError).code).toBe(
        "workflow_front_matter_not_a_map",
      );
    }
  });

  it("throws workflow_front_matter_not_a_map for a YAML scalar", () => {
    expect(() => parseWorkflow("---\njust a string\n---\nprompt")).toThrow(
      WorkflowError,
    );
    try {
      parseWorkflow("---\njust a string\n---\nprompt");
      expect.unreachable();
    } catch (err) {
      expect((err as WorkflowError).code).toBe(
        "workflow_front_matter_not_a_map",
      );
    }
  });

  it("throws workflow_parse_error for invalid YAML", () => {
    try {
      parseWorkflow("---\na: [1, 2\n---\nprompt");
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(WorkflowError);
      expect((err as WorkflowError).code).toBe("workflow_parse_error");
    }
  });
});

describe("loadWorkflowFile", () => {
  it("throws missing_workflow_file for a nonexistent path", async () => {
    await expect(
      loadWorkflowFile(path.join(tmpdir(), "symphony-no-such-WORKFLOW-xyz.md")),
    ).rejects.toMatchObject({ code: "missing_workflow_file" });
  });

  it("loads and parses a real file", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "symphony-wf-test-"));
    const file = path.join(dir, "WORKFLOW.md");
    await writeFile(file, "---\ntracker:\n  kind: github\n---\nBody", "utf8");
    const wf = await loadWorkflowFile(file);
    expect(wf.config).toEqual({ tracker: { kind: "github" } });
    expect(wf.promptTemplate).toBe("Body");
  });
});
