import { describe, expect, it } from "vitest";
import {
  createLogger,
  hookEnv,
  scrubAgentEnv,
} from "../src/index.js";

describe("scrubAgentEnv", () => {
  it("removes adapter-declared and built-in secret names", () => {
    const out = scrubAgentEnv(
      {
        PATH: "/usr/bin",
        MY_SECRET: "s1",
        GITHUB_TOKEN: "s2",
        GH_TOKEN: "s3",
        DATABASE_URL: "s4",
        SYMPHONY_GITHUB_TOKEN: "s5",
        KEEP_ME: "yes",
        UNSET: undefined,
      },
      ["MY_SECRET"],
    );
    expect(out).toEqual({ PATH: "/usr/bin", KEEP_ME: "yes" });
  });
});

describe("hookEnv", () => {
  it("adds issue identity variables when extra is given", () => {
    const out = hookEnv(
      { PATH: "/usr/bin" },
      { identifier: "ABC-1", id: "issue-1" },
    );
    expect(out.SYMPHONY_ISSUE_IDENTIFIER).toBe("ABC-1");
    expect(out.SYMPHONY_ISSUE_ID).toBe("issue-1");
    expect(out.PATH).toBe("/usr/bin");
  });

  it("omits identity variables without extra", () => {
    const out = hookEnv({ PATH: "/usr/bin" });
    expect(out.SYMPHONY_ISSUE_IDENTIFIER).toBeUndefined();
    expect(out.SYMPHONY_ISSUE_ID).toBeUndefined();
  });
});

describe("createLogger", () => {
  it("emits JSON lines with ts/level/event and merged child fields", () => {
    const lines: string[] = [];
    const log = createLogger((line) => lines.push(line));
    log.info("started", { issue_id: "1" });
    log.child({ issue_identifier: "ABC-1" }).warn("slow", { extra: true });

    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!) as Record<string, unknown>;
    expect(first.level).toBe("info");
    expect(first.event).toBe("started");
    expect(first.issue_id).toBe("1");
    expect(typeof first.ts).toBe("string");

    const second = JSON.parse(lines[1]!) as Record<string, unknown>;
    expect(second.level).toBe("warn");
    expect(second.issue_identifier).toBe("ABC-1");
    expect(second.extra).toBe(true);
  });

  it("never throws when the sink throws", () => {
    const log = createLogger(() => {
      throw new Error("sink boom");
    });
    expect(() => log.error("failed", { a: 1 })).not.toThrow();
  });

  it("never throws on circular fields", () => {
    const lines: string[] = [];
    const log = createLogger((line) => lines.push(line));
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(() => log.info("x", circular)).not.toThrow();
    expect(lines).toHaveLength(1);
  });
});
