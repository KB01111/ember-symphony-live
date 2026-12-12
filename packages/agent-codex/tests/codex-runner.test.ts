import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type {
  AgentRuntimeEvent,
  EffectiveConfig,
  Issue,
  RunAttemptInput,
} from '@symphony/core';
import { describe, expect, it } from 'vitest';

import { CodexAgentRunner } from '../src/runner.js';

const here = dirname(fileURLToPath(import.meta.url));
const fakeCodexPath = join(here, '..', '..', '..', 'tools', 'fake-codex.mjs');
const fakeCommand = `node "${fakeCodexPath}"`;

type AnyRecord = Record<string, unknown>;

function makeWorkspace(): string {
  return mkdtempSync(join(tmpdir(), 'symphony-codex-test-'));
}

function makeConfig(overrides: Partial<EffectiveConfig> = {}): EffectiveConfig {
  return {
    trackerKind: 'github',
    trackerProvider: {},
    requiredLabels: [],
    activeStates: ['Todo'],
    terminalStates: ['Done'],
    pollingIntervalMs: 30000,
    workspaceRoot: tmpdir(),
    hooks: {
      afterCreate: null,
      beforeRun: null,
      afterRun: null,
      beforeRemove: null,
      timeoutMs: 60000,
    },
    maxConcurrentAgents: 10,
    maxTurns: 20,
    maxRetryBackoffMs: 300000,
    maxConcurrentAgentsByState: new Map(),
    codexCommand: fakeCommand,
    codexApprovalPolicy: null,
    codexThreadSandbox: null,
    codexTurnSandboxPolicy: null,
    codexTurnTimeoutMs: 10000,
    codexReadTimeoutMs: 10000,
    codexStallTimeoutMs: 300000,
    serverPort: null,
    ...overrides,
  };
}

function makeIssue(): Issue {
  return {
    id: 'issue-1',
    identifier: 'DEMO-1',
    title: 'Demo issue',
    description: null,
    priority: null,
    state: 'Todo',
    branchName: null,
    url: null,
    assigneeId: null,
    labels: [],
    blockedBy: [],
    dispatchable: true,
    nativeRef: null,
    createdAt: null,
    updatedAt: null,
  };
}

function makeInput(
  workspacePath: string,
  events: AnyRecord[],
  overrides: Partial<RunAttemptInput> = {},
): RunAttemptInput {
  return {
    issue: makeIssue(),
    attempt: null,
    workspacePath,
    prompt: 'FIRST_PROMPT',
    continuationPrompt: 'CONTINUATION_PROMPT',
    config: makeConfig(),
    onEvent: (event: AgentRuntimeEvent) => {
      events.push(event as unknown as AnyRecord);
    },
    shouldContinue: async () => false,
    signal: new AbortController().signal,
    ...overrides,
  };
}

function eventNames(events: AnyRecord[]): string[] {
  return events.map((e) => String(e['event'] ?? e['type']));
}

function turnCompletedEvents(events: AnyRecord[]): AnyRecord[] {
  return events.filter((e) => e['event'] === 'turn_completed');
}

function isRecord(value: unknown): value is AnyRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

describe('CodexAgentRunner with fake-codex', () => {
  it('runs a single turn to success', async () => {
    const workspace = makeWorkspace();
    const events: AnyRecord[] = [];
    const runner = new CodexAgentRunner();

    const outcome = (await runner.runAttempt(makeInput(workspace, events))) as unknown as AnyRecord;

    expect(outcome['status']).toBe('succeeded');
    const demo = readFileSync(join(workspace, 'SYMPHONY_DEMO.md'), 'utf8');
    expect(demo).toContain('FIRST_PROMPT');
    expect(demo).not.toContain('CONTINUATION_PROMPT');
    expect(demo.trim().split('\n')).toHaveLength(1);

    expect(eventNames(events)).toContain('session_started');
    const started = events.find((e) => e['event'] === 'session_started');
    expect(started?.['threadId']).toBe('fake-thread-1');
    const pid = started?.['codexAppServerPid'] ?? started?.['pid'];
    expect(typeof pid).toBe('number');
    expect(pid as number).toBeGreaterThan(0);

    const usageEvents = events.filter((e) => isRecord(e['usage']));
    expect(usageEvents.length).toBeGreaterThan(0);
    expect(usageEvents[0]?.['usage']).toMatchObject({
      inputTokens: 100,
      outputTokens: 50,
      totalTokens: 150,
    });

    expect(eventNames(events)).toContain('unsupported_tool_call');

    const completed = turnCompletedEvents(events);
    expect(completed).toHaveLength(1);
    expect(completed[0]?.['sessionId']).toBe('fake-thread-1-fake-turn-1');
    expect(String(outcome['sessionId'])).toBe('fake-thread-1-fake-turn-1');
  });

  it('continues with the continuation prompt on the same thread', async () => {
    const workspace = makeWorkspace();
    const events: AnyRecord[] = [];
    let continueCalls = 0;
    const runner = new CodexAgentRunner();

    const outcome = (await runner.runAttempt(
      makeInput(workspace, events, {
        shouldContinue: async () => {
          continueCalls += 1;
          return continueCalls === 1;
        },
      }),
    )) as unknown as AnyRecord;

    expect(outcome['status']).toBe('succeeded');
    expect(continueCalls).toBe(2);

    const demo = readFileSync(join(workspace, 'SYMPHONY_DEMO.md'), 'utf8');
    const lines = demo.trim().split('\n');
    expect(lines).toEqual(['FIRST_PROMPT', 'CONTINUATION_PROMPT']);

    const completed = turnCompletedEvents(events);
    expect(completed.map((e) => e['sessionId'])).toEqual([
      'fake-thread-1-fake-turn-1',
      'fake-thread-1-fake-turn-2',
    ]);

    const usageEvents = events.filter((e) => isRecord(e['usage']));
    expect(usageEvents[usageEvents.length - 1]?.['usage']).toMatchObject({ totalTokens: 300 });
  });

  it('stops at maxTurns even when shouldContinue stays true', async () => {
    const workspace = makeWorkspace();
    const events: AnyRecord[] = [];
    const runner = new CodexAgentRunner();

    const outcome = (await runner.runAttempt(
      makeInput(workspace, events, {
        config: makeConfig({ maxTurns: 2 }),
        shouldContinue: async () => true,
      }),
    )) as unknown as AnyRecord;

    expect(outcome['status']).toBe('succeeded');
    const demo = readFileSync(join(workspace, 'SYMPHONY_DEMO.md'), 'utf8');
    expect(demo.trim().split('\n')).toHaveLength(2);
    expect(turnCompletedEvents(events)).toHaveLength(2);
  });

  it('returns failed (does not throw) when the command does not exist', async () => {
    const workspace = makeWorkspace();
    const events: AnyRecord[] = [];
    const runner = new CodexAgentRunner();

    const promise = runner.runAttempt(
      makeInput(workspace, events, {
        config: makeConfig({ codexCommand: 'symphony-nonexistent-codex-command-xyz-123' }),
      }),
    );
    await expect(promise).resolves.toBeDefined();
    const outcome = (await promise) as unknown as AnyRecord;

    expect(outcome['status']).toBe('failed');
    expect(typeof outcome['error']).toBe('string');
    expect((outcome['error'] as string).length).toBeGreaterThan(0);
    expect(existsSync(join(workspace, 'SYMPHONY_DEMO.md'))).toBe(false);
  });

  it('returns failed without spawning when the signal is already aborted', async () => {
    const workspace = makeWorkspace();
    const events: AnyRecord[] = [];
    const runner = new CodexAgentRunner();
    const controller = new AbortController();
    controller.abort();

    const outcome = (await runner.runAttempt(
      makeInput(workspace, events, { signal: controller.signal }),
    )) as unknown as AnyRecord;

    expect(outcome['status']).toBe('failed');
    expect(String(outcome['error'])).toContain('aborted');
    expect(existsSync(join(workspace, 'SYMPHONY_DEMO.md'))).toBe(false);
  });
});
