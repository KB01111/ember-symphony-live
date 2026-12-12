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
export function createLogger(
  sink?: (line: string) => void,
  baseFields: LogFields = {},
): Logger {
  const emit = (level: string, event: string, fields?: LogFields): void => {
    try {
      const record: LogFields = {
        ts: new Date().toISOString(),
        level,
        event,
        ...baseFields,
        ...(fields ?? {}),
      };
      let line: string;
      try {
        line = JSON.stringify(record);
      } catch {
        line = JSON.stringify({
          ts: record.ts,
          level,
          event,
          ...baseFields,
        });
      }
      if (sink) {
        sink(line);
      } else {
        process.stdout.write(`${line}\n`);
      }
    } catch {
      // Logging must never crash the caller (SPEC §13.2).
    }
  };

  return {
    info(event: string, fields?: LogFields): void {
      emit("info", event, fields);
    },
    warn(event: string, fields?: LogFields): void {
      emit("warn", event, fields);
    },
    error(event: string, fields?: LogFields): void {
      emit("error", event, fields);
    },
    child(fields: LogFields): Logger {
      return createLogger(sink, { ...baseFields, ...fields });
    },
  };
}
