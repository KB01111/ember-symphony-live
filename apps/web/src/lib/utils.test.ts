import { describe, expect, it } from "vitest";
import {
  cn,
  configErrorMessage,
  formatAbsoluteTime,
  formatDueAt,
  formatDueInSeconds,
  formatDurationSeconds,
  formatNumber,
  formatRelativeTime,
  formatTokenCount,
  summarizeRateLimits,
  truncate,
} from "./utils";

const NOW = new Date("2026-02-24T20:15:30Z");

describe("cn", () => {
  it("joins truthy class names and drops falsy values", () => {
    expect(cn("a", false, null, undefined, "b")).toBe("a b");
  });

  it("flattens nested arrays", () => {
    expect(cn(["a", ["b", false]], "c")).toBe("a b c");
  });

  it("returns an empty string when nothing is provided", () => {
    expect(cn()).toBe("");
    expect(cn(false, null)).toBe("");
  });
});

describe("formatRelativeTime", () => {
  it("reads recent timestamps as 'just now'", () => {
    expect(formatRelativeTime("2026-02-24T20:15:29Z", NOW)).toBe("just now");
    // Clock skew / future timestamps also collapse to "just now".
    expect(formatRelativeTime("2026-02-24T20:16:30Z", NOW)).toBe("just now");
  });

  it("formats seconds, minutes, hours and days", () => {
    expect(formatRelativeTime("2026-02-24T20:15:14Z", NOW)).toBe("16s ago");
    expect(formatRelativeTime("2026-02-24T20:11:30Z", NOW)).toBe("4m ago");
    expect(formatRelativeTime("2026-02-24T18:15:30Z", NOW)).toBe("2h ago");
    expect(formatRelativeTime("2026-02-21T20:15:30Z", NOW)).toBe("3d ago");
  });

  it("returns an em dash for missing or invalid values", () => {
    expect(formatRelativeTime(null, NOW)).toBe("—");
    expect(formatRelativeTime(undefined, NOW)).toBe("—");
    expect(formatRelativeTime("not-a-date", NOW)).toBe("—");
  });
});

describe("formatTokenCount", () => {
  it("formats small counts verbatim", () => {
    expect(formatTokenCount(0)).toBe("0");
    expect(formatTokenCount(999)).toBe("999");
  });

  it("compacts thousands and millions", () => {
    expect(formatTokenCount(1200)).toBe("1.2k");
    expect(formatTokenCount(2000)).toBe("2k");
    expect(formatTokenCount(12_400)).toBe("12k");
    expect(formatTokenCount(2_500_000)).toBe("2.5M");
    expect(formatTokenCount(7400)).toBe("7.4k");
  });

  it("returns an em dash for missing values", () => {
    expect(formatTokenCount(null)).toBe("—");
    expect(formatTokenCount(undefined)).toBe("—");
  });
});

describe("formatNumber", () => {
  it("groups thousands with locale separators", () => {
    expect(formatNumber(7400)).toBe("7,400");
    expect(formatNumber(1_234_567)).toBe("1,234,567");
  });

  it("returns an em dash for missing values", () => {
    expect(formatNumber(null)).toBe("—");
  });
});

describe("formatDurationSeconds", () => {
  it("formats seconds, minutes, hours and days", () => {
    expect(formatDurationSeconds(0)).toBe("0s");
    expect(formatDurationSeconds(45)).toBe("45s");
    expect(formatDurationSeconds(65)).toBe("1m 05s");
    expect(formatDurationSeconds(1834.2)).toBe("30m 34s");
    expect(formatDurationSeconds(3661)).toBe("1h 01m");
    expect(formatDurationSeconds(90_000)).toBe("1d 1h");
  });

  it("returns an em dash for missing or negative values", () => {
    expect(formatDurationSeconds(null)).toBe("—");
    expect(formatDurationSeconds(-5)).toBe("—");
  });
});

describe("formatDueInSeconds / formatDueAt", () => {
  it("formats countdowns", () => {
    expect(formatDueInSeconds(0)).toBe("due now");
    expect(formatDueInSeconds(-10)).toBe("due now");
    expect(formatDueInSeconds(45)).toBe("45s");
    expect(formatDueInSeconds(123)).toBe("2m 03s");
    expect(formatDueInSeconds(3750)).toBe("1h 02m");
    expect(formatDueInSeconds(null)).toBe("—");
  });

  it("derives a countdown from an absolute due_at timestamp", () => {
    expect(formatDueAt("2026-02-24T20:16:00Z", NOW)).toBe("30s");
    expect(formatDueAt("2026-02-24T20:14:00Z", NOW)).toBe("due now");
    expect(formatDueAt(null, NOW)).toBe("—");
    expect(formatDueAt("bogus", NOW)).toBe("—");
  });
});

describe("formatAbsoluteTime", () => {
  it("renders a tooltip-friendly absolute timestamp", () => {
    expect(formatAbsoluteTime("2026-02-24T20:14:59Z")).toContain("2026");
    expect(formatAbsoluteTime(null)).toBe("—");
  });
});

describe("summarizeRateLimits", () => {
  it("returns null when there is no rate-limit data", () => {
    expect(summarizeRateLimits(null)).toBeNull();
    expect(summarizeRateLimits(undefined)).toBeNull();
    expect(summarizeRateLimits({})).toBeNull();
  });

  it("renders primitive entries compactly", () => {
    expect(summarizeRateLimits({ plan: "pro", used: 3 })).toBe(
      "plan: pro · used: 3",
    );
  });

  it("surfaces used_percent for nested Codex windows", () => {
    expect(
      summarizeRateLimits({
        primary: { used_percent: 42, window_minutes: 300 },
        secondary: { used_percent: 7 },
      }),
    ).toBe("primary: 42% used · secondary: 7% used");
  });
});

describe("configErrorMessage", () => {
  it("passes strings through and reads object messages", () => {
    expect(configErrorMessage("bad WORKFLOW.md")).toBe("bad WORKFLOW.md");
    expect(configErrorMessage({ message: "missing tracker.kind" })).toBe(
      "missing tracker.kind",
    );
    expect(configErrorMessage({ code: "workflow_parse_error" })).toBe(
      "workflow_parse_error",
    );
  });

  it("returns null for empty values", () => {
    expect(configErrorMessage(null)).toBeNull();
    expect(configErrorMessage("")).toBeNull();
    expect(configErrorMessage(undefined)).toBeNull();
  });
});

describe("truncate", () => {
  it("truncates only when over the limit", () => {
    expect(truncate("short", 10)).toBe("short");
    expect(truncate("a".repeat(10), 5)).toBe("aaaa…");
  });
});
