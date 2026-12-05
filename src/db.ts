import Database from "better-sqlite3";
import { config } from "./config.js";
import { cleanSaleName } from "./sanitize.js";
import { log } from "./logger.js";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

mkdirSync(dirname(config.dbPath), { recursive: true });

export const db = new Database(config.dbPath);
// DELETE (rollback journal), no WAL: sin -shm compartido, un 2º proceso (predictor)
// abre la BD sobre el bind-mount de Docker Desktop en Windows sin SQLITE_CANTOPEN,
// y desaparece el riesgo de corrupcion de WAL sobre FUSE. Carga 1 escritor/hora: sobra.
db.pragma("journal_mode = DELETE");
// 15s: cubre snapshots horarios largos y la escritura del predictor (Python) sin
// que una vista del panel reviente con "database is locked" por un choque breve.
db.pragma("busy_timeout = 15000");

db.exec(`
CREATE TABLE IF NOT EXISTS snapshots (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  snapshot_time   TEXT NOT NULL,          -- ISO 8601 UTC del momento de captura
  snapshot_hour   TEXT NOT NULL,          -- YYYY-MM-DDTHH (para agrupar por hora)
  faccion         TEXT NOT NULL,          -- horde | alliance | neutral
  item_id         INTEGER NOT NULL,
  listings        INTEGER NOT NULL,       -- nº de subastas del item en el snapshot
  quantity_total  INTEGER NOT NULL,       -- suma de cantidades listadas
  min_unit        INTEGER,                -- buyout por unidad MAS BARATO (cobre)
  median_unit     INTEGER,                -- mediana del buyout por unidad (cobre)
  min_bid_unit    INTEGER,                -- puja por unidad mas baja (cobre)
  cheapest_qty    INTEGER                 -- cantidad del listado mas barato (para flips)
);
CREATE INDEX IF NOT EXISTS idx_snap_item ON snapshots(item_id);
CREATE INDEX IF NOT EXISTS idx_snap_day  ON snapshots(substr(snapshot_hour,1,10));
CREATE UNIQUE INDEX IF NOT EXISTS idx_snap_uniq
  ON snapshots(snapshot_hour, faccion, item_id);
-- Cubre "último snapshot de un ítem en mi facción" (marketFor en crafting/arbitraje/etc.):
-- seek por item_id+faccion y recorre snapshot_hour ya ordenado, sin B-TREE temporal.
-- Sin esto el planificador elige idx_snap_day (un día entero ~350k filas) y la vista de
-- Crafteo tarda minutos / cuelga el event loop. Ver crafting.ts marketFor().
CREATE INDEX IF NOT EXISTS idx_snap_item_fac_hour
  ON snapshots(item_id, faccion, snapshot_hour);

CREATE TABLE IF NOT EXISTS items (
  item_id      INTEGER PRIMARY KEY,
  name         TEXT,
  locale       TEXT,
  quality      TEXT,
  item_class   TEXT,
  vendor_sell  INTEGER,
  updated_at   TEXT
);

CREATE TABLE IF NOT EXISTS snapshot_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at    TEXT NOT NULL,
  finished_at   TEXT,
  status        TEXT NOT NULL,
  houses        TEXT,
  item_rows     INTEGER DEFAULT 0,
  raw_auctions  INTEGER DEFAULT 0,
  message       TEXT
);

CREATE TABLE IF NOT EXISTS report_runs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  generated_at  TEXT NOT NULL,
  report_date   TEXT NOT NULL,
  md_path       TEXT,
  csv_path      TEXT
);

-- Precios externos importados (ej. timesaver.gg) para combinar con los nuestros.
CREATE TABLE IF NOT EXISTS external_prices (
  item_id     INTEGER NOT NULL,
  region      TEXT NOT NULL,
  source      TEXT NOT NULL,
  name        TEXT,
  median      INTEGER,        -- mediana general (cobre)
  alliance    INTEGER,        -- mediana alianza (cobre)
  horde       INTEGER,        -- mediana horda (cobre)
  change_7d   REAL,
  change_30d  REAL,
  scanned_at  TEXT,
  updated_at  TEXT,
  PRIMARY KEY (item_id, region, source)
);

-- Mis ventas reales (el usuario las registra desde su captura del juego).
-- Guardamos ademas el "consejo" que dabamos en ese momento para poder juzgar.
CREATE TABLE IF NOT EXISTS my_sales (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  sold_at           TEXT NOT NULL,      -- YYYY-MM-DD
  item_id           INTEGER,            -- null si no se pudo identificar
  item_name         TEXT NOT NULL,
  faccion           TEXT NOT NULL,
  quantity          INTEGER NOT NULL,
  total_copper      INTEGER NOT NULL,   -- oro recibido total
  unit_copper       INTEGER NOT NULL,   -- total/cantidad
  advised_median    INTEGER,            -- nuestra mediana al registrar (o externa)
  advised_suggested INTEGER,            -- precio sugerido al registrar
  advised_action    TEXT,               -- accion IA al registrar
  advised_anomaly   TEXT,               -- anomalia IA al registrar
  created_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mysales_day ON my_sales(sold_at);

-- Perfiles de personaje definidos por el usuario (reemplaza los perfiles
-- hardcodeados). 'professions' es JSON: [{ "key": "mining", "skill": 80 }, ...].
CREATE TABLE IF NOT EXISTS profiles (
  id           TEXT PRIMARY KEY,        -- slug estable (ej "mago") o uuid
  nombre       TEXT NOT NULL,           -- nombre para mostrar
  clase        TEXT NOT NULL,           -- clave de clase (ej "mage", "druid")
  raza         TEXT,                    -- opcional (solo informativo)
  faccion      TEXT,                    -- horde|alliance (null => usa config global)
  nivel        INTEGER NOT NULL,        -- nivel de clase
  professions  TEXT NOT NULL,           -- JSON [{key, skill}]
  is_default   INTEGER DEFAULT 0,       -- 1 = perfil semilla de ejemplo
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- Base de conocimiento IMPORTADA (recetas de profesión de un dataset de Classic).
-- Complementa la semilla curada (professions-data.ts). reagents = JSON [{id,qty}].
CREATE TABLE IF NOT EXISTS kb_items (
  item_id   INTEGER NOT NULL,
  prof      TEXT NOT NULL,          -- clave de profesión (ej "alchemy")
  tipo      TEXT NOT NULL,          -- 'craft' | 'gather'
  req_skill INTEGER NOT NULL,
  reagents  TEXT,                   -- JSON [{id,qty}]
  categoria TEXT,                   -- subclase del ítem (ej "Potion")
  name_en   TEXT,                   -- nombre inglés del dataset (fallback)
  source    TEXT NOT NULL DEFAULT 'import',
  PRIMARY KEY (item_id, prof)
);
CREATE INDEX IF NOT EXISTS idx_kb_prof ON kb_items(prof);

-- Favoritos (watchlist) del usuario.
CREATE TABLE IF NOT EXISTS favorites (
  item_id    INTEGER PRIMARY KEY,
  name       TEXT,
  created_at TEXT NOT NULL
);

-- Dedup de alertas enviadas (para no repetir el mismo aviso).
CREATE TABLE IF NOT EXISTS alerts_sent (
  item_id  INTEGER NOT NULL,
  bucket   TEXT NOT NULL,      -- firma del aviso (ej "2026-11-22|45000")
  sent_at  TEXT NOT NULL,
  PRIMARY KEY (item_id, bucket)
);

-- Usuarios (login con Google). 'id' = 'sub' de Google (identificador estable).
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,       -- Google sub
  email       TEXT,
  name        TEXT,
  picture     TEXT,
  created_at  TEXT NOT NULL,
  last_login  TEXT
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);

-- Sesiones activas (cookie wowsid -> usuario). Se limpian al caducar.
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,       -- id aleatorio de 32 bytes (hex)
  user_id     TEXT NOT NULL,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

-- La escribe el servicio Python (predictor); aqui solo la aseguramos para leer.
CREATE TABLE IF NOT EXISTS predictions (
  item_id       INTEGER PRIMARY KEY,
  generated_at  TEXT,
  faccion       TEXT,
  n_points      INTEGER,
  last_median   INTEGER,
  pred_median   INTEGER,
  trend_pct_day REAL,
  volatility    REAL,
  best_hour     TEXT,
  action        TEXT,
  confidence    REAL,
  model         TEXT,
  anomaly       TEXT,
  anomaly_score REAL,
  supply        TEXT,          -- SOBREOFERTA | LIQUIDO | '' (senal de oferta/liquidez)
  sell_through  REAL,          -- rotacion: fraccion del stock que sale por ventana
  stock_delta   INTEGER,       -- cambio NETO de stock la ultima hora (+ = crecio)
  stale_hours   INTEGER        -- horas seguidas en que el stock no bajo (no se vende)
);
`);

// Migracion para BDs creadas antes de las columnas de anomalia / oferta.
for (const col of [
  "anomaly TEXT", "anomaly_score REAL",
  "supply TEXT", "sell_through REAL", "stock_delta INTEGER", "stale_hours INTEGER",
]) {
  try {
    db.exec(`ALTER TABLE predictions ADD COLUMN ${col}`);
  } catch {
    /* ya existe */
  }
}

// ---------------------------------------------------------------------------
// Migración a MULTIUSUARIO: añade user_id a favoritos, perfiles y ventas.
// Los datos previos (modo de un solo usuario) se marcan como LEGACY_USER y el
// dueño los "reclama" al entrar con su Google (ver claimLegacyData).
// ---------------------------------------------------------------------------
export const LEGACY_USER = "__legacy__"; // datos del modo de un solo usuario
export const SEED_USER = null;           // perfiles de ejemplo: visibles para todos

function hasColumn(table: string, col: string): boolean {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return cols.some((c) => c.name === col);
}

// favorites: PK pasa de (item_id) a (user_id, item_id) -> hay que recrear la tabla.
if (!hasColumn("favorites", "user_id")) {
  db.exec(`
    ALTER TABLE favorites RENAME TO favorites_old;
    CREATE TABLE favorites (
      user_id    TEXT NOT NULL,
      item_id    INTEGER NOT NULL,
      name       TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, item_id)
    );
    INSERT INTO favorites (user_id, item_id, name, created_at)
      SELECT '${LEGACY_USER}', item_id, name, created_at FROM favorites_old;
    DROP TABLE favorites_old;
  `);
  log.info("Migración: favorites -> multiusuario (datos previos como LEGACY).");
}

// my_sales: basta añadir la columna.
if (!hasColumn("my_sales", "user_id")) {
  db.exec(`ALTER TABLE my_sales ADD COLUMN user_id TEXT`);
  db.prepare(`UPDATE my_sales SET user_id=? WHERE user_id IS NULL`).run(LEGACY_USER);
  log.info("Migración: my_sales -> multiusuario.");
}

// profiles: los de ejemplo (is_default=1) quedan GLOBALES (user_id NULL);
// los creados por el usuario pasan a LEGACY para que el dueño los reclame.
if (!hasColumn("profiles", "user_id")) {
  db.exec(`ALTER TABLE profiles ADD COLUMN user_id TEXT`);
  db.prepare(`UPDATE profiles SET user_id=? WHERE is_default=0`).run(LEGACY_USER);
  log.info("Migración: profiles -> multiusuario (ejemplos globales).");
}

log.info(`SQLite listo en ${config.dbPath}`);

// ---------------------------------------------------------------------------
// Usuarios y sesiones (login con Google)
// ---------------------------------------------------------------------------
export interface User {
  id: string; email: string | null; name: string | null;
  picture: string | null; created_at: string; last_login: string | null;
}

const upsertUserStmt = db.prepare(`
  INSERT INTO users (id, email, name, picture, created_at, last_login)
  VALUES (@id, @email, @name, @picture, @now, @now)
  ON CONFLICT(id) DO UPDATE SET
    email=excluded.email, name=excluded.name, picture=excluded.picture, last_login=excluded.last_login
`);

export function upsertUser(u: { id: string; email: string | null; name: string | null; picture: string | null }): User {
  const now = new Date().toISOString();
  upsertUserStmt.run({ ...u, now });
  return db.prepare(`SELECT * FROM users WHERE id=?`).get(u.id) as User;
}

export function getUser(id: string): User | undefined {
  return db.prepare(`SELECT * FROM users WHERE id=?`).get(id) as User | undefined;
}

export function createSession(id: string, userId: string, expiresAt: string): void {
  db.prepare(`INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?,?,?,?)`)
    .run(id, userId, new Date().toISOString(), expiresAt);
}

// Devuelve el usuario de una sesión válida (o undefined si no existe/caducó).
export function getUserBySession(sessionId: string): User | undefined {
  const s = db.prepare(`SELECT user_id, expires_at FROM sessions WHERE id=?`).get(sessionId) as
    | { user_id: string; expires_at: string } | undefined;
  if (!s) return undefined;
  if (new Date(s.expires_at).getTime() < Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE id=?`).run(sessionId);
    return undefined;
  }
  return getUser(s.user_id);
}

export function destroySession(sessionId: string): void {
  db.prepare(`DELETE FROM sessions WHERE id=?`).run(sessionId);
}

export function purgeExpiredSessions(): void {
  db.prepare(`DELETE FROM sessions WHERE expires_at < ?`).run(new Date().toISOString());
}

// El dueño (OWNER_EMAIL) reclama los datos del modo de un solo usuario una vez.
export function claimLegacyData(userId: string): void {
  const n =
    (db.prepare(`UPDATE favorites SET user_id=? WHERE user_id=?`).run(userId, LEGACY_USER).changes || 0) +
    (db.prepare(`UPDATE my_sales  SET user_id=? WHERE user_id=?`).run(userId, LEGACY_USER).changes || 0) +
    (db.prepare(`UPDATE profiles  SET user_id=? WHERE user_id=?`).run(userId, LEGACY_USER).changes || 0);
  if (n > 0) log.info(`Dueño ${userId} heredó ${n} registros previos (LEGACY).`);
}

// --- Insert agregado de items por snapshot ---
export interface SnapshotRow {
  snapshot_time: string;
  snapshot_hour: string;
  faccion: string;
  item_id: number;
  listings: number;
  quantity_total: number;
  min_unit: number | null;
  median_unit: number | null;
  min_bid_unit: number | null;
  cheapest_qty: number | null;
}

const insertSnapshotStmt = db.prepare(`
  INSERT INTO snapshots
    (snapshot_time, snapshot_hour, faccion, item_id, listings, quantity_total,
     min_unit, median_unit, min_bid_unit, cheapest_qty)
  VALUES
    (@snapshot_time, @snapshot_hour, @faccion, @item_id, @listings, @quantity_total,
     @min_unit, @median_unit, @min_bid_unit, @cheapest_qty)
  ON CONFLICT(snapshot_hour, faccion, item_id) DO UPDATE SET
    snapshot_time=excluded.snapshot_time,
    listings=excluded.listings, quantity_total=excluded.quantity_total,
    min_unit=excluded.min_unit, median_unit=excluded.median_unit,
    min_bid_unit=excluded.min_bid_unit, cheapest_qty=excluded.cheapest_qty
`);

export const insertSnapshotRows = db.transaction((rows: SnapshotRow[]) => {
  for (const r of rows) insertSnapshotStmt.run(r);
});

// Hora del snapshot más reciente en formato "YYYY-MM-DDTHH" (o null si no hay ninguno).
// Se usa para NO re-escanear si la hora en curso ya está capturada (1 vez por hora).
export function getLatestSnapshotHour(): string | null {
  const r = db.prepare(`SELECT snapshot_hour FROM snapshots ORDER BY snapshot_hour DESC LIMIT 1`).get() as
    | { snapshot_hour: string } | undefined;
  return r?.snapshot_hour ?? null;
}

// --- Cache de items ---
export interface ItemRow {
  item_id: number;
  name: string | null;
  locale: string | null;
  quality: string | null;
  item_class: string | null;
  vendor_sell: number | null;
}

const upsertItemStmt = db.prepare(`
  INSERT INTO items (item_id, name, locale, quality, item_class, vendor_sell, updated_at)
  VALUES (@item_id, @name, @locale, @quality, @item_class, @vendor_sell, @updated_at)
  ON CONFLICT(item_id) DO UPDATE SET
    name=COALESCE(excluded.name, items.name),
    locale=excluded.locale, quality=excluded.quality,
    item_class=excluded.item_class, vendor_sell=excluded.vendor_sell,
    updated_at=excluded.updated_at
`);

export function upsertItem(row: ItemRow): void {
  upsertItemStmt.run({ ...row, updated_at: new Date().toISOString() });
  if (nameCache) nameCache.set(row.item_id, row.name ?? null); // mantener el caché al día
}

// Caché en memoria de la tabla de nombres (items.name). getItemName/getItemRealName
// se llamaban por ítem (~1.15 ms cada una) miles de veces por render — p.ej. el
// Resumen resolvía el nombre de los ~7000 ítems del día (computeMetrics/computeFlips)
// y tardaba ~14 s solo en eso. Con la precarga en UNA consulta es un lookup en
// memoria. Se refresca en upsertItem, así que renombrar/ensureNames se reflejan ya.
let nameCache: Map<number, string | null> | null = null;
function itemNameMap(): Map<number, string | null> {
  if (nameCache) return nameCache;
  const rows = db.prepare(`SELECT item_id, name FROM items`).all() as {
    item_id: number;
    name: string | null;
  }[];
  nameCache = new Map(rows.map((r) => [r.item_id, r.name]));
  return nameCache;
}

export function getNamedItemIds(): Set<number> {
  const rows = db
    .prepare(`SELECT item_id FROM items WHERE name IS NOT NULL`)
    .all() as { item_id: number }[];
  return new Set(rows.map((r) => r.item_id));
}

// IDs cuyo "nombre" es todavía un placeholder "Ítem #<id>" (no se resolvió).
// Sirve para reintentar su resolución, p.ej. tras añadir el respaldo de Classic.
export function getPlaceholderItemIds(): number[] {
  const rows = db
    .prepare(`SELECT item_id FROM items WHERE name LIKE 'Ítem #%'`)
    .all() as { item_id: number }[];
  return rows.map((r) => r.item_id);
}

export function getItemName(itemId: number): string {
  return itemNameMap().get(itemId) ?? `Ítem #${itemId}`;
}

export function getItemVendor(itemId: number): number | null {
  const row = db.prepare(`SELECT vendor_sell FROM items WHERE item_id = ?`).get(itemId) as
    | { vendor_sell: number | null }
    | undefined;
  return row?.vendor_sell ?? null;
}

// ---------------------------------------------------------------------------
// Perfiles de personaje (CRUD). 'professions' se expone ya parseado.
// ---------------------------------------------------------------------------
export interface ProfessionSel {
  key: string;   // clave de profesión (ej "mining", "alchemy", "cooking")
  skill: number; // nivel de skill actual (0–300)
}
export interface ProfileRow {
  id: string;
  nombre: string;
  clase: string;              // clave de clase (ej "mage")
  raza: string | null;
  faccion: string | null;     // horde|alliance|null
  nivel: number;              // nivel de clase
  professions: ProfessionSel[];
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

interface ProfileDbRow {
  id: string; nombre: string; clase: string; raza: string | null;
  faccion: string | null; nivel: number; professions: string;
  is_default: number; created_at: string; updated_at: string;
}

function parseProfile(r: ProfileDbRow): ProfileRow {
  let profs: ProfessionSel[] = [];
  try { profs = JSON.parse(r.professions) as ProfessionSel[]; } catch { profs = []; }
  return {
    id: r.id, nombre: r.nombre, clase: r.clase, raza: r.raza, faccion: r.faccion,
    nivel: r.nivel, professions: Array.isArray(profs) ? profs : [],
    is_default: !!r.is_default, created_at: r.created_at, updated_at: r.updated_at,
  };
}

// Lista los perfiles visibles para un usuario: los GLOBALES (ejemplos, user_id
// NULL) más los suyos. Sin userId, solo los globales.
export function listProfilesDb(userId?: string | null): ProfileRow[] {
  const rows = (userId
    ? db.prepare(`SELECT * FROM profiles WHERE user_id IS NULL OR user_id = ? ORDER BY is_default DESC, nombre ASC`).all(userId)
    : db.prepare(`SELECT * FROM profiles WHERE user_id IS NULL ORDER BY is_default DESC, nombre ASC`).all()
  ) as ProfileDbRow[];
  return rows.map(parseProfile);
}

// Un perfil solo es accesible si es global o pertenece al usuario.
export function getProfileDb(id: string, userId?: string | null): ProfileRow | undefined {
  const r = db.prepare(`SELECT * FROM profiles WHERE id = ?`).get(id) as (ProfileDbRow & { user_id: string | null }) | undefined;
  if (!r) return undefined;
  if (r.user_id != null && r.user_id !== userId) return undefined;
  return parseProfile(r);
}

// Nº de perfiles GLOBALES (ejemplos). Sirve para sembrarlos una sola vez.
export function countProfiles(): number {
  return (db.prepare(`SELECT COUNT(*) c FROM profiles WHERE user_id IS NULL`).get() as { c: number }).c;
}

// ¿Existe ya ese id de perfil (de cualquier dueño)? Para generar ids únicos.
export function profileIdExists(id: string): boolean {
  return !!db.prepare(`SELECT 1 FROM profiles WHERE id = ?`).get(id);
}

export interface ProfileInput {
  id: string; nombre: string; clase: string; raza?: string | null;
  faccion?: string | null; nivel: number; professions: ProfessionSel[];
  is_default?: boolean;
}

const upsertProfileStmt = db.prepare(`
  INSERT INTO profiles (id, nombre, clase, raza, faccion, nivel, professions, is_default, user_id, created_at, updated_at)
  VALUES (@id, @nombre, @clase, @raza, @faccion, @nivel, @professions, @is_default, @user_id, @now, @now)
  ON CONFLICT(id) DO UPDATE SET
    nombre=excluded.nombre, clase=excluded.clase, raza=excluded.raza,
    faccion=excluded.faccion, nivel=excluded.nivel, professions=excluded.professions,
    is_default=excluded.is_default, updated_at=excluded.updated_at
`);

// userId: dueño del perfil. null/omitido => perfil GLOBAL de ejemplo (semilla).
export function upsertProfileDb(p: ProfileInput, userId?: string | null): void {
  upsertProfileStmt.run({
    id: p.id, nombre: p.nombre, clase: p.clase, raza: p.raza ?? null,
    faccion: p.faccion ?? null, nivel: p.nivel,
    professions: JSON.stringify(p.professions ?? []),
    is_default: p.is_default ? 1 : 0,
    user_id: p.is_default ? null : (userId ?? null),
    now: new Date().toISOString(),
  });
}

// Solo borra si el perfil pertenece al usuario (no se pueden borrar los globales).
export function deleteProfileDb(id: string, userId: string): void {
  db.prepare(`DELETE FROM profiles WHERE id = ? AND user_id = ?`).run(id, userId);
}

// ---------------------------------------------------------------------------
// Base de conocimiento importada (kb_items)
// ---------------------------------------------------------------------------
export interface KbItem {
  item_id: number;
  prof: string;
  tipo: "craft" | "gather";
  req_skill: number;
  reagents: { id: number; qty: number }[];
  categoria: string | null;
  name_en: string | null;
}

const upsertKbStmt = db.prepare(`
  INSERT INTO kb_items (item_id, prof, tipo, req_skill, reagents, categoria, name_en, source)
  VALUES (@item_id, @prof, @tipo, @req_skill, @reagents, @categoria, @name_en, @source)
  ON CONFLICT(item_id, prof) DO UPDATE SET
    tipo=excluded.tipo, req_skill=excluded.req_skill, reagents=excluded.reagents,
    categoria=excluded.categoria, name_en=excluded.name_en, source=excluded.source
`);

export function upsertKbItem(row: {
  item_id: number; prof: string; tipo: string; req_skill: number;
  reagents: { id: number; qty: number }[]; categoria: string | null;
  name_en: string | null; source?: string;
}): void {
  upsertKbStmt.run({
    item_id: row.item_id, prof: row.prof, tipo: row.tipo, req_skill: row.req_skill,
    reagents: JSON.stringify(row.reagents ?? []), categoria: row.categoria,
    name_en: row.name_en, source: row.source ?? "import",
  });
}

export function getKbItemsByProf(prof: string): KbItem[] {
  const rows = db
    .prepare(`SELECT item_id, prof, tipo, req_skill, reagents, categoria, name_en FROM kb_items WHERE prof = ? ORDER BY req_skill ASC`)
    .all(prof) as any[];
  return rows.map((r) => ({
    item_id: r.item_id, prof: r.prof, tipo: r.tipo, req_skill: r.req_skill,
    reagents: (() => { try { return JSON.parse(r.reagents) ?? []; } catch { return []; } })(),
    categoria: r.categoria, name_en: r.name_en,
  }));
}

export function countKbItems(): number {
  return (db.prepare(`SELECT COUNT(*) c FROM kb_items`).get() as { c: number }).c;
}

export function clearKbSource(source: string): void {
  db.prepare(`DELETE FROM kb_items WHERE source = ?`).run(source);
}

// Nombre real (null si todavía es placeholder "Ítem #<id>" o no existe).
export function getItemRealName(itemId: number): string | null {
  const n = itemNameMap().get(itemId) ?? null;
  if (!n || n.startsWith("Ítem #")) return null;
  return n;
}

// --- Bitacora de corridas ---
export function startSnapshotRun(): number {
  const info = db
    .prepare(`INSERT INTO snapshot_runs (started_at, status) VALUES (?, 'running')`)
    .run(new Date().toISOString());
  return Number(info.lastInsertRowid);
}

export function finishSnapshotRun(
  id: number,
  status: "ok" | "error",
  houses: string,
  itemRows: number,
  rawAuctions: number,
  message?: string
): void {
  db.prepare(
    `UPDATE snapshot_runs SET finished_at=?, status=?, houses=?, item_rows=?, raw_auctions=?, message=? WHERE id=?`
  ).run(new Date().toISOString(), status, houses, itemRows, rawAuctions, message ?? null, id);
}

export function recordReportRun(reportDate: string, mdPath: string, csvPath: string): void {
  // Bitácora NO esencial: es lo último de cada vista. Si la BD está bloqueada por
  // el snapshot horario o el predictor, NO debe tirar la página entera (los datos
  // ya se calcularon). Tragamos el error y solo lo avisamos.
  try {
    db.prepare(
      `INSERT INTO report_runs (generated_at, report_date, md_path, csv_path) VALUES (?, ?, ?, ?)`
    ).run(new Date().toISOString(), reportDate, mdPath, csvPath);
  } catch (err) {
    log.warn(`recordReportRun omitido (${reportDate}): ${(err as Error).message}`);
  }
}

// --- Predicciones (IA) generadas por el servicio Python ---
export interface Prediction {
  item_id: number;
  n_points: number;
  last_median: number | null;
  pred_median: number | null;
  trend_pct_day: number;
  volatility: number;
  best_hour: string;
  action: string;
  confidence: number;
  model: string;
  anomaly: string | null;
  anomaly_score: number | null;
  supply?: string | null;        // SOBREOFERTA | LIQUIDO | ''
  sell_through?: number | null;  // rotacion (fraccion del stock que sale)
  stock_delta?: number | null;   // cambio neto de stock ultima hora
  stale_hours?: number | null;   // horas seguidas sin que baje el stock
}

// Serie temporal del precio mediano de un item (para sparklines).
const seriesStmt = db.prepare(
  `SELECT median_unit FROM snapshots
    WHERE item_id=? AND faccion=?
    ORDER BY snapshot_hour ASC
    LIMIT 48`
);
export function getSeries(itemId: number, faccion: string): number[] {
  const rows = seriesStmt.all(itemId, faccion) as { median_unit: number | null }[];
  return rows.map((r) => r.median_unit ?? 0);
}

// Items marcados como anomalia (chollo / pico) por el predictor.
export function getAnomalies(limit = 15): Prediction[] {
  if (!predictionsTableHasRows()) return [];
  try {
    return db
      .prepare(
        `SELECT * FROM predictions
          WHERE anomaly IS NOT NULL AND anomaly <> ''
          ORDER BY anomaly_score DESC
          LIMIT ?`
      )
      .all(limit) as Prediction[];
  } catch {
    return [];
  }
}

function predictionsTableHasRows(): boolean {
  const r = db.prepare(`SELECT COUNT(*) c FROM predictions`).get() as { c: number };
  return r.c > 0;
}

export interface ModelAccuracy {
  model: string;
  n: number; // predicciones ya calificadas (con precio real)
  mape: number; // error porcentual medio (menor = mejor)
  within10: number; // % de predicciones con error <= 10%
}

/** Acierto de cada modelo de IA leyendo el histórico calificado (`predictions_log`). */
// Cache con TTL: agrega ~400k filas de predictions_log y tardaba ~2.9 s. Se recalcula
// en CADA carga del Resumen, pero el dato cambia solo cuando el predictor califica
// (cada hora). 15 min de antigüedad es irrelevante para un panel de acierto y evita
// que el Resumen pague esos ~3 s en cada apertura (y que empeore al crecer la tabla).
let modelAccCache: { at: number; days: number; data: ModelAccuracy[] } | null = null;
const MODEL_ACC_TTL_MS = 15 * 60_000;
export function getModelAccuracy(days = 14): ModelAccuracy[] {
  const now = Date.now();
  if (modelAccCache && modelAccCache.days === days && now - modelAccCache.at < MODEL_ACC_TTL_MS)
    return modelAccCache.data;
  try {
    const cutoff = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 13);
    const data = db
      .prepare(
        `SELECT model,
                COUNT(*) AS n,
                ROUND(AVG(pct_error), 1) AS mape,
                ROUND(100.0 * AVG(CASE WHEN pct_error <= 10 THEN 1 ELSE 0 END), 0) AS within10
           FROM predictions_log
          WHERE actual_median IS NOT NULL AND target_hour >= ?
          GROUP BY model
          ORDER BY mape ASC`
      )
      .all(cutoff) as ModelAccuracy[];
    modelAccCache = { at: now, days, data };
    return data;
  } catch {
    return []; // tabla aún no existe (predictor viejo) o sin datos calificados
  }
}

export function getPredictionsMap(): Map<number, Prediction> {
  const m = new Map<number, Prediction>();
  if (!predictionsTableHasRows()) return m;
  const rows = db.prepare(`SELECT * FROM predictions`).all() as Prediction[];
  for (const r of rows) m.set(r.item_id, r);
  return m;
}

// --- Precios externos (timesaver, etc.) ---
export interface ExternalPrice {
  item_id: number;
  name: string | null;
  median: number | null;
  alliance: number | null;
  horde: number | null;
  change_7d: number | null;
  change_30d: number | null;
  scanned_at: string | null;
}

const upsertExternalStmt = db.prepare(`
  INSERT INTO external_prices
    (item_id, region, source, name, median, alliance, horde, change_7d, change_30d, scanned_at, updated_at)
  VALUES (@item_id, @region, @source, @name, @median, @alliance, @horde, @change_7d, @change_30d, @scanned_at, @updated_at)
  ON CONFLICT(item_id, region, source) DO UPDATE SET
    name=excluded.name, median=excluded.median, alliance=excluded.alliance, horde=excluded.horde,
    change_7d=excluded.change_7d, change_30d=excluded.change_30d,
    scanned_at=excluded.scanned_at, updated_at=excluded.updated_at
`);

export const upsertExternalPrices = db.transaction(
  (rows: (ExternalPrice & { region: string; source: string })[]) => {
    const now = new Date().toISOString();
    for (const r of rows) upsertExternalStmt.run({ ...r, updated_at: now });
  }
);

export function getExternalPricesMap(region: string, source = "timesaver"): Map<number, ExternalPrice> {
  const m = new Map<number, ExternalPrice>();
  let rows: any[] = [];
  try {
    rows = db
      .prepare(`SELECT * FROM external_prices WHERE region=? AND source=?`)
      .all(region, source);
  } catch {
    return m;
  }
  for (const r of rows) m.set(r.item_id, r as ExternalPrice);
  return m;
}

// --- Mis ventas reales + "consejo de la casa" en el momento ---
export interface MySale {
  id: number;
  sold_at: string;
  item_id: number | null;
  item_name: string;
  faccion: string;
  quantity: number;
  total_copper: number;
  unit_copper: number;
  advised_median: number | null;
  advised_suggested: number | null;
  advised_action: string | null;
  advised_anomaly: string | null;
  created_at: string;
}

export interface MySaleInput {
  sold_at: string;
  item_id?: number | null;
  item_name: string;
  quantity: number;
  total_copper: number;
}

const normName = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
// cleanSaleName vive en ./sanitize.ts (lógica pura, con tests).

export function findItemIdByName(name: string): number | null {
  const target = normName(name);
  if (!target) return null;
  const rows = db.prepare(`SELECT item_id, name FROM items WHERE name IS NOT NULL`).all() as {
    item_id: number;
    name: string;
  }[];
  let partial: number | null = null;
  for (const r of rows) {
    const n = normName(r.name);
    if (n === target) return r.item_id;
    if (partial == null && (n.startsWith(target) || target.startsWith(n))) partial = r.item_id;
  }
  return partial;
}

export function searchItemsByName(q: string, limit = 15): { item_id: number; name: string }[] {
  const target = normName(q);
  if (!target) return [];
  const rows = db.prepare(`SELECT item_id, name FROM items WHERE name IS NOT NULL`).all() as {
    item_id: number;
    name: string;
  }[];
  const scored: { item_id: number; name: string; score: number }[] = [];
  for (const r of rows) {
    const idx = normName(r.name).indexOf(target);
    if (idx < 0) continue;
    scored.push({ item_id: r.item_id, name: r.name, score: idx === 0 ? 0 : 1 });
  }
  scored.sort((a, b) => a.score - b.score || a.name.length - b.name.length);
  return scored.slice(0, limit).map(({ item_id, name }) => ({ item_id, name }));
}

// Precio/consejo que teniamos para un item en el momento de registrar la venta.
export function getAdviceForItem(
  itemId: number | null,
  faccion: string,
  region: string
): { median: number | null; suggested: number | null; action: string | null; anomaly: string | null } {
  if (itemId == null) return { median: null, suggested: null, action: null, anomaly: null };
  const snap = db
    .prepare(
      `SELECT min_unit, median_unit FROM snapshots WHERE item_id=? AND faccion=? ORDER BY snapshot_hour DESC LIMIT 1`
    )
    .get(itemId, faccion) as { min_unit: number | null; median_unit: number | null } | undefined;
  let median = snap?.median_unit ?? null;
  const min = snap?.min_unit ?? null;
  if (median == null) {
    const ext = db
      .prepare(`SELECT median, horde, alliance FROM external_prices WHERE item_id=? AND region=? AND source='timesaver'`)
      .get(itemId, region) as { median: number | null; horde: number | null; alliance: number | null } | undefined;
    if (ext)
      median =
        faccion === "horde" ? ext.horde ?? ext.median : faccion === "alliance" ? ext.alliance ?? ext.median : ext.median;
  }
  let suggested: number | null = null;
  if (median != null && median > 0) suggested = Math.max(Math.round((min ?? median) * 1.02), Math.round(median * 0.9));
  const pred = db.prepare(`SELECT action, anomaly FROM predictions WHERE item_id=?`).get(itemId) as
    | { action: string | null; anomaly: string | null }
    | undefined;
  return { median, suggested, action: pred?.action ?? null, anomaly: pred?.anomaly ?? null };
}

const insertMySaleStmt = db.prepare(`
  INSERT INTO my_sales (user_id, sold_at, item_id, item_name, faccion, quantity, total_copper, unit_copper,
    advised_median, advised_suggested, advised_action, advised_anomaly, created_at)
  VALUES (@user_id, @sold_at, @item_id, @item_name, @faccion, @quantity, @total_copper, @unit_copper,
    @advised_median, @advised_suggested, @advised_action, @advised_anomaly, @created_at)
`);

export function insertMySale(userId: string, inp: MySaleInput): MySale {
  const item_name = cleanSaleName(inp.item_name);
  const item_id = inp.item_id ?? findItemIdByName(item_name);
  const quantity = Math.max(1, Math.round(inp.quantity));
  const total_copper = Math.max(0, Math.round(inp.total_copper));
  const unit_copper = Math.round(total_copper / quantity);
  const adv = getAdviceForItem(item_id, config.faccion, config.region);
  const row = {
    user_id: userId,
    sold_at: inp.sold_at,
    item_id: item_id ?? null,
    item_name,
    faccion: config.faccion,
    quantity,
    total_copper,
    unit_copper,
    advised_median: adv.median,
    advised_suggested: adv.suggested,
    advised_action: adv.action,
    advised_anomaly: adv.anomaly,
    created_at: new Date().toISOString(),
  };
  const info = insertMySaleStmt.run(row);
  const { user_id: _u, ...rest } = row;
  return { id: Number(info.lastInsertRowid), ...rest };
}

export function getMySales(userId: string): MySale[] {
  return db.prepare(`SELECT * FROM my_sales WHERE user_id=? ORDER BY sold_at DESC, id DESC`).all(userId) as MySale[];
}

export function deleteMySale(userId: string, id: number): void {
  db.prepare(`DELETE FROM my_sales WHERE id=? AND user_id=?`).run(id, userId);
}

// --- Favoritos (watchlist) por usuario ---
export interface Favorite { item_id: number; name: string | null; created_at: string }
export function listFavorites(userId: string): Favorite[] {
  return db.prepare(`SELECT item_id, name, created_at FROM favorites WHERE user_id=? ORDER BY created_at DESC`)
    .all(userId) as Favorite[];
}
// IDs favoritos de un usuario; sin userId, la UNIÓN de todos (para alertas globales).
export function getFavoriteIds(userId?: string): Set<number> {
  const rows = (userId
    ? db.prepare(`SELECT item_id FROM favorites WHERE user_id=?`).all(userId)
    : db.prepare(`SELECT DISTINCT item_id FROM favorites`).all()
  ) as { item_id: number }[];
  return new Set(rows.map((r) => r.item_id));
}
export function isFavorite(userId: string, itemId: number): boolean {
  return !!db.prepare(`SELECT 1 FROM favorites WHERE user_id=? AND item_id=?`).get(userId, itemId);
}
export function addFavorite(userId: string, itemId: number, name: string | null): void {
  db.prepare(`INSERT OR IGNORE INTO favorites (user_id, item_id, name, created_at) VALUES (?,?,?,?)`)
    .run(userId, itemId, name ?? null, new Date().toISOString());
}
export function removeFavorite(userId: string, itemId: number): void {
  db.prepare(`DELETE FROM favorites WHERE user_id=? AND item_id=?`).run(userId, itemId);
}
// Alterna el favorito y devuelve el nuevo estado (true = ahora es favorito).
export function toggleFavorite(userId: string, itemId: number, name: string | null): boolean {
  if (isFavorite(userId, itemId)) { removeFavorite(userId, itemId); return false; }
  addFavorite(userId, itemId, name); return true;
}

// --- Dedup de alertas ---
export function wasAlerted(itemId: number, bucket: string): boolean {
  return !!db.prepare(`SELECT 1 FROM alerts_sent WHERE item_id=? AND bucket=?`).get(itemId, bucket);
}
export function markAlerted(itemId: number, bucket: string): void {
  db.prepare(`INSERT OR IGNORE INTO alerts_sent (item_id, bucket, sent_at) VALUES (?,?,?)`)
    .run(itemId, bucket, new Date().toISOString());
}

export function getTopPredictions(limit = 20): Prediction[] {
  if (!predictionsTableHasRows()) return [];
  // Priorizamos movimientos grandes y con algo de confianza.
  return db
    .prepare(
      `SELECT * FROM predictions
        WHERE pred_median IS NOT NULL AND confidence >= 0.15
        ORDER BY ABS(trend_pct_day) * confidence DESC
        LIMIT ?`
    )
    .all(limit) as Prediction[];
}
