FROM node:22-bookworm-slim

# Dependencias de compilacion para better-sqlite3 (modulo nativo)
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ ca-certificates tzdata \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Instalar dependencias primero (mejor cache)
COPY package.json ./
RUN npm install --omit=dev=false

# Codigo y build
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Carpetas de datos (se montan como volumenes en runtime)
RUN mkdir -p /app/data /app/reportes

CMD ["node", "dist/index.js"]
