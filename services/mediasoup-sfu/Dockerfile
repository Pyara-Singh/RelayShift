FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*

WORKDIR /app/services/mediasoup-sfu

COPY services/mediasoup-sfu/package.json services/mediasoup-sfu/package-lock.json ./
RUN npm ci --omit=dev

COPY services/mediasoup-sfu/ ./
COPY packages/contracts/ /app/packages/contracts/

USER node
EXPOSE 3001
CMD ["npm", "start"]
