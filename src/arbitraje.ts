// ===========================================================================
// "💱 Arbitraje" — compra en una casa y revende en la otra (Aguasnegras ↔ Horda).
// Inspirado en el "Flip tab" de GoldScout, pero adaptado a nuestro monitor web:
// cruzamos los precios de la casa NEUTRAL (Aguasnegras) con los de tu casa de
// facción y, por cada ítem, elegimos la MEJOR dirección de reventa.
//
//   Comprar barato en una casa  →  vender a la mediana en la otra, menos comisión.
//   · Vender en tu facción (Horda/Alianza) paga 5%  (config.ahCut)
//   · Vender en Aguasnegras (casa neutral)   paga 15% (NEUTRAL_CUT, cuota goblin)
//   · Comprar NO paga comisión.
//
// Guardas anti-ruido (para no perseguir un listado suelto troll):
//   · La ventaja debe existir también comparando MEDIANA vs MEDIANA (no solo el
//     listado más barato), así es un hueco real entre mercados y no una casualidad.
//   · Margen neto mínimo y margen % mínimo sobre el coste de compra.
// ===========================================================================
import { config } from "./config.js";
import { db, getItemName, recordReportRun } from "./db.js";
import { moneyRangeHtml, MONEY_CSS, MONEY_JS } from "./money.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Comisión de la casa neutral (Aguasnegras / goblin) en Vanilla: 15%.
const NEUTRAL_CUT = Number(process.env.NEUTRAL_AH_CUT ?? "0.15");
// Umbrales para que una oportunidad merezca el viaje entre casas.
const MIN_NET = Number(process.env.ARB_MIN_NET ?? "500");      // 5p de margen neto/u
const MIN_MARGIN = Number(process.env.ARB_MIN_MARGIN ?? "0.15"); // 15% sobre el coste
// Liquidez mínima en la casa de VENTA: con un solo listado la "mediana" es ese
// listado (puede ser un precio troll inflado). Exigir varios la hace fiable.
const MIN_SELL_LISTINGS = Number(process.env.ARB_MIN_SELL_LISTINGS ?? "3");
// "Tiro largo": margen desorbitado + poca profundidad de mercado = probablemente
// un puñado de listados caros que rara vez se venden. No se ocultan, pero se
// marcan y se mandan al fondo para no enterrar los flips fiables.
const LONGSHOT_MARGIN = Number(process.env.ARB_LONGSHOT_MARGIN ?? "3");   // >300%
const LONGSHOT_LISTINGS = Number(process.env.ARB_LONGSHOT_LISTINGS ?? "10"); // con <10 listados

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
function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}
function facLabel(fac: string): string {
  if (fac === "horde") return "Horda";
  if (fac === "alliance") return "Alianza";
  if (fac === "neutral") return "Aguasnegras";
  return fac;
}

// Agregado por ítem para una casa (facción) en un día: el listado más barato
// (con su cantidad) y la mediana robusta del precio.
interface FacAgg {
  minUnit: number;
  minQty: number;
  medianUnit: number;
  listings: number; // nº típico de listados (liquidez) del ítem en esta casa
}
function loadFaccionAgg(date: string, faccion: string): Map<number, FacAgg> {
  const rows = db
    .prepare(
      `SELECT item_id, min_unit, median_unit, cheapest_qty, listings
         FROM snapshots
        WHERE substr(snapshot_hour,1,10) = ? AND faccion = ?`
    )
    .all(date, faccion) as {
    item_id: number;
    min_unit: number | null;
    median_unit: number | null;
    cheapest_qty: number | null;
    listings: number | null;
  }[];

  const acc = new Map<number, { minUnit: number; minQty: number; meds: number[]; mins: number[]; listings: number[] }>();
  for (const r of rows) {
    const min = r.min_unit != null && r.min_unit > 0 ? r.min_unit : null;
    const med = r.median_unit != null && r.median_unit > 0 ? r.median_unit : null;
    let e = acc.get(r.item_id);
    if (!e) {
      e = { minUnit: Infinity, minQty: 1, meds: [], mins: [], listings: [] };
      acc.set(r.item_id, e);
    }
    if (min != null) {
      e.mins.push(min);
      if (min < e.minUnit) {
        e.minUnit = min;
        e.minQty = r.cheapest_qty ?? 1;
      }
    }
    if (med != null) e.meds.push(med);
    if (r.listings != null) e.listings.push(r.listings);
  }

  const out = new Map<number, FacAgg>();
  for (const [itemId, e] of acc) {
    if (!isFinite(e.minUnit)) continue; // sin ningún precio de compra real
    const medianUnit = median(e.meds.length ? e.meds : e.mins);
    // Liquidez típica: mediana de los listados vistos (robusta a un pico puntual).
    const listings = e.listings.length ? median(e.listings) : 0;
    out.set(itemId, { minUnit: e.minUnit, minQty: e.minQty, medianUnit, listings });
  }
  return out;
}

export interface ArbRow {
  itemId: number;
  name: string;
  dir: "n2h" | "h2n";     // comprar neutral→vender facción | comprar facción→vender neutral
  buyFac: string;         // casa donde compras
  sellFac: string;        // casa donde vendes
  buy: number;            // precio de compra/u (el listado más barato)
  buyQty: number;         // unidades disponibles a ese precio
  sell: number;           // precio de venta/u (mediana de la casa de venta)
  sellListings: number;   // liquidez en la casa de venta (nº típico de listados)
  cutPct: number;         // comisión aplicada al vender (0.05 o 0.15)
  net: number;            // margen neto/u estimado
  marginPct: number;      // net / buy
  longshot: boolean;      // margen desorbitado + poca liquidez (dudoso)
}

// Evalúa una dirección de reventa y devuelve la fila si pasa los filtros.
function evalDir(
  itemId: number,
  dir: "n2h" | "h2n",
  buyFac: string,
  sellFac: string,
  buyAgg: FacAgg,
  sellAgg: FacAgg,
  cut: number
): ArbRow | null {
  const buy = buyAgg.minUnit;
  const sell = sellAgg.medianUnit;
  if (buy <= 0 || sell <= 0) return null;

  // Liquidez: la casa de VENTA debe tener varios listados para que su mediana
  // sea un precio real y no un único listado inflado. Sin esto aparecen flips
  // fantasma (recetas/gear con 1 sola subasta cara) con márgenes absurdos.
  if (sellAgg.listings < MIN_SELL_LISTINGS) return null;

  // Ventaja ESTRUCTURAL: el hueco debe existir comparando mediana vs mediana
  // (no solo contra un listado barato suelto). Evita falsos positivos.
  if (sell * (1 - cut) - buyAgg.medianUnit <= 0) return null;

  const net = Math.round(sell * (1 - cut)) - buy;
  if (net < MIN_NET) return null;
  const marginPct = net / buy;
  if (marginPct < MIN_MARGIN) return null;

  const longshot = marginPct > LONGSHOT_MARGIN && sellAgg.listings < LONGSHOT_LISTINGS;

  return {
    itemId, name: getItemName(itemId), dir,
    buyFac, sellFac, buy, buyQty: buyAgg.minQty,
    sell, sellListings: sellAgg.listings, cutPct: cut, net, marginPct, longshot,
  };
}

// Calcula las oportunidades de arbitraje del día entre tu casa de facción y la neutral.
export function computeArbitraje(dateStr?: string): ArbRow[] {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  const facName = config.faccion === "all" || config.faccion === "neutral" ? "horde" : config.faccion;

  const facAgg = loadFaccionAgg(date, facName);
  const neutAgg = loadFaccionAgg(date, "neutral");
  if (facAgg.size === 0 || neutAgg.size === 0) return [];

  const out: ArbRow[] = [];
  for (const [itemId, nt] of neutAgg) {
    const fc = facAgg.get(itemId);
    if (!fc) continue;

    // Dirección A: comprar en Aguasnegras → vender en tu facción (paga 5%).
    const a = evalDir(itemId, "n2h", "neutral", facName, nt, fc, config.ahCut);
    // Dirección B: comprar en tu facción → vender en Aguasnegras (paga 15%).
    const b = evalDir(itemId, "h2n", facName, "neutral", fc, nt, NEUTRAL_CUT);

    // Nos quedamos con la mejor dirección (mayor margen neto/u).
    const best = a && b ? (a.net >= b.net ? a : b) : a || b;
    if (best) out.push(best);
  }

  // Fiables primero (por margen neto/u), y los "tiro largo" al fondo.
  return out.sort((x, y) => Number(x.longshot) - Number(y.longshot) || y.net - x.net);
}

export async function generateArbitrajeReport(dateStr?: string): Promise<{ htmlPath: string }> {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  mkdirSync(config.reportsDir, { recursive: true });

  const rows = computeArbitraje(date).slice(0, 120);
  const html = buildHtml(date, rows);
  const htmlPath = join(config.reportsDir, `arbitraje.html`);
  writeFileSync(htmlPath, html, "utf8");
  recordReportRun(`${date}-arbitraje`, htmlPath, htmlPath);
  return { htmlPath };
}

function buildHtml(date: string, arb: ArbRow[]): string {
  const rowsHtml = arb.length
    ? arb
        .map((r) => {
          const route =
            r.dir === "n2h"
              ? `<span class="route n2h">${facLabel(r.buyFac)} → ${facLabel(r.sellFac)}</span>`
              : `<span class="route h2n">${facLabel(r.buyFac)} → ${facLabel(r.sellFac)}</span>`;
          const ls = r.longshot
            ? `<span class="ls" title="Margen muy alto con poca liquidez en la casa de venta: puede ser un listado caro aislado que rara vez se vende.">⚠ tiro largo</span>`
            : "";
          return `<tr class="arbrow${r.longshot ? " dim" : ""}" data-cost="${Math.max(0, Math.round(r.buy))}" data-dir="${r.dir}" data-ls="${r.longshot ? 1 : 0}">
      <td class="item">${escapeHtml(r.name)}<div class="id">#${r.itemId}${ls}</div></td>
      <td>${route}</td>
      <td>${copperToHtml(r.buy)}<div class="id">×${r.buyQty} disp.</div></td>
      <td>${copperToHtml(r.sell)}<div class="id">−${(r.cutPct * 100).toFixed(0)}% casa · ~${r.sellListings} a la venta</div></td>
      <td class="net">${copperToHtml(r.net)}</td>
      <td><span class="pill${r.longshot ? " warn" : ""}">${Math.round(r.marginPct * 100)}%</span></td>
    </tr>`;
        })
        .join("")
    : `<tr><td colspan="6" class="empty">Aún no hay arbitraje claro con los datos de hoy. Hace falta que un snapshot capture ambas casas (Aguasnegras y tu facción) en la misma ventana — vuelve a probar en la siguiente hora.</td></tr>`;

  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Arbitraje entre casas — WoW: Forever</title>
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
  .brange{display:flex;align-items:center;gap:5px;white-space:nowrap}
  .brange input{width:58px;background:#0e0a06;border:1px solid var(--line);color:var(--text);border-radius:7px;padding:5px 7px;font-size:13px;text-align:right}
  .brange input:focus{border-color:var(--gold);outline:none}
  ${MONEY_CSS}
  .bcount{color:var(--gold2);font-weight:700}
  .dirfilter{display:flex;gap:6px;margin-left:auto}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;box-shadow:0 6px 20px rgba(0,0,0,.3)}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  thead th{background:var(--panel2);color:var(--gold2);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
  td{padding:9px 12px;border-bottom:1px solid #2a2218;vertical-align:middle}
  tbody tr:nth-child(even){background:rgba(255,255,255,.015)}
  tbody tr:hover{background:rgba(244,196,48,.06)}
  .item{font-weight:600;color:var(--gold2)} .id{color:var(--muted);font-size:11px}
  .net{font-weight:700;color:var(--green)}
  .money{white-space:nowrap}.money i{font-style:normal;font-size:.78em;opacity:.7;margin-left:1px}.money .g{color:var(--gold)}.money .s{color:#cdd3da}.money .co{color:#e0a06b}
  .muted{color:var(--muted)}
  .pill{display:inline-block;padding:2px 8px;border-radius:10px;background:rgba(143,209,79,.16);color:var(--green);font-weight:700;font-size:12px}
  .pill.warn{background:rgba(244,196,48,.16);color:var(--gold)}
  tr.dim td{opacity:.62}
  .ls{display:inline-block;margin-left:6px;padding:1px 6px;border-radius:7px;background:rgba(244,196,48,.14);color:var(--gold);font-size:10.5px;font-weight:700}
  .route{display:inline-block;padding:2px 9px;border-radius:9px;font-weight:700;font-size:11.5px;white-space:nowrap}
  .route.n2h{background:rgba(108,192,255,.16);color:var(--blue)}
  .route.h2n{background:rgba(244,196,48,.16);color:var(--gold2)}
  .empty{color:var(--muted);text-align:center;padding:22px}
  .note{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--green);border-radius:8px;padding:10px 14px;color:var(--muted);font-size:12.5px;margin:12px 0}
  @media(max-width:720px){ table{font-size:12px} td,thead th{padding:7px 8px} h1{font-size:22px} .chip{padding:8px 11px} }
</style></head><body><div class="wrap">
  <header>
    <h1>💱 Arbitraje entre casas</h1>
    <div class="meta">${date} · ${facLabel(config.faccion === "all" || config.faccion === "neutral" ? "horde" : config.faccion)} ↔ Aguasnegras · ${arb.length} oportunidad(es) · compra en una casa, revende en la otra</div>
  </header>
  <div class="budget">
    <span class="blabel">💰 Puedo gastar:</span>
    <div class="chips">
      <button type="button" class="chip" data-min="0" data-max="1">≤1o</button>
      <button type="button" class="chip" data-min="1" data-max="5">1–5o</button>
      <button type="button" class="chip" data-min="5" data-max="11">5–11o</button>
      <button type="button" class="chip" data-min="11" data-max="50">11–50o</button>
      <button type="button" class="chip active" data-min="" data-max="">Todo</button>
    </div>
    ${moneyRangeHtml("ab")}
    <span class="bcount" id="arbCount"></span>
    <div class="dirfilter">
      <button type="button" class="chip dir active" data-d="all">Ambas</button>
      <button type="button" class="chip dir" data-d="n2h">Compra Aguasnegras</button>
      <button type="button" class="chip dir" data-d="h2n">Compra ${facLabel(config.faccion === "all" || config.faccion === "neutral" ? "horde" : config.faccion)}</button>
    </div>
  </div>
  <div class="card"><table>
    <thead><tr><th scope="col">Ítem</th><th scope="col">Ruta</th><th scope="col">Compras a</th><th scope="col">Vendes a ~</th><th scope="col">Margen neto/u</th><th scope="col">Margen</th></tr></thead>
    <tbody id="arbBody">${rowsHtml}</tbody>
  </table></div>
  <div class="note"><b>Cómo leerlo:</b> compras al <b>Precio de compra</b> (el listado más barato, con las unidades disponibles) en una casa y lo revendes hacia la <b>mediana</b> de la otra. El <b>Margen neto/u</b> ya descuenta la comisión de la casa donde vendes (<b>5%</b> en tu facción, <b>15%</b> en Aguasnegras). Solo se listan huecos que existen también comparando mediana contra mediana. Las filas <span class="ls">⚠ tiro largo</span> tienen un margen enorme pero poca liquidez en la casa de venta (pocos listados): el precio puede ser un listado caro aislado que rara vez se vende — van al fondo. Fíjate en <b>~N a la venta</b> para juzgar si hay mercado real. Ajusta <b>"Puedo gastar"</b> para ver solo lo que te alcanza (se guarda en el navegador).</div>
</div>
<script>
  ${MONEY_JS}
  var budget={min:null,max:null}, dir="all";
  try{ var s=JSON.parse(localStorage.getItem("wowforever_arb_budget")||"null"); if(s){budget.min=s.min;budget.max=s.max;} }catch(e){}
  try{ var d=localStorage.getItem("wowforever_arb_dir"); if(d) dir=d; }catch(e){}
  function apply(){
    var rows=document.querySelectorAll(".arbrow"), shown=0;
    for(var i=0;i<rows.length;i++){
      var c=Number(rows[i].getAttribute("data-cost"));
      var rd=rows[i].getAttribute("data-dir");
      var ok=true;
      if(budget.min!=null && c<budget.min) ok=false;
      if(budget.max!=null && c>budget.max) ok=false;
      if(dir!=="all" && rd!==dir) ok=false;
      rows[i].style.display=ok?"":"none"; if(ok)shown++;
    }
    var el=document.getElementById("arbCount");
    if(!rows.length){ el.textContent=""; return; }
    var filtra=(budget.min!=null||budget.max!=null||dir!=="all");
    if(!filtra){ el.textContent=""; return; }
    var r=mnyRango(budget.min, budget.max);
    var base = (budget.min==null && budget.max==null) ? "" : (" entre "+r);
    el.textContent = shown===0 ? ("Nada"+base+" — ajusta el filtro") : (shown+" oportunidad(es)"+base);
  }
  function syncChips(){
    var ch=document.querySelectorAll(".chip:not(.dir)");
    for(var i=0;i<ch.length;i++){
      var dm=ch[i].getAttribute("data-min"),dx=ch[i].getAttribute("data-max");
      var cm=dm===""?null:Math.round(Number(dm)*10000), cx=dx===""?null:Math.round(Number(dx)*10000);
      ch[i].classList.toggle("active", cm===budget.min && cx===budget.max);
    }
    var dch=document.querySelectorAll(".chip.dir");
    for(var j=0;j<dch.length;j++) dch[j].classList.toggle("active", dch[j].getAttribute("data-d")===dir);
  }
  function save(){ try{ localStorage.setItem("wowforever_arb_budget", JSON.stringify(budget)); localStorage.setItem("wowforever_arb_dir", dir); }catch(e){} }
  var chips=document.querySelectorAll(".chip:not(.dir)");
  for(var i=0;i<chips.length;i++){ chips[i].addEventListener("click", function(){
    var dm=this.getAttribute("data-min"), dx=this.getAttribute("data-max");
    budget.min=dm===""?null:Math.round(Number(dm)*10000);
    budget.max=dx===""?null:Math.round(Number(dx)*10000);
    mnyWrite("ab","min",budget.min); mnyWrite("ab","max",budget.max);
    save(); syncChips(); apply();
  }); }
  var dchips=document.querySelectorAll(".chip.dir");
  for(var k=0;k<dchips.length;k++){ dchips[k].addEventListener("click", function(){
    dir=this.getAttribute("data-d"); save(); syncChips(); apply();
  }); }
  mnyAttach("ab", function(){
    budget.min=mnyRead("ab","min"); budget.max=mnyRead("ab","max");
    save(); syncChips(); apply();
  });
  mnyWrite("ab","min",budget.min); mnyWrite("ab","max",budget.max);
  syncChips(); apply();
</script>
</body></html>`;
}
