import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { parseWorkflow, resolveConfig } from '@symphony/core';
import type { WorkflowSnapshot } from '@symphony/orchestrator';

export type { WorkflowSnapshot };

export interface WorkflowLogger {
  error: (...args: unknown[]) => void;
  warn?: (...args: unknown[]) => void;
  info?: (...args: unknown[]) => void;
}

/**
 * Pluggable "read WORKFLOW.md text -> WorkflowSnapshot" step. Production
 * uses parse+resolve from @symphony/core; tests inject a fake so this
 * store can be exercised without the sibling package.
 */
export type ParseAndResolve = (
  content: string,
  env: Record<string, string | undefined>,
  workflowPath: string,
) => WorkflowSnapshot | Promise<WorkflowSnapshot>;

export interface WorkflowStoreDeps {
  parseAndResolve?: ParseAndResolve;
  logger?: WorkflowLogger;
}

/** Default parse+resolve: @symphony/core `parseWorkflow` (SPEC §5.2) then
 * `resolveConfig` (SPEC §6.1) with the workflow file's directory. */
function parseAndResolveWithCore(
  content: string,
  env: Record<string, string | undefined>,
  workflowPath: string,
): WorkflowSnapshot {
  const definition = parseWorkflow(content);
  const config = resolveConfig(definition, { workflowDir: dirname(workflowPath), env });
  return { config, promptTemplate: definition.promptTemplate };
}

/**
 * Holds the last-known-good WorkflowSnapshot and reloads it from disk when
 * the file changes (SPEC §6.2). The initial load fails fast (startup
 * validation, §6.3); later reload failures keep the previous snapshot,
 * record `lastError`, and log instead of crashing.
 */
export class WorkflowStore {
  readonly path: string;
  lastError: Error | null = null;

  private readonly env: Record<string, string | undefined>;
  private readonly logger: WorkflowLogger;
  private readonly parseAndResolve: ParseAndResolve;

  private snapshot: WorkflowSnapshot | null = null;
  private lastSeenHash: string | null = null;

  constructor(
    path: string,
    env: Record<string, string | undefined> = process.env,
    deps: WorkflowStoreDeps = {},
  ) {
    this.path = path;
    this.env = env;
    this.logger = deps.logger ?? console;
    this.parseAndResolve = deps.parseAndResolve ?? parseAndResolveWithCore;
  }

  /** Initial load. Throws on any read/parse/resolve error (fail-fast). */
  async loadInitial(): Promise<WorkflowSnapshot> {
    const content = await readFile(this.path, 'utf8');
    const hash = hashContent(content);
    const snapshot = await this.parseAndResolve(content, this.env, this.path);
    this.snapshot = snapshot;
    this.lastSeenHash = hash;
    this.lastError = null;
    return snapshot;
  }

  current(): WorkflowSnapshot {
    if (this.snapshot === null) {
      throw new Error(`workflow not loaded yet (call loadInitial first): ${this.path}`);
    }
    return this.snapshot;
  }

  /**
   * Re-read the workflow file; if its hash changed, parse+resolve and swap
   * in the new snapshot. Returns true when a new snapshot was applied.
   * On any error the last-good snapshot is kept and `lastError` is set.
   */
  async reloadIfChanged(): Promise<boolean> {
    let content: string;
    try {
      content = await readFile(this.path, 'utf8');
    } catch (err) {
      this.lastError = toError(err);
      this.logger.error(`[workflow] failed to reload ${this.path}: ${this.lastError.message}`);
      return false;
    }

    const hash = hashContent(content);
    if (hash === this.lastSeenHash) {
      return false;
    }
    // Remember the seen hash even if parsing fails, so a broken revision is
    // logged once instead of being re-parsed (and re-logged) every tick.
    this.lastSeenHash = hash;

    try {
      const snapshot = await this.parseAndResolve(content, this.env, this.path);
      this.snapshot = snapshot;
      this.lastError = null;
      return true;
    } catch (err) {
      this.lastError = toError(err);
      this.logger.error(`[workflow] invalid WORKFLOW.md at ${this.path}, keeping last good config: ${this.lastError.message}`);
      return false;
    }
  }
}

function hashContent(content: string): string {
  return createHash('sha256').update(content, 'utf8').digest('hex');
}

function toError(err: unknown): Error {
  return err instanceof Error ? err : new Error(String(err));
}
