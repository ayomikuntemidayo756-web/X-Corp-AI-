FROM node:22.18.0-slim AS builder

WORKDIR /app

COPY package.json ./
RUN npm install --include=dev --legacy-peer-deps --no-audit --no-fund

COPY . .
RUN npm run build
RUN npx esbuild server.ts --bundle --platform=node --format=esm --packages=external --outfile=dist-server.mjs

FROM node:22.18.0-slim AS runner

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg imagemagick fonts-dejavu-core && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --legacy-peer-deps --no-audit --no-fund

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/dist-server.mjs ./dist-server.mjs
COPY --from=builder /app/firebase-applet-config.json ./firebase-applet-config.json

ENV NODE_ENV=production
ENV DATA_DIR=/data

EXPOSE 3000

CMD ["node", "dist-server.mjs"]
