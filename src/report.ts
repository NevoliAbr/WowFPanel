import { config } from "./config.js";
import { log } from "./logger.js";
import { db, getItemName, getNamedItemIds, upsertItem, recordReportRun, getTopPredictions, getAnomalies, getModelAccuracy, getSeries, getExternalPricesMap, type Prediction, type ModelAccuracy } from "./db.js";
import { getItem } from "./blizzard.js";
import { sparklineSvg } from "./viz.js";
import { moneyRangeHtml, MONEY_CSS, MONEY_JS } from "./money.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Resuelve los nombres que faltan SOLO para los items que el reporte mostrara.
// Barato (~decenas de llamadas) y deja el reporte legible aunque la cache no
// este completa todavia.
async function ensureNames(itemIds: number[]): Promise<void> {
  const named = getNamedItemIds(); // incluye placeholders de items 404
  const need = [...new Set(itemIds)].filter((id) => !named.has(id));
  if (need.length === 0) return;
  log.info(`Reporte: resolviendo ${need.length} nombres faltantes...`);
  for (const id of need) {
    try {
      const item = await getItem(id);
      upsertItem({
        item_id: id,
        name: (item?.name && (typeof item.name === "string" ? item.name : item.name[config.locale] ?? item.name.en_US)) ?? `Ítem #${id}`,
        locale: config.locale,
        quality: item?.quality?.name ?? null,
        item_class: item?.item_class?.name ?? null,
        vendor_sell: item?.sell_price != null ? Number(item.sell_price) : null,
      });
    } catch (err) {
      if (String(err).includes("404"))
        upsertItem({ item_id: id, name: `Ítem #${id}`, locale: config.locale, quality: null, item_class: null, vendor_sell: null });
    }
  }
}

// ---------------------------------------------------------------------------
// Dinero: cobre -> oro/plata/cobre
// ---------------------------------------------------------------------------
export function copperToGSC(copper: number | null): string {
  if (copper == null) return "—";
  const c = Math.max(0, Math.round(copper));
  const oro = Math.floor(c / 10000);
  const plata = Math.floor((c % 10000) / 100);
  const cobre = c % 100;
  const parts: string[] = [];
  if (oro > 0) parts.push(`${oro}o`);
  if (plata > 0 || oro > 0) parts.push(`${plata}p`);
  parts.push(`${cobre}c`);
  return parts.join(" ");
}

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}
const mean = (n: number[]) => (n.length ? n.reduce((a, b) => a + b, 0) / n.length : 0);
function stdev(n: number[]): number {
  if (n.length < 2) return 0;
  const m = mean(n);
  return Math.sqrt(mean(n.map((x) => (x - m) ** 2)));
}

// ---------------------------------------------------------------------------
// Tipos
// ---------------------------------------------------------------------------
export interface SnapRow {
  snapshot_hour: string;
  item_id: number;
  listings: number;
  quantity_total: number;
  min_unit: number | null;
  median_unit: number | null;
  cheapest_qty: number | null;
}

export interface ItemMetrics {
  item_id: number;
  name: string;
  snapshots: number;
  minUnit: number;
  medianUnit: number;
  avgListedQty: number;
  avgListings: number;
  restocks: number;
  volatility: number;
  bestHour: string;
  suggestedUnit: number;
  opportunity: number;
}

// ---------------------------------------------------------------------------
// Metricas por item para un dia (YYYY-MM-DD)
// ---------------------------------------------------------------------------
export function loadRows(dateStr: string): SnapRow[] {
  return db
    .prepare(
      `SELECT snapshot_hour, item_id, listings, quantity_total, min_unit, median_unit, cheapest_qty
         FROM snapshots
        WHERE substr(snapshot_hour,1,10) = ?
          AND (@house = 'all' OR faccion = @house)
        ORDER BY snapshot_hour ASC`
    )
    .all({ house: config.faccion }, dateStr) as SnapRow[];
}

export function computeMetrics(rows: SnapRow[]): ItemMetrics[] {
  const byItem = new Map<number, SnapRow[]>();
  for (const r of rows) {
    if (!byItem.has(r.item_id)) byItem.set(r.item_id, []);
    byItem.get(r.item_id)!.push(r);
  }

  const metrics: ItemMetrics[] = [];

  for (const [itemId, itemRows] of byItem) {
    const mins = itemRows.map((r) => r.min_unit).filter((v): v is number => v != null && v > 0);
    const meds = itemRows.map((r) => r.median_unit).filter((v): v is number => v != null && v > 0);
    if (mins.length === 0) continue;

    const minUnit = Math.min(...mins);
    const medianUnit = median(meds.length ? meds : mins);
    const avgListedQty = mean(itemRows.map((r) => r.quantity_total));
    const avgListings = mean(itemRows.map((r) => r.listings));

    // Restocks (≈ demanda): nº de snapshots donde la cantidad listada SUBE respecto
    // al anterior (entró stock nuevo tras ventas).
    let restocks = 0;
    for (let i = 1; i < itemRows.length; i++) {
      if (itemRows[i].quantity_total > itemRows[i - 1].quantity_total) restocks++;
    }

    // Volatilidad: coef. de variacion del precio minimo por snapshot.
    const volatility = mins.length > 1 ? stdev(mins) / (mean(mins) || 1) : 0;

    // Mejor hora para listar: hora del dia con el precio minimo promedio mas alto.
    const byHod = new Map<string, number[]>();
    for (const r of itemRows) {
      if (r.min_unit == null) continue;
      const hod = r.snapshot_hour.slice(11, 13);
      if (!byHod.has(hod)) byHod.set(hod, []);
      byHod.get(hod)!.push(r.min_unit);
    }
    let bestHour = itemRows[0].snapshot_hour.slice(11, 13);
    let bestPrice = -1;
    for (const [hod, ps] of byHod) {
      const a = mean(ps);
      if (a > bestPrice) {
        bestPrice = a;
        bestHour = hod;
      }
    }

    const suggestedUnit = Math.max(Math.round(minUnit * 1.02), Math.round(medianUnit * 0.9));

    const medianGold = medianUnit / 10000;
    const demand = 1 + restocks;
    const saturation = 1 + avgListedQty / 20;
    const opportunity = (medianGold * demand) / saturation;

    metrics.push({
      item_id: itemId,
      name: getItemName(itemId),
      snapshots: itemRows.length,
      minUnit,
      medianUnit,
      avgListedQty,
      avgListings,
      restocks,
      volatility,
      bestHour,
      suggestedUnit,
      opportunity,
    });
  }
  return metrics;
}

// ---------------------------------------------------------------------------
// Flips: snapshots donde el precio minimo cae por debajo del 60% de la mediana.
// ---------------------------------------------------------------------------
export interface Flip {
  item_id: number;
  name: string;
  quantity: number;
  unit: number;
  medianUnit: number;
  pct: number;
}

export function computeFlips(rows: SnapRow[], metrics: ItemMetrics[]): Flip[] {
  const medByItem = new Map(metrics.map((m) => [m.item_id, m.medianUnit]));
  const best = new Map<number, Flip>();
  for (const r of rows) {
    if (r.min_unit == null || r.min_unit <= 0) continue;
    const med = medByItem.get(r.item_id);
    if (!med || med <= 0) continue;
    const pct = r.min_unit / med;
    if (pct < 0.6) {
      const prev = best.get(r.item_id);
      if (!prev || pct < prev.pct) {
        best.set(r.item_id, {
          item_id: r.item_id,
          name: getItemName(r.item_id),
          quantity: r.cheapest_qty ?? 1,
          unit: r.min_unit,
          medianUnit: med,
          pct,
        });
      }
    }
  }
  return [...best.values()].sort((a, b) => a.pct - b.pct).slice(0, 40);
}

// ---------------------------------------------------------------------------
// Generar reporte (.md + .csv)
// ---------------------------------------------------------------------------
export async function generateReport(
  dateStr?: string
): Promise<{ mdPath: string; csvPath: string; htmlPath: string }> {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  mkdirSync(config.reportsDir, { recursive: true });

  const rows = loadRows(date);
  const metrics = computeMetrics(rows);
  if (metrics.length === 0) log.warn(`Sin datos para ${date}; se genera un reporte vacío.`);

  const top = [...metrics].sort((a, b) => b.opportunity - a.opportunity).slice(0, 30);

  const avgQtyGlobal = mean(metrics.map((m) => m.avgListedQty)) || 1;
  const oversaturated = metrics
    .filter((m) => m.avgListedQty > avgQtyGlobal * 1.5 && m.restocks <= 1 && m.minUnit < m.medianUnit * 0.8)
    .sort((a, b) => b.avgListedQty - a.avgListedQty)
    .slice(0, 15);

  const flips = computeFlips(rows, metrics);

  // Predicciones (IA) — las genera el servicio Python.
  const preds = getTopPredictions(20);
  const anomalies = getAnomalies(12);
  const modelAcc = getModelAccuracy(); // acierto de cada modelo (predictions_log)

  // Precios externos (timesaver) para el modo "combinado".
  const extMap = getExternalPricesMap(config.region);
  const extFacMed = (e: { horde: number | null; alliance: number | null; median: number | null }) =>
    config.faccion === "horde" ? e.horde ?? e.median : config.faccion === "alliance" ? e.alliance ?? e.median : e.median;
  const extList = [...extMap.values()]
    .map((e) => ({ item_id: e.item_id, median: extFacMed(e), c7: e.change_7d, c30: e.change_30d }))
    .filter((e) => e.median != null)
    .sort((a, b) => (b.median ?? 0) - (a.median ?? 0));

  // Asegurar nombres legibles para todo lo que se mostrara.
  await ensureNames([
    ...top.map((m) => m.item_id),
    ...oversaturated.map((m) => m.item_id),
    ...flips.map((f) => f.item_id),
    ...preds.map((p) => p.item_id),
    ...anomalies.map((p) => p.item_id),
    ...extList.map((e) => e.item_id),
  ]);
  for (const m of [...top, ...oversaturated]) m.name = getItemName(m.item_id);
  for (const f of flips) f.name = getItemName(f.item_id);

  const plan = top
    .filter((m) => m.medianUnit > 0)
    .slice(0, 10)
    .map((m) => {
      const expectedQty = Math.max(1, Math.round(Math.min(m.avgListedQty, 1 + m.restocks)));
      const potentialCopper = m.suggestedUnit * expectedQty;
      return { ...m, expectedQty, potentialCopper };
    });
  const totalPlanCopper = plan.reduce((a, p) => a + p.potentialCopper, 0);

  const data = {
    top,
    oversaturated,
    flips,
    plan,
    totalPlanCopper,
    metricsCount: metrics.length,
    snapshots: new Set(rows.map((r) => r.snapshot_hour)).size,
    preds,
    anomalies,
    modelAcc,
    extList,
  };

  const md = buildMarkdown(date, data);
  const mdPath = join(config.reportsDir, `reporte-${date}.md`);
  writeFileSync(mdPath, md, "utf8");

  const csvPath = join(config.reportsDir, `reporte-${date}.csv`);
  writeFileSync(csvPath, buildCsv(top), "utf8");

  const html = buildHtml(date, data);
  const htmlPath = join(config.reportsDir, `reporte-${date}.html`);
  writeFileSync(htmlPath, html, "utf8");

  recordReportRun(date, mdPath, csvPath);
  log.info(`Reporte generado: ${mdPath}, ${csvPath} y ${htmlPath}`);
  return { mdPath, csvPath, htmlPath };
}

function trendArrow(pct: number): string {
  if (pct > 3) return "▲";
  if (pct < -3) return "▼";
  return "▬";
}

function buildMarkdown(
  date: string,
  d: {
    top: ItemMetrics[];
    oversaturated: ItemMetrics[];
    flips: Flip[];
    plan: (ItemMetrics & { expectedQty: number; potentialCopper: number })[];
    totalPlanCopper: number;
    metricsCount: number;
    snapshots: number;
    preds: Prediction[];
    anomalies: Prediction[];
    modelAcc: ModelAccuracy[];
    extList: { item_id: number; median: number | null; c7: number | null; c30: number | null }[];
  }
): string {
  const L: string[] = [];
  L.push(`# Reporte de la Casa de Subastas — WoW: Forever`);
  L.push("");
  L.push(`**Fecha:** ${date}  `);
  L.push(`**Región:** ${config.region.toUpperCase()} · **Ruleset:** ${config.ruleset} · **Casa:** ${config.faccion}  `);
  L.push(`**Snapshots del día:** ${d.snapshots} · **Ítems analizados:** ${d.metricsCount}`);
  L.push("");
  L.push(`> Precios en **o**ro / **p**lata / **c**obre (1o = 100p = 10 000c). "Renov. stock" ≈ demanda (veces que entró stock nuevo). Con 1 solo snapshot muchas métricas (volatilidad, demanda) aún son 0; se enriquecen con las horas.`);
  L.push("");

  L.push(`## 🏆 Top 30 ítems por oportunidad de venta`);
  L.push("");
  if (d.top.length === 0) L.push("_Sin datos suficientes todavía._");
  else {
    L.push("| # | Ítem | Precio mín | Mediana | Vol. listado | Renov. | Volat. | Mejor hora | Precio sugerido |");
    L.push("|--:|------|-----------|---------|-------------|-------:|-------:|:----------:|-----------------|");
    d.top.forEach((m, i) =>
      L.push(
        `| ${i + 1} | ${m.name} | ${copperToGSC(m.minUnit)} | ${copperToGSC(m.medianUnit)} | ${m.avgListedQty.toFixed(0)} | ${m.restocks} | ${(m.volatility * 100).toFixed(0)}% | ${m.bestHour}:00 | ${copperToGSC(m.suggestedUnit)} |`
      )
    );
  }
  L.push("");

  L.push(`## ⚠️ Ítems sobresaturados (evitar)`);
  L.push("");
  if (d.oversaturated.length === 0) L.push("_Ninguno detectado con los datos actuales._");
  else {
    L.push("| Ítem | Vol. listado | Renov. | Precio mín | Mediana |");
    L.push("|------|-------------:|-------:|-----------|---------|");
    for (const m of d.oversaturated)
      L.push(`| ${m.name} | ${m.avgListedQty.toFixed(0)} | ${m.restocks} | ${copperToGSC(m.minUnit)} | ${copperToGSC(m.medianUnit)} |`);
  }
  L.push("");

  L.push(`## 💰 Posibles flips (precio mín < 60% de la mediana)`);
  L.push("");
  if (d.flips.length === 0) L.push("_Sin flips por debajo del 60% en este periodo._");
  else {
    L.push(`| Ítem | Cant. | Precio/u | Mediana/u | % mediana | Margen neto/u (−${(config.ahCut * 100).toFixed(0)}%) |`);
    L.push("|------|------:|----------|-----------|----------:|----------|");
    for (const f of d.flips)
      L.push(`| ${f.name} | ${f.quantity} | ${copperToGSC(f.unit)} | ${copperToGSC(f.medianUnit)} | ${(f.pct * 100).toFixed(0)}% | ${copperToGSC(Math.round(f.medianUnit * (1 - config.ahCut)) - f.unit)} |`);
  }
  L.push("");

  L.push(`## 🎯 Plan de venta — rumbo a la montura de nivel 40 (100 de oro)`);
  L.push("");
  if (d.plan.length === 0)
    L.push("_Aún no hay datos suficientes para recomendar ítems. Deja correr algunos snapshots._");
  else {
    L.push("Ítems recomendados para farmear/vender y estimación de oro por cada uno:");
    L.push("");
    L.push("| Ítem | Precio sugerido/u | Cant. esperada | Oro potencial |");
    L.push("|------|-------------------|---------------:|---------------|");
    for (const p of d.plan)
      L.push(`| ${p.name} | ${copperToGSC(p.suggestedUnit)} | ${p.expectedQty} | ${copperToGSC(p.potentialCopper)} |`);
    L.push("");
    const meta = 100 * 10000;
    const falta = Math.max(0, meta - d.totalPlanCopper);
    L.push(`**Potencial total estimado del plan:** ${copperToGSC(d.totalPlanCopper)}  `);
    L.push(
      `**Meta:** 100o — ${d.totalPlanCopper >= meta ? "✅ el plan alcanza la meta en un ciclo." : `faltarían ${copperToGSC(falta)} (repite el ciclo varios días o combina ítems).`}`
    );
  }
  L.push("");
  L.push(`## 🚨 Alertas / Anomalías`);
  L.push("");
  if (d.anomalies.length === 0) {
    L.push("_Sin anomalías detectadas (hace falta más historial)._");
  } else {
    L.push("| Ítem | Alerta | Mediana actual | Fuerza |");
    L.push("|------|--------|---------------|-------:|");
    for (const a of d.anomalies)
      L.push(`| ${getItemName(a.item_id)} | ${a.anomaly ?? ""} | ${copperToGSC(a.last_median)} | ${(a.anomaly_score ?? 0).toFixed(1)} |`);
  }
  L.push("");
  L.push(`## 🔮 Predicciones (IA)`);
  L.push("");
  if (d.preds.length === 0) {
    L.push("_El predictor aún no tiene historial suficiente. Se enriquece cada hora._");
  } else {
    L.push("| Ítem | Mediana actual | Predicción | Tendencia | Acción | Confianza | Modelo |");
    L.push("|------|---------------|-----------|--------------:|--------|----------:|--------|");
    for (const p of d.preds)
      L.push(
        `| ${getItemName(p.item_id)} | ${copperToGSC(p.last_median)} | ${copperToGSC(p.pred_median)} | ${trendArrow(p.trend_pct_day)} ${p.trend_pct_day.toFixed(1)}% | ${p.action} | ${(p.confidence * 100).toFixed(0)}% | ${p.model} |`
      );
  }
  L.push("");
  if (d.extList.length) {
    L.push(`## 🔗 Materiales externos (timesaver)`);
    L.push("");
    L.push("| Material | Mediana (" + config.faccion + ") | 7d | 30d |");
    L.push("|----------|---------|---:|----:|");
    for (const e of d.extList)
      L.push(`| ${getItemName(e.item_id)} | ${copperToGSC(e.median)} | ${e.c7 == null ? "—" : (e.c7 > 0 ? "+" : "") + e.c7 + "%"} | ${e.c30 == null ? "—" : (e.c30 > 0 ? "+" : "") + e.c30 + "%"} |`);
    L.push("");
  }
  L.push("---");
  L.push(`_Generado automáticamente el ${new Date().toISOString()}._`);
  return L.join("\n") + "\n";
}

function csvEscape(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
function buildCsv(top: ItemMetrics[]): string {
  const header = [
    "item_id", "nombre", "precio_min_cobre", "mediana_cobre", "vol_listado_prom",
    "subastas_prom", "renovaciones_stock", "volatilidad_pct", "mejor_hora",
    "precio_sugerido_cobre", "oportunidad",
  ].join(",");
  const lines = top.map((m) =>
    [
      m.item_id, csvEscape(m.name), m.minUnit, m.medianUnit, m.avgListedQty.toFixed(1),
      m.avgListings.toFixed(1), m.restocks, (m.volatility * 100).toFixed(1), m.bestHour,
      m.suggestedUnit, m.opportunity.toFixed(3),
    ].join(",")
  );
  return [header, ...lines].join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// Reporte HTML con estilo (tema WoW) — autocontenido, se abre en el navegador.
// ---------------------------------------------------------------------------
function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function copperToHtml(copper: number | null): string {
  if (copper == null) return `<span class="muted">—</span>`;
  const c = Math.max(0, Math.round(copper));
  const o = Math.floor(c / 10000);
  const p = Math.floor((c % 10000) / 100);
  const k = c % 100;
  const parts: string[] = [];
  if (o > 0) parts.push(`<span class="g">${o.toLocaleString("es-MX")}<i>o</i></span>`);
  if (p > 0 || o > 0) parts.push(`<span class="s">${p}<i>p</i></span>`);
  parts.push(`<span class="co">${k}<i>c</i></span>`);
  return `<span class="money">${parts.join(" ")}</span>`;
}

function actionClass(a: string): string {
  if (a.startsWith("COMPRAR")) return "a-buy";
  if (a.startsWith("VENDER")) return "a-sell";
  if (a.startsWith("ESPERAR")) return "a-wait";
  if (a.startsWith("SOBREOFERTA")) return "a-glut";
  return "a-hold";
}
// Tooltip con el detalle de oferta/liquidez (solo si el predictor lo calculó).
function supplyTitle(p: Prediction): string {
  if (p.sell_through == null && p.stock_delta == null) return "";
  const rot = p.sell_through != null ? `${(p.sell_through * 100).toFixed(0)}%` : "—";
  const delta = p.stock_delta != null ? (p.stock_delta >= 0 ? `+${p.stock_delta}` : `${p.stock_delta}`) : "—";
  const stale = p.stale_hours != null ? `${p.stale_hours} h` : "—";
  const tag = p.supply ? `${p.supply} · ` : "";
  return ` title="${tag}rotación ${rot} · stock última hora ${delta} · sin bajar ${stale}"`;
}
function trendHtml(pct: number): string {
  const cls = pct > 3 ? "t-up" : pct < -3 ? "t-down" : "t-flat";
  const arr = pct > 3 ? "▲" : pct < -3 ? "▼" : "▬";
  return `<span class="${cls}">${arr} ${pct.toFixed(1)}%</span>`;
}

function buildHtml(
  date: string,
  d: {
    top: ItemMetrics[];
    oversaturated: ItemMetrics[];
    flips: Flip[];
    plan: (ItemMetrics & { expectedQty: number; potentialCopper: number })[];
    totalPlanCopper: number;
    metricsCount: number;
    snapshots: number;
    preds: Prediction[];
    anomalies: Prediction[];
    modelAcc: ModelAccuracy[];
    extList: { item_id: number; median: number | null; c7: number | null; c30: number | null }[];
  }
): string {
  const meta = 100 * 10000;
  const pct = Math.min(100, Math.round((d.totalPlanCopper / meta) * 100));

  const pctH = (v: number | null) =>
    v == null ? `<span class="muted">—</span>` : `<span class="${v > 0 ? "t-up" : v < 0 ? "t-down" : "t-flat"}">${v > 0 ? "+" : ""}${v}%</span>`;
  const extRows = d.extList.length
    ? d.extList
        .map(
          (e) => `<tr>
      <td class="item">${escapeHtml(getItemName(e.item_id))}</td>
      <td>${copperToHtml(e.median)}</td>
      <td>${pctH(e.c7)}</td>
      <td>${pctH(e.c30)}</td>
    </tr>`
        )
        .join("")
    : `<tr><td colspan="4" class="empty">Sin datos externos importados. Genera el Buscador (importa de timesaver) para poblarlos.</td></tr>`;

  const predRows = d.preds.length
    ? d.preds
        .map(
          (p) => `<tr>
      <td class="item">${escapeHtml(getItemName(p.item_id))}</td>
      <td class="spk">${sparklineSvg(getSeries(p.item_id, config.faccion))}</td>
      <td>${copperToHtml(p.last_median)}</td>
      <td class="sug">${copperToHtml(p.pred_median)}</td>
      <td>${trendHtml(p.trend_pct_day)}</td>
      <td><span class="action ${actionClass(p.action)}"${supplyTitle(p)}>${escapeHtml(p.action)}</span></td>
      <td class="num">${(p.confidence * 100).toFixed(0)}%</td>
      <td class="muted">${p.n_points} pts · ${escapeHtml(p.model)}</td>
    </tr>`
        )
        .join("")
    : `<tr><td colspan="8" class="empty">El predictor aún no tiene historial suficiente. Se enriquece cada hora automáticamente.</td></tr>`;

  const anomClass = (a: string) =>
    a.startsWith("CHOLLO") || a.startsWith("BAJO") ? "a-buy" : a.startsWith("PICO") ? "a-sell" : "a-hold";
  const anomRows = d.anomalies.length
    ? d.anomalies
        .map(
          (a) => `<tr>
      <td class="item">${escapeHtml(getItemName(a.item_id))}</td>
      <td class="spk">${sparklineSvg(getSeries(a.item_id, config.faccion))}</td>
      <td><span class="action ${anomClass(a.anomaly ?? "")}">${escapeHtml(a.anomaly ?? "")}</span></td>
      <td>${copperToHtml(a.last_median)}</td>
      <td class="num">${(a.anomaly_score ?? 0).toFixed(1)}</td>
    </tr>`
        )
        .join("")
    : `<tr><td colspan="5" class="empty">Sin anomalías detectadas todavía (se necesita más historial).</td></tr>`;

  const modelLabel = (m: string) =>
    m === "ml-gboost" ? "Gradient Boosting" : m === "tendencia-lineal" ? "Tendencia lineal" : m;
  const accCard = !d.modelAcc.length
    ? `<section>
    <h2>🎯 Acierto del modelo (IA)</h2>
    <div class="card"><div class="empty">Aún recopilando: el acierto aparece cuando el predictor ha comparado sus predicciones con el precio real (tras 1–2 horas; fiable en ~1 día).</div></div>
  </section>`
    : `<section>
    <h2>🎯 Acierto del modelo (IA)</h2>
    <div class="card"><table>
      <thead><tr><th>Modelo</th><th>Error medio (MAPE)</th><th>Aciertos ≤10%</th><th>Calificadas</th></tr></thead>
      <tbody>${d.modelAcc
        .map(
          (a, i) => `<tr>
      <td class="item">${i === 0 ? "🏆 " : ""}${escapeHtml(modelLabel(a.model))}</td>
      <td class="num"><b>${a.mape}%</b></td>
      <td class="num">${a.within10}%</td>
      <td class="num">${a.n.toLocaleString("es-MX")}</td>
    </tr>`
        )
        .join("")}</tbody>
    </table></div>
    <div class="note">Compara cada predicción con el precio real de la hora siguiente (últimos 14 días). <b>MAPE</b> = error porcentual medio (más bajo = mejor); <b>Aciertos ≤10%</b> = % de predicciones que cayeron a menos del 10% del precio real. 🏆 = el que mejor acierta. La IA ya elige <b>por ítem</b> el modelo con menor error, así que esto mejora solo.</div>
  </section>`;

  const topRows = d.top
    .map(
      (m, i) => `<tr class="toprow" data-cost="${m.minUnit != null ? Math.max(0, Math.round(m.minUnit)) : -1}">
      <td class="num">${i + 1}</td>
      <td class="item">${escapeHtml(m.name)}</td>
      <td>${copperToHtml(m.minUnit)}</td>
      <td>${copperToHtml(m.medianUnit)}</td>
      <td class="num">${m.avgListedQty.toFixed(0)}</td>
      <td class="num">${m.restocks}</td>
      <td class="num">${(m.volatility * 100).toFixed(0)}%</td>
      <td class="num">${m.bestHour}:00</td>
      <td class="sug">${copperToHtml(m.suggestedUnit)}</td>
    </tr>`
    )
    .join("");

  const overRows = d.oversaturated.length
    ? d.oversaturated
        .map(
          (m) => `<tr>
      <td class="item">${escapeHtml(m.name)}</td>
      <td class="num">${m.avgListedQty.toFixed(0)}</td>
      <td class="num">${m.restocks}</td>
      <td>${copperToHtml(m.minUnit)}</td>
      <td>${copperToHtml(m.medianUnit)}</td>
    </tr>`
        )
        .join("")
    : `<tr><td colspan="5" class="empty">Ninguno detectado con los datos actuales.</td></tr>`;

  const flipRows = d.flips.length
    ? d.flips
        .map(
          (f) => `<tr class="fliprow" data-cost="${Math.max(0, Math.round(f.unit))}">
      <td class="item">${escapeHtml(f.name)}</td>
      <td class="num">${f.quantity}</td>
      <td>${copperToHtml(f.unit)}</td>
      <td>${copperToHtml(f.medianUnit)}</td>
      <td class="num"><span class="pill">${(f.pct * 100).toFixed(0)}%</span></td>
      <td class="profit">${copperToHtml(Math.round(f.medianUnit * (1 - config.ahCut)) - f.unit)}</td>
    </tr>`
        )
        .join("")
    : `<tr><td colspan="6" class="empty">Sin flips por debajo del 60% en este periodo.</td></tr>`;

  const planRows = d.plan.length
    ? d.plan
        .map(
          (p) => `<tr>
      <td class="item">${escapeHtml(p.name)}</td>
      <td class="sug">${copperToHtml(p.suggestedUnit)}</td>
      <td class="num">${p.expectedQty}</td>
      <td class="profit">${copperToHtml(p.potentialCopper)}</td>
    </tr>`
        )
        .join("")
    : `<tr><td colspan="4" class="empty">Aún no hay datos suficientes. Deja correr algunos snapshots.</td></tr>`;

  const metaMsg =
    d.totalPlanCopper >= meta
      ? `✅ El plan alcanza la meta en un ciclo.`
      : `Faltarían ${copperToHtml(Math.max(0, meta - d.totalPlanCopper))} — repite el ciclo varios días o combina ítems.`;

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Reporte Subastas ${date} — WoW: Forever</title>
<style>
  :root{
    --bg:#140f0a; --panel:#1e1812; --panel2:#241d15; --line:#3a2f20;
    --gold:#f4c430; --gold2:#ffe9a8; --text:#e8ddc8; --muted:#9a8f7a;
    --accent:#c8992e; --green:#8fd14f; --red:#e06c54; --blue:#5aa9e6;
  }
  *{box-sizing:border-box}
  body{
    margin:0; background:
      radial-gradient(1200px 500px at 50% -10%, #2a2012 0%, transparent 60%),
      var(--bg);
    color:var(--text); font-family:"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
    line-height:1.5; padding:0 16px 60px;
  }
  .wrap{max-width:1100px; margin:0 auto; position:relative}
  header{
    text-align:center; padding:34px 16px 22px; border-bottom:2px solid var(--line);
    margin-bottom:8px;
  }
  h1{
    margin:0 0 6px; font-size:30px; letter-spacing:.5px;
    color:var(--gold); text-shadow:0 2px 0 #000, 0 0 18px rgba(244,196,48,.25);
  }
  .meta{color:var(--muted); font-size:14px}
  .meta b{color:var(--gold2)}
  .goal{
    max-width:640px; margin:22px auto 6px; background:var(--panel);
    border:1px solid var(--line); border-radius:12px; padding:16px 18px;
    box-shadow:0 6px 20px rgba(0,0,0,.35);
  }
  .goal h3{margin:0 0 10px; font-size:15px; color:var(--gold2); font-weight:600; display:flex; align-items:center; gap:7px; flex-wrap:wrap}
  .goal h3 input{width:92px; background:#0e0a06; border:1px solid var(--line); color:var(--gold2);
    border-radius:8px; padding:5px 9px; font-size:16px; font-weight:800; text-align:right}
  .goal h3 input:focus{border-color:var(--gold); outline:none}
  .bar{height:20px; background:#0e0a06; border:1px solid var(--line); border-radius:10px; overflow:hidden}
  .fill{height:100%; width:${pct}%;
    background:linear-gradient(90deg,#a8751b,#f4c430,#ffe9a8);
    box-shadow:0 0 14px rgba(244,196,48,.5); transition:width .6s}
  .goal .sub{display:flex; justify-content:space-between; margin-top:8px; font-size:13px; color:var(--muted)}
  section{margin:30px 0}
  h2{
    font-size:19px; color:var(--gold); margin:0 0 12px;
    padding-bottom:8px; border-bottom:1px solid var(--line);
  }
  .card{background:var(--panel); border:1px solid var(--line); border-radius:12px; overflow:hidden;
    box-shadow:0 6px 20px rgba(0,0,0,.3)}
  table{width:100%; border-collapse:collapse; font-size:13.5px}
  thead th{
    background:var(--panel2); color:var(--gold2); text-align:left; font-weight:600;
    padding:11px 12px; position:sticky; top:0; border-bottom:1px solid var(--line); white-space:nowrap;
  }
  td{padding:9px 12px; border-bottom:1px solid #2a2218}
  tbody tr:nth-child(even){background:rgba(255,255,255,.015)}
  tbody tr:hover{background:rgba(244,196,48,.07)}
  .num{text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap}
  .item{font-weight:600; color:var(--gold2)}
  .sug{font-weight:700}
  .profit{color:var(--green); font-weight:600}
  .empty{color:var(--muted); text-align:center; padding:18px}
  .pill{display:inline-block; padding:2px 8px; border-radius:10px; background:rgba(224,108,84,.18);
    color:var(--red); font-weight:700; font-size:12px}
  .money{white-space:nowrap}
  .money i{font-style:normal; font-size:.78em; opacity:.7; margin-left:1px}
  .money .g{color:var(--gold)}
  .money .s{color:#cdd3da}
  .money .co{color:#e0a06b}
  .muted{color:var(--muted)}
  .note{background:var(--panel); border:1px solid var(--line); border-left:3px solid var(--accent);
    border-radius:8px; padding:12px 14px; color:var(--muted); font-size:13px; margin:14px 0 0}
  .plan-wrap{border:1px solid var(--gold); box-shadow:0 0 22px rgba(244,196,48,.12)}
  .total{display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;
    padding:14px 16px; background:var(--panel2); font-size:15px}
  .total .big{color:var(--gold); font-weight:800; font-size:18px}
  .action{display:inline-block; padding:2px 9px; border-radius:9px; font-weight:700; font-size:12px; white-space:nowrap}
  .a-buy{background:rgba(143,209,79,.18); color:var(--green)}
  .a-sell{background:rgba(224,108,84,.18); color:var(--red)}
  .a-wait{background:rgba(244,196,48,.18); color:var(--gold)}
  .a-hold{background:rgba(255,255,255,.07); color:var(--muted)}
  .a-glut{background:rgba(224,108,84,.14); color:#e8a37a; border:1px solid rgba(224,108,84,.4)}
  .t-up{color:var(--green); font-weight:700}
  .t-down{color:var(--red); font-weight:700}
  .t-flat{color:var(--muted)}
  .pred-wrap{border:1px solid #5aa9e6; box-shadow:0 0 22px rgba(90,169,230,.12)}
  .spk{width:116px} .spark{vertical-align:middle; display:block}
  .switch{position:absolute;top:14px;right:0;display:flex;align-items:center;gap:6px;background:var(--panel);border:1px solid var(--line);border-radius:30px;padding:4px;z-index:9}
  .switch .opt{cursor:pointer;padding:6px 13px;border-radius:24px;font-size:12.5px;font-weight:700;color:var(--muted);white-space:nowrap}
  .switch .opt.active{background:linear-gradient(180deg,#3a2c12,#241a0c);color:var(--gold);box-shadow:0 0 12px rgba(244,196,48,.2)}
  .ext-section{display:none} body.combinado .ext-section{display:block}
  .budget{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:2px 2px 12px;font-size:13px;color:var(--muted)}
  .budget .blabel{font-weight:700;color:var(--gold2);white-space:nowrap}
  .budget .chips{display:flex;gap:6px;flex-wrap:wrap}
  .budget .chip{cursor:pointer;appearance:none;margin:0;font-family:inherit;line-height:1.1;border:1px solid var(--line);background:var(--panel);color:var(--text);padding:5px 11px;border-radius:20px;font-weight:700;font-size:12px;white-space:nowrap;transition:border-color .15s,background .15s}
  .budget .chip:hover{border-color:var(--gold)}
  .budget .chip:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
  .budget .chip.active{background:linear-gradient(180deg,#3a2c12,#241a0c);border-color:var(--gold);color:var(--gold)}
  .budget .brange{display:flex;align-items:center;gap:5px;white-space:nowrap}
  .budget .brange input{width:58px;background:#0e0a06;border:1px solid var(--line);color:var(--text);border-radius:7px;padding:5px 7px;font-size:13px;text-align:right}
  .budget .brange input:focus{border-color:var(--gold);outline:none}
  .budget .bcount{color:var(--gold2);font-weight:700}
  ${MONEY_CSS}
  footer{text-align:center; color:var(--muted); font-size:12px; margin-top:34px}
  @media(max-width:720px){ table{font-size:12px} td,thead th{padding:7px 8px} h1{font-size:24px} .budget .chip{padding:8px 13px} .budget .brange input{padding:8px 9px} }
  @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
</style>
</head>
<body>
<div class="wrap">
  <div class="switch">
    <div class="opt active" id="optN" onclick="setModo('nuestros')">📊 Nuestros</div>
    <div class="opt" id="optC" onclick="setModo('combinado')">🔗 Combinado</div>
  </div>
  <header>
    <h1>⚔️ Casa de Subastas — WoW: Forever</h1>
    <div class="meta">
      <b>${date}</b> · Región <b>${config.region.toUpperCase()}</b> · Ruleset <b>${escapeHtml(config.ruleset)}</b> · Casa <b>${escapeHtml(config.faccion)}</b><br>
      ${d.snapshots} snapshot(s) del día · ${d.metricsCount.toLocaleString("es-MX")} ítems analizados
    </div>
    <div class="goal">
      <h3>🐎 Mi meta de oro:
        <input id="metaInput" type="number" min="1" step="1" value="100" inputmode="numeric">
        <span class="money"><span class="g">o</span></span>
      </h3>
      <div class="bar"><div class="fill" id="metaFill"></div></div>
      <div class="sub"><span>Potencial del plan: ${copperToHtml(d.totalPlanCopper)}</span><span id="metaPct">${pct}% de 100o</span></div>
    </div>
  </header>

  <section>
    <h2>🏆 Top 30 ítems por oportunidad de venta</h2>
    <div class="budget" id="topBudget">
      <span class="blabel">💰 Puedo gastar:</span>
      <div class="chips">
        <button type="button" class="chip" data-min="0" data-max="50">≤50o</button>
        <button type="button" class="chip" data-min="50" data-max="200">50–200o</button>
        <button type="button" class="chip" data-min="200" data-max="500">200–500o</button>
        <button type="button" class="chip" data-min="500" data-max="1000">500–1000o</button>
        <button type="button" class="chip" data-min="1000" data-max="">1000o+</button>
        <button type="button" class="chip active" data-min="" data-max="">Todo</button>
      </div>
      ${moneyRangeHtml("tb")}
      <span class="bcount" id="topCount"></span>
    </div>
    <div class="card"><table>
      <thead><tr>
        <th>#</th><th>Ítem</th><th>Precio mín</th><th>Mediana</th><th>Vol. listado</th>
        <th>Renov.</th><th>Volat.</th><th>Mejor hora</th><th>Sugerido</th>
      </tr></thead>
      <tbody id="topBody">${topRows}</tbody>
    </table></div>
    <div class="note">El <b>Precio mín</b> es lo que te costaría comprarlo ahora. Ajusta <b>"Puedo gastar"</b> para ver solo lo que te alcanza (se queda guardado).</div>
  </section>

  <section>
    <h2>🎯 Plan de venta — rumbo a la montura</h2>
    <div class="card plan-wrap"><table>
      <thead><tr><th>Ítem</th><th>Precio sugerido/u</th><th>Cant. esperada</th><th>Oro potencial</th></tr></thead>
      <tbody>${planRows}</tbody>
    </table>
    <div class="total"><span>Potencial total estimado</span><span class="big">${copperToHtml(d.totalPlanCopper)}</span></div>
    </div>
    <div class="note" id="metaMsg">${metaMsg}</div>
  </section>

  <section>
    <h2>🚨 Alertas / Anomalías</h2>
    <div class="card"><table>
      <thead><tr>
        <th>Ítem</th><th>Histórico</th><th>Alerta</th><th>Mediana actual</th><th>Fuerza</th>
      </tr></thead>
      <tbody>${anomRows}</tbody>
    </table></div>
    <div class="note">Detecta precios fuera de lo normal comparando con el historial del ítem: <b class="a-buy action">CHOLLO</b> = cómpralo barato para revender; <b class="a-sell action">PICO</b> = buen momento para vender.</div>
  </section>

  ${accCard}

  <section>
    <h2>🔮 Predicciones (IA)</h2>
    <div class="card pred-wrap"><table>
      <thead><tr>
        <th>Ítem</th><th>Histórico</th><th>Mediana actual</th><th>Predicción</th><th>Tendencia</th>
        <th>Acción</th><th>Confianza</th><th>Datos</th>
      </tr></thead>
      <tbody>${predRows}</tbody>
    </table></div>
    <div class="note">La IA aprende del historial: con pocos datos marca casi todo "ESTABLE / confianza baja" y acierta más cada día. Acción: <b class="a-buy action">COMPRAR</b> = por debajo de su valor; <b class="a-sell action">VENDER</b> = va a bajar; <b class="a-wait action">ESPERAR</b> = va a subir; <b class="a-glut action">SOBREOFERTA</b> = el stock crece y casi nada se vende (aunque el precio parezca bueno, no se mueve).</div>
  </section>

  <section>
    <h2>💰 Posibles flips (precio mín &lt; 60% de la mediana)</h2>
    <div class="budget" id="flipBudget">
      <span class="blabel">💰 Puedo gastar:</span>
      <div class="chips">
        <button type="button" class="chip" data-min="0" data-max="1">≤1o</button>
        <button type="button" class="chip" data-min="1" data-max="5">1–5o</button>
        <button type="button" class="chip" data-min="5" data-max="11">5–11o</button>
        <button type="button" class="chip" data-min="11" data-max="50">11–50o</button>
        <button type="button" class="chip active" data-min="" data-max="">Todo</button>
      </div>
      ${moneyRangeHtml("fb")}
      <span class="bcount" id="flipCount"></span>
    </div>
    <div class="card"><table>
      <thead><tr><th>Ítem</th><th>Cant.</th><th>Precio/u</th><th>Mediana/u</th><th>% mediana</th><th>Margen neto/u</th></tr></thead>
      <tbody id="flipBody">${flipRows}</tbody>
    </table></div>
    <div class="note">Compra al <b>Precio/u</b> y revende hacia la <b>Mediana/u</b>. El <b>Margen neto/u</b> ya descuenta la comisión de la Casa (${(config.ahCut * 100).toFixed(0)}% al vender). Ajusta <b>"Puedo gastar"</b> para ver solo lo que te alcanza ahora (se queda guardado).</div>
  </section>

  <section>
    <h2>⚠️ Ítems sobresaturados (evitar)</h2>
    <div class="card"><table>
      <thead><tr><th>Ítem</th><th>Vol. listado</th><th>Renov.</th><th>Precio mín</th><th>Mediana</th></tr></thead>
      <tbody>${overRows}</tbody>
    </table></div>
  </section>

  <section class="ext-section">
    <h2>🔗 Materiales externos (timesaver) — solo en modo Combinado</h2>
    <div class="card"><table>
      <thead><tr><th>Material</th><th>Mediana (${escapeHtml(config.faccion)})</th><th>7 días</th><th>30 días</th></tr></thead>
      <tbody>${extRows}</tbody>
    </table></div>
    <div class="note">Precios de materiales de timesaver.gg (los que no capturamos por las ventanas de commodities). Cámbialo con el switch de arriba.</div>
  </section>

  <div class="note">
    Precios en <span class="money"><span class="g">oro</span> <span class="s">plata</span> <span class="co">cobre</span></span>
    (1o = 100p = 10 000c). "Renov." ≈ demanda (veces que entró stock nuevo).
    Con un solo snapshot, volatilidad / renovación / mejor hora salen en 0 y se enriquecen con las horas.
  </div>

  <footer>Generado automáticamente el ${new Date().toISOString()} · WoW: Forever AH Monitor</footer>
</div>
<script>
  ${MONEY_JS}
  var modo="nuestros";
  try{ modo=localStorage.getItem("wowforever_modo")||"nuestros"; }catch(e){}
  function setModo(m){
    modo=m;
    try{ localStorage.setItem("wowforever_modo",m); }catch(e){}
    document.body.classList.toggle("combinado", m==="combinado");
    document.getElementById("optN").classList.toggle("active", m==="nuestros");
    document.getElementById("optC").classList.toggle("active", m==="combinado");
  }
  setModo(modo);

  // --- Limitador de presupuesto para los "Posibles flips" (compra) ---
  var fbudget = { min: null, max: null };
  try {
    var fsaved = JSON.parse(localStorage.getItem("wowforever_flip_budget") || "null");
    if(fsaved){ fbudget.min=fsaved.min; fbudget.max=fsaved.max; }
  } catch(e){}
  function applyFlipBudget(){
    var rows=document.querySelectorAll(".fliprow"), shown=0;
    for(var i=0;i<rows.length;i++){
      var c=Number(rows[i].getAttribute("data-cost"));
      var ok=true;
      if(fbudget.min!=null && c<fbudget.min) ok=false;
      if(fbudget.max!=null && c>fbudget.max) ok=false;
      rows[i].style.display = ok ? "" : "none";
      if(ok) shown++;
    }
    var el=document.getElementById("flipCount");
    if(!rows.length){ el.textContent=""; return; }
    if(fbudget.min==null && fbudget.max==null){ el.textContent=""; return; }
    var rango = mnyRango(fbudget.min, fbudget.max);
    el.textContent = shown===0 ? ("Nada entre "+rango+" — sube el máximo") : (shown+" dentro de "+rango);
  }
  function fSyncChips(){
    var chips=document.querySelectorAll("#flipBudget .chip");
    for(var i=0;i<chips.length;i++){
      var dm=chips[i].getAttribute("data-min"), dx=chips[i].getAttribute("data-max");
      var cm = dm===""? null : Math.round(Number(dm)*10000);
      var cx = dx===""? null : Math.round(Number(dx)*10000);
      chips[i].classList.toggle("active", cm===fbudget.min && cx===fbudget.max);
    }
  }
  function fSave(){ try{ localStorage.setItem("wowforever_flip_budget", JSON.stringify(fbudget)); }catch(e){} }
  var fchips=document.querySelectorAll("#flipBudget .chip");
  for(var fi=0;fi<fchips.length;fi++){
    fchips[fi].addEventListener("click", function(){
      var dm=this.getAttribute("data-min"), dx=this.getAttribute("data-max");
      fbudget.min = dm===""? null : Math.round(Number(dm)*10000);
      fbudget.max = dx===""? null : Math.round(Number(dx)*10000);
      mnyWrite("fb","min",fbudget.min); mnyWrite("fb","max",fbudget.max);
      fSave(); fSyncChips(); applyFlipBudget();
    });
  }
  mnyAttach("fb", function(){
    fbudget.min = mnyRead("fb","min"); fbudget.max = mnyRead("fb","max");
    fSave(); fSyncChips(); applyFlipBudget();
  });
  mnyWrite("fb","min",fbudget.min); mnyWrite("fb","max",fbudget.max);
  fSyncChips(); applyFlipBudget();

  // --- Meta de oro editable (se guarda en el navegador) ---
  var PLAN_COPPER = ${d.totalPlanCopper};
  function oroTxt(c){
    c=Math.max(0,Math.round(c));
    var g=Math.floor(c/10000), s=Math.floor((c%10000)/100), co=c%100, out=[];
    if(g) out.push(g.toLocaleString("es-MX")+"o");
    if(s) out.push(s+"p");
    if(co || !out.length) out.push(co+"c");
    return out.join(" ");
  }
  var metaOro = 100;
  try{ var _m=localStorage.getItem("wowforever_meta_oro"); if(_m!=null && !isNaN(Number(_m)) && Number(_m)>0) metaOro=Number(_m); }catch(e){}
  function renderMeta(){
    var metaC = metaOro*10000;
    var pct = metaC>0 ? Math.min(100, Math.round(PLAN_COPPER/metaC*100)) : 0;
    var fill=document.getElementById("metaFill"); if(fill) fill.style.width=pct+"%";
    var ps=document.getElementById("metaPct"); if(ps) ps.textContent = pct+"% de "+metaOro.toLocaleString("es-MX")+"o";
    var msg=document.getElementById("metaMsg");
    if(msg) msg.innerHTML = PLAN_COPPER>=metaC
      ? "✅ El plan alcanza la meta en un ciclo."
      : "Faltarían <b>"+oroTxt(metaC-PLAN_COPPER)+"</b> — repite el ciclo varios días o combina ítems.";
    var mi=document.getElementById("metaInput"); if(mi && document.activeElement!==mi) mi.value=metaOro;
  }
  var _mi=document.getElementById("metaInput");
  if(_mi){
    _mi.addEventListener("input", function(){
      var v=Number(this.value);
      if(this.value==="" || isNaN(v) || v<=0){ return; }
      metaOro=Math.round(v);
      try{ localStorage.setItem("wowforever_meta_oro", String(metaOro)); }catch(e){}
      renderMeta();
    });
  }
  renderMeta();

  // --- Ajustador de oro para el Top 30 (filtra por "Precio mín") ---
  var tbudget = { min: null, max: null };
  try{
    var _ts=JSON.parse(localStorage.getItem("wowforever_top_budget")||"null");
    if(_ts){ tbudget.min=_ts.min; tbudget.max=_ts.max; }
  }catch(e){}
  function applyTopBudget(){
    var rows=document.querySelectorAll(".toprow"), shown=0, filtra=(tbudget.min!=null||tbudget.max!=null);
    for(var i=0;i<rows.length;i++){
      var c=Number(rows[i].getAttribute("data-cost"));
      var ok=true;
      if(c>=0){
        if(tbudget.min!=null && c<tbudget.min) ok=false;
        if(tbudget.max!=null && c>tbudget.max) ok=false;
      } // coste desconocido (-1) siempre pasa
      rows[i].style.display = ok ? "" : "none";
      if(ok) shown++;
    }
    var el=document.getElementById("topCount");
    if(!el) return;
    if(!filtra){ el.textContent=""; return; }
    var rango = mnyRango(tbudget.min, tbudget.max);
    el.textContent = shown===0 ? ("Nada entre "+rango+" — sube el máximo") : (shown+" dentro de "+rango);
  }
  function tSyncChips(){
    var chips=document.querySelectorAll("#topBudget .chip");
    for(var i=0;i<chips.length;i++){
      var dm=chips[i].getAttribute("data-min"), dx=chips[i].getAttribute("data-max");
      var cm = dm===""? null : Math.round(Number(dm)*10000);
      var cx = dx===""? null : Math.round(Number(dx)*10000);
      chips[i].classList.toggle("active", cm===tbudget.min && cx===tbudget.max);
    }
  }
  function tSave(){ try{ localStorage.setItem("wowforever_top_budget", JSON.stringify(tbudget)); }catch(e){} }
  var tchips=document.querySelectorAll("#topBudget .chip");
  for(var ti=0;ti<tchips.length;ti++){
    tchips[ti].addEventListener("click", function(){
      var dm=this.getAttribute("data-min"), dx=this.getAttribute("data-max");
      tbudget.min = dm===""? null : Math.round(Number(dm)*10000);
      tbudget.max = dx===""? null : Math.round(Number(dx)*10000);
      mnyWrite("tb","min",tbudget.min); mnyWrite("tb","max",tbudget.max);
      tSave(); tSyncChips(); applyTopBudget();
    });
  }
  mnyAttach("tb", function(){
    tbudget.min = mnyRead("tb","min"); tbudget.max = mnyRead("tb","max");
    tSave(); tSyncChips(); applyTopBudget();
  });
  mnyWrite("tb","min",tbudget.min); mnyWrite("tb","max",tbudget.max);
  tSyncChips(); applyTopBudget();
</script>
</body>
</html>`;
}
