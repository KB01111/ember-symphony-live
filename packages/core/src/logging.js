/**
 * Create a JSON-lines logger. Each call emits one line:
 * `{ts, level, event, ...fields}`. Logging never throws, including when the
 * sink throws or fields are not JSON-serializable.
 */
export function createLogger(sink, baseFields = {}) {
    const emit = (level, event, fields) => {
        try {
            const record = {
                ts: new Date().toISOString(),
                level,
                event,
                ...baseFields,
                ...(fields ?? {}),
            };
            let line;
            try {
                line = JSON.stringify(record);
            }
            catch {
                line = JSON.stringify({
                    ts: record.ts,
                    level,
                    event,
                    ...baseFields,
                });
            }
            if (sink) {
                sink(line);
            }
            else {
                process.stdout.write(`${line}\n`);
            }
        }
        catch {
            // Logging must never crash the caller (SPEC §13.2).
        }
    };
    return {
        info(event, fields) {
            emit("info", event, fields);
        },
        warn(event, fields) {
            emit("warn", event, fields);
        },
        error(event, fields) {
            emit("error", event, fields);
        },
        child(fields) {
            return createLogger(sink, { ...baseFields, ...fields });
        },
    };
}
//# sourceMappingURL=logging.js.map