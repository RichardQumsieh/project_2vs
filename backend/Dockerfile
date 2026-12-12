FROM node:22-alpine

WORKDIR /app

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
