# Slack MCP Server
# Deterministic image build from repository source for release-tag parity.
#
# Usage:
#   docker build -t slack-mcp-server .
#   docker run -e SLACK_TOKEN=xoxc-... -e SLACK_COOKIE=xoxd-... slack-mcp-server --version

FROM --platform=$BUILDPLATFORM node:26-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

FROM node:26-alpine

# OCI Image Labels for registry discoverability
LABEL maintainer="jtalk22"
LABEL org.opencontainers.image.title="Slack MCP Server"
LABEL org.opencontainers.image.description="Catch up on Slack without reading it. Unreads, threads, search. Browser-session or hosted OAuth."
LABEL org.opencontainers.image.source="https://github.com/jtalk22/slack-mcp-server"
LABEL org.opencontainers.image.url="https://github.com/jtalk22/slack-mcp-server"
LABEL org.opencontainers.image.documentation="https://github.com/jtalk22/slack-mcp-server#readme"
LABEL org.opencontainers.image.vendor="jtalk22"
LABEL org.opencontainers.image.licenses="MIT"
LABEL org.opencontainers.image.authors="jtalk22"
LABEL io.modelcontextprotocol.server.name="io.github.jtalk22/slack-mcp-server"

WORKDIR /app

# Reuse pure-JS production dependencies installed once on the native build platform
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./

# Copy runtime sources
COPY src ./src
COPY lib ./lib
COPY skills ./skills
COPY scripts/setup-wizard.js scripts/token-cli.js scripts/apply-template.js scripts/measure-tool-schema.js ./scripts/
COPY templates/workflow-profiles ./templates/workflow-profiles
COPY public ./public
COPY docs ./docs
COPY server.json ./server.json
COPY README.md ./README.md
COPY LICENSE ./LICENSE

# Runtime env (credentials passed via docker run -e)
ENV NODE_ENV="production"

# MCP servers communicate via stdio
ENTRYPOINT ["node", "src/cli.js"]
