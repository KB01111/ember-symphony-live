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
export declare function expandEnvVars(value: string, env: Record<string, string | undefined>): string;
export declare function resolveConfig(workflow: {
    config: Record<string, unknown>;
}, options: ResolveConfigOptions): EffectiveConfig;
/**
 * Dispatch preflight validation (SPEC §6.3). Returns human-readable problems;
 * an empty array means dispatch may proceed.
 */
export declare function validateForDispatch(config: EffectiveConfig, supportedKinds: string[]): string[];
