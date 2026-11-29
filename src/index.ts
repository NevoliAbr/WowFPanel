import { config } from "./config.js";
import { log } from "./logger.js";
import { startScheduler } from "./scheduler.js";
import { startServer } from "./server.js";
import { runSnapshot } from "./snapshot.js";
import { countKbItems } from "./db.js";
import { importProfesiones } from "./importProfesiones.js";

async function main() {
  log.info("=== WoW: Forever — Monitor de Casa de Subastas ===");
  log.info(
    `Región=${config.region} Ruleset=${config.ruleset} Casa=${config.faccion} Locale=${config.locale}`
  );

  startScheduler();
  startServer();

  // Primera vez: siembra la base de conocimiento de profesiones (sin bloquear).
  if (countKbItems() === 0) {
    log.info("Base de conocimiento de profesiones vacía: importando dataset (en segundo plano)...");
    importProfesiones().catch((e) =>
      log.warn(`Import de profesiones en arranque falló (reintenta con 'importar-profesiones'): ${String(e).slice(0, 120)}`)
    );
  }

  if (config.snapshotOnStart) {
    log.info("Ejecutando snapshot inicial al arranque...");
    try {
      await runSnapshot();
    } catch {
      log.warn("El snapshot inicial fallo; se reintentara en el próximo ciclo.");
    }
  }

  log.info("Monitor en marcha. Esperando los próximos ciclos de cron...");
}

// Mantener el proceso vivo y no morir por errores no capturados.
process.on("uncaughtException", (err) => log.error("uncaughtException", err));
process.on("unhandledRejection", (err) => log.error("unhandledRejection", err));

main().catch((err) => {
  log.error("Error fatal en el arranque.", err);
  process.exit(1);
});
