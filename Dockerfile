# syntax=docker/dockerfile:1

# Stage 1: install + build the whole monorepo.
FROM node:24-bookworm-slim AS build
RUN corepack enable
WORKDIR /app
# .dockerignore excludes node_modules/.git/dist/SPEC-upstream.md, so a plain
# COPY . . is safe (and picks up pnpm-lock.yaml when present).
COPY . .
RUN pnpm install --no-frozen-lockfile && pnpm build

# Stage 2: runtime.
FROM node:24-bookworm-slim
RUN apt-get update \
  && apt-get install -y git bash ca-certificates \
  && npm i -g @openai/codex@0.172.0 \
  && rm -rf /var/lib/apt/lists/*
RUN groupadd --system symphony \
  && useradd --system --uid 10001 --gid symphony --home-dir /app symphony
WORKDIR /app
COPY --from=build /app /app
ENV NODE_ENV=production \
    PORT=8080 \
    WORKFLOW_PATH=/app/workflow/WORKFLOW.md \
    WEB_DIST_DIR=/app/apps/web/dist \
    CODEX_HOME=/data/codex \
    SYMPHONY_WORKSPACE_ROOT=/data/workspaces
RUN mkdir -p /data/workspaces /data/codex /app/workflow \
  && chown -R symphony:symphony /data /app/apps /app/tools
USER symphony
EXPOSE 8080
HEALTHCHECK CMD node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/server/dist/main.js"]
