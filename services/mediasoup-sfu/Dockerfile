FROM node:22-bookworm-slim

# mediasoup compiles its worker when the runner has no matching prebuilt binary.
RUN apt-get update \
    && apt-get install -y --no-install-recommends build-essential python3-venv \
    && python3 -m venv /opt/mediasoup-build \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app/services/mediasoup-sfu

COPY services/mediasoup-sfu/package.json services/mediasoup-sfu/package-lock.json ./
RUN PYTHON=/opt/mediasoup-build/bin/python npm ci --omit=dev

COPY services/mediasoup-sfu/ ./
COPY packages/contracts/ /app/packages/contracts/

USER node
EXPOSE 3001
CMD ["npm", "start"]
