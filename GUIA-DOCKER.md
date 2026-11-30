# 🐳 Guía de Docker — comandos del día a día

Todos los comandos se ejecutan **dentro de esta carpeta** (donde está
`docker-compose.yml`), en una terminal.

> En Windows usa **PowerShell** o la terminal de **Docker Desktop**.
> En Linux/Mac, cualquier terminal.

---

## Encender / construir

```bash
# Construye (si hace falta) y arranca en segundo plano
docker compose up -d --build
```

- `-d` = en segundo plano (no ocupa la terminal).
- `--build` = reconstruye si cambió el código. La 1ª vez es obligatorio.

El sistema son **2 contenedores**:
- `wow-forever-ah-monitor` → el panel web + el captador (puerto 8080).
- `wow-forever-predictor` → la IA que calcula predicciones cada hora.

---

## Ver que está vivo

```bash
docker compose ps                 # estado de los contenedores
docker compose logs -f ah-monitor # logs del panel/captador (Ctrl+C para salir)
docker compose logs -f predictor  # logs de la IA
```

En los logs del panel verás líneas como `Snapshot OK: ...` cada hora: eso es que
**está captando datos**.

---

## Apagar

```bash
docker compose stop        # para los contenedores (NO borra nada)
docker compose down        # para y elimina los contenedores (los datos de ./data SIGUEN)
```

> ⚠️ `docker compose down -v` borraría volúmenes. **No uses `-v`** si no quieres perder nada.
> (Aun así, aquí los datos viven en la carpeta `./data`, no en un volumen con nombre, así que
> están a salvo mientras no borres esa carpeta.)

---

## Actualizar el código (si te pasan una versión nueva)

1. Reemplaza la carpeta `src/` (y/o `predictor/`) por la nueva.
2. Reconstruye:

```bash
docker compose up -d --build
```

Los datos de `./data` se conservan.

---

## ¿Dónde se guardan los datos? (importante)

En el `docker-compose.yml`, estas líneas "montan" carpetas de tu disco dentro del contenedor:

```yaml
volumes:
  - ./data:/app/data        # la base de datos SQLite (auctions.db)
  - ./reportes:/app/reportes # los informes generados
```

Significa que **todo lo que capta vive en la carpeta `data/`** de tu disco, no dentro del
contenedor. Por eso puedes borrar/recrear contenedores sin perder el histórico.

**Copia de seguridad:** copia el archivo `data/auctions.db` a lugar seguro de vez en cuando.

---

## Que siga captando datos 24/7

- Los contenedores tienen `restart: unless-stopped`: se reinician solos si se caen o si
  reinicias el equipo (mientras Docker arranque con el sistema).
- El equipo/servidor debe **permanecer encendido** para seguir captando. Si lo apagas,
  deja de tomar fotos del mercado hasta que lo vuelvas a encender (el histórico no se pierde).
- Para tenerlo siempre online sin depender de tu PC → móntalo en un servidor gratis
  (ver `GUIA-DESPLIEGUE-GRATIS.md`: Oracle Always Free + DuckDNS + Caddy).

---

## Comandos útiles de mantenimiento

```bash
# Forzar un snapshot manual ahora mismo (sin esperar a la hora en punto)
docker compose exec ah-monitor node dist/cli.js snapshot

# Regenerar el informe general
docker compose exec ah-monitor node dist/cli.js report

# Ver el uso de recursos
docker stats

# Liberar espacio de imágenes viejas (opcional)
docker image prune -f
```

---

## Ver el acierto de las predicciones (IA)

Cada hora, el predictor guarda **cada predicción** en la tabla `predictions_log` y,
cuando llega el precio real de esa hora, la **califica** (calcula el error). Así se
puede comparar con datos reales qué modelo acierta más.

**La forma más fácil (siempre funciona):** el resumen de acierto sale solo en los
logs del predictor cada hora. Busca las líneas `Precision`:

```bash
docker compose logs predictor | grep Precision
# -> Precision ml-gboost: n=1234 MAPE=7.8%
#    Precision tendencia-lineal: n=56 MAPE=15.2%
```

**Consulta a medida (más detalle).** La imagen **no trae `sqlite3`**, pero el
contenedor del predictor trae Python, que lee la misma base:

```bash
docker compose exec predictor python -c "import sqlite3;c=sqlite3.connect('/app/data/auctions.db');[print(r) for r in c.execute('SELECT model,COUNT(*),ROUND(AVG(pct_error),1) FROM predictions_log WHERE actual_median IS NOT NULL GROUP BY model')]"
```

- `n` (2ª columna) = cuántas predicciones ya tienen precio real para comparar.
- `MAPE` = error porcentual medio (cuanto **más bajo**, mejor acierta ese modelo).

> ⚠️ En **Windows (Docker Desktop)** la consulta a medida puede dar
> `unable to open database file` (choca con la conexión del contenedor que ya
> corre). Ahí usa el método de los **logs** de arriba. En el servidor Linux
> (Oracle) la consulta Python funciona sin problema.

Con ese MAPE ya se puede decidir **con evidencia** si tocar `max_depth`,
`learning_rate`, subir `lags`, o cambiar la "confianza" a una validación honesta
(ahora usa el score de entrenamiento, que es optimista).

---

## Solución de problemas

| Síntoma | Qué hacer |
|---|---|
| "Falta la variable de entorno obligatoria" | Crea el `.env` con las credenciales de Blizzard. |
| "port is already allocated" | Cambia `"8080:8080"` por `"9090:8080"` en `docker-compose.yml`. |
| El panel abre pero sin precios de materiales | Normal: los "commodities" (menas/tela/pescado) se publican por ventanas; se llenan en el próximo snapshot que caiga dentro de una ventana. |
| La IA no da predicciones al principio | Normal: necesita varias horas de histórico. Mejora sola. |
| Build falla por memoria | Usa una máquina con ≥1 GB de RAM (la VM gratis de Oracle sobra). |
