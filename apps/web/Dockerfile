FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci
COPY apps/web/ ./
ARG VITE_API_URL=http://localhost:3002
ARG VITE_SFU_URL=http://localhost:3001
ARG VITE_RELAYSHIFT=false
ENV VITE_API_URL=$VITE_API_URL VITE_SFU_URL=$VITE_SFU_URL VITE_RELAYSHIFT=$VITE_RELAYSHIFT
RUN npm run build
FROM nginx:alpine
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
