import { bigint, integer, pgTable, serial, text, timestamp } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { eq } from 'drizzle-orm';
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';

/**
 * Persistence for web sessions + run-event audit log (SPEC §13.7 extension).
 *
 * The scheduler itself is in-memory (SPEC §4.1.8); Postgres here only backs
 * login sessions and a best-effort audit trail of run events. When
 * DATABASE_URL is unset an in-memory store with the same interface is used
 * (e.g. local dev / tests), so sessions simply don't survive a restart.
 */

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  githubId: bigint('github_id', { mode: 'number' }).notNull().unique(),
  login: text('login').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  // sha256 hex of the opaque session token (the raw token is only ever a cookie).
  id: text('id').primaryKey(),
  userId: integer('user_id')
    .notNull()
    .references(() => users.id),
  expiresAt: timestamp('expires_at').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const runEvents = pgTable('run_events', {
  id: serial('id').primaryKey(),
  issueId: text('issue_id'),
  identifier: text('identifier'),
  event: text('event'),
  message: text('message'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const schema = { users, sessions, runEvents };

export type Db = NodePgDatabase<typeof schema>;

export function getDb(url: string): Db {
  const pool = new Pool({ connectionString: url });
  return drizzle(pool, { schema });
}

export interface SessionUser {
  id: number;
  githubId: number;
  login: string;
}

export interface SessionRecord {
  userId: number;
  expiresAt: Date;
}

export interface RunEventInput {
  issueId?: string | null;
  identifier?: string | null;
  event: string;
  message?: string | null;
}

export interface RunEventRecord extends RunEventInput {
  id: number;
  createdAt: Date;
}

/** Small storage interface shared by the Postgres and in-memory backends. */
export interface SessionStore {
  upsertUser(input: { githubId: string | number | bigint; login: string }): Promise<SessionUser>;
  createSession(input: { sessionId: string; userId: number; expiresAt: Date }): Promise<void>;
  getSession(sessionId: string): Promise<SessionRecord | null>;
  deleteSession(sessionId: string): Promise<void>;
  insertRunEvent(input: RunEventInput): Promise<void>;
}

export class PgSessionStore implements SessionStore {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  static fromUrl(url: string): PgSessionStore {
    return new PgSessionStore(getDb(url));
  }

  /** Create tables if absent (no migration runner in v1). Retries briefly for DB readiness. */
  async ensureSchema(): Promise<void> {
    const ddl = [
      sql`CREATE TABLE IF NOT EXISTS users (id SERIAL PRIMARY KEY, github_id BIGINT NOT NULL UNIQUE, login TEXT NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT NOW())`,
      sql`CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), expires_at TIMESTAMP NOT NULL, created_at TIMESTAMP NOT NULL DEFAULT NOW())`,
      sql`CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions(user_id)`,
      sql`CREATE TABLE IF NOT EXISTS run_events (id SERIAL PRIMARY KEY, issue_id TEXT, identifier TEXT, event TEXT, message TEXT, created_at TIMESTAMP NOT NULL DEFAULT NOW())`,
    ];
    let lastErr: unknown;
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        for (const stmt of ddl) {
          await this.db.execute(stmt);
        }
        return;
      } catch (err) {
        lastErr = err;
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  }

  async upsertUser(input: {
    githubId: string | number | bigint;
    login: string;
  }): Promise<SessionUser> {
    const githubId = Number(input.githubId);
    const [row] = await this.db
      .insert(users)
      .values({ githubId, login: input.login })
      .onConflictDoUpdate({
        target: users.githubId,
        set: { login: input.login },
      })
      .returning({ id: users.id, githubId: users.githubId, login: users.login });
    if (!row) {
      throw new Error('failed to upsert user');
    }
    return { id: row.id, githubId: Number(row.githubId), login: row.login };
  }

  async createSession(input: {
    sessionId: string;
    userId: number;
    expiresAt: Date;
  }): Promise<void> {
    await this.db.insert(sessions).values({
      id: input.sessionId,
      userId: input.userId,
      expiresAt: input.expiresAt,
    });
  }

  async getSession(sessionId: string): Promise<SessionRecord | null> {
    const [row] = await this.db
      .select({ userId: sessions.userId, expiresAt: sessions.expiresAt })
      .from(sessions)
      .where(eq(sessions.id, sessionId))
      .limit(1);
    if (!row) {
      return null;
    }
    const expiresAt = row.expiresAt instanceof Date ? row.expiresAt : new Date(row.expiresAt);
    if (expiresAt.getTime() <= Date.now()) {
      await this.deleteSession(sessionId);
      return null;
    }
    return { userId: row.userId, expiresAt };
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.db.delete(sessions).where(eq(sessions.id, sessionId));
  }

  async insertRunEvent(input: RunEventInput): Promise<void> {
    await this.db.insert(runEvents).values({
      issueId: input.issueId ?? null,
      identifier: input.identifier ?? null,
      event: input.event,
      message: input.message ?? null,
    });
  }
}

export class MemorySessionStore implements SessionStore {
  private readonly usersByGithubId = new Map<string, SessionUser>();
  private readonly sessionsById = new Map<string, SessionRecord>();
  private nextUserId = 1;
  private nextRunEventId = 1;

  /** Audit trail kept in memory (exposed for tests/inspection). */
  readonly runEvents: RunEventRecord[] = [];

  async upsertUser(input: {
    githubId: string | number | bigint;
    login: string;
  }): Promise<SessionUser> {
    const githubId = Number(input.githubId);
    const key = String(githubId);
    const existing = this.usersByGithubId.get(key);
    if (existing) {
      existing.login = input.login;
      return { ...existing };
    }
    const user: SessionUser = { id: this.nextUserId++, githubId, login: input.login };
    this.usersByGithubId.set(key, user);
    return { ...user };
  }

  async createSession(input: {
    sessionId: string;
    userId: number;
    expiresAt: Date;
  }): Promise<void> {
    this.sessionsById.set(input.sessionId, {
      userId: input.userId,
      expiresAt: new Date(input.expiresAt.getTime()),
    });
  }

  async getSession(sessionId: string): Promise<SessionRecord | null> {
    const record = this.sessionsById.get(sessionId);
    if (!record) {
      return null;
    }
    if (record.expiresAt.getTime() <= Date.now()) {
      this.sessionsById.delete(sessionId);
      return null;
    }
    return { userId: record.userId, expiresAt: new Date(record.expiresAt.getTime()) };
  }

  async deleteSession(sessionId: string): Promise<void> {
    this.sessionsById.delete(sessionId);
  }

  async insertRunEvent(input: RunEventInput): Promise<void> {
    this.runEvents.push({
      id: this.nextRunEventId++,
      issueId: input.issueId ?? null,
      identifier: input.identifier ?? null,
      event: input.event,
      message: input.message ?? null,
      createdAt: new Date(),
    });
  }
}

/**
 * Build the session store for a DATABASE_URL: Postgres when configured,
 * in-memory otherwise.
 */
export function createSessionStore(databaseUrl?: string | null): SessionStore {
  if (databaseUrl) {
    return PgSessionStore.fromUrl(databaseUrl);
  }
  return new MemorySessionStore();
}

/** Like createSessionStore, but ensures the Postgres schema exists first. */
export async function createSessionStoreAsync(
  databaseUrl?: string | null,
): Promise<SessionStore> {
  if (databaseUrl) {
    const store = PgSessionStore.fromUrl(databaseUrl);
    await store.ensureSchema();
    return store;
  }
  return new MemorySessionStore();
}
