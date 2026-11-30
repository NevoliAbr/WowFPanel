# ⚔️ Monitor de Casa de Subastas — WoW: Forever

Monitor en **Docker** para la Casa de Subastas del servidor privado **World of Warcraft:
Forever** (Classic Vanilla 1.60.1). Cada hora toma una foto del mercado, la guarda en
**SQLite** y la sirve en un **panel web** (tema WoW, dinero oro/plata/cobre) que te dice
**qué vender, a cuánto, cuándo y dónde conseguirlo**, con predicciones de IA y detección
de chollos.

> **Hecho para uso personal.** Lee precios públicos vía la API oficial de Blizzard con tus
> propias credenciales. No incluye datos de cuentas ni modifica el juego.

---

## ✨ Qué hace

- ⏰ **Snapshot horario** del mercado (agregado por ítem) guardado en SQLite — el histórico
  mejora con los días (volatilidad, "mejor hora", tendencias).
- 🌐 **Panel web** en `http://localhost:8080` con pestañas:
  **⚔️ Resumen · 💎 Chollos · 💱 Arbitraje · 📜 Plan · 💹 Ventas · 🧾 Mis ventas · ⭐ Favoritos · 🔎 Buscador**.
- 🤖 **IA (servicio aparte en Python):** predicciones (COMPRAR/VENDER/ESPERAR) y anomalías
  (CHOLLO/PICO) con Gradient Boosting cuando hay histórico suficiente. **Se auto-ajusta:**
  guarda cada predicción en `predictions_log`, la califica contra el precio real y por cada
  ítem usa el modelo que mejor acierta (menor MAPE). El panel muestra el acierto; también se
  consulta por terminal (ver **[`GUIA-DOCKER.md`](GUIA-DOCKER.md)** → "Ver el acierto").
- 💱 **Arbitraje** entre la casa de tu facción y la neutral (Aguasnegras), con la comisión
  real descontada (5 % facción / 15 % neutral).
- 👤 **Perfiles de personaje** (clase + nivel + profesiones) que generan un plan de venta a
  medida cruzando tu perfil con el mercado en vivo.
- 💰 **Limitador de presupuesto** (o/p/c) y **márgenes netos** (descuentan la comisión 5 %).
- 🔔 **Alertas opcionales** de chollos a Discord/Telegram.
- 🔑 **Login con Google opcional** (multiusuario) para alojarlo y que cada quien tenga sus
  favoritos/perfiles/ventas.

### 🧠 Captura 1 vez por hora (y sin trabajo doble)

El escaneo real a la API ocurre **una sola vez por hora**. El botón **🔄 Actualizar** del
panel **solo vuelve a dibujar** desde la base (es instantáneo, no re-escanea). Además el
snapshot es **idempotente por hora**: si la hora en curso ya está capturada, se omite aunque
el contenedor se reinicie. Para forzar un escaneo manual: `node dist/cli.js snapshot`.

---

## 🧩 Arquitectura

```
┌─────────────────────────┐     ┌──────────────────────────┐
│  ah-monitor (Node/TS)   │     │  predictor (Python)       │
│  · cron: snapshot /hora │     │  · IA cada hora (:10)     │
│  · panel web :8080      │     │  · pandas/numpy/sklearn   │
│  · SQLite (better-sqlite3)    │  · escribe predictions    │
└───────────┬─────────────┘     └───────────┬──────────────┘
            └──────────► ./data/auctions.db ◄┘   (volumen compartido)
```

Dos servicios en `docker-compose.yml`. La base SQLite vive en el volumen `./data` (si la
borras, pierdes el histórico).

---

## 🚀 Puesta en marcha (local, con Docker)

**Requisitos:** Docker + Docker Compose, y una app en <https://develop.battle.net>
(Client ID + Secret, gratis).

```bash
# 1) Copia la plantilla de configuración y rellénala con tus credenciales
cp .env.example .env      # en Windows PowerShell: copy .env.example .env

# 2) Levanta los dos servicios
docker compose up -d --build

# 3) Abre el panel
#    http://localhost:8080
```

Comandos del día a día en **[`GUIA-DOCKER.md`](GUIA-DOCKER.md)** (logs, apagar, actualizar).

---

## ⚙️ Configuración (`.env`)

| Variable | Qué es |
|---|---|
| `BLIZZARD_CLIENT_ID` / `BLIZZARD_CLIENT_SECRET` | **Obligatorias.** Credenciales de tu app de Battle.net. |
| `REGION` | Región de la API (`us`, `eu`…). Por defecto `us`. |
| `RULESET` | `PvP`, `Normal`, `Roleplay`… o su ID. |
| `FACCION` | `horde`, `alliance`, `neutral` o `all`. |
| `LOCALE` | Idioma de los nombres (`es_MX`). |
| `HOUSE_IDS` | **Recomendado.** En Forever cada casa es un *realm* independiente; fija las de **tu** servidor (ej. `113,116` = tu Horda + su neutral) para que los precios cuadren. Vacío = todas las de la facción. |
| `CLASE` / `NIVEL` / `MINERIA` / `PESCA` / `INGENIERIA` | Perfil inicial para el plan personal. |
| `AH_CUT` | Comisión de la Casa (Vanilla: `0.05`). |
| `PUBLIC_MODE` / `ADMIN_TOKEN` | Para alojarlo en **solo lectura** sin cuentas. |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `BASE_URL` / `OWNER_EMAIL` | **Opcionales.** Activan el login con Google (multiusuario). Vacías = modo abierto. |
| `ALERT_WEBHOOK_URL` / `ALERT_MIN_MARGIN_G` / … | **Opcionales.** Alertas de chollos a Discord/Telegram. |

Todas están documentadas en **[`.env.example`](.env.example)**.

> ⚠️ **Nunca subas tu `.env` a GitHub.** Ya está en `.gitignore`. Contiene tus credenciales.

---

## ☁️ Desplegar GRATIS (sin gastar nada)

Esta app necesita estar **siempre encendida** con un **disco persistente** (por la SQLite) y
un **segundo servicio**. Por eso **no sirven** Vercel/Netlify (serverless, sin proceso fijo ni
disco) ni los planes gratis que "se duermen" y borran los datos (Render free, Railway free).

Las dos vías **de $0 reales** que mantienen el histórico:

### ✅ Opción A — Tu PC + Cloudflare Tunnel *(la más fácil)*
Si ya lo corres en tu PC, publicarlo es **un comando**:

```bash
cloudflared tunnel --url http://localhost:8080
```

Te da una URL `https://algo.trycloudflare.com` al instante: **gratis, con HTTPS, sin cuenta,
sin tarjeta, sin abrir puertos**. Único "pero": si apagas el PC, la URL se cae.

### ✅ Opción B — Oracle Cloud "Always Free" *(24/7 sin tu PC)*
Una VM gratis **para siempre** (ARM) donde corres el mismo `docker compose`. Pide tarjeta para
verificar (no cobra) y es más setup; la capacidad ARM a veces no está disponible.

Pasos de ambas en **[`GUIA-DESPLIEGUE-GRATIS.md`](GUIA-DESPLIEGUE-GRATIS.md)**.

---

## 🛠️ Comandos útiles (dentro del contenedor)

```bash
docker compose exec ah-monitor node dist/cli.js snapshot              # fuerza un escaneo ahora
docker compose exec ah-monitor node dist/cli.js report [YYYY-MM-DD]   # genera el reporte
docker compose exec ah-monitor node dist/cli.js personal mago         # plan de un perfil
docker compose exec ah-monitor node dist/cli.js importar              # precios de timesaver.gg
docker compose exec ah-monitor node dist/cli.js renombrar             # re-resuelve nombres faltantes
docker compose exec predictor  python predict.py once                 # recalcula la IA
```

---

## 📁 Estructura del repo

```
├─ src/                  Código del monitor (TypeScript, ESM)
│  ├─ server.ts          Panel web + rutas /view/*
│  ├─ snapshot.ts        Captura del mercado (idempotente por hora)
│  ├─ db.ts              SQLite: esquema y consultas
│  ├─ report/personal/ventas/buscar/chollos/arbitraje/favoritos.ts   Vistas
│  ├─ profiles/professions*/catalog.ts   Perfiles data-driven
│  ├─ auth.ts / login.ts Login con Google (opcional)
│  └─ alerts.ts          Alertas de chollos
├─ predictor/            Servicio Python de IA (Dockerfile + predict.py)
├─ docker-compose.yml    Los 2 servicios
├─ Dockerfile            Imagen del monitor
├─ .env.example          Plantilla de configuración
├─ GUIA-DOCKER.md        Comandos de Docker
└─ GUIA-DESPLIEGUE-GRATIS.md   Cómo colgarlo sin pagar
```

---

## 🔒 Notas de seguridad

- El `.env` (credenciales de Blizzard) **no** se sube (está en `.gitignore` y `.dockerignore`).
- El servicio `predictor` (Python) **no se expone**: solo el puerto 8080 del panel.
- Al alojarlo, usa `PUBLIC_MODE=true` (solo lectura) o el login con Google para que los
  visitantes no toquen tus datos.

---

*Proyecto personal, sin afiliación con Blizzard ni con el servidor Forever.*
