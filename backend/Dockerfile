FROM node:22-alpine

WORKDIR /app
# ffmpeg decodes and encodes takes for Create from your voice (music-autotune.ts).
RUN apk add --no-cache ffmpeg

COPY package*.json ./
RUN npm ci

# Update notice defaults (GET /app/latest).
COPY app-release.json ./app-release.json
COPY prisma ./prisma
COPY prisma.config.ts ./
RUN npx prisma generate

COPY tsconfig.json ./
COPY src ./src

EXPOSE 3001

CMD ["sh", "-c", "npx prisma db push && npx tsx watch src/index.ts"]
