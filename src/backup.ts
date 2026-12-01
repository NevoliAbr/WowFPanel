import { db } from "./db.js";
import { config } from "./config.js";
import { log } from "./logger.js";
import {
  mkdirSync,
  readdirSync,
  existsSync,
  statSync,
  unlinkSync,
  renameSync,
} from "node:fs";
import { dirname, join } from "node:path";

// Las copias viven junto a la BD, en ./data/backups (ya montado en el volumen).
export function backupDir(): string {
  return join(dirname(config.dbPath), "backups");
}

function stampToday(): string {
  // Fecha local del contenedor (TZ=America/Mexico_City) para que el nombre
  // coincida con "el día" del dueño, no con UTC.
  const d = new Date();
  const off = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - off).toISOString().slice(0, 10); // YYYY-MM-DD
}

function destForToday(): string {
  return join(backupDir(), `auctions-${stampToday()}.db`);
}

/**
 * Copia de seguridad ONLINE de la BD con el backup nativo de SQLite
 * (better-sqlite3 `db.backup`). Es consistente aunque el monitor esté
 * escribiendo y no abre una 2ª conexión (nada de SQLITE_CANTOPEN en Windows).
 * Escribe a un .tmp y hace swap atómico para no dejar nunca un .db a medias.
 * Devuelve la ruta creada, o null si falló (nunca lanza: no debe tumbar el cron).
 */
export async function runBackup(): Promise<string | null> {
  const dir = backupDir();
  try {
    mkdirSync(dir, { recursive: true });
    const dest = destForToday();
    const tmp = dest + ".tmp";
    try {
      if (existsSync(tmp)) unlinkSync(tmp);
    } catch {
      /* ignorar */
    }
    await db.backup(tmp);
    try {
      if (existsSync(dest)) unlinkSync(dest);
    } catch {
      /* ignorar */
    }
    renameSync(tmp, dest);
    const mb = (statSync(dest).size / 1048576).toFixed(1);
    log.info(`💾 Backup diario OK: ${dest} (${mb} MB).`);
    pruneBackups(dir);
    return dest;
  } catch (err) {
    log.error("Fallo el backup diario de la BD.", err);
    return null;
  }
}

/** Ejecuta un backup solo si todavía no existe el de hoy (idempotente por día). */
export async function backupIfMissingToday(): Promise<void> {
  try {
    if (existsSync(destForToday())) {
      log.info("Backup de hoy ya existe; no se repite al arrancar.");
      return;
    }
  } catch {
    /* si no se puede comprobar, intentamos igual */
  }
  await runBackup();
}

/** Conserva solo las últimas BACKUP_KEEP copias; borra las más viejas. */
function pruneBackups(dir: string): void {
  try {
    const files = readdirSync(dir)
      // orden lexicográfico = cronológico (la fecha va en formato ISO).
      .filter((f) => /^auctions-\d{4}-\d{2}-\d{2}\.db$/.test(f))
      .sort();
    const excess = files.length - config.backupKeep;
    for (let i = 0; i < excess; i++) {
      try {
        unlinkSync(join(dir, files[i]));
        log.info(`🧹 Backup viejo borrado: ${files[i]}`);
      } catch {
        /* ignorar */
      }
    }
  } catch {
    /* ignorar */
  }
}
