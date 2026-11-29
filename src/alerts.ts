// ===========================================================================
// Alertas de chollos a un webhook (Discord o Telegram). OPT-IN:
// si ALERT_WEBHOOK_URL está vacío no se hace nada.
//
// Tras cada snapshot, busca chollos nuevos (margen neto ≥ ALERT_MIN_MARGIN_G),
// opcionalmente solo de tus FAVORITOS, y manda UN mensaje con la lista. Usa la
// tabla alerts_sent para no repetir el mismo aviso (dedup por ítem + precio/día).
// ===========================================================================
import { config } from "./config.js";
import { log } from "./logger.js";
import { computeChollos } from "./chollos.js";
import { getFavoriteIds, wasAlerted, markAlerted } from "./db.js";

function gsc(c: number): string {
  c = Math.max(0, Math.round(c));
  const o = Math.floor(c / 10000), p = Math.floor((c % 10000) / 100), k = c % 100;
  return (o ? `${o}o ` : "") + (o || p ? `${p}p ` : "") + `${k}c`;
}

async function sendWebhook(text: string): Promise<void> {
  const url = config.alertWebhookUrl;
  const isTelegram = /api\.telegram\.org/i.test(url);
  try {
    if (isTelegram) {
      // chat_id va en la query de la URL; el texto en el cuerpo.
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ text, disable_web_page_preview: "true" }).toString(),
      });
    } else {
      // Discord (y compatibles): JSON con "content".
      await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ content: text }),
      });
    }
  } catch (e) {
    log.warn(`No se pudo enviar la alerta al webhook: ${String(e).slice(0, 120)}`);
  }
}

export async function checkAlerts(dateStr?: string): Promise<void> {
  if (!config.alertWebhookUrl) return;                 // opt-in: sin webhook, nada
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  const minNet = Math.round(config.alertMinMarginG * 10000);

  let chollos = computeChollos(date).filter((c) => c.net >= minNet);
  if (config.alertOnlyFavorites) {
    const favs = getFavoriteIds();
    chollos = chollos.filter((c) => favs.has(c.itemId));
  }

  // Dedup: firma por ítem + precio de compra redondeado (a 1o) + día.
  const nuevos = chollos.filter((c) => {
    const bucket = `${date}|${Math.round(c.buy / 10000)}`;
    return !wasAlerted(c.itemId, bucket);
  });
  if (nuevos.length === 0) return;

  const top = nuevos.slice(0, config.alertMaxPerRun);
  const lineas = top.map(
    (c) => `• ${c.name} — compra ${gsc(c.buy)} → vale ~${gsc(c.target)} · **neto ${gsc(c.net)}/u** (${c.fuente === "flip" ? "flip " + c.tag : "IA"})`
  );
  const titulo = `💎 ${top.length} chollo(s) en la Casa ${config.faccion} (${date})`;
  const msg = [titulo, ...lineas].join("\n");

  await sendWebhook(msg);
  for (const c of top) markAlerted(c.itemId, `${date}|${Math.round(c.buy / 10000)}`);
  log.info(`Alertas: enviados ${top.length} chollo(s) al webhook.`);
}
