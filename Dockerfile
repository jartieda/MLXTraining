FROM node:22-bookworm-slim AS build

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY . .

ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_ANON_KEY
ARG VITE_INVITATION_TTL_HOURS
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL \
    VITE_SUPABASE_ANON_KEY=$VITE_SUPABASE_ANON_KEY \
    VITE_INVITATION_TTL_HOURS=$VITE_INVITATION_TTL_HOURS

RUN npm run fetch:backbone && npm run build

FROM node:22-bookworm-slim AS api-dependencies

WORKDIR /app/api

COPY api/package.json api/package-lock.json ./
RUN npm ci --omit=dev
COPY api/src ./src

FROM node:22-bookworm-slim AS runtime

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends nginx \
    && rm -rf /var/lib/apt/lists/*

COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY docker/nginx-security-headers.conf /etc/nginx/snippets/nginx-security-headers.conf
COPY docker/entrypoint.sh /entrypoint.sh
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=api-dependencies /app/api /app/api

RUN chmod +x /entrypoint.sh

ENV NODE_ENV=production \
    PORT=8080 \
    API_PORT=3000
EXPOSE 8080

CMD ["/entrypoint.sh"]
