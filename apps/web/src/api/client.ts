import type { RefreshResponse, SymphonyState } from "./types";

/**
 * Error thrown for non-2xx API responses. `status` drives the App-level
 * auth gates (401 -> login screen, 403 -> access denied); `message` is the
 * human-readable text from the daemon's error envelope when present.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string | null;

  constructor(status: number, message: string, code: string | null = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

interface ErrorEnvelope {
  error?: { code?: string; message?: string };
}

async function readError(res: Response): Promise<ApiError> {
  let message = `Request failed (${res.status})`;
  let code: string | null = null;
  try {
    const body = (await res.json()) as ErrorEnvelope;
    if (body?.error?.message) message = body.error.message;
    if (body?.error?.code) code = body.error.code;
  } catch {
    // Non-JSON error body — keep the generic message.
  }
  return new ApiError(res.status, message, code);
}

function toState(body: unknown): SymphonyState {
  const raw = (body ?? {}) as Partial<SymphonyState>;
  return {
    ...raw,
    running: Array.isArray(raw.running) ? raw.running : [],
    retrying: Array.isArray(raw.retrying) ? raw.retrying : [],
  };
}

/** GET /api/v1/state — throws ApiError (401/403 included) on non-2xx. */
export async function fetchState(
  signal?: AbortSignal,
): Promise<SymphonyState> {
  const res = await fetch("/api/v1/state", {
    credentials: "include",
    headers: { Accept: "application/json" },
    signal,
  });
  if (!res.ok) throw await readError(res);
  return toState(await res.json());
}

/** POST /api/v1/refresh — queue an immediate poll + reconciliation cycle. */
export async function refreshState(): Promise<RefreshResponse> {
  const res = await fetch("/api/v1/refresh", {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({}),
  });
  if (!res.ok) throw await readError(res);
  return (await res.json()) as RefreshResponse;
}

/** POST /auth/logout — caller reloads the page afterwards. */
export async function logout(): Promise<void> {
  const res = await fetch("/auth/logout", {
    method: "POST",
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (!res.ok) throw await readError(res);
}
