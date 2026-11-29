import { config } from "./config.js";
import { log } from "./logger.js";
import {
  db, getItemName, getNamedItemIds, upsertItem, recordReportRun,
  getPredictionsMap, getExternalPricesMap,
} from "./db.js";
import { getItem } from "./blizzard.js";
import { moneyRangeHtml, MONEY_CSS, MONEY_JS } from "./money.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function growNames(ids: number[], cap = 2000): Promise<void> {
  const named = getNamedItemIds();
  const missing = ids.filter((i) => !named.has(i)).slice(0, cap);
  if (missing.length === 0) return;
  log.info(`Buscador: resolviendo ${missing.length} nombres nuevos...`);
  for (const id of missing) {
    try {
      const item = await getItem(id);
      upsertItem({
        item_id: id,
        name: (item?.name && (typeof item.name === "string" ? item.name : item.name[config.locale] ?? item.name.en_US)) ?? `Ítem #${id}`,
        locale: config.locale, quality: item?.quality?.name ?? null,
        item_class: item?.item_class?.name ?? null,
        vendor_sell: item?.sell_price != null ? Number(item.sell_price) : null,
      });
    } catch {
      upsertItem({ item_id: id, name: `Ítem #${id}`, locale: config.locale, quality: null, item_class: null, vendor_sell: null });
    }
  }
}

// [id, nombre, min, mediana, listados, predMediana, trend%, accion, anomalia, serie[], tsMediana, c7, c30]
type Compact = [number, string, number | null, number | null, number, number | null, number, string, string, number[], number | null, number | null, number | null];

export async function generateBuscadorReport(dateStr?: string, canFav = false): Promise<{ htmlPath: string }> {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  mkdirSync(config.reportsDir, { recursive: true });

  const rows = db
    .prepare(
      `SELECT snapshot_hour, item_id, min_unit, median_unit, listings
         FROM snapshots
        WHERE substr(snapshot_hour,1,10)=? AND faccion=?
        ORDER BY item_id, snapshot_hour ASC`
    )
    .all(date, config.faccion) as {
    snapshot_hour: string; item_id: number; min_unit: number | null; median_unit: number | null; listings: number;
  }[];

  const byItem = new Map<number, typeof rows>();
  for (const r of rows) {
    if (!byItem.has(r.item_id)) byItem.set(r.item_id, []);
    byItem.get(r.item_id)!.push(r);
  }

  await growNames([...byItem.keys()]);
  const preds = getPredictionsMap();
  const ext = getExternalPricesMap(config.region);
  const named = getNamedItemIds();

  // Para la facción configurada elegimos la mediana externa correspondiente.
  const extMedian = (e: { horde: number | null; alliance: number | null; median: number | null }) =>
    config.faccion === "horde" ? e.horde ?? e.median : config.faccion === "alliance" ? e.alliance ?? e.median : e.median;

  const data: Compact[] = [];
  for (const [itemId, serie] of byItem) {
    const last = serie[serie.length - 1];
    const medians = serie.map((s) => s.median_unit ?? 0).slice(-24);
    const p = preds.get(itemId);
    const e = ext.get(itemId);
    data.push([
      itemId, getItemName(itemId), last.min_unit, last.median_unit, last.listings,
      p?.pred_median ?? null, p ? Math.round(p.trend_pct_day) : 0, p?.action ?? "", p?.anomaly ?? "",
      medians,
      e ? extMedian(e) : null, e?.change_7d ?? null, e?.change_30d ?? null,
    ]);
  }
  // Ítems que SOLO están en la fuente externa (materiales que no tenemos aún).
  for (const [id, e] of ext) {
    if (byItem.has(id)) continue;
    const name = named.has(id) ? getItemName(id) : (e.name ?? `Ítem #${id}`);
    data.push([id, name, null, null, 0, null, 0, "", "", [], extMedian(e), e.change_7d ?? null, e.change_30d ?? null]);
  }

  data.sort((a, b) => b[4] - a[4]);

  const extCount = ext.size;
  const extScan = [...ext.values()][0]?.scanned_at ?? null;
  const json = JSON.stringify(data).replace(/</g, "\\u003c");
  const html = buildHtml(date, data.length, extCount, extScan, json, canFav);
  const htmlPath = join(config.reportsDir, `buscar-${canFav ? "priv" : "pub"}.html`);
  writeFileSync(htmlPath, html, "utf8");
  recordReportRun(`${date}-buscar`, htmlPath, htmlPath);
  log.info(`Buscador generado: ${htmlPath} (${data.length} ítems, ${extCount} externos).`);
  return { htmlPath };
}

function buildHtml(date: string, total: number, extCount: number, extScan: string | null, json: string, canFav: boolean): string {
  const extNota = extCount > 0
    ? `Fuente externa: timesaver.gg · ${extCount} materiales${extScan ? " · escaneo " + escapeHtml(extScan.slice(0, 16).replace("T", " ")) : ""}.`
    : `Aún no hay datos externos importados (timesaver.gg). Vuelve a generar el buscador con internet para traerlos.`;
  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Buscador de ítems — WoW: Forever</title>
<style>
  :root{--bg:#140f0a;--panel:#1e1812;--panel2:#241d15;--line:#3a2f20;--gold:#f4c430;--gold2:#ffe9a8;--text:#e8ddc8;--muted:#9a8f7a;--green:#8fd14f;--red:#e06c54;--blue:#6cc0ff}
  *{box-sizing:border-box} body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#2a2012 0,transparent 60%),var(--bg);color:var(--text);font-family:"Segoe UI",Roboto,Arial,sans-serif;line-height:1.5;padding:0 16px 60px}
  .wrap{max-width:1100px;margin:0 auto;position:relative}
  header{text-align:center;padding:26px 16px 6px}
  h1{margin:0 0 4px;font-size:26px;color:var(--gold);text-shadow:0 2px 0 #000}
  .meta{color:var(--muted);font-size:13px}
  .switch{position:absolute;top:14px;right:0;display:flex;align-items:center;gap:8px;background:var(--panel);border:1px solid var(--line);border-radius:30px;padding:4px}
  .switch .opt{cursor:pointer;padding:6px 14px;border-radius:24px;font-size:13px;font-weight:700;color:var(--muted);white-space:nowrap}
  .switch .opt.active{background:linear-gradient(180deg,#3a2c12,#241a0c);color:var(--gold);box-shadow:0 0 12px rgba(244,196,48,.2)}
  .searchbar{position:sticky;top:0;background:linear-gradient(180deg,#140f0a,rgba(20,15,10,.9));padding:14px 0 12px;z-index:5}
  #q{width:100%;background:#0e0a06;border:1px solid var(--gold);color:var(--text);border-radius:12px;padding:14px 16px;font-size:17px;outline:none}
  #q::placeholder{color:var(--muted)}
  .count{color:var(--muted);font-size:13px;margin:6px 2px}
  .budget{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:8px 2px 2px;font-size:13px;color:var(--muted)}
  .budget .blabel{font-weight:700;color:var(--gold2);white-space:nowrap}
  .chips{display:flex;gap:6px;flex-wrap:wrap}
  .chip{cursor:pointer;appearance:none;margin:0;font-family:inherit;line-height:1.1;border:1px solid var(--line);background:var(--panel);color:var(--text);padding:5px 11px;border-radius:20px;font-weight:700;font-size:12px;white-space:nowrap;transition:border-color .15s,background .15s}
  .chip:hover{border-color:var(--gold)}
  .chip:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
  .chip.active{background:linear-gradient(180deg,#3a2c12,#241a0c);border-color:var(--gold);color:var(--gold)}
  .brange{display:flex;align-items:center;gap:5px;white-space:nowrap}
  .brange input{width:58px;background:#0e0a06;border:1px solid var(--line);color:var(--text);border-radius:7px;padding:5px 7px;font-size:13px;text-align:right}
  .brange input:focus{border-color:var(--gold);outline:none}
  ${MONEY_CSS}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  thead th{background:var(--panel2);color:var(--gold2);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
  td{padding:9px 12px;border-bottom:1px solid #2a2218;vertical-align:middle}
  tbody tr:hover{background:rgba(244,196,48,.06)}
  .item{font-weight:600;color:var(--gold2)} .id{color:var(--muted);font-size:11px}
  .fav{cursor:pointer;color:var(--muted);font-size:16px;margin-right:6px;user-select:none}
  .fav:hover{color:var(--gold)} .fav.on{color:var(--gold)}
  .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
  .spark{vertical-align:middle;display:block}
  .money{white-space:nowrap}.money i{font-style:normal;font-size:.78em;opacity:.7;margin-left:1px}.money .g{color:var(--gold)}.money .s{color:#cdd3da}.money .co{color:#e0a06b}
  .muted{color:var(--muted)}
  .t-up{color:var(--green)} .t-down{color:var(--red)} .t-flat{color:var(--muted)}
  .action{display:inline-block;padding:2px 8px;border-radius:9px;font-weight:700;font-size:11px;white-space:nowrap}
  .a-buy{background:rgba(143,209,79,.18);color:var(--green)} .a-sell{background:rgba(224,108,84,.18);color:var(--red)}
  .a-wait{background:rgba(244,196,48,.18);color:var(--gold)} .a-hold{background:rgba(255,255,255,.07);color:var(--muted)}
  .anom{color:var(--red);font-size:11px;font-weight:700}
  .empty{color:var(--muted);text-align:center;padding:22px}
  .note{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--blue);border-radius:8px;padding:10px 14px;color:var(--muted);font-size:12.5px;margin:10px 0}
  .ext{display:none}
  body.combinado .ext{display:table-cell}
  .tsrc{color:var(--blue);font-size:10px;font-weight:700;margin-left:4px}
  @media(max-width:860px){.hide{display:none}}
  @media(max-width:720px){.chip{padding:8px 13px} .brange input{padding:8px 9px}}
  @media(max-width:560px){.switch{position:static;justify-content:center;margin:10px auto 0;width:max-content}}
  @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
</style></head><body><div class="wrap">
  <div class="switch">
    <div class="opt active" id="optN" onclick="setModo('nuestros')">📊 Nuestros</div>
    <div class="opt" id="optC" onclick="setModo('combinado')">🔗 Combinado</div>
  </div>
  <header>
    <h1>🔎 Buscador de ítems</h1>
    <div class="meta">${date} · Casa ${escapeHtml(config.faccion)} · ${total.toLocaleString("es-MX")} ítems · escribe nombre o ID</div>
  </header>
  <div class="searchbar">
    <input id="q" type="search" placeholder="Busca: barra de torio, tela, poción, 2770..." autocomplete="off" autofocus>
    <div class="budget">
      <span class="blabel">💰 Puedo gastar:</span>
      <div class="chips">
        <button type="button" class="chip" data-min="0" data-max="1">≤1o</button>
        <button type="button" class="chip" data-min="1" data-max="5">1–5o</button>
        <button type="button" class="chip" data-min="5" data-max="11">5–11o</button>
        <button type="button" class="chip" data-min="11" data-max="50">11–50o</button>
        <button type="button" class="chip active" data-min="" data-max="">Todo</button>
      </div>
      ${moneyRangeHtml("bb")}
    </div>
    <div class="count" id="count"></div>
  </div>
  <div class="note" id="srcnote">${extNota}</div>
  <div class="card"><table>
    <thead><tr>
      <th>Ítem</th><th class="hide">Histórico</th><th>Precio mín</th><th>Mediana</th>
      <th class="ext">Mediana (timesaver)</th><th class="ext">7d</th><th class="ext">30d</th>
      <th class="hide">Listados</th><th>Predicción</th><th>Tendencia</th><th>Acción</th>
    </tr></thead>
    <tbody id="body"></tbody>
  </table></div>
</div>
<script>
  ${MONEY_JS}
  var DATA = ${json};
  var FAVS = {};
  var PUBLIC = ${canFav ? "false" : "true"};
  var modo = "nuestros";
  try { modo = localStorage.getItem("wowforever_buscar_modo") || "nuestros"; } catch(e){}
  // Presupuesto de compra (en COBRE). null = sin límite por ese lado.
  var budget = { min: null, max: null };
  try {
    var bsaved = JSON.parse(localStorage.getItem("wowforever_buscar_budget") || "null");
    if(bsaved){ budget.min = bsaved.min; budget.max = bsaved.max; }
  } catch(e){}
  function norm(s){ return String(s).toLowerCase().normalize("NFD").replace(/[\\u0300-\\u036f]/g,""); }
  // Precio al que COMPRARÍAS el ítem: el mínimo listado; si no, la mediana (o la externa).
  function buyCost(d){ return d[2]!=null ? d[2] : (d[3]!=null ? d[3] : d[10]); }
  function inBudget(d){
    if(budget.min==null && budget.max==null) return true;
    var c = buyCost(d);
    if(c==null) return false;
    if(budget.min!=null && c < budget.min) return false;
    if(budget.max!=null && c > budget.max) return false;
    return true;
  }
  function budgetTxt(){
    if(budget.min==null && budget.max==null) return "";
    if(budget.min!=null && budget.max!=null) return " · presupuesto "+mnyFmt(budget.min)+"–"+mnyFmt(budget.max);
    if(budget.max!=null) return " · hasta "+mnyFmt(budget.max);
    return " · desde "+mnyFmt(budget.min);
  }
  function gsc(c){
    if(c==null) return '<span class="muted">—</span>';
    c = Math.max(0, Math.round(c));
    var o=Math.floor(c/10000), p=Math.floor((c%10000)/100), k=c%100, parts=[];
    if(o>0) parts.push('<span class="g">'+o.toLocaleString("es-MX")+'<i>o</i></span>');
    if(o>0||p>0) parts.push('<span class="s">'+p+'<i>p</i></span>');
    parts.push('<span class="co">'+k+'<i>c</i></span>');
    return '<span class="money">'+parts.join(" ")+'</span>';
  }
  function pctHtml(v){
    if(v==null) return '<span class="muted">—</span>';
    var cls = v>0?"t-up":(v<0?"t-down":"t-flat");
    return '<span class="'+cls+'">'+(v>0?"+":"")+v+'%</span>';
  }
  function spark(s){
    var pts=[]; for(var i=0;i<s.length;i++){ if(s[i]>0) pts.push(s[i]); }
    if(pts.length<2) return '<span class="muted" style="font-size:11px">—</span>';
    var w=104,h=24,pad=3,min=Math.min.apply(null,pts),max=Math.max.apply(null,pts),span=(max-min)||1,n=pts.length;
    var d="",lx=0,ly=0;
    for(var i=0;i<n;i++){ var x=pad+(i/(n-1))*(w-2*pad); var y=h-pad-((pts[i]-min)/span)*(h-2*pad); d+=(i?"L":"M")+x.toFixed(1)+" "+y.toFixed(1)+" "; lx=x; ly=y; }
    var ch=Math.abs(pts[n-1]-pts[0])/(pts[0]||1);
    var col = ch<0.02 ? "#9a8f7a" : (pts[n-1]>=pts[0] ? "#8fd14f" : "#e06c54");
    return '<svg class="spark" width="'+w+'" height="'+h+'" viewBox="0 0 '+w+' '+h+'">'
      +'<path d="'+d+'" fill="none" stroke="'+col+'" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>'
      +'<circle cx="'+lx.toFixed(1)+'" cy="'+ly.toFixed(1)+'" r="2.3" fill="'+col+'"/></svg>';
  }
  function actionCls(a){
    if(a.indexOf("COMPRAR")===0) return "a-buy";
    if(a.indexOf("VENDER")===0) return "a-sell";
    if(a.indexOf("ESPERAR")===0) return "a-wait";
    return "a-hold";
  }
  function esc(s){ return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
  function trendHtml(t){
    var cls = t>3?"t-up":(t<-3?"t-down":"t-flat");
    var ar = t>3?"▲":(t<-3?"▼":"▬");
    return '<span class="'+cls+'">'+ar+" "+t+'%</span>';
  }
  function hasOurs(d){ return d[2]!=null || d[3]!=null || d[4]>0; }
  function render(list){
    var body=document.getElementById("body");
    if(list.length===0){ body.innerHTML='<tr><td colspan="11" class="empty">Sin resultados. Prueba otra palabra o el ID.</td></tr>'; return; }
    var html="";
    for(var i=0;i<list.length;i++){
      var d=list[i];
      var anom = d[8] ? '<div class="anom">🚨 '+esc(d[8])+'</div>' : '';
      var soloExt = (!hasOurs(d) && d[10]!=null) ? '<span class="tsrc">timesaver</span>' : '';
      var star = PUBLIC ? '' : ('<span class="fav'+(FAVS[d[0]]?' on':'')+'" data-id="'+d[0]+'" data-name="'+esc(d[1]).replace(/"/g,"&quot;")+'">'+(FAVS[d[0]]?"★":"☆")+'</span>');
      html += '<tr>'
        + '<td class="item">'+star+esc(d[1])+soloExt+'<div class="id">#'+d[0]+'</div>'+anom+'</td>'
        + '<td class="hide">'+spark(d[9])+'</td>'
        + '<td>'+gsc(d[2])+'</td>'
        + '<td>'+gsc(d[3])+'</td>'
        + '<td class="ext">'+gsc(d[10])+'</td>'
        + '<td class="ext">'+pctHtml(d[11])+'</td>'
        + '<td class="ext">'+pctHtml(d[12])+'</td>'
        + '<td class="hide num">'+d[4]+'</td>'
        + '<td>'+gsc(d[5])+'</td>'
        + '<td>'+(d[5]!=null?trendHtml(d[6]):'<span class="muted">—</span>')+'</td>'
        + '<td>'+(d[7]?'<span class="action '+actionCls(d[7])+'">'+esc(d[7])+'</span>':'<span class="muted">—</span>')+'</td>'
        + '</tr>';
    }
    body.innerHTML=html;
  }
  function buscar(){
    var q=norm(document.getElementById("q").value.trim());
    var base = DATA;
    // En modo "nuestros" ocultamos los ítems que solo vienen de la fuente externa.
    if(modo==="nuestros") base = DATA.filter(hasOurs);
    var budgetOn = (budget.min!=null || budget.max!=null);
    if(budgetOn) base = base.filter(inBudget);
    var out;
    if(!q){ out=base.slice(0, budgetOn ? 150 : 60); }
    else {
      out=[];
      for(var i=0;i<base.length && out.length<150;i++){
        var d=base[i];
        if(norm(d[1]).indexOf(q)>=0 || String(d[0]).indexOf(q)>=0) out.push(d);
      }
    }
    // Con presupuesto activo, ordena del más barato al más caro (lo que primero puedes comprar).
    if(budgetOn) out = out.slice().sort(function(a,b){ return (buyCost(a)||0)-(buyCost(b)||0); });
    var modoTxt = modo==="combinado" ? " · modo COMBINADO (incluye timesaver)" : " · modo Nuestros";
    var base0 = q ? out.length+" resultado(s)" : (budgetOn ? "Dentro de tu presupuesto (más barato primero)" : "Mostrando los más listados");
    var sufijo = q ? "" : ". Escribe para buscar.";
    document.getElementById("count").textContent = base0 + budgetTxt() + modoTxt + sufijo;
    render(out);
  }
  function bSave(){ try{ localStorage.setItem("wowforever_buscar_budget", JSON.stringify(budget)); }catch(e){} }
  function setBudgetCopper(cm, cx){
    budget.min = cm; budget.max = cx;
    bSave();
    mnyWrite("bb","min",budget.min); mnyWrite("bb","max",budget.max);
    syncChips(); buscar();
  }
  function setBudgetFromInputs(){
    budget.min = mnyRead("bb","min"); budget.max = mnyRead("bb","max");
    bSave(); syncChips(); buscar();
  }
  function syncChips(){
    var chips=document.querySelectorAll(".chip");
    for(var i=0;i<chips.length;i++){
      var dm=chips[i].getAttribute("data-min"), dx=chips[i].getAttribute("data-max");
      var cm = dm===""? null : Math.round(Number(dm)*10000);
      var cx = dx===""? null : Math.round(Number(dx)*10000);
      chips[i].classList.toggle("active", cm===budget.min && cx===budget.max);
    }
  }
  function setModo(m){
    modo = m;
    try{ localStorage.setItem("wowforever_buscar_modo", m); }catch(e){}
    document.body.classList.toggle("combinado", m==="combinado");
    document.getElementById("optN").classList.toggle("active", m==="nuestros");
    document.getElementById("optC").classList.toggle("active", m==="combinado");
    buscar();
  }
  document.getElementById("q").addEventListener("input", buscar);
  // Favoritos: estrella por fila (delegación de click sobre el cuerpo de la tabla)
  document.getElementById("body").addEventListener("click", function(ev){
    var t = ev.target;
    if(!t || !t.className || String(t.className).indexOf("fav")<0) return;
    ev.stopPropagation();
    var id = Number(t.getAttribute("data-id")), name = t.getAttribute("data-name");
    fetch("/api/favorite",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({item_id:id,name:name})})
      .then(function(r){return r.json();})
      .then(function(d){
        FAVS={}; (d.ids||[]).forEach(function(x){FAVS[x]=true;});
        t.className = "fav"+(d.favorite?" on":""); t.textContent = d.favorite?"★":"☆";
      }).catch(function(e){ console.warn("fav", e); });
  });
  // Carga inicial de favoritos y repinta (en modo público no hay favoritos)
  if(!PUBLIC){
    fetch("/api/favorites").then(function(r){return r.json();}).then(function(d){
      FAVS={}; (d.ids||[]).forEach(function(x){FAVS[x]=true;}); buscar();
    }).catch(function(){});
  }
  // Chips de presupuesto
  var chipEls=document.querySelectorAll(".chip");
  for(var ci=0;ci<chipEls.length;ci++){
    chipEls[ci].addEventListener("click", function(){
      var dm=this.getAttribute("data-min"), dx=this.getAttribute("data-max");
      setBudgetCopper(dm===""?null:Math.round(Number(dm)*10000), dx===""?null:Math.round(Number(dx)*10000));
    });
  }
  // Inputs manuales de presupuesto (o / p / c)
  mnyAttach("bb", setBudgetFromInputs);
  // Estado inicial del presupuesto (desde localStorage)
  mnyWrite("bb","min",budget.min); mnyWrite("bb","max",budget.max);
  syncChips();
  setModo(modo);
</script>
</body></html>`;
}
