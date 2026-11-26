# --- Compilación ---
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# --- Imagen final (sólo lo necesario para ejecutar) ---
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080 DATA_DIR=/data
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
EXPOSE 8080
# Se ejecuta como root porque el volumen de Fly.io (/data) se monta con ese dueño
CMD ["node", "--disable-warning=ExperimentalWarning", "dist/server/index.js"]
