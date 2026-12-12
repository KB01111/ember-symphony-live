---
# Local demo workflow.
#
# REQUIRED ENV: FAKE_CODEX_COMMAND must be set before starting the server,
# e.g.  FAKE_CODEX_COMMAND="node /app/tools/fake-codex.mjs"
# (Windows PowerShell: $env:FAKE_CODEX_COMMAND = "node tools/fake-codex.mjs").
# YAML "$VAR" expansion yields an empty string when unset, which the agent
# config validation then rejects — that is intentional, so a misconfigured
# demo fails loudly instead of silently launching nothing.
tracker:
  kind: github
  provider:
    token: "$SYMPHONY_GITHUB_TOKEN"
    repositories: []
  required_labels: [symphony]
  active_states: [open]
  terminal_states: [closed]
polling:
  interval_ms: 30000
workspace:
  # Relative paths resolve relative to the directory containing this file.
  root: ./workspaces-demo
agent:
  max_concurrent_agents: 2
  max_turns: 20
  max_retry_backoff_ms: 300000
codex:
  command: "$FAKE_CODEX_COMMAND"
  approval_policy: "never"
  thread_sandbox: "workspace-write"
  turn_timeout_ms: 3600000
  read_timeout_ms: 5000
  stall_timeout_ms: 300000
server:
  port: 8080
---

You are working on GitHub issue {{ issue.identifier }}: {{ issue.title }}
(demo run — a fake Codex command is standing in for a real agent).

{% if issue.description %}
Issue description:

{{ issue.description }}
{% endif %}

{% if attempt %}
This is retry attempt {{ attempt }}.
{% endif %}

Demo instructions: inspect the workspace, make a trivial/no-op change if
useful, and write a `SYMPHONY_RESULT.md` summary. No push, no network calls.
