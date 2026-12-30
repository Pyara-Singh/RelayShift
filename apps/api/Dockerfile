FROM node:22-bookworm-slim
WORKDIR /app/apps/api
COPY apps/api/package.json apps/api/package-lock.json ./
RUN npm ci --omit=dev
COPY apps/api/ ./
COPY packages/contracts/ /app/packages/contracts/
USER node
EXPOSE 3002
CMD ["node", "src/server.js"]
