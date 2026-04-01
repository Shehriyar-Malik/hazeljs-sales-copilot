# ---- Build stage ----
FROM node:24-alpine AS builder

WORKDIR /app
RUN apk add --no-cache openssl

COPY package*.json ./
RUN npm ci

COPY . .

# Generate Prisma client before TypeScript build
RUN npx prisma generate
RUN npm run build

# Remove dev dependencies for a lean runtime image
RUN npm prune --omit=dev

# ---- Runtime stage ----
FROM node:24-alpine

WORKDIR /app
RUN apk add --no-cache openssl

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/package*.json ./
COPY --from=builder /app/prisma ./prisma

RUN mkdir -p logs

EXPOSE 3000

CMD ["npm", "start"]
