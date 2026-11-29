// ===========================================================================
// "💎 Chollos ahora" — una sola vista accionable que junta:
//   1) Flips del día (precio mín muy por debajo de la mediana), y
//   2) Anomalías CHOLLO/BAJO de la IA (ítems anómalamente baratos).
// Todo con MARGEN NETO (ya descontada la comisión de la Casa) y ordenado por
// lo que más te deja. Incluye el limitador de presupuesto por precio de compra.
// ===========================================================================
import { config } from "./config.js";
import {
  loadRows, computeMetrics, computeFlips, copperToGSC,
} from "./report.js";
import { getAnomalies, getItemName, recordReportRun } from "./db.js";
import { moneyRangeHtml, MONEY_CSS, MONEY_JS } from "./money.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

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

export interface Chollo {
  itemId: number;
  name: string;
  fuente: "flip" | "ia";
  buy: number;        // precio al que lo compras (cobre)
  target: number;     // valor de referencia al que revendes (cobre)
  net: number;        // margen neto/u estimado (cobre), ya con comisión
  tag: string;        // etiqueta (ej "-48%" o "CHOLLO")
}

// Calcula la lista de chollos del día (flips + anomalías IA), con margen neto.
export function computeChollos(dateStr?: string): Chollo[] {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  const cut = config.ahCut;

  const rows = loadRows(date);
  const metrics = computeMetrics(rows);
  const flips = computeFlips(rows, metrics);

  const byItem = new Map<number, Chollo>();

  // 1) Flips → margen neto = mediana·(1−corte) − precio de compra.
  for (const f of flips) {
    const net = Math.round(f.medianUnit * (1 - cut)) - f.unit;
    if (net <= 0) continue;
    byItem.set(f.item_id, {
      itemId: f.item_id, name: f.name, fuente: "flip",
      buy: f.unit, target: f.medianUnit, net,
      tag: `-${Math.round((1 - f.pct) * 100)}%`,
    });
  }

  // 2) Anomalías de la IA marcadas como CHOLLO/BAJO (precio anómalamente bajo).
  for (const a of getAnomalies(40)) {
    const an = (a.anomaly ?? "").toUpperCase();
    if (!(an.startsWith("CHOLLO") || an.startsWith("BAJO"))) continue;
    if (byItem.has(a.item_id)) continue;           // ya cubierto por un flip (mejor señal)
    const buy = a.last_median;
    const target = a.pred_median ?? a.last_median;
    if (buy == null || buy <= 0 || target == null) continue;
    const net = Math.round(target * (1 - cut)) - buy;
    if (net <= 0) continue;
    byItem.set(a.item_id, {
      itemId: a.item_id, name: getItemName(a.item_id), fuente: "ia",
      buy, target, net, tag: a.anomaly ?? "CHOLLO",
    });
  }

  return [...byItem.values()].sort((x, y) => y.net - x.net);
}

export async function generateChollosReport(dateStr?: string): Promise<{ htmlPath: string }> {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  mkdirSync(config.reportsDir, { recursive: true });

  const chollos = computeChollos(date).slice(0, 80);

  const html = buildHtml(date, chollos);
  const htmlPath = join(config.reportsDir, `chollos.html`);
  writeFileSync(htmlPath, html, "utf8");
  recordReportRun(`${date}-chollos`, htmlPath, htmlPath);
  return { htmlPath };
}

function buildHtml(date: string, chollos: Chollo[]): string {
  const rows = chollos.length
    ? chollos
        .map((c) => {
          const tagCls = c.fuente === "flip" ? "a-buy" : "a-wait";
          const fuenteTxt = c.fuente === "flip" ? "Flip" : "IA";
          return `<tr class="chrow" data-cost="${Math.max(0, Math.round(c.buy))}">
      <td class="item">${escapeHtml(c.name)}<div class="id">#${c.itemId}</div></td>
      <td><span class="src ${c.fuente}">${fuenteTxt}</span></td>
      <td>${copperToHtml(c.buy)}</td>
      <td>${copperToHtml(c.target)}</td>
      <td class="net">${copperToHtml(c.net)}</td>
      <td><span class="action ${tagCls}">${escapeHtml(c.tag)}</span></td>
    </tr>`;
        })
        .join("")
    : `<tr><td colspan="6" class="empty">Aún no hay chollos claros con los datos de hoy. Deja correr snapshots dentro de una ventana de commodities.</td></tr>`;

  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Chollos ahora — WoW: Forever</title>
<style>
  :root{--bg:#140f0a;--panel:#1e1812;--panel2:#241d15;--line:#3a2f20;--gold:#f4c430;--gold2:#ffe9a8;--text:#e8ddc8;--muted:#9a8f7a;--green:#8fd14f;--red:#e06c54;--blue:#6cc0ff}
  *{box-sizing:border-box} body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#2a2012 0,transparent 60%),var(--bg);color:var(--text);font-family:"Segoe UI",Roboto,Arial,sans-serif;line-height:1.5;padding:0 16px 60px}
  .wrap{max-width:1000px;margin:0 auto}
  header{text-align:center;padding:26px 16px 6px}
  h1{margin:0 0 4px;font-size:26px;color:var(--gold);text-shadow:0 2px 0 #000}
  .meta{color:var(--muted);font-size:13px}
  .budget{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:14px 2px 6px;font-size:13px;color:var(--muted)}
  .budget .blabel{font-weight:700;color:var(--gold2);white-space:nowrap}
  .chips{display:flex;gap:6px;flex-wrap:wrap}
  .chip{cursor:pointer;border:1px solid var(--line);background:var(--panel);color:var(--muted);padding:4px 10px;border-radius:20px;font-weight:700;font-size:12px;white-space:nowrap}
  .chip:hover{border-color:var(--gold)} .chip.active{background:linear-gradient(180deg,#3a2c12,#241a0c);border-color:var(--gold);color:var(--gold)}
  .brange{display:flex;align-items:center;gap:5px;white-space:nowrap}
  .brange input{width:58px;background:#0e0a06;border:1px solid var(--line);color:var(--text);border-radius:7px;padding:5px 7px;font-size:13px;text-align:right}
  .brange input:focus{border-color:var(--gold);outline:none}
  ${MONEY_CSS}
  .bcount{color:var(--gold2);font-weight:700}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  thead th{background:var(--panel2);color:var(--gold2);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
  td{padding:9px 12px;border-bottom:1px solid #2a2218;vertical-align:middle}
  tbody tr:hover{background:rgba(244,196,48,.06)}
  .item{font-weight:600;color:var(--gold2)} .id{color:var(--muted);font-size:11px}
  .net{font-weight:700;color:var(--green)}
  .money{white-space:nowrap}.money i{font-style:normal;font-size:.78em;opacity:.7;margin-left:1px}.money .g{color:var(--gold)}.money .s{color:#cdd3da}.money .co{color:#e0a06b}
  .muted{color:var(--muted)}
  .action{display:inline-block;padding:2px 8px;border-radius:9px;font-weight:700;font-size:11px;white-space:nowrap}
  .a-buy{background:rgba(143,209,79,.18);color:var(--green)} .a-wait{background:rgba(244,196,48,.18);color:var(--gold)}
  .src{display:inline-block;padding:1px 7px;border-radius:8px;font-size:11px;font-weight:700}
  .src.flip{background:rgba(108,192,255,.16);color:var(--blue)} .src.ia{background:rgba(244,196,48,.14);color:var(--gold2)}
  .empty{color:var(--muted);text-align:center;padding:22px}
  .note{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--green);border-radius:8px;padding:10px 14px;color:var(--muted);font-size:12.5px;margin:12px 0}
</style></head><body><div class="wrap">
  <header>
    <h1>💎 Chollos ahora</h1>
    <div class="meta">${date} · Casa ${escapeHtml(config.faccion)} · ${chollos.length} oportunidad(es) · compra barato y revende</div>
  </header>
  <div class="budget">
    <span class="blabel">💰 Puedo gastar:</span>
    <div class="chips">
      <span class="chip" data-min="0" data-max="1">≤1o</span>
      <span class="chip" data-min="1" data-max="5">1–5o</span>
      <span class="chip" data-min="5" data-max="11">5–11o</span>
      <span class="chip" data-min="11" data-max="50">11–50o</span>
      <span class="chip active" data-min="" data-max="">Todo</span>
    </div>
    ${moneyRangeHtml("cb")}
    <span class="bcount" id="chCount"></span>
  </div>
  <div class="card"><table>
    <thead><tr><th>Ítem</th><th>Fuente</th><th>Compras a</th><th>Vale ~</th><th>Margen neto/u</th><th>Señal</th></tr></thead>
    <tbody id="chBody">${rows}</tbody>
  </table></div>
  <div class="note"><b>Fuente:</b> <span class="src flip">Flip</span> = hay alguien vendiéndolo muy por debajo de la mediana ahora mismo · <span class="src ia">IA</span> = el predictor lo ve anómalamente barato. El <b>Margen neto/u</b> ya descuenta la comisión de la Casa (${(config.ahCut * 100).toFixed(0)}%). Ajusta <b>"Puedo gastar"</b> para ver solo lo que te alcanza (se guarda en el navegador).</div>
</div>
<script>
  ${MONEY_JS}
  var budget={min:null,max:null};
  try{ var s=JSON.parse(localStorage.getItem("wowforever_chollos_budget")||"null"); if(s){budget.min=s.min;budget.max=s.max;} }catch(e){}
  function apply(){
    var rows=document.querySelectorAll(".chrow"), shown=0;
    for(var i=0;i<rows.length;i++){
      var c=Number(rows[i].getAttribute("data-cost")), ok=true;
      if(budget.min!=null && c<budget.min) ok=false;
      if(budget.max!=null && c>budget.max) ok=false;
      rows[i].style.display=ok?"":"none"; if(ok)shown++;
    }
    var el=document.getElementById("chCount");
    if(!rows.length){ el.textContent=""; return; }
    if(budget.min==null && budget.max==null){ el.textContent=""; return; }
    var r=mnyRango(budget.min, budget.max);
    el.textContent = shown===0 ? ("Nada entre "+r+" — sube el máximo") : (shown+" dentro de "+r);
  }
  function syncChips(){
    var ch=document.querySelectorAll(".chip");
    for(var i=0;i<ch.length;i++){
      var dm=ch[i].getAttribute("data-min"),dx=ch[i].getAttribute("data-max");
      var cm=dm===""?null:Math.round(Number(dm)*10000), cx=dx===""?null:Math.round(Number(dx)*10000);
      ch[i].classList.toggle("active", cm===budget.min && cx===budget.max);
    }
  }
  function cSave(){ try{ localStorage.setItem("wowforever_chollos_budget", JSON.stringify(budget)); }catch(e){} }
  var chips=document.querySelectorAll(".chip");
  for(var i=0;i<chips.length;i++){ chips[i].addEventListener("click", function(){
    var dm=this.getAttribute("data-min"), dx=this.getAttribute("data-max");
    budget.min=dm===""?null:Math.round(Number(dm)*10000);
    budget.max=dx===""?null:Math.round(Number(dx)*10000);
    mnyWrite("cb","min",budget.min); mnyWrite("cb","max",budget.max);
    cSave(); syncChips(); apply();
  }); }
  mnyAttach("cb", function(){
    budget.min=mnyRead("cb","min"); budget.max=mnyRead("cb","max");
    cSave(); syncChips(); apply();
  });
  mnyWrite("cb","min",budget.min); mnyWrite("cb","max",budget.max);
  syncChips(); apply();
</script>
</body></html>`;
}
