FROM node:24-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production
COPY package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
COPY --from=build /app/data/pilot_pack ./data/pilot_pack
COPY --from=build /app/evals ./evals
COPY --from=build /app/docs ./docs
EXPOSE 3000
CMD ["node", "dist/server/index.js"]
