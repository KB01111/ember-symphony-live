export declare const BUILTIN_SECRET_ENV_NAMES: readonly string[];
export interface HookEnvExtra {
    identifier?: string;
    id?: string;
    issueIdentifier?: string;
    issueId?: string;
}
/**
 * Return a copy of `base` with tracker secret environment variables removed:
 * the adapter-declared `secretNames` plus the known built-in names.
 */
export declare function scrubAgentEnv(base?: Record<string, string | undefined>, secretNames?: string[]): Record<string, string>;
/**
 * Environment for trusted workspace hooks: a copy of `base`, plus the issue
 * identity variables when `extra` is given. Hooks are host-side trusted
 * configuration (SPEC §15.4), so this does not scrub secrets.
 */
export declare function hookEnv(base?: Record<string, string | undefined>, extra?: HookEnvExtra): Record<string, string>;
