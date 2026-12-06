FROM node:24-alpine
RUN apk add --no-cache openssl
# Build from the repository root: docker build -f backend/Dockerfile .
WORKDIR /app/backend
COPY backend/package*.json ./
# Prisma CLI is needed for generate below and explicit deployment migrations.
RUN npm ci
COPY backend/ ./
COPY shared/ /app/shared/
RUN mkdir -p uploads/pods
RUN npx prisma generate
EXPOSE 5000
CMD ["node", "server.js"]
