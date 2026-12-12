export const BUILTIN_SECRET_ENV_NAMES = [
    "SYMPHONY_GITHUB_TOKEN",
    "GITHUB_TOKEN",
    "GH_TOKEN",
    "GITHUB_CLIENT_SECRET",
    "SESSION_SECRET",
    "DATABASE_URL",
];
/**
 * Return a copy of `base` with tracker secret environment variables removed:
 * the adapter-declared `secretNames` plus the known built-in names.
 */
export function scrubAgentEnv(base = process.env, secretNames = []) {
    const denied = new Set();
    for (const name of [...BUILTIN_SECRET_ENV_NAMES, ...secretNames]) {
        if (typeof name === "string" && name.length > 0) {
            denied.add(name.toLowerCase());
        }
    }
    const out = {};
    for (const [key, value] of Object.entries(base)) {
        if (value === undefined)
            continue;
        if (denied.has(key.toLowerCase()))
            continue;
        out[key] = value;
    }
    return out;
}
/**
 * Environment for trusted workspace hooks: a copy of `base`, plus the issue
 * identity variables when `extra` is given. Hooks are host-side trusted
 * configuration (SPEC §15.4), so this does not scrub secrets.
 */
export function hookEnv(base = process.env, extra) {
    const out = {};
    for (const [key, value] of Object.entries(base)) {
        if (value !== undefined)
            out[key] = value;
    }
    if (extra) {
        const identifier = extra.identifier ?? extra.issueIdentifier;
        const id = extra.id ?? extra.issueId;
        if (identifier !== undefined) {
            out.SYMPHONY_ISSUE_IDENTIFIER = identifier;
        }
        if (id !== undefined) {
            out.SYMPHONY_ISSUE_ID = id;
        }
    }
    return out;
}
//# sourceMappingURL=env.js.map