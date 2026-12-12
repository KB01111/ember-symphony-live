import { createServer, type Server } from 'node:http';
import { Deferred, Effect } from 'effect';
import { NodeRuntime } from '@effect/platform-node';
import { createLogger, WorkspaceManager, type AgentRuntimeEvent, type Logger } from '@symphony/core';
import { Orchestrator } from '@symphony/orchestrator';
import { GitHubTrackerAdapter } from '@symphony/tracker-github';
import { CodexAgentRunner } from '@symphony/agent-codex';
import { parseAllowlist } from './auth.js';
import { createSessionStoreAsync, type SessionStore } from './db.js';
import { createHttpApp, type LoggerLike } from './server.js';
import { WorkflowStore } from './workflow-store.js';

/**
 * Host wiring (SPEC §17.7, §13.7): WORKFLOW.md -> tracker + workspace +
 * agent runner -> orchestrator; the node:http handler from server.ts is
 * served on 0.0.0.0:$PORT inside an Effect scope (see README for why the
 * HTTP layer is node:http wrapped in Effect rather than @effect/platform
 * HttpServer). SIGTERM/SIGINT close the scope: the HTTP server is closed
 * and the orchestrator is stopped, then the process exits 0.
 */

const logger: Logger = createLogger((line) => {
  process.stdout.write(`${line}\n`);
});

/** Console-style logger for server.ts (its LoggerLike takes raw args). */
const httpLogger: LoggerLike = {
  debug: (...args: unknown[]) => console.debug(...args),
  info: (...args: unknown[]) => console.info(...args),
  warn: (...args: unknown[]) => console.warn(...args),
  error: (...args: unknown[]) => console.error(...args),
};

/** Logger shape expected by @symphony/agent-codex (`(...args: unknown[])` methods). */
const codexLogger = {
  info: (...args: unknown[]) => logger.info(String(args[0] ?? 'codex info')),
  warn: (...args: unknown[]) => logger.warn(String(args[0] ?? 'codex warning')),
  error: (...args: unknown[]) => logger.error(String(args[0] ?? 'codex error')),
  debug: (...args: unknown[]) => logger.info(String(args[0] ?? 'codex debug')),
};

// GitHubTrackerAdapter's logger takes `(...args: unknown[])`.
const trackerLogger = {
  warn: (...args: unknown[]) => logger.warn(String(args[0] ?? 'github tracker warning')),
  info: (...args: unknown[]) => logger.info(String(args[0] ?? 'github tracker info')),
};

function parsePort(value: string | undefined): number | undefined {
  if (!value) {
    return undefined;
  }
  const port = Number(value);
  return Number.isInteger(port) && port >= 0 && port <= 65_535 ? port : undefined;
}

function parseBooleanEnv(value: string | undefined, fallbackWhenUnset: () => boolean): boolean {
  if (value === undefined || value === '') {
    return fallbackWhenUnset();
  }
  return value === '1' || value.toLowerCase() === 'true';
}

function listen(server: Server, port: number, host: string): Effect.Effect<void, Error> {
  return Effect.async<void, Error>((resume) => {
    const onError = (err: Error) => resume(Effect.fail(err));
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      resume(Effect.succeed(undefined));
    });
  });
}

function closeServer(server: Server): Effect.Effect<void, never> {
  return Effect.promise(
    () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
        server.closeAllConnections();
      }),
  );
}

const exitImmediately = (message: string): Effect.Effect<never, never> =>
  Effect.sync(() => {
    console.error(message);
    process.exit(1);
  }).pipe(Effect.andThen(Effect.never));

const program = Effect.scoped(
  Effect.gen(function* () {
    const workflowPath = process.argv[2] ?? process.env.WORKFLOW_PATH ?? './WORKFLOW.md';
    const store = new WorkflowStore(workflowPath, process.env, {
      logger: {
        error: (...args: unknown[]) => logger.error('workflow_reload_failed', { error: String(args[0] ?? '') }),
        warn: (...args: unknown[]) => logger.warn('workflow_reload_warning', { error: String(args[0] ?? '') }),
        info: (...args: unknown[]) => logger.info('workflow_reload_info', { error: String(args[0] ?? '') }),
      },
    });

    // Startup validation (§6.3): a workflow that fails to load is fatal.
    const initialSnapshot = yield* Effect.tryPromise({
      try: () => store.loadInitial(),
      catch: (err) => err,
    }).pipe(
      Effect.catchAll((err) =>
        exitImmediately(
          `[symphony] failed to load workflow file ${workflowPath}: ${
            err instanceof Error ? err.message : String(err)
          }`,
        ),
      ),
    );
    const cfg = initialSnapshot.config;

    const sessionStore: SessionStore = yield* Effect.tryPromise({
      try: () => createSessionStoreAsync(process.env.DATABASE_URL),
      catch: (err) => err,
    }).pipe(
      Effect.catchAll((err) =>
        exitImmediately(
          `[symphony] failed to initialise session store: ${
            err instanceof Error ? err.message : String(err)
          }`,
        ),
      ),
    );
    if (!process.env.DATABASE_URL) {
      logger.warn('database_url_unset_in_memory_session_store');
    }

    // Best-effort audit trail: never let persistence break orchestration.
    const persistRunEvent = (issueId: string | null, identifier: string | null, event: AgentRuntimeEvent): void => {
      void sessionStore
        .insertRunEvent({
          issueId,
          identifier,
          event: event.event,
          message: event.message ?? null,
        })
        .catch((err) => {
          logger.warn('run_event_persist_failed', { error: err instanceof Error ? err.message : String(err) });
        });
    };

    if (cfg.trackerKind !== 'github') {
      yield* exitImmediately(
        `[symphony] unsupported_tracker_kind: ${cfg.trackerKind || '(missing)'} (supported: github)`,
      );
    }

    const tracker = new GitHubTrackerAdapter({
      provider: cfg.trackerProvider,
      env: process.env,
      logger: trackerLogger,
    });

    const workspaces = new WorkspaceManager(cfg.workspaceRoot, cfg.hooks, logger);

    const agentRunner = new CodexAgentRunner({
      // Per-attempt config comes from the orchestrator (which reads it from
      // configProvider below); this provider is the runner's fallback and
      // always sees the latest reloaded snapshot.
      configProvider: () => store.current(),
      workspaceManager: workspaces,
      env: process.env,
      logger: codexLogger,
      secretEnvNames: tracker.secretEnvironmentNames,
      onEvent: (event) => persistRunEvent(null, null, event),
    });

    const orchestrator = new Orchestrator({
      tracker,
      workspaces,
      agentRunner,
      configProvider: () => store.current(),
      logger,
      onEvent: (issue, event) => persistRunEvent(issue.id, issue.identifier, event),
    });

    yield* Effect.acquireRelease(
      Effect.forkDaemon(
        Effect.tryPromise({
          try: () => orchestrator.start(),
          catch: (err) => err,
        }).pipe(
          Effect.catchAll((err) =>
            Effect.sync(() => {
              logger.error('orchestrator_start_failed', {
                error: err instanceof Error ? err.message : String(err),
              });
            }),
          ),
        ),
      ),
      () =>
        Effect.tryPromise({
          try: () => orchestrator.stop(),
          catch: (err) => err,
        }).pipe(
          Effect.catchAll((err) =>
            Effect.sync(() => {
              logger.error('orchestrator_stop_failed', {
                error: err instanceof Error ? err.message : String(err),
              });
            }),
          ),
        ),
    );

    // Dynamic reload (§6.2): poll the workflow file every second.
    const reloadTimer = setInterval(() => {
      void store.reloadIfChanged().catch((err) => {
        logger.error('workflow_reload_failed', { error: err instanceof Error ? err.message : String(err) });
      });
    }, 1000);
    reloadTimer.unref?.();
    yield* Effect.addFinalizer(() => Effect.sync(() => clearInterval(reloadTimer)));

    const { allowedLogins, allowedUserIds } = parseAllowlist(
      process.env.ALLOWED_GITHUB_LOGINS ?? process.env.ALLOWED_LOGINS,
      process.env.ALLOWED_GITHUB_USER_IDS ?? process.env.ALLOWED_USER_IDS,
    );

    const handler = createHttpApp({
      orchestrator,
      store: sessionStore,
      logger: httpLogger,
      config: {
        clientId: process.env.GITHUB_CLIENT_ID ?? '',
        clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
        allowedLogins,
        allowedUserIds,
        sessionSecret: process.env.SESSION_SECRET ?? '',
        secureCookies: parseBooleanEnv(process.env.SECURE_COOKIES, () => process.env.NODE_ENV === 'production'),
        webDistDir: process.env.WEB_DIST_DIR ?? null,
        publicBaseUrl: process.env.PUBLIC_BASE_URL ?? null,
      },
    });

    const port = parsePort(process.env.PORT) ?? cfg.serverPort ?? 8080;
    const httpServer = yield* Effect.acquireRelease(
      Effect.sync(() => createServer(handler)),
      (server) => closeServer(server),
    );
    yield* listen(httpServer, port, '0.0.0.0');
    logger.info('server_listening', { host: '0.0.0.0', port, workflowPath });

    // Graceful shutdown: resolving the deferred closes the scope, which
    // closes the HTTP server and stops the orchestrator.
    const shutdown = yield* Deferred.make<void>();
    const onSignal = (): void => {
      void Effect.runFork(Deferred.succeed(shutdown, undefined));
    };
    process.once('SIGTERM', onSignal);
    process.once('SIGINT', onSignal);
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        process.removeListener('SIGTERM', onSignal);
        process.removeListener('SIGINT', onSignal);
      }),
    );
    yield* Deferred.await(shutdown);
    logger.info('shutdown_signal_received');
  }),
);

NodeRuntime.runMain(program);
