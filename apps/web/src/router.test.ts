import { describe, expect, it } from "vitest";
import { parseRoute, runHref } from "./router";

describe("parseRoute", () => {
  it("parses the static routes", () => {
    expect(parseRoute("/")).toEqual({ name: "overview" });
    expect(parseRoute("/runs")).toEqual({ name: "runs" });
    expect(parseRoute("/queue")).toEqual({ name: "queue" });
    expect(parseRoute("/insights")).toEqual({ name: "insights" });
    expect(parseRoute("/activity")).toEqual({ name: "activity" });
    expect(parseRoute("/system")).toEqual({ name: "system" });
    expect(parseRoute("/help")).toEqual({ name: "help" });
  });

  it("strips a trailing slash", () => {
    expect(parseRoute("/runs/")).toEqual({ name: "runs" });
    expect(parseRoute("/help/")).toEqual({ name: "help" });
  });

  it("parses a run detail segment and decodes it", () => {
    expect(parseRoute("/runs/MT-1")).toEqual({ name: "runDetail", identifier: "MT-1" });
    expect(parseRoute("/runs/MT%201")).toEqual({ name: "runDetail", identifier: "MT 1" });
    expect(parseRoute("/runs/MT-1/")).toEqual({ name: "runDetail", identifier: "MT-1" });
  });

  it("rejects nested/unknown paths as notFound", () => {
    expect(parseRoute("/runs/a/b")).toEqual({ name: "notFound", pathname: "/runs/a/b" });
    expect(parseRoute("/settings")).toEqual({ name: "notFound", pathname: "/settings" });
    expect(parseRoute("/api/v1/state")).toEqual({
      name: "notFound",
      pathname: "/api/v1/state",
    });
    expect(parseRoute("/RUNS")).toEqual({ name: "notFound", pathname: "/RUNS" });
  });

  it("treats empty input as overview", () => {
    expect(parseRoute("")).toEqual({ name: "overview" });
  });
});

describe("runHref", () => {
  it("encodes the identifier and round-trips through parseRoute", () => {
    expect(runHref("MT-1")).toBe("/runs/MT-1");
    expect(parseRoute(runHref("owner/repo#12"))).toEqual({
      name: "runDetail",
      identifier: "owner/repo#12",
    });
  });
});
