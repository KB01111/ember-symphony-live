#!/usr/bin/env node
// Fake Codex app-server for tests/demos.
//
// Speaks the subset of the Codex app-server JSON-RPC 2.0 protocol (one JSON
// message per line over stdio) that @symphony/agent-codex uses:
//   initialize        -> {}
//   thread/start      -> { thread: { id: 'fake-thread-1' } }
//   turn/start        -> { turn: { id: 'fake-turn-N' } } followed by
//                        turn/started, thread/tokenUsage/updated and
//                        turn/completed notifications.
// It appends the text of every turn/start input to SYMPHONY_DEMO.md in its
// cwd (one line per turn) so tests can observe prompts/continuations.
// On the first turn it also issues a dynamic tool call
// (item/tool/call server request) and waits (briefly) for the client's
// response before completing the turn, exercising the unsupported-tool path.

import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const THREAD_ID = 'fake-thread-1';
const DEMO_FILE = join(process.cwd(), 'SYMPHONY_DEMO.md');

let turnCounter = 0;
let serverRequestCounter = 1000;
const pendingServerRequests = new Map();

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`);
}

function respond(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function respondError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function notify(method, params) {
  send({ jsonrpc: '2.0', method, params });
}

function sendServerRequest(method, params) {
  const id = ++serverRequestCounter;
  send({ jsonrpc: '2.0', id, method, params });
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      pendingServerRequests.delete(id);
      resolve(undefined);
    }, 5000);
    timer.unref?.();
    pendingServerRequests.set(id, (message) => {
      clearTimeout(timer);
      resolve(message);
    });
  });
}

function usageBreakdown(totalTokens, inputTokens, outputTokens) {
  return {
    inputTokens,
    cachedInputTokens: 0,
    outputTokens,
    reasoningOutputTokens: 0,
    totalTokens,
  };
}

async function handleTurnStart(id, params) {
  turnCounter += 1;
  const turnId = `fake-turn-${turnCounter}`;
  const text = Array.isArray(params?.input)
    ? params.input
        .map((item) => (typeof item?.text === 'string' ? item.text : ''))
        .join('')
    : '';

  respond(id, {
    turn: { id: turnId, threadId: THREAD_ID, status: 'inProgress', items: [], error: null },
  });
  notify('turn/started', {
    threadId: THREAD_ID,
    turn: { id: turnId, threadId: THREAD_ID, status: 'inProgress', items: [], error: null },
  });

  if (turnCounter === 1) {
    // Exercise the client's unsupported dynamic tool call handling.
    await sendServerRequest('item/tool/call', {
      threadId: THREAD_ID,
      turnId,
      callId: 'fake-call-1',
      namespace: null,
      tool: 'fakeUnsupportedTool',
      arguments: {},
    });
  }

  try {
    appendFileSync(DEMO_FILE, `${text}\n`, 'utf8');
  } catch (error) {
    process.stderr.write(`fake-codex: failed to write demo file: ${String(error)}\n`);
  }

  const n = turnCounter;
  notify('thread/tokenUsage/updated', {
    threadId: THREAD_ID,
    turnId,
    tokenUsage: {
      total: usageBreakdown(150 * n, 100 * n, 50 * n),
      last: usageBreakdown(150, 100, 50),
      modelContextWindow: null,
    },
  });
  notify('turn/completed', {
    threadId: THREAD_ID,
    turn: { id: turnId, threadId: THREAD_ID, status: 'completed', items: [], error: null },
  });
}

async function handleMessage(message) {
  // Response to a server-initiated request we sent (e.g. item/tool/call).
  if (message && typeof message === 'object' && !('method' in message) && 'id' in message) {
    const settle = pendingServerRequests.get(message.id);
    if (settle) {
      pendingServerRequests.delete(message.id);
      settle(message);
    }
    return;
  }

  if (!message || typeof message !== 'object' || typeof message.method !== 'string') {
    return;
  }

  const { id, method, params } = message;
  const hasId = id !== undefined && id !== null;

  switch (method) {
    case 'initialized':
      // Client notification after successful initialize; nothing to do.
      return;
    case 'initialize':
      if (hasId) respond(id, {});
      return;
    case 'thread/start':
      if (hasId) respond(id, { thread: { id: THREAD_ID } });
      return;
    case 'turn/start':
      if (hasId) await handleTurnStart(id, params ?? {});
      return;
    default:
      if (hasId) respondError(id, -32601, `fake-codex: unknown method ${method}`);
      return;
  }
}

let queue = Promise.resolve();
const rl = createInterface({ input: process.stdin, terminal: false });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let message;
  try {
    message = JSON.parse(trimmed);
  } catch {
    return;
  }
  // Responses to our server-initiated requests (e.g. item/tool/call) must be
  // settled immediately: turn handling awaits them, so queueing them behind
  // the in-flight turn would deadlock.
  if (message && typeof message === 'object' && !('method' in message) && 'id' in message) {
    void handleMessage(message);
    return;
  }
  queue = queue.then(async () => {
    try {
      await handleMessage(message);
    } catch (error) {
      process.stderr.write(`fake-codex: handler error: ${String(error)}\n`);
    }
  });
});
rl.on('close', () => {
  process.exit(0);
});
