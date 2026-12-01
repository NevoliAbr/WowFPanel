import "dotenv/config";

function required(name: string): string {
  const v = process.env[name];
  if (!v || v.trim() === "" || v.includes("tu_client")) {
    throw new Error(
      `Falta la variable de entorno obligatoria: ${name}. Revisa tu archivo .env (ver .env.example).`
    );
  }
  return v.trim();
}

function optional(name: string, fallback: string): string {
  const v = process.env[name];
  return v && v.trim() !== "" ? v.trim() : fallback;
}

export type Faccion = "horde" | "alliance" | "neutral" | "all";

export const config = {
  clientId: required("BLIZZARD_CLIENT_ID"),
  clientSecret: required("BLIZZARD_CLIENT_SECRET"),
  region: optional("REGION", "us").toLowerCase(),
  ruleset: optional("RULESET", "PvP"),
  faccion: optional("FACCION", "horde").toLowerCase() as Faccion,
  locale: optional("LOCALE", "es_MX"),

  // Filtro de CASAS por realm. En Forever cada "casa" de una facción es un REALM
  // (servidor) independiente: las de Horda son 113,114,115,120,124 y comparten
  // facción pero NO listados (mercados distintos). Si juegas en un solo realm,
  // pon aquí las casas de TU realm (Horda + su Aguasnegras neutral) para que los
  // precios sean exactos a lo que ves en el juego. Vacío = todas las de la facción.
  // Ej: HOUSE_IDS=113,116  (realm grande R1: Horda 113 + neutral 116).
  houseIds: optional("HOUSE_IDS", "")
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n) && n > 0),

  // Perfil del personaje (para el reporte personal)
  clase: optional("CLASE", "Mago No-muerto"),
  nivel: Number(optional("NIVEL", "34")),
  minado: Number(optional("MINERIA", "80")),
  pesca: Number(optional("PESCA", "170")),
  ingenieria: Number(optional("INGENIERIA", "100")),

  dbPath: optional("DB_PATH", "./data/auctions.db"),
  reportsDir: optional("REPORTS_DIR", "./reportes"),

  // Modo público: pensado para ALOJAR el panel y que cualquiera lo consulte.
  // Con PUBLIC_MODE=true las vistas de mercado quedan abiertas (solo lectura) y
  // se bloquean las escrituras (crear/borrar perfiles, ventas, favoritos). El
  // dueño puede seguir editando si define ADMIN_TOKEN y lo manda en la cabecera
  // "x-admin-token" (o ?admin=<token> en la URL).
  publicMode: optional("PUBLIC_MODE", "false") === "true",
  adminToken: optional("ADMIN_TOKEN", ""),

  // --- Login con Google (OAuth 2.0) + sesiones multiusuario ---
  // Credenciales que creas en https://console.cloud.google.com
  //   (APIs y servicios → Credenciales → ID de cliente de OAuth → Aplicación web).
  // Si quedan vacías, el login se muestra "pendiente de configurar" y el panel
  // sigue funcionando en modo abierto (sin cuentas).
  googleClientId: optional("GOOGLE_CLIENT_ID", ""),
  googleClientSecret: optional("GOOGLE_CLIENT_SECRET", ""),
  // URL base PÚBLICA del panel. Es lo único que cambias al pasar de local a AWS:
  //   LOCAL →  http://localhost:8080
  //   AWS   →  https://tudominio.com
  // La URI de redirección que registras en Google es  <BASE_URL>/auth/google/callback
  baseUrl: optional("BASE_URL", `http://localhost:${process.env.PORT || 8080}`).replace(/\/+$/, ""),
  // Secreto para firmar las cookies (estado OAuth y, de respaldo, sesión).
  // Si se deja vacío se genera uno al arrancar (las sesiones caducan al reiniciar).
  sessionSecret: optional("SESSION_SECRET", ""),
  // Correo del DUEÑO (opcional): al entrar por primera vez con ese Google, hereda
  // los datos del modo de un solo usuario (favoritos/perfiles/ventas previos).
  ownerEmail: optional("OWNER_EMAIL", "").toLowerCase(),

  // Comisión de la Casa de Subastas al vender (Vanilla: 5%). El depósito se
  // reembolsa si el ítem se vende, así que para la ganancia neta basta el corte.
  ahCut: Number(optional("AH_CUT", "0.05")),

  // Alertas de chollos (opcional). Si ALERT_WEBHOOK_URL está vacío, no se envía nada.
  // Soporta webhooks de Discord (…/api/webhooks/…) o Telegram (https://api.telegram.org/bot<token>/sendMessage?chat_id=<id>).
  alertWebhookUrl: optional("ALERT_WEBHOOK_URL", ""),
  alertMinMarginG: Number(optional("ALERT_MIN_MARGIN_G", "5")),   // margen neto mínimo (oro) para avisar
  alertOnlyFavorites: optional("ALERT_ONLY_FAVORITES", "false") === "true",
  alertMaxPerRun: Number(optional("ALERT_MAX_PER_RUN", "8")),

  snapshotCron: optional("SNAPSHOT_CRON", "0 * * * *"),
  reportCron: optional("REPORT_CRON", "5 0 * * *"),
  // Copia de seguridad diaria de la BD (backup online de SQLite → ./data/backups).
  // Por defecto 03:30 (hora local del contenedor). BACKUP_KEEP = cuántas conservar.
  backupCron: optional("BACKUP_CRON", "30 3 * * *"),
  backupKeep: Number(optional("BACKUP_KEEP", "14")),
  snapshotOnStart: optional("SNAPSHOT_ON_START", "true") === "true",
  // Maximo de nombres de item a resolver por snapshot (evita bloquear mucho la 1a vez).
  itemLookupsPerSnapshot: Number(optional("ITEM_LOOKUPS_PER_SNAPSHOT", "1500")),
  tz: process.env.TZ,
};

// ¿Está configurado el login con Google? (si no, el panel va en modo abierto).
export function authEnabled(): boolean {
  return !!(config.googleClientId && config.googleClientSecret);
}
// URI de redirección que debe coincidir EXACTAMENTE con la registrada en Google.
export function googleRedirectUri(): string {
  return `${config.baseUrl}/auth/google/callback`;
}

export function apiBase(): string {
  return `https://${config.region}.api.blizzard.com`;
}
export function oauthTokenUrl(): string {
  return "https://oauth.battle.net/token";
}
export function staticNamespace(): string {
  return `static-forever-${config.region}`;
}
// Respaldo: la base estática de Forever (static-forever-*) devuelve 404 para
// buena parte del equipo/BoE que SÍ se vende en la casa. Esos son ítems Classic
// estándar, así que la API oficial de Classic (mismo host y token) sí los tiene,
// con nombre localizado. Configurable por si cambia la temporada de Classic.
export function classicNamespace(): string {
  const v = process.env.CLASSIC_NAMESPACE;
  return v && v.trim() !== "" ? v.trim() : `static-classic1x-${config.region}`;
}
export function dynamicNamespace(): string {
  return `dynamic-forever-${config.region}`;
}
