import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { WorkflowError } from "./errors.js";

export interface WorkspaceHooksConfig {
  afterCreate: string | null;
  beforeRun: string | null;
  afterRun: string | null;
  beforeRemove: string | null;
  timeoutMs: number;
}

export interface EffectiveConfig {
  trackerKind: string;
  trackerProvider: Record<string, unknown>;
  requiredLabels: string[];
  activeStates: string[];
  terminalStates: string[];
  pollingIntervalMs: number;
  workspaceRoot: string;
  hooks: WorkspaceHooksConfig;
  maxConcurrentAgents: number;
  maxTurns: number;
  maxRetryBackoffMs: number;
  maxConcurrentAgentsByState: Map<string, number>;
  codexCommand: string;
  codexApprovalPolicy: unknown;
  codexThreadSandbox: unknown;
  codexTurnSandboxPolicy: unknown;
  codexTurnTimeoutMs: number;
  codexReadTimeoutMs: number;
  codexStallTimeoutMs: number;
  serverPort: number | null;
}

export interface ResolveConfigOptions {
  workflowDir: string;
  env: Record<string, string | undefined>;
}

const VAR_PATTERN = /\$([A-Za-z_][A-Za-z0-9_]*)/g;

export function expandEnvVars(
  value: string,
  env: Record<string, string | undefined>,
): string {
  return value.replace(VAR_PATTERN, (_match, name: string) => env[name] ?? "");
}

function expandTilde(value: string): string {
  if (value === "~") return homedir();
  if (value.startsWith("~/") || value.startsWith("~\\")) {
    return path.join(homedir(), value.slice(2));
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function expandDeep(
  value: unknown,
  env: Record<string, string | undefined>,
): unknown {
  if (typeof value === "string") return expandEnvVars(value, env);
  if (Array.isArray(value)) return value.map((v) => expandDeep(v, env));
  if (isRecord(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = expandDeep(v, env);
    }
    return out;
  }
  return value;
}

/** Parse a finite integer from a number or numeric string; undefined otherwise. */
function toInteger(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value : undefined;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (trimmed === "") return undefined;
    const n = Number(trimmed);
    return Number.isInteger(n) ? n : undefined;
  }
  return undefined;
}

function positiveIntOrDefault(value: unknown, fallback: number): number {
  const n = toInteger(value);
  return n !== undefined && n > 0 ? n : fallback;
}

/** Strict positive-int for fields whose invalid values fail validation (SPEC §5.3.4/§5.3.5). */
function positiveIntStrict(value: unknown, field: string): number {
  const n = toInteger(value);
  if (n === undefined || n <= 0) {
    throw new WorkflowError(
      "invalid_config",
      `${field} must be a positive integer`,
    );
  }
  return n;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function stringArrayOrEmpty(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (v): v is string => typeof v === "string",
  );
}

function integerOrDefault(value: unknown, fallback: number): number {
  const n = toInteger(value);
  return n !== undefined ? n : fallback;
}

function resolveWorkspaceRoot(
  raw: unknown,
  workflowDir: string,
  env: Record<string, string | undefined>,
): string {
  const fallback = path.join(tmpdir(), "symphony_workspaces");
  if (typeof raw !== "string" || raw.trim() === "") {
    return fallback;
  }
  const expanded = expandTilde(expandEnvVars(raw, env));
  if (expanded.trim() === "") return fallback;
  return path.resolve(workflowDir, expanded);
}

function resolveMaxConcurrentByState(
  value: unknown,
): Map<string, number> {
  const out = new Map<string, number>();
  if (!isRecord(value)) return out;
  for (const [key, entry] of Object.entries(value)) {
    const normalized = key.trim().toLowerCase();
    if (normalized === "") continue;
    const n = toInteger(entry);
    if (n === undefined || n <= 0) continue;
    out.set(normalized, n);
  }
  return out;
}

export function resolveConfig(
  workflow: { config: Record<string, unknown> },
  options: ResolveConfigOptions,
): EffectiveConfig {
  const raw = workflow.config ?? {};
  const { workflowDir, env } = options;

  const tracker = asRecord(raw.tracker);
  const polling = asRecord(raw.polling);
  const workspace = asRecord(raw.workspace);
  const hooks = asRecord(raw.hooks);
  const agent = asRecord(raw.agent);
  const codex = asRecord(raw.codex);
  const server = asRecord(raw.server);

  // Strict validation: invalid hooks.timeout_ms / agent.max_turns fail config.
  const hooksTimeoutMs =
    hooks.timeout_ms === undefined
      ? 60000
      : positiveIntStrict(hooks.timeout_ms, "hooks.timeout_ms");
  const maxTurns =
    agent.max_turns === undefined
      ? 20
      : positiveIntStrict(agent.max_turns, "agent.max_turns");

  const trackerProviderRaw = isRecord(tracker.provider)
    ? tracker.provider
    : {};
  const trackerProvider = expandDeep(
    trackerProviderRaw,
    env,
  ) as Record<string, unknown>;

  const codexCommandRaw =
    typeof codex.command === "string" && codex.command.length > 0
      ? codex.command
      : "codex app-server";
  const codexCommand = expandEnvVars(codexCommandRaw, env);

  const serverPortRaw = toInteger(server.port);
  const serverPort =
    serverPortRaw !== undefined && serverPortRaw >= 0 ? serverPortRaw : null;

  return {
    trackerKind:
      typeof tracker.kind === "string" ? tracker.kind.trim() : "",
    trackerProvider,
    requiredLabels: stringArrayOrEmpty(tracker.required_labels),
    activeStates: stringArrayOrEmpty(tracker.active_states),
    terminalStates: stringArrayOrEmpty(tracker.terminal_states),
    pollingIntervalMs: positiveIntOrDefault(polling.interval_ms, 30000),
    workspaceRoot: resolveWorkspaceRoot(workspace.root, workflowDir, env),
    hooks: {
      afterCreate: stringOrNull(hooks.after_create),
      beforeRun: stringOrNull(hooks.before_run),
      afterRun: stringOrNull(hooks.after_run),
      beforeRemove: stringOrNull(hooks.before_remove),
      timeoutMs: hooksTimeoutMs,
    },
    maxConcurrentAgents: positiveIntOrDefault(
      agent.max_concurrent_agents,
      10,
    ),
    maxTurns,
    maxRetryBackoffMs: positiveIntOrDefault(
      agent.max_retry_backoff_ms,
      300000,
    ),
    maxConcurrentAgentsByState: resolveMaxConcurrentByState(
      agent.max_concurrent_agents_by_state,
    ),
    codexCommand,
    codexApprovalPolicy: codex.approval_policy ?? null,
    codexThreadSandbox: codex.thread_sandbox ?? null,
    codexTurnSandboxPolicy: codex.turn_sandbox_policy ?? null,
    codexTurnTimeoutMs: integerOrDefault(codex.turn_timeout_ms, 3600000),
    codexReadTimeoutMs: integerOrDefault(codex.read_timeout_ms, 5000),
    // <= 0 is meaningful here: stall detection disabled (SPEC §5.3.6).
    codexStallTimeoutMs: integerOrDefault(codex.stall_timeout_ms, 300000),
    serverPort,
  };
}

/**
 * Dispatch preflight validation (SPEC §6.3). Returns human-readable problems;
 * an empty array means dispatch may proceed.
 */
export function validateForDispatch(
  config: EffectiveConfig,
  supportedKinds: string[],
): string[] {
  const problems: string[] = [];
  if (config.trackerKind.trim() === "") {
    problems.push("tracker.kind is required");
  } else if (!supportedKinds.includes(config.trackerKind)) {
    problems.push(`tracker.kind '${config.trackerKind}' is not supported`);
  }
  if (config.codexCommand.trim() === "") {
    problems.push("codex.command is required and must be non-empty");
  }
  if (config.activeStates.length === 0) {
    problems.push("tracker.active_states must be non-empty");
  }
  return problems;
}
