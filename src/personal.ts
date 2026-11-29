import { config } from "./config.js";
import { log } from "./logger.js";
import { db, upsertItem, getItemVendor, recordReportRun, getPredictionsMap, getSeries, getExternalPricesMap, type Prediction } from "./db.js";
import { getItem } from "./blizzard.js";
import { sparklineSvg } from "./viz.js";
import { type CatalogItem } from "./catalog.js";
import { getProfile, type Profile } from "./profiles.js";
import { moneyRangeHtml, MONEY_CSS, MONEY_JS } from "./money.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// --- dinero ---
function copperToHtml(c: number | null): string {
  if (c == null) return `<span class="muted">—</span>`;
  c = Math.max(0, Math.round(c));
  const o = Math.floor(c / 10000), p = Math.floor((c % 10000) / 100), k = c % 100;
  const parts: string[] = [];
  if (o > 0) parts.push(`<span class="g">${o.toLocaleString("es-MX")}<i>o</i></span>`);
  if (p > 0 || o > 0) parts.push(`<span class="s">${p}<i>p</i></span>`);
  parts.push(`<span class="co">${k}<i>c</i></span>`);
  return `<span class="money">${parts.join(" ")}</span>`;
}
function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

interface Market {
  min: number | null;
  median: number | null;
  listings: number;
  qty: number;
  hasMarket: boolean;
}

type EnrichedItem = CatalogItem & {
  m: Market;
  sug: number | null;
  sugEst: boolean;         // true = sugerido estimado desde timesaver (no captura propia)
  vendor: number | null;
  pred: Prediction | null;
  extMed: number | null;   // mediana externa (timesaver) para la facción
  c7: number | null;
  c30: number | null;
  cost: number | null;     // coste estimado de materiales (solo crafteos)
  costFull: boolean;       // true = todos los materiales tenían precio
  margen: number | null;   // sug - cost (solo si costFull)
};

function pctHtml(v: number | null): string {
  if (v == null) return `<span class="muted">—</span>`;
  const cls = v > 0 ? "t-up" : v < 0 ? "t-down" : "t-flat";
  return `<span class="${cls}">${v > 0 ? "+" : ""}${v}%</span>`;
}

function margenHtml(e: EnrichedItem): string {
  if (e.tipo !== "craft") return "";
  if (e.cost == null) return "";
  if (e.margen == null) {
    return ` &nbsp; 🧮 <b>Mats:</b> ${copperToHtml(e.cost)}${e.costFull ? "" : "+"} <span class="muted">(margen pendiente)</span>`;
  }
  const cls = e.margen > 0 ? "t-up" : e.margen < 0 ? "t-down" : "t-flat";
  return ` &nbsp; 🧮 <b>Mats:</b> ${copperToHtml(e.cost)} → <b>Margen neto:</b> <span class="${cls}">${copperToHtml(e.margen)}/u</span> <span class="muted">(−${(config.ahCut * 100).toFixed(0)}% Casa)</span>`;
}

function predHtml(pred: Prediction | null): string {
  if (!pred || pred.pred_median == null) return "";
  const arrow = pred.trend_pct_day > 3 ? "▲" : pred.trend_pct_day < -3 ? "▼" : "▬";
  let s = ` &nbsp; 🔮 <b>IA:</b> ${copperToHtml(pred.pred_median)} ${arrow}${pred.trend_pct_day.toFixed(0)}% · <b>${escapeHtml(pred.action)}</b>`;
  if (pred.anomaly) s += ` &nbsp; 🚨 <b>${escapeHtml(pred.anomaly)}</b>`;
  return s;
}

function marketFor(itemId: number, date: string): Market {
  const r = db
    .prepare(
      `SELECT min_unit, median_unit, listings, quantity_total
         FROM snapshots
        WHERE item_id=? AND substr(snapshot_hour,1,10)=? AND faccion=?
        ORDER BY snapshot_hour DESC LIMIT 1`
    )
    .get(itemId, date, config.faccion) as
    | { min_unit: number | null; median_unit: number | null; listings: number; quantity_total: number }
    | undefined;
  if (!r) return { min: null, median: null, listings: 0, qty: 0, hasMarket: false };
  return { min: r.min_unit, median: r.median_unit, listings: r.listings, qty: r.quantity_total, hasMarket: true };
}

function suggested(m: Market): number | null {
  if (m.median && m.median > 0) return Math.max(Math.round((m.min ?? m.median) * 1.02), Math.round(m.median * 0.9));
  if (m.min && m.min > 0) return m.min;
  return null;
}

// Resuelve vendor_sell (y nombre) de los items del catálogo que no tengamos.
async function ensureVendor(items: CatalogItem[]): Promise<void> {
  for (const it of items) {
    if (getItemVendor(it.id) != null) continue;
    try {
      const item = await getItem(it.id);
      upsertItem({
        item_id: it.id, name: it.nombre, locale: config.locale,
        quality: item?.quality?.name ?? null, item_class: item?.item_class?.name ?? null,
        vendor_sell: item?.sell_price != null ? Number(item.sell_price) : null,
      });
    } catch { /* ignora */ }
  }
}

export async function generatePersonalReport(
  dateStr?: string,
  profileId?: string,
  userId?: string | null
): Promise<{ htmlPath: string; mdPath: string }> {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  const profile = getProfile(profileId, userId);
  mkdirSync(config.reportsDir, { recursive: true });
  await ensureVendor(profile.catalog);
  const predMap = getPredictionsMap();
  const ext = getExternalPricesMap(config.region);
  const extMedian = (e: { horde: number | null; alliance: number | null; median: number | null }) =>
    config.faccion === "horde" ? e.horde ?? e.median : config.faccion === "alliance" ? e.alliance ?? e.median : e.median;

  // Enriquecer cada item con mercado + predicción IA + precio externo
  const enriched = profile.catalog.map((it) => {
    const m = marketFor(it.id, date);
    const vendor = getItemVendor(it.id);
    const pred = predMap.get(it.id) ?? null;
    const e = ext.get(it.id);
    const extMed = e ? extMedian(e) : null;
    // Sugerido: primero con nuestra captura; si no hay, caemos a la mediana de
    // timesaver (subcotizada ~5%) para que la fila sea accionable hoy.
    const sugOwn = suggested(m);
    const sug = sugOwn ?? (extMed && extMed > 0 ? Math.round(extMed * 0.95) : null);
    const sugEst = sugOwn == null && sug != null;
    // Coste de materiales (crafteos): precio por unidad de cada reactivo × cantidad.
    let cost: number | null = null;
    let costFull = false;
    if (it.tipo === "craft" && it.reagents && it.reagents.length) {
      let acc = 0, faltan = 0;
      for (const r of it.reagents) {
        const rm = marketFor(r.id, date);
        const re = ext.get(r.id);
        const price = rm.median ?? rm.min ?? (re ? extMedian(re) : null);
        if (price != null && price > 0) acc += price * r.qty;
        else faltan++;
      }
      cost = acc > 0 ? acc : null;
      costFull = faltan === 0 && cost != null;
    }
    // Margen NETO: lo que cobras tras la comisión de la Casa (sug·(1−corte)) menos materiales.
    const margen = costFull && sug != null && cost != null ? Math.round(sug * (1 - config.ahCut)) - cost : null;
    return { ...it, m, sug, sugEst, vendor, pred, extMed, c7: e?.change_7d ?? null, c30: e?.change_30d ?? null, cost, costFull, margen };
  });

  const conMercado = enriched.filter((e) => e.m.hasMarket).length;

  // Foco: lo que puedes producir YA, ordenado por valor sugerido (o vendor si no hay mercado)
  const foco = enriched
    .filter((e) => e.enTuNivel)
    .map((e) => ({ e, val: e.sug ?? e.vendor ?? 0 }))
    .sort((a, b) => b.val - a.val)
    .slice(0, 8)
    .map((x) => x.e);

  const html = buildHtml(date, profile, enriched, foco, conMercado);
  const htmlPath = join(config.reportsDir, `plan-personal-${profile.id}-${date}.html`);
  writeFileSync(htmlPath, html, "utf8");

  const md = buildMd(date, profile, enriched, foco, conMercado);
  const mdPath = join(config.reportsDir, `plan-personal-${profile.id}-${date}.md`);
  writeFileSync(mdPath, md, "utf8");

  recordReportRun(`${date}-personal-${profile.id}`, mdPath, htmlPath);
  log.info(`Plan personal (${profile.nombre}) generado: ${htmlPath} y ${mdPath}`);
  return { htmlPath, mdPath };
}

// Orden de categorías = el orden en que aparecen en el catálogo del perfil.
function categoriasDe(items: EnrichedItem[]): string[] {
  const seen: string[] = [];
  for (const i of items) if (!seen.includes(i.categoria)) seen.push(i.categoria);
  return seen;
}

function buildHtml(
  date: string,
  profile: Profile,
  items: EnrichedItem[],
  foco: EnrichedItem[],
  conMercado: number
): string {
  const planHtml = profile.plan.map(
    (p) => `<div class="step"><h4>${escapeHtml(p.titulo)}</h4><p>${escapeHtml(p.detalle)}</p></div>`
  ).join("");

  const focoHtml = foco
    .map(
      (e) => `<li><b>${escapeHtml(e.nombre)}</b> — ${e.sug ? `${e.sugEst ? "≈ " : ""}sugerido ${copperToHtml(e.sug)}/u${e.sugEst ? " <span class=\"muted\">(ref. timesaver)</span>" : ""}` : (e.vendor ? `aún sin mercado (vendor ${copperToHtml(e.vendor)})` : "sin datos")}</li>`
    )
    .join("");

  const secciones = categoriasDe(items).map((cat) => {
    const list = items.filter((i) => i.categoria === cat);
    if (list.length === 0) return "";
    const rows = list
      .map((e) => {
        const badge = e.enTuNivel
          ? ""
          : ` <span class="badge">sube nivel</span>`;
        const pila = e.sug ? copperToHtml(e.sug * 20) : `<span class="muted">—</span>`;
        const liq = e.m.hasMarket ? `${e.m.listings} (${e.m.qty} u)` : `<span class="muted">pendiente</span>`;
        // Coste de inversión para el limitador: materiales del crafteo (cobre).
        // 0 = gratis (se farmea / recolecta) · -1 = crafteo con coste aún desconocido.
        const costVal = e.tipo === "craft"
          ? (e.cost != null ? Math.max(0, Math.round(e.cost)) : -1)
          : 0;
        return `<tr class="main planrow" data-cost="${costVal}">
          <td class="item">${escapeHtml(e.nombre)}${badge}</td>
          <td class="spk">${sparklineSvg(getSeries(e.id, config.faccion))}</td>
          <td>${copperToHtml(e.m.min)}</td>
          <td>${copperToHtml(e.m.median)}</td>
          <td class="ext">${copperToHtml(e.extMed)}</td>
          <td class="ext">${pctHtml(e.c7)}</td>
          <td class="ext">${pctHtml(e.c30)}</td>
          <td class="sug">${e.sug ? `${e.sugEst ? `<span class="est" title="Estimado con la mediana de timesaver; aún sin captura propia">≈ </span>` : ""}${copperToHtml(e.sug)}` : `<span class="muted">—</span>`}</td>
          <td>${pila}</td>
          <td class="num">${liq}</td>
        </tr>
        <tr class="detail"><td colspan="10">📍 <b>Dónde:</b> ${escapeHtml(e.donde)} &nbsp; 💰 <b>Vender:</b> ${escapeHtml(e.comoVender)}${margenHtml(e)}${predHtml(e.pred)}</td></tr>`;
      })
      .join("");
    return `<section class="plansec">
      <h2>${escapeHtml(cat)}</h2>
      <div class="card"><table>
        <thead><tr><th>Ítem</th><th>Histórico</th><th>Precio mín</th><th>Mediana</th><th class="ext">Mediana (timesaver)</th><th class="ext">7d</th><th class="ext">30d</th><th>Sugerido/u</th><th>Pila ×20</th><th>Listados</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </section>`;
  }).join("");

  const aviso =
    conMercado === 0
      ? `<div class="warn">⚠️ En este momento no hay precios de materiales (los "commodities" —menas, tela, pescado— se publican por ventanas en Forever). Las columnas de precio se llenan solas en cuanto un snapshot caiga dentro de una ventana poblada (normalmente cerca del cambio de hora). La guía de farmeo de abajo ya está completa.</div>`
      : `<div class="note">${conMercado} de ${items.length} ítems del catálogo tienen precio de mercado hoy.</div>`;

  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Plan de venta ${date} — ${escapeHtml(profile.clase)} nv ${profile.nivel}</title>
<style>
  :root{--bg:#140f0a;--panel:#1e1812;--panel2:#241d15;--line:#3a2f20;--gold:#f4c430;--gold2:#ffe9a8;--text:#e8ddc8;--muted:#9a8f7a;--green:#8fd14f;--red:#e06c54;--blue:#6cc0ff}
  *{box-sizing:border-box} body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#2a2012 0,transparent 60%),var(--bg);color:var(--text);font-family:"Segoe UI",Roboto,Arial,sans-serif;line-height:1.5;padding:0 16px 60px}
  .wrap{max-width:1050px;margin:0 auto;position:relative}
  .switch{position:absolute;top:12px;right:0;display:flex;align-items:center;gap:6px;background:var(--panel);border:1px solid var(--line);border-radius:30px;padding:4px;z-index:9}
  .switch .opt{cursor:pointer;padding:6px 13px;border-radius:24px;font-size:12.5px;font-weight:700;color:var(--muted);white-space:nowrap}
  .switch .opt.active{background:linear-gradient(180deg,#3a2c12,#241a0c);color:var(--gold);box-shadow:0 0 12px rgba(244,196,48,.2)}
  .ext{display:none} body.combinado .ext{display:table-cell}
  .t-up{color:var(--green)} .t-down{color:var(--red)} .t-flat{color:var(--muted)}
  header{text-align:center;padding:30px 16px 18px;border-bottom:2px solid var(--line)}
  h1{margin:0 0 6px;font-size:27px;color:var(--gold);text-shadow:0 2px 0 #000}
  .meta{color:var(--muted);font-size:14px}.meta b{color:var(--gold2)}
  .plan{background:var(--panel);border:1px solid var(--gold);border-radius:12px;padding:18px 20px;margin:22px 0;box-shadow:0 0 22px rgba(244,196,48,.12)}
  .plan h3{margin:0 0 6px;color:var(--gold)} .step{padding:10px 0;border-bottom:1px solid var(--line)} .step:last-child{border-bottom:0}
  .step h4{margin:0 0 4px;color:var(--gold2);font-size:15px} .step p{margin:0;color:var(--text);font-size:14px}
  .foco{background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:14px 20px;margin:16px 0}
  .foco h3{margin:0 0 8px;color:var(--gold)} .foco li{margin:3px 0}
  section{margin:26px 0} h2{font-size:18px;color:var(--gold);margin:0 0 12px;padding-bottom:8px;border-bottom:1px solid var(--line)}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  thead th{background:var(--panel2);color:var(--gold2);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
  td{padding:8px 12px} tr.main td{border-top:1px solid #2a2218}
  tr.detail td{color:var(--muted);font-size:12.5px;padding:4px 12px 10px;border-bottom:1px solid #2a2218}
  tr.main:hover td{background:rgba(244,196,48,.06)}
  .item{font-weight:600;color:var(--gold2)} .sug{font-weight:700} .num{white-space:nowrap}
  .spk{width:116px} .spark{vertical-align:middle;display:block}
  .badge{display:inline-block;padding:1px 7px;border-radius:9px;background:rgba(108,192,255,.16);color:var(--blue);font-size:11px;font-weight:700;margin-left:4px}
  .muted{color:var(--muted)}
  .est{color:var(--muted);font-weight:700}
  .money{white-space:nowrap}.money i{font-style:normal;font-size:.78em;opacity:.7;margin-left:1px}.money .g{color:var(--gold)}.money .s{color:#cdd3da}.money .co{color:#e0a06b}
  .warn{background:#2a1c10;border:1px solid #6b4a1a;border-left:3px solid var(--gold);border-radius:8px;padding:12px 14px;color:var(--gold2);font-size:13px;margin:16px 0}
  .budget{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:18px 2px 8px;font-size:13px;color:var(--muted)}
  .budget .blabel{font-weight:700;color:var(--gold2);white-space:nowrap}
  .budget .chips{display:flex;gap:6px;flex-wrap:wrap}
  .budget .chip{cursor:pointer;border:1px solid var(--line);background:var(--panel);color:var(--muted);padding:4px 10px;border-radius:20px;font-weight:700;font-size:12px;white-space:nowrap}
  .budget .chip:hover{border-color:var(--gold)}
  .budget .chip.active{background:linear-gradient(180deg,#3a2c12,#241a0c);border-color:var(--gold);color:var(--gold)}
  .budget .brange{display:flex;align-items:center;gap:5px;white-space:nowrap}
  .budget .brange input{width:58px;background:#0e0a06;border:1px solid var(--line);color:var(--text);border-radius:7px;padding:5px 7px;font-size:13px;text-align:right}
  .budget .brange input:focus{border-color:var(--gold);outline:none}
  ${MONEY_CSS}
  .budget .bcount{color:var(--gold2);font-weight:700}
  .note{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--green);border-radius:8px;padding:10px 14px;color:var(--muted);font-size:13px;margin:16px 0}
  footer{text-align:center;color:var(--muted);font-size:12px;margin-top:30px}
  @media(max-width:720px){table{font-size:12px}td,thead th{padding:6px 8px}}
</style></head><body><div class="wrap">
  <div class="switch">
    <div class="opt active" id="optN" onclick="setModo('nuestros')">📊 Nuestros</div>
    <div class="opt" id="optC" onclick="setModo('combinado')">🔗 Combinado</div>
  </div>
  <header>
    <h1>📜 Plan de venta — ${escapeHtml(profile.nombre)}</h1>
    <div class="meta"><b>${date}</b> · ${escapeHtml(profile.clase)} nivel ${profile.nivel} · ${escapeHtml(profile.skills.join(" · "))} · Casa <b>${escapeHtml(config.faccion)}</b></div>
  </header>

  <div class="plan">
    <h3>${escapeHtml(profile.metaTitulo)}</h3>
    ${planHtml}
  </div>

  <div class="foco">
    <h3>⭐ Enfócate en esto primero (lo que puedes producir YA)</h3>
    <ul>${focoHtml}</ul>
  </div>

  ${aviso}

  <div class="budget">
    <span class="blabel">💰 Puedo invertir en materiales:</span>
    <div class="chips">
      <span class="chip" data-min="0" data-max="1">≤1o</span>
      <span class="chip" data-min="1" data-max="5">1–5o</span>
      <span class="chip" data-min="5" data-max="11">5–11o</span>
      <span class="chip" data-min="11" data-max="50">11–50o</span>
      <span class="chip active" data-min="" data-max="">Todo</span>
    </div>
    ${moneyRangeHtml("pb")}
    <span class="bcount" id="planCount"></span>
  </div>
  <div class="note" style="margin-top:0">Filtra los <b>crafteos</b> por lo que cuestan sus <b>materiales</b> (lo que gastarías para producirlos). Lo que se <b>farmea/recolecta</b> es gratis y siempre aparece. Se queda guardado en el navegador.</div>

  ${secciones}

  <div class="note">Precios en <span class="money"><span class="g">oro</span> <span class="s">plata</span> <span class="co">cobre</span></span>. "Sugerido/u" = subcotiza un poco la mediana para vender rápido. "Pila ×20" = valor de una pila al precio sugerido. Un <span class="est">≈</span> antes del precio = estimado con la mediana de timesaver (aún no lo capturamos nosotros); sirve como referencia. El badge <span class="badge">sube nivel</span> marca lo que aún no alcanzas con tus skills actuales.</div>
  <footer>Generado el ${new Date().toISOString()} · WoW: Forever AH Monitor · catálogo personalizado</footer>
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

  // --- Limitador de presupuesto de materiales (crafteo) ---
  var pbudget = { min: null, max: null };
  try {
    var psaved = JSON.parse(localStorage.getItem("wowforever_plan_budget") || "null");
    if(psaved){ pbudget.min=psaved.min; pbudget.max=psaved.max; }
  } catch(e){}
  function passBudget(cost){
    if(cost<=0) return true;                 // gratis (farmeo) o coste desconocido
    if(pbudget.min!=null && cost<pbudget.min) return false;
    if(pbudget.max!=null && cost>pbudget.max) return false;
    return true;
  }
  function applyPlanBudget(){
    var rows=document.querySelectorAll(".planrow"), shownCraft=0, totalCraft=0;
    for(var i=0;i<rows.length;i++){
      var c=Number(rows[i].getAttribute("data-cost"));
      var ok=passBudget(c);
      rows[i].style.display = ok ? "" : "none";
      var det=rows[i].nextElementSibling;
      if(det && det.className.indexOf("detail")>=0) det.style.display = ok ? "" : "none";
      if(c>0){ totalCraft++; if(ok) shownCraft++; }
    }
    // Oculta secciones que se quedaron sin filas visibles.
    var secs=document.querySelectorAll(".plansec");
    for(var s=0;s<secs.length;s++){
      var vis=secs[s].querySelectorAll(".planrow"), any=false;
      for(var j=0;j<vis.length;j++){ if(vis[j].style.display!=="none"){ any=true; break; } }
      secs[s].style.display = any ? "" : "none";
    }
    var el=document.getElementById("planCount");
    if(pbudget.min==null && pbudget.max==null){ el.textContent=""; return; }
    var rango=mnyRango(pbudget.min, pbudget.max);
    el.textContent = shownCraft+" / "+totalCraft+" crafteos dentro de "+rango;
  }
  function pSyncChips(){
    var chips=document.querySelectorAll(".budget .chip");
    for(var i=0;i<chips.length;i++){
      var dm=chips[i].getAttribute("data-min"), dx=chips[i].getAttribute("data-max");
      var cm=dm===""?null:Math.round(Number(dm)*10000);
      var cx=dx===""?null:Math.round(Number(dx)*10000);
      chips[i].classList.toggle("active", cm===pbudget.min && cx===pbudget.max);
    }
  }
  function pSave(){ try{ localStorage.setItem("wowforever_plan_budget", JSON.stringify(pbudget)); }catch(e){} }
  var pchips=document.querySelectorAll(".budget .chip");
  for(var pi=0;pi<pchips.length;pi++){
    pchips[pi].addEventListener("click", function(){
      var dm=this.getAttribute("data-min"), dx=this.getAttribute("data-max");
      pbudget.min=dm===""?null:Math.round(Number(dm)*10000);
      pbudget.max=dx===""?null:Math.round(Number(dx)*10000);
      mnyWrite("pb","min",pbudget.min); mnyWrite("pb","max",pbudget.max);
      pSave(); pSyncChips(); applyPlanBudget();
    });
  }
  mnyAttach("pb", function(){
    pbudget.min=mnyRead("pb","min"); pbudget.max=mnyRead("pb","max");
    pSave(); pSyncChips(); applyPlanBudget();
  });
  mnyWrite("pb","min",pbudget.min); mnyWrite("pb","max",pbudget.max);
  pSyncChips(); applyPlanBudget();
</script>
</body></html>`;
}

function g(c: number | null): string {
  if (c == null) return "—";
  c = Math.max(0, Math.round(c));
  const o = Math.floor(c / 10000), p = Math.floor((c % 10000) / 100), k = c % 100;
  return (o ? `${o}o ` : "") + (o || p ? `${p}p ` : "") + `${k}c`;
}
function buildMd(
  date: string,
  profile: Profile,
  items: EnrichedItem[],
  foco: EnrichedItem[],
  conMercado: number
): string {
  const L: string[] = [];
  L.push(`# Plan de venta — ${profile.nombre} (${date})`);
  L.push(`${profile.clase} nivel ${profile.nivel} · ${profile.skills.join(" · ")} · Casa ${config.faccion}\n`);
  L.push(`## ${profile.metaTitulo.replace(/^🎯 ?/, "")}`);
  for (const p of profile.plan) L.push(`- **${p.titulo}** — ${p.detalle}`);
  L.push(`\n## Enfócate primero`);
  for (const e of foco) L.push(`- ${e.nombre}: ${e.sug ? "sugerido " + g(e.sug) + "/u" : "sin mercado aún"}`);
  if (conMercado === 0) L.push(`\n> ⚠️ Sin precios de materiales ahora (commodities por ventanas). Se llenan en el próximo snapshot dentro de ventana.`);
  for (const cat of categoriasDe(items)) {
    const list = items.filter((i) => i.categoria === cat);
    if (!list.length) continue;
    L.push(`\n## ${cat}`);
    L.push(`| Ítem | Mín | Mediana | Sugerido/u | Listados | Dónde | Vender |`);
    L.push(`|------|-----|---------|-----------|----------|-------|--------|`);
    for (const e of list)
      L.push(`| ${e.nombre}${e.enTuNivel ? "" : " (sube nivel)"} | ${g(e.m.min)} | ${g(e.m.median)} | ${e.sug ? g(e.sug) : "—"} | ${e.m.hasMarket ? e.m.listings : "pendiente"} | ${e.donde} | ${e.comoVender} |`);
  }
  return L.join("\n") + "\n";
}
