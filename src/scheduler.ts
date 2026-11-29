import cron from "node-cron";
import { config } from "./config.js";
import { log } from "./logger.js";
import { runSnapshot } from "./snapshot.js";
import { generateReport } from "./report.js";
import { checkAlerts } from "./alerts.js";

export function startScheduler(): void {
  if (!cron.validate(config.snapshotCron))
    throw new Error(`SNAPSHOT_CRON invalido: ${config.snapshotCron}`);
  if (!cron.validate(config.reportCron))
    throw new Error(`REPORT_CRON invalido: ${config.reportCron}`);

  const tzOpt = config.tz ? { timezone: config.tz } : undefined;

  cron.schedule(
    config.snapshotCron,
    async () => {
      log.info("⏰ Cron: iniciando snapshot horario.");
      try {
        await runSnapshot();
        await checkAlerts();            // avisa de chollos nuevos (si hay webhook)
      } catch {
        // runSnapshot ya loguea; no dejamos que tumbe el proceso.
      }
    },
    tzOpt
  );

  cron.schedule(
    config.reportCron,
    async () => {
      log.info("⏰ Cron: generando reporte diario.");
      try {
        // Reporte del dia anterior (ya cerrado) por defecto.
        const yesterday = new Date(Date.now() - 24 * 3600 * 1000)
          .toISOString()
          .slice(0, 10);
        await generateReport(yesterday);
        // Y tambien el del dia en curso para tener algo fresco.
        await generateReport(new Date().toISOString().slice(0, 10));
      } catch (err) {
        log.error("Fallo la generacion del reporte diario.", err);
      }
    },
    tzOpt
  );

  log.info(
    `Scheduler activo. Snapshot: "${config.snapshotCron}" | Reporte: "${config.reportCron}"` +
      (config.tz ? ` | TZ=${config.tz}` : "")
  );
}
