// ===========================================================================
// "🛠️ Crafteo" — calculador de "comprar materiales → craftear → revender".
//
// Por cada receta conocida (semilla curada professions-data.ts + recetas
// importadas en kb_items) cruzamos:
//   · coste de materiales  = Σ (mediana/mín del material × cantidad), con el
//     precio externo de timesaver como respaldo si la Casa no lo capturó hoy.
//   · precio de venta      = sugerido del producto en tu facción.
//   · margen neto/u        = venta·(1 − comisión) − coste   (comprar no paga).
// Solo se listan recetas con TODOS los materiales valuados y margen > 0.
//
// "Según tu profesión": se agrupa/filtra por profesión y, si hay sesión, se
// resaltan las recetas que puedes hacer YA (reqSkill ≤ tu skill) y se arranca el
// filtro en TUS profesiones. Igual que Flips/Arbitraje, los números son netos.
// ===========================================================================
import { config } from "./config.js";
import {
  db,
  recordReportRun,
  getItemRealName,
  getKbItemsByProf,
  listProfilesDb,
  getExternalPricesMap,
  type ExternalPrice,
} from "./db.js";
import { professionMeta, PROFESSIONS } from "./professions.js";
import { PROF_ITEMS_BY_KEY, ALL_PROF_ITEMS } from "./professions-data.js";
import { reagentCost, craftMargin, isLongshot, type ReagentLike } from "./crafting-core.js";
import { MONEY_CSS, MONEY_JS, moneyRangeHtml } from "./money.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Liquidez mínima en la venta para no fiarse de un listado troll aislado.
const MIN_SELL_LISTINGS = Number(process.env.CRAFT_MIN_SELL_LISTINGS ?? "2");

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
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

interface Market {
  min: number | null;
  median: number | null;
  listings: number;
}
const EMPTY_MARKET: Market = { min: null, median: null, listings: 0 };

// Precarga en UNA sola consulta el último snapshot de hoy (por hora) de TODOS los
// ítems de mi facción → Map item_id→Market. Antes se hacía una query por ítem
// (producto + cada material): con ~cientos de recetas eran >800 consultas de ~1.5 ms
// y la vista tardaba ~2.6 s. Con la precarga marketFor() es un lookup en memoria y
// la vista entera baja a ~0.4 s. Misma semántica: la fila de la hora más reciente
// de cada ítem hoy en config.faccion; si un ítem no salió hoy, no está en el mapa.
function buildMarketMap(date: string): Map<number, Market> {
  const rows = db
    .prepare(
      `SELECT s.item_id AS item_id, s.min_unit AS min_unit,
              s.median_unit AS median_unit, s.listings AS listings
         FROM snapshots s
         JOIN (SELECT item_id, MAX(snapshot_hour) AS mh
                 FROM snapshots
                WHERE substr(snapshot_hour,1,10)=? AND faccion=?
                GROUP BY item_id) t
           ON t.item_id=s.item_id AND t.mh=s.snapshot_hour
        WHERE s.faccion=? AND substr(s.snapshot_hour,1,10)=?`
    )
    .all(date, config.faccion, config.faccion, date) as Array<{
    item_id: number;
    min_unit: number | null;
    median_unit: number | null;
    listings: number;
  }>;
  const m = new Map<number, Market>();
  for (const r of rows) m.set(r.item_id, { min: r.min_unit, median: r.median_unit, listings: r.listings });
  return m;
}
function suggested(m: Market): number | null {
  if (m.median && m.median > 0) return Math.max(Math.round((m.min ?? m.median) * 1.02), Math.round(m.median * 0.9));
  if (m.min && m.min > 0) return m.min;
  return null;
}

// --------------------------------------------------------------------------
// Candidatos: todas las recetas (craft con materiales), dedup por id.
// --------------------------------------------------------------------------
interface Candidate {
  id: number;
  nombre: string;
  prof: string; // clave de profesión
  reqSkill: number;
  reagents: ReagentLike[];
}

// Mapa id → nombre (semilla curada) para resolver materiales y productos.
const SEED_NAME = new Map<number, string>(ALL_PROF_ITEMS.map((it) => [it.id, it.nombre]));
// Memo de nombres resueltos por BD: getItemRealName cuesta ~1.15 ms y se llama por
// cada material de cada receta (>800 veces por render) — sin caché eran ~1 s. Los
// nombres de ítem son estáticos; tras un `cli renombrar` basta reiniciar el panel.
const NAME_CACHE = new Map<number, string>();
function nameOf(id: number): string {
  const seed = SEED_NAME.get(id);
  if (seed) return seed;
  let n = NAME_CACHE.get(id);
  if (n === undefined) {
    n = getItemRealName(id) ?? `Ítem #${id}`;
    NAME_CACHE.set(id, n);
  }
  return n;
}

function gatherCandidates(): Candidate[] {
  const out: Candidate[] = [];
  const seen = new Set<number>();
  for (const meta of PROFESSIONS) {
    // 1) Semilla curada (nombres y reqSkill verificados).
    for (const it of PROF_ITEMS_BY_KEY[meta.key] ?? []) {
      if (it.tipo !== "craft" || !it.reagents || !it.reagents.length) continue;
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      out.push({ id: it.id, nombre: it.nombre, prof: meta.key, reqSkill: it.reqSkill, reagents: it.reagents });
    }
    // 2) Recetas importadas (amplían cobertura).
    for (const kb of getKbItemsByProf(meta.key)) {
      if (kb.tipo !== "craft" || !kb.reagents || !kb.reagents.length) continue;
      if (seen.has(kb.item_id)) continue;
      seen.add(kb.item_id);
      out.push({ id: kb.item_id, nombre: nameOf(kb.item_id), prof: meta.key, reqSkill: kb.req_skill, reagents: kb.reagents });
    }
  }
  return out;
}

// --------------------------------------------------------------------------
// Cálculo de márgenes
// --------------------------------------------------------------------------
interface CraftRow {
  id: number;
  nombre: string;
  prof: string;
  profLabel: string;
  reqSkill: number;
  cost: number;
  sell: number;
  net: number;
  margin: number;
  marginPct: number;
  sellListings: number;
  longshot: boolean;
  mats: string; // desglose "n× Material (precio/u)"
  puedes: boolean; // reqSkill ≤ tu skill en esa profesión
  mine: boolean; // tienes esa profesión
}

function extMedian(e: ExternalPrice): number | null {
  return config.faccion === "horde"
    ? e.horde ?? e.median
    : config.faccion === "alliance"
    ? e.alliance ?? e.median
    : e.median;
}

interface UserProfs {
  skill: Map<string, number>; // clave profesión → skill máximo entre los perfiles
}
function userProfessions(userId?: string | null): UserProfs {
  const skill = new Map<string, number>();
  if (!userId) return { skill };
  for (const p of listProfilesDb(userId)) {
    for (const sel of p.professions) {
      skill.set(sel.key, Math.max(skill.get(sel.key) ?? 0, sel.skill));
    }
  }
  return { skill };
}

export function computeCrafting(date: string, userId?: string | null): CraftRow[] {
  const ext = getExternalPricesMap(config.region);
  const up = userProfessions(userId);
  const marketMap = buildMarketMap(date);
  const market = (id: number): Market => marketMap.get(id) ?? EMPTY_MARKET;
  const priceCache = new Map<number, number | null>();
  const priceOf = (id: number): number | null => {
    if (priceCache.has(id)) return priceCache.get(id)!;
    const m = market(id);
    let price = m.median ?? m.min;
    if (price == null || price <= 0) {
      const e = ext.get(id);
      price = e ? extMedian(e) : null;
    }
    const val = price != null && price > 0 ? price : null;
    priceCache.set(id, val);
    return val;
  };

  const rows: CraftRow[] = [];
  for (const c of gatherCandidates()) {
    const sm = market(c.id);
    const sell = suggested(sm);
    if (sell == null) continue; // sin mercado de venta no hay nada que calcular

    const cr = reagentCost(c.reagents, priceOf);
    if (cr.missing.length > 0 || cr.cost <= 0) continue; // falta valuar algún material

    const { net, margin, marginPct } = craftMargin(sell, cr.cost, config.ahCut);
    if (margin <= 0) continue; // solo lo que SÍ conviene

    const meta = professionMeta(c.prof);
    const matStr = cr.lines
      .map((l) => `${l.qty}× ${escapeHtml(nameOf(l.id))}`)
      .join(" + ");
    const userSkill = up.skill.get(c.prof);

    rows.push({
      id: c.id,
      nombre: c.nombre,
      prof: c.prof,
      profLabel: `${meta?.emoji ?? ""} ${meta?.nombre ?? c.prof}`.trim(),
      reqSkill: c.reqSkill,
      cost: cr.cost,
      sell,
      net,
      margin,
      marginPct,
      sellListings: sm.listings,
      longshot: isLongshot(marginPct, sm.listings, 3, MIN_SELL_LISTINGS + 2),
      mats: matStr,
      puedes: userSkill != null && c.reqSkill <= userSkill,
      mine: userSkill != null,
    });
  }

  // Orden: fiables primero (tiro largo al fondo), luego mayor margen neto.
  rows.sort((a, b) => {
    if (a.longshot !== b.longshot) return a.longshot ? 1 : -1;
    return b.margin - a.margin;
  });
  return rows;
}

export async function generateCraftingReport(
  dateStr?: string,
  userId?: string | null
): Promise<{ htmlPath: string }> {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  mkdirSync(config.reportsDir, { recursive: true });
  const rows = computeCrafting(date, userId).slice(0, 200);
  const html = buildHtml(date, rows, userProfessions(userId));
  const htmlPath = join(config.reportsDir, `crafting.html`);
  writeFileSync(htmlPath, html, "utf8");
  recordReportRun(`${date}-crafting`, htmlPath, htmlPath);
  return { htmlPath };
}

function buildHtml(date: string, rows: CraftRow[], up: UserProfs): string {
  // Profesiones presentes en los resultados, en el orden canónico.
  const presentes = PROFESSIONS.filter((m) => rows.some((r) => r.prof === m.key));
  const mineKeys = [...up.skill.keys()];
  const tieneMine = mineKeys.length > 0 && rows.some((r) => r.mine);

  const chipMine = tieneMine
    ? `<button type="button" class="chip prof active" data-prof="__mine">⭐ Mis profesiones</button>`
    : "";
  const profChips = presentes
    .map(
      (m) =>
        `<button type="button" class="chip prof${tieneMine ? "" : m.key === presentes[0].key ? " active" : ""}" data-prof="${m.key}">${m.emoji} ${escapeHtml(m.nombre)}</button>`
    )
    .join("");

  const rowsHtml = rows.length
    ? rows
        .map((r) => {
          const ls = r.longshot
            ? `<span class="ls" title="Margen muy alto con poca liquidez en la venta: puede ser un listado caro aislado que rara vez se vende.">⚠ tiro largo</span>`
            : "";
          const can = r.puedes
            ? `<span class="can" title="Puedes craftearlo ya con tu skill actual.">✓ a tu nivel</span>`
            : "";
          const cls = r.margin > 0 ? "t-up" : "t-flat";
          return `<tr class="crow${r.longshot ? " dim" : ""}" data-cost="${Math.max(0, Math.round(r.cost))}" data-prof="${r.prof}" data-mine="${r.mine ? 1 : 0}" data-can="${r.puedes ? 1 : 0}" data-ls="${r.longshot ? 1 : 0}">
      <td class="item">${escapeHtml(r.nombre)}${can}<div class="id">#${r.id} · <span class="ptag">${r.profLabel}</span> · skill ${r.reqSkill}${ls}</div></td>
      <td>${copperToHtml(r.cost)}<div class="id">${r.mats}</div></td>
      <td>${copperToHtml(r.sell)}<div class="id">neto ${copperToHtml(r.net)} · ~${r.sellListings} a la venta</div></td>
      <td class="net ${cls}">${copperToHtml(r.margin)}</td>
      <td><span class="pill${r.longshot ? " warn" : ""}">${Math.round(r.marginPct * 100)}%</span></td>
    </tr>`;
        })
        .join("")
    : `<tr><td colspan="5" class="empty">Todavía no hay crafteos rentables con los datos de hoy. Hace falta que un snapshot capture el precio del producto y de todos sus materiales en tu facción — vuelve a probar en la siguiente hora.</td></tr>`;

  const metaProfs = tieneMine
    ? mineKeys.map((k) => professionMeta(k)?.nombre ?? k).join(", ")
    : "todas";

  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Crafteo rentable — WoW: Forever</title>
<style>
  :root{--bg:#140f0a;--panel:#1e1812;--panel2:#241d15;--line:#3a2f20;--gold:#f4c430;--gold2:#ffe9a8;--text:#e8ddc8;--muted:#9a8f7a;--green:#8fd14f;--red:#e06c54;--blue:#6cc0ff}
  *{box-sizing:border-box} body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#2a2012 0,transparent 60%),var(--bg);color:var(--text);font-family:"Segoe UI",Roboto,Arial,sans-serif;line-height:1.5;padding:0 16px 60px}
  a:focus-visible,button:focus-visible,input:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
  @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
  .wrap{max-width:1040px;margin:0 auto}
  header{text-align:center;padding:26px 16px 6px}
  h1{margin:0 0 4px;font-size:26px;color:var(--gold);text-shadow:0 2px 0 #000}
  .meta{color:var(--muted);font-size:13px}
  .budget{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:14px 2px 6px;font-size:13px;color:var(--muted)}
  .budget .blabel{font-weight:700;color:var(--gold2);white-space:nowrap}
  .chips{display:flex;gap:6px;flex-wrap:wrap}
  .chip{cursor:pointer;appearance:none;margin:0;font-family:inherit;border:1px solid var(--line);background:var(--panel);color:var(--text);padding:5px 11px;border-radius:20px;font-weight:700;font-size:12px;white-space:nowrap}
  .chip:hover{border-color:var(--gold)} .chip.active{background:linear-gradient(180deg,#3a2c12,#241a0c);border-color:var(--gold);color:var(--gold)}
  ${MONEY_CSS}
  .bcount{color:var(--gold2);font-weight:700}
  .profrow{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:4px 2px 2px;font-size:13px;color:var(--muted)}
  .toggle{display:inline-flex;align-items:center;gap:6px;margin-left:auto;cursor:pointer;user-select:none}
  .toggle input{accent-color:var(--gold)}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;box-shadow:0 6px 20px rgba(0,0,0,.3)}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  thead th{background:var(--panel2);color:var(--gold2);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
  td{padding:9px 12px;border-bottom:1px solid #2a2218;vertical-align:middle}
  tbody tr:nth-child(even){background:rgba(255,255,255,.015)}
  tbody tr:hover{background:rgba(244,196,48,.06)}
  .item{font-weight:600;color:var(--gold2)} .id{color:var(--muted);font-size:11px}
  .ptag{color:var(--blue)}
  .net{font-weight:700}
  .net.t-up{color:var(--green)} .net.t-flat{color:var(--muted)}
  .money{white-space:nowrap}.money i{font-style:normal;font-size:.78em;opacity:.7;margin-left:1px}.money .g{color:var(--gold)}.money .s{color:#cdd3da}.money .co{color:#e0a06b}
  .muted{color:var(--muted)}
  .pill{display:inline-block;padding:2px 8px;border-radius:10px;background:rgba(143,209,79,.16);color:var(--green);font-weight:700;font-size:12px}
  .pill.warn{background:rgba(244,196,48,.16);color:var(--gold)}
  tr.dim td{opacity:.62}
  .ls{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:7px;background:rgba(244,196,48,.14);color:var(--gold);font-size:10.5px;font-weight:700}
  .can{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:7px;background:rgba(143,209,79,.16);color:var(--green);font-size:10.5px;font-weight:700}
  .empty{color:var(--muted);text-align:center;padding:22px}
  .note{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--green);border-radius:8px;padding:10px 14px;color:var(--muted);font-size:12.5px;margin:12px 0}
  @media(max-width:720px){ table{font-size:12px} td,thead th{padding:7px 8px} h1{font-size:22px} .chip{padding:8px 11px} }
</style></head><body><div class="wrap">
  <header>
    <h1>🛠️ Crafteo rentable</h1>
    <div class="meta">${date} · ${rows.length} receta(s) con margen · comprar materiales → craftear → revender (menos ${(config.ahCut * 100).toFixed(0)}% de la Casa)</div>
  </header>
  <div class="profrow">
    <span class="blabel" style="color:var(--gold2);font-weight:700">⚒️ Profesión:</span>
    <div class="chips">
      ${chipMine}
      <button type="button" class="chip prof${tieneMine ? "" : ""}" data-prof="all">Todas</button>
      ${profChips}
    </div>
    <label class="toggle"><input type="checkbox" id="onlyCan"> Solo las que puedo hacer ya</label>
  </div>
  <div class="budget">
    <span class="blabel">💰 Materiales me cuestan:</span>
    <div class="chips">
      <button type="button" class="chip bud" data-min="0" data-max="1">≤1o</button>
      <button type="button" class="chip bud" data-min="1" data-max="5">1–5o</button>
      <button type="button" class="chip bud" data-min="5" data-max="11">5–11o</button>
      <button type="button" class="chip bud active" data-min="" data-max="">Todo</button>
    </div>
    ${moneyRangeHtml("cr")}
    <span class="bcount" id="crCount"></span>
  </div>
  <div class="card"><table>
    <thead><tr><th scope="col">Crafteas</th><th scope="col">Materiales (compras)</th><th scope="col">Vendes a ~</th><th scope="col">Margen neto/u</th><th scope="col">Margen</th></tr></thead>
    <tbody id="crBody">${rowsHtml}</tbody>
  </table></div>
  <div class="note"><b>Cómo leerlo:</b> compras los <b>Materiales</b> en la Casa (a su mediana; comprar no paga comisión), los crafteas y revendes el producto. El <b>Margen neto/u</b> ya descuenta la comisión de la Casa al vender (<b>${(config.ahCut * 100).toFixed(0)}%</b>) y asume 1 unidad por crafteo. Solo se listan recetas con <b>todos</b> los materiales con precio y margen positivo. <span class="can">✓ a tu nivel</span> = puedes hacerla ya con tu skill (${escapeHtml(metaProfs)}). Las filas <span class="ls">⚠ tiro largo</span> tienen margen enorme con poca liquidez en la venta (precio quizá inflado y aislado) — van al fondo; fíjate en <b>~N a la venta</b>. Ojo: el OCR/mercado no ve el <i>proc</i> de materiales ni recetas que rinden &gt;1 unidad, así que el margen real suele ser aún mejor. Ajusta el presupuesto de materiales (se guarda en el navegador).</div>
</div>
<script>
  ${MONEY_JS}
  var MINE = ${JSON.stringify(mineKeys)};
  var HASMINE = ${tieneMine ? "true" : "false"};
  var budget={min:null,max:null}, profSel=(HASMINE?"__mine":"all"), onlyCan=false;
  try{ var s=JSON.parse(localStorage.getItem("wowforever_craft_budget")||"null"); if(s){budget.min=s.min;budget.max=s.max;} }catch(e){}
  try{ var p=localStorage.getItem("wowforever_craft_prof"); if(p) profSel=p; }catch(e){}
  try{ onlyCan = localStorage.getItem("wowforever_craft_can")==="1"; }catch(e){}

  function rowMatchesProf(row){
    if(profSel==="all") return true;
    if(profSel==="__mine") return row.getAttribute("data-mine")==="1";
    return row.getAttribute("data-prof")===profSel;
  }
  function apply(){
    var rows=document.querySelectorAll(".crow"), shown=0;
    for(var i=0;i<rows.length;i++){
      var c=Number(rows[i].getAttribute("data-cost"));
      var ok=true;
      if(budget.min!=null && c<budget.min) ok=false;
      if(budget.max!=null && c>budget.max) ok=false;
      if(!rowMatchesProf(rows[i])) ok=false;
      if(onlyCan && rows[i].getAttribute("data-can")!=="1") ok=false;
      rows[i].style.display = ok ? "" : "none";
      if(ok) shown++;
    }
    var cc=document.getElementById("crCount");
    if(cc) cc.textContent = shown+" receta(s)";
  }
  function setProf(v){
    profSel=v;
    try{ localStorage.setItem("wowforever_craft_prof", v); }catch(e){}
    var chips=document.querySelectorAll(".chip.prof");
    for(var i=0;i<chips.length;i++) chips[i].classList.toggle("active", chips[i].getAttribute("data-prof")===v);
    apply();
  }
  function setBudget(mn,mx){
    budget.min = (mn===""||mn==null)?null:Number(mn)*10000;
    budget.max = (mx===""||mx==null)?null:Number(mx)*10000;
    try{ localStorage.setItem("wowforever_craft_budget", JSON.stringify(budget)); }catch(e){}
    mnyWrite("cr","min",budget.min); mnyWrite("cr","max",budget.max);
    apply();
  }
  document.addEventListener("click", function(e){
    var t=e.target.closest ? e.target.closest(".chip") : null;
    if(!t) return;
    if(t.classList.contains("prof")){ setProf(t.getAttribute("data-prof")); return; }
    if(t.classList.contains("bud")){
      var budchips=document.querySelectorAll(".chip.bud");
      for(var i=0;i<budchips.length;i++) budchips[i].classList.remove("active");
      t.classList.add("active");
      setBudget(t.getAttribute("data-min"), t.getAttribute("data-max"));
    }
  });
  mnyAttach("cr", function(){
    budget.min=mnyRead("cr","min"); budget.max=mnyRead("cr","max");
    var budchips=document.querySelectorAll(".chip.bud");
    for(var i=0;i<budchips.length;i++) budchips[i].classList.remove("active");
    try{ localStorage.setItem("wowforever_craft_budget", JSON.stringify(budget)); }catch(e){}
    apply();
  });
  var ocb=document.getElementById("onlyCan");
  if(ocb){ ocb.checked=onlyCan; ocb.addEventListener("change", function(){ onlyCan=ocb.checked; try{ localStorage.setItem("wowforever_craft_can", onlyCan?"1":"0"); }catch(e){} apply(); }); }

  // Estado inicial: restaura chip de profesión y presupuesto.
  (function init(){
    var chips=document.querySelectorAll(".chip.prof");
    for(var i=0;i<chips.length;i++) chips[i].classList.toggle("active", chips[i].getAttribute("data-prof")===profSel);
    // Si el chip guardado ya no existe (p.ej. profesión sin recetas hoy), cae a "all".
    var found=false;
    for(var j=0;j<chips.length;j++) if(chips[j].getAttribute("data-prof")===profSel) found=true;
    if(!found){ profSel="all"; for(var k=0;k<chips.length;k++) chips[k].classList.toggle("active", chips[k].getAttribute("data-prof")==="all"); }
    mnyWrite("cr","min",budget.min); mnyWrite("cr","max",budget.max);
    apply();
  })();
</script>
</body></html>`;
}
