export type LogFields = Record<string, unknown>;
export interface Logger {
    info(event: string, fields?: LogFields): void;
    warn(event: string, fields?: LogFields): void;
    error(event: string, fields?: LogFields): void;
    child(fields: LogFields): Logger;
}
/**
 * Create a JSON-lines logger. Each call emits one line:
 * `{ts, level, event, ...fields}`. Logging never throws, including when the
 * sink throws or fields are not JSON-serializable.
 */
export declare function createLogger(sink?: (line: string) => void, baseFields?: LogFields): Logger;
