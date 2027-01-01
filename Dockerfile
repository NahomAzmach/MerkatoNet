# Two images from one file: `web` (the app) and `geo` (map checks, images, spoken prompts).
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build && npm prune --omit=dev

FROM python:3.12-slim AS geo
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng ffmpeg fonts-dejavu-core && rm -rf /var/lib/apt/lists/*
WORKDIR /geo
COPY geo/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY geo/app ./app
USER nobody
EXPOSE 8077
CMD ["python", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8077"]

FROM node:22-slim AS web
ENV NODE_ENV=production DATA_DIR=/data
WORKDIR /app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/migrations ./migrations
RUN mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 5000
CMD ["node", "dist/index.js"]
