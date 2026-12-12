import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkflowStore } from '../src/workflow-store.js';

describe('WorkflowStore', () => {
  let dir: string;
  let path: string;
  let parseCalls: number;
  let shouldThrow: boolean;

  const parseAndResolve = (content: string) => {
    parseCalls += 1;
    if (shouldThrow) {
      throw new Error('invalid workflow');
    }
    return { config: { content }, promptTemplate: content } as never;
  };

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'symphony-workflow-store-'));
    path = join(dir, 'WORKFLOW.md');
    parseCalls = 0;
    shouldThrow = false;
    await writeFile(path, 'version-one', 'utf8');
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function makeStore() {
    return new WorkflowStore(path, {}, { parseAndResolve, logger: { error: vi.fn() } });
  }

  it('loads initially and fails fast on a bad initial file', async () => {
    const store = makeStore();
    const snapshot = await store.loadInitial();
    expect(snapshot.config).toEqual({ content: 'version-one' });
    expect(store.current()).toBe(snapshot);

    shouldThrow = true;
    await expect(makeStore().loadInitial()).rejects.toThrow('invalid workflow');
  });

  it('reloads only when the file content changes', async () => {
    const store = makeStore();
    await store.loadInitial();
    expect(parseCalls).toBe(1);

    await expect(store.reloadIfChanged()).resolves.toBe(false);
    expect(parseCalls).toBe(1);

    await writeFile(path, 'version-two', 'utf8');
    await expect(store.reloadIfChanged()).resolves.toBe(true);
    expect(parseCalls).toBe(2);
    expect(store.current().config).toEqual({ content: 'version-two' });
  });

  it('keeps the last-good snapshot and records lastError on a bad reload', async () => {
    const store = makeStore();
    await store.loadInitial();

    await writeFile(path, 'broken', 'utf8');
    shouldThrow = true;
    await expect(store.reloadIfChanged()).resolves.toBe(false);
    expect(store.lastError?.message).toBe('invalid workflow');
    expect(store.current().config).toEqual({ content: 'version-one' });
  });
});
