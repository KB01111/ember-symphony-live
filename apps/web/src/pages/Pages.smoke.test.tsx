// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => cleanup());
import type { SymphonyState } from "../api/types";
import { AppShell } from "../components/AppShell";
import { ActivityPage } from "./ActivityPage";
import { HelpPage } from "./HelpPage";
import { InsightsPage } from "./InsightsPage";
import { NotFoundPage } from "./NotFoundPage";
import { OverviewPage } from "./OverviewPage";
import { QueuePage } from "./QueuePage";
import { RunDetailPage } from "./RunDetailPage";
import { RunsPage } from "./RunsPage";
import { SystemPage } from "./SystemPage";

const state: SymphonyState = {
  generated_at: "2026-01-01T00:06:00.000Z",
  last_tick_at: "2026-01-01T00:06:00.000Z",
  counts: { running: 1, retrying: 1 },
  running: [
    {
      issue_id: "issue-1",
      issue_identifier: "MT-1",
      issue_url: "https://github.com/o/r/issues/1",
      title: "First issue",
      state: "In Progress",
      session_id: "thread-1-turn-1",
      turn_count: 2,
      started_at: "2026-01-01T00:00:00.000Z",
      last_event_at: "2026-01-01T00:05:00.000Z",
      workspace_path: "/tmp/workspaces/MT-1",
    },
  ],
  retrying: [
    {
      issue_id: "issue-2",
      issue_identifier: "MT-2",
      attempt: 3,
      due_in_ms: 30000,
      due_in_seconds: 30,
      due_at: "2026-01-01T00:06:30.000Z",
      error: "no available orchestrator slots",
    },
  ],
  codex_totals: {
    input_tokens: 100,
    output_tokens: 50,
    total_tokens: 150,
    seconds_running: 12.5,
  },
  rate_limits: null,
  config_error: null,
};

describe("pages render with a fixture snapshot", () => {
  it("Overview shows summary, stats, and both tables with detail links", () => {
    render(<OverviewPage state={state} />);
    expect(screen.getByRole("heading", { name: "Overview" })).not.toBeNull();
    expect(screen.getByText("MT-1")).not.toBeNull();
    expect(screen.getByRole("link", { name: /View run MT-1/ }).getAttribute("href")).toBe(
      "/runs/MT-1",
    );
  });

  it("Runs shows search + tables", () => {
    render(<RunsPage state={state} />);
    expect(screen.getByRole("heading", { name: "Runs" })).not.toBeNull();
    expect(screen.getByLabelText(/Search runs/)).not.toBeNull();
    expect(screen.getAllByText("MT-2").length).toBeGreaterThan(0);
  });

  it("Run detail renders running and retrying entries and a not-found state", () => {
    const { rerender } = render(<RunDetailPage state={state} identifier="MT-1" />);
    expect(screen.getByRole("heading", { name: "MT-1" })).not.toBeNull();
    expect(screen.getAllByText("First issue").length).toBeGreaterThan(0);
    rerender(<RunDetailPage state={state} identifier="MT-2" />);
    expect(screen.getByText(/no available orchestrator slots/)).not.toBeNull();
    rerender(<RunDetailPage state={state} identifier="MT-404" />);
    expect(screen.getByText(/Not currently running or retrying/)).not.toBeNull();
  });

  it("Queue, Insights, System, Activity, Help, and 404 render", () => {
    const { rerender } = render(<QueuePage state={state} />);
    expect(screen.getByRole("heading", { name: "Queue" })).not.toBeNull();

    rerender(<InsightsPage state={state} />);
    expect(screen.getByRole("heading", { name: "Insights" })).not.toBeNull();
    expect(screen.getByText(/No rate-limit snapshot yet/)).not.toBeNull();

    rerender(<SystemPage state={state} fetchedAt={new Date()} />);
    expect(screen.getByRole("heading", { name: "System" })).not.toBeNull();
    expect(screen.getByText(/GET \/api\/v1\/state/)).not.toBeNull();

    rerender(<ActivityPage events={[]} />);
    expect(screen.getByRole("heading", { name: "Activity" })).not.toBeNull();
    expect(screen.getByText(/No changes observed yet/)).not.toBeNull();

    rerender(<HelpPage />);
    expect(screen.getByRole("heading", { name: "Help" })).not.toBeNull();

    rerender(<NotFoundPage pathname="/nope" />);
    expect(screen.getByRole("heading", { name: "Page not found" })).not.toBeNull();
  });

  it("AppShell renders nav with current page and counts", () => {
    render(
      <AppShell
        state={state}
        route={{ name: "runs" }}
        fetchedAt={new Date()}
        isRefreshing={false}
        onRefresh={() => undefined}
        error={null}
      >
        <p>content</p>
      </AppShell>,
    );
    const runsLink = screen.getAllByRole("link", { name: /Runs/ })[0];
    expect(runsLink?.getAttribute("aria-current")).toBe("page");
    expect(screen.getAllByText("Overview").length).toBeGreaterThan(0);
    expect(screen.getByText("Skip to main content")).not.toBeNull();
  });
});
