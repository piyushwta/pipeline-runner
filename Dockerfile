FROM node:22-alpine AS base
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/
COPY web/package.json web/

# Everything, for building the web app and running the tests.
FROM base AS dev
RUN npm ci
COPY . .
RUN npm run build

# The API and the worker run from this one image with different commands.
# Node 22 runs the TypeScript sources directly, so the server has no build step.
FROM base AS runtime
ENV NODE_ENV=production
RUN npm ci --omit=dev -w server
COPY server/src server/src
COPY demo-shop demo-shop
COPY --from=dev /app/web/dist web/dist
USER node
EXPOSE 3000
CMD ["node", "server/src/api.ts"]
