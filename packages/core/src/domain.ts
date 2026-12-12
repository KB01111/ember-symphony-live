import type { EffectiveConfig } from "./config.js";

export interface BlockerRef {
  id: string | null;
  identifier: string | null;
  state: string | null;
}

export interface Issue {
  id: string;
  identifier: string;
  title: string;
  description: string | null;
  priority: number | null;
  state: string;
  branchName: string | null;
  url: string | null;
  assigneeId: string | null;
  labels: string[];
  blockedBy: BlockerRef[];
  dispatchable: boolean;
  nativeRef: unknown;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface TrackerAdapter {
  fetchIssuesByStates(states: string[]): Promise<Issue[]>;
  fetchIssuesByIds(ids: string[]): Promise<Issue[]>;
  secretEnvironmentNames?: string[];
  validateProvider?(
    provider: Record<string, unknown>,
    env: Record<string, string | undefined>,
  ): string[];
}

export interface AgentRuntimeEvent {
  event: string;
  timestamp: string;
  sessionId?: string;
  threadId?: string;
  turnId?: string;
  pid?: number;
  usage?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  message?: string;
}

export interface RunAttemptInput {
  issue: Issue;
  attempt: number | null;
  workspacePath: string;
  prompt: string;
  continuationPrompt: string;
  config: EffectiveConfig;
  onEvent: (e: AgentRuntimeEvent) => void;
  shouldContinue: () => Promise<boolean>;
  signal: AbortSignal;
}

export interface RunAttemptOutcome {
  status: "succeeded" | "failed";
  error?: string;
}

export interface AgentRunnerLike {
  runAttempt(input: RunAttemptInput): Promise<RunAttemptOutcome>;
}

export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export const systemClock: Clock = {
  now(): number {
    return Date.now();
  },
  setTimeout(fn: () => void, ms: number): unknown {
    return setTimeout(fn, ms);
  },
  clearTimeout(handle: unknown): void {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};
