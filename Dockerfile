# Development image for the MIBC website.
# compose.yaml mounts the project folder at /app, so this image only holds
# Node and the start-up script. Guide: docs/docker.md
FROM node:24-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*

ENV NEXT_TELEMETRY_DISABLED=1 \
    WRANGLER_SEND_METRICS=false

COPY docker/entrypoint.sh /usr/local/bin/mibc-entrypoint

# Strip Windows line endings in case the script was checked out with them.
RUN sed -i 's/\r$//' /usr/local/bin/mibc-entrypoint \
  && chmod +x /usr/local/bin/mibc-entrypoint \
  && mkdir -p /app/node_modules /app/.next \
  && chown -R node:node /app

USER node
WORKDIR /app
EXPOSE 3000 8787

ENTRYPOINT ["mibc-entrypoint"]
CMD ["npm", "run", "dev"]
