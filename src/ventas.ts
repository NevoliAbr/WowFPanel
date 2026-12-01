import { config } from "./config.js";
import { log } from "./logger.js";
import { db, getItemName, getNamedItemIds, upsertItem, recordReportRun } from "./db.js";
import { getItem } from "./blizzard.js";
import { sparklineSvg } from "./viz.js";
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

async function ensureNames(ids: number[]): Promise<void> {
  const named = getNamedItemIds();
  for (const id of [...new Set(ids)].filter((i) => !named.has(i))) {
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

interface SoldRow {
  item_id: number;
  name: string;
  sold: number;        // unidades que salieron del mercado (venta/consumo estimado)
  priceStart: number;  // mediana al inicio del dia
  priceEnd: number;    // mediana al final
  pct: number;         // cambio de precio %
  serie: number[];     // mediana por snapshot (sparkline)
  influence: string;   // etiqueta de como influyo
}

function detectSales(date: string): SoldRow[] {
  const rows = db
    .prepare(
      `SELECT snapshot_hour, item_id, quantity_total, median_unit
         FROM snapshots
        WHERE substr(snapshot_hour,1,10)=? AND faccion=?
        ORDER BY item_id, snapshot_hour ASC`
    )
    .all(date, config.faccion) as {
    snapshot_hour: string; item_id: number; quantity_total: number; median_unit: number | null;
  }[];

  const byItem = new Map<number, typeof rows>();
  for (const r of rows) {
    if (!byItem.has(r.item_id)) byItem.set(r.item_id, []);
    byItem.get(r.item_id)!.push(r);
  }

  const out: SoldRow[] = [];
  for (const [itemId, serie] of byItem) {
    if (serie.length < 2) continue;
    let sold = 0;
    for (let i = 1; i < serie.length; i++) {
      const d = serie[i - 1].quantity_total - serie[i].quantity_total;
      if (d > 0) sold += d; // bajo el stock => se vendio/consumio/expiro
    }
    if (sold <= 0) continue;
    const meds = serie.map((s) => s.median_unit).filter((v): v is number => v != null && v > 0);
    const priceStart = meds.length ? meds[0] : 0;
    const priceEnd = meds.length ? meds[meds.length - 1] : 0;
    const pct = priceStart > 0 ? ((priceEnd - priceStart) / priceStart) * 100 : 0;

    let influence: string;
    if (pct > 5) influence = "Demanda fuerte — se vende y el precio SUBE. Puedes pedir más.";
    else if (pct < -5) influence = "Sobreoferta — se vende pero el precio BAJA. No satures / baja un poco.";
    else influence = "Mercado estable — se vende sin mover mucho el precio.";

    out.push({
      item_id: itemId,
      name: getItemName(itemId),
      sold,
      priceStart,
      priceEnd,
      pct,
      serie: serie.map((s) => s.median_unit ?? 0),
      influence,
    });
  }
  out.sort((a, b) => b.sold - a.sold);
  return out.slice(0, 30);
}

export async function generateVentasReport(dateStr?: string, canWrite = false): Promise<{ htmlPath: string }> {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  mkdirSync(config.reportsDir, { recursive: true });

  const sold = detectSales(date);
  await ensureNames(sold.map((s) => s.item_id));
  for (const s of sold) s.name = getItemName(s.item_id);

  const html = buildHtml(date, sold, canWrite);
  const htmlPath = join(config.reportsDir, `ventas-${canWrite ? "priv" : "pub"}.html`);
  writeFileSync(htmlPath, html, "utf8");
  recordReportRun(`${date}-ventas`, htmlPath, htmlPath);
  log.info(`Reporte de ventas generado: ${htmlPath}`);
  return { htmlPath };
}

function influClass(pct: number): string {
  if (pct > 5) return "a-sell"; // precio sube (verde lo pongo como "bueno para vendedor")
  if (pct < -5) return "a-wait";
  return "a-hold";
}

function buildHtml(date: string, sold: SoldRow[], canWrite: boolean): string {
  const detectRows = sold.length
    ? sold
        .map(
          (s) => `<tr>
      <td class="item">${escapeHtml(s.name)}</td>
      <td class="spk">${sparklineSvg(s.serie)}</td>
      <td class="num"><b>${s.sold.toLocaleString("es-MX")}</b></td>
      <td>${copperToHtml(s.priceStart)}</td>
      <td>${copperToHtml(s.priceEnd)}</td>
      <td class="num ${s.pct > 5 ? "t-up" : s.pct < -5 ? "t-down" : "t-flat"}">${s.pct >= 0 ? "+" : ""}${s.pct.toFixed(0)}%</td>
      <td class="infl ${influClass(s.pct)}">${escapeHtml(s.influence)}</td>
    </tr>`
        )
        .join("")
    : `<tr><td colspan="7" class="empty">Aún no hay suficientes snapshots del día para detectar ventas (hacen falta al menos 2 capturas).</td></tr>`;

  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Ventas — WoW: Forever (${date})</title>
<style>
  :root{--bg:#140f0a;--panel:#1e1812;--panel2:#241d15;--line:#3a2f20;--gold:#f4c430;--gold2:#ffe9a8;--text:#e8ddc8;--muted:#9a8f7a;--green:#8fd14f;--red:#e06c54;--blue:#6cc0ff}
  *{box-sizing:border-box} body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#2a2012 0,transparent 60%),var(--bg);color:var(--text);font-family:"Segoe UI",Roboto,Arial,sans-serif;line-height:1.5;padding:0 16px 60px}
  .wrap{max-width:1050px;margin:0 auto}
  header{text-align:center;padding:28px 16px 10px}
  h1{margin:0 0 4px;font-size:26px;color:var(--gold);text-shadow:0 2px 0 #000}
  .meta{color:var(--muted);font-size:14px}
  .tabs{display:flex;gap:8px;justify-content:center;margin:18px 0 22px;flex-wrap:wrap}
  .tab{cursor:pointer;border:1px solid var(--line);background:var(--panel);color:var(--text);
    padding:10px 18px;border-radius:10px;font-size:15px;font-weight:600;transition:all .15s}
  .tab:hover{border-color:var(--gold)}
  .tab.active{background:linear-gradient(180deg,#2a2012,#1a140d);border-color:var(--gold);color:var(--gold);box-shadow:0 0 16px rgba(244,196,48,.18)}
  .view{display:none} .view.active{display:block}
  h2{font-size:18px;color:var(--gold);margin:0 0 12px;padding-bottom:8px;border-bottom:1px solid var(--line)}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  thead th{background:var(--panel2);color:var(--gold2);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
  td{padding:9px 12px;border-bottom:1px solid #2a2218;vertical-align:middle}
  tbody tr:hover{background:rgba(244,196,48,.06)}
  .item{font-weight:600;color:var(--gold2)} .num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
  .spk{width:116px} .spark{vertical-align:middle;display:block}
  .infl{font-size:12.5px}
  .t-up{color:var(--green)} .t-down{color:var(--red)} .t-flat{color:var(--muted)}
  .a-sell{color:var(--green)} .a-wait{color:var(--red)} .a-hold{color:var(--muted)}
  .v-up{color:var(--green)} .v-down{color:var(--red)} .v-flat{color:var(--muted)}
  .muted{color:var(--muted)}
  .money{white-space:nowrap}.money i{font-style:normal;font-size:.78em;opacity:.7;margin-left:1px}.money .g{color:var(--gold)}.money .s{color:#cdd3da}.money .co{color:#e0a06b}
  .empty{color:var(--muted);text-align:center;padding:18px}
  .note{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--blue);border-radius:8px;padding:11px 14px;color:var(--muted);font-size:13px;margin:14px 0}
  .cards{display:flex;gap:12px;flex-wrap:wrap;margin:6px 0 18px}
  .card3{flex:1;min-width:180px;background:var(--panel2);border:1px solid var(--line);border-radius:12px;padding:14px 16px}
  .card3 .big{color:var(--gold);font-weight:800;font-size:22px;margin:2px 0 6px}
  .import{display:flex;flex-direction:column;gap:10px;margin-bottom:14px}
  .drop{border:2px dashed var(--line);border-radius:12px;padding:22px;text-align:center;color:var(--muted);cursor:pointer;background:var(--panel)}
  .drop:hover,.drop.over{border-color:var(--gold);color:var(--gold2)}
  #preview{max-width:100%;border:1px solid var(--line);border-radius:10px}
  .coins input{width:56px;background:#0e0a06;border:1px solid var(--line);color:var(--text);border-radius:7px;padding:6px;margin-right:4px}
  #draft input{background:#0e0a06;border:1px solid var(--line);color:var(--text);border-radius:7px;padding:6px}
  #draft .dName{width:190px}
  .actions{display:flex;gap:10px;margin:12px 0 4px;flex-wrap:wrap}
  .btn{cursor:pointer;border:1px solid var(--gold);background:linear-gradient(180deg,#3a2c12,#241a0c);color:var(--gold);
    padding:9px 16px;border-radius:9px;font-weight:700;font-size:14px}
  .btn:hover{box-shadow:0 0 14px rgba(244,196,48,.25)}
  .btn2{cursor:pointer;border:1px solid var(--line);background:var(--panel);color:var(--text);padding:9px 14px;border-radius:9px;font-weight:600}
  .btn2:hover{border-color:var(--gold)}
  .del{cursor:pointer;color:var(--red);border:none;background:none;font-size:15px}
  .bar{height:14px;background:#0e0a06;border:1px solid var(--line);border-radius:9px;overflow:hidden;margin:6px 0}
  .fill{height:100%;background:linear-gradient(90deg,#a8751b,#f4c430,#ffe9a8);box-shadow:0 0 12px rgba(244,196,48,.5);transition:width .5s}
  footer{text-align:center;color:var(--muted);font-size:12px;margin-top:28px}
  @media(max-width:720px){table{font-size:12px}td,thead th{padding:7px 8px}#draft .dName{width:130px}}
</style></head><body><div class="wrap">
  <header>
    <h1>💹 Ventas — WoW: Forever</h1>
    <div class="meta">${date} · Casa ${escapeHtml(config.faccion)} · Ruleset ${escapeHtml(config.ruleset)}</div>
  </header>

  <div class="tabs">
    <div class="tab active" id="tab1" onclick="mostrar(1)">📉 Ventas detectadas</div>
    ${canWrite ? `<div class="tab" id="tab2" onclick="mostrar(2)">🧾 Mis ventas + veredicto</div>` : ""}
  </div>

  <!-- VISTA 1: DETECTADAS -->
  <div class="view active" id="view1">
    <h2>📉 Qué se ha vendido hoy y cómo influye en el precio</h2>
    <div class="note">Estimado a partir de cuánto baja el stock entre capturas (venta/consumo/caducidad). Es del mercado entero, no solo tuyo. "Infl." te dice el efecto en el precio: si sube hay demanda (puedes pedir más); si baja hay sobreoferta.</div>
    <div class="card"><table>
      <thead><tr>
        <th>Ítem</th><th>Histórico</th><th>Vendido (u)</th><th>Precio inicio</th><th>Precio fin</th><th>Δ precio</th><th>Influencia</th>
      </tr></thead>
      <tbody>${detectRows}</tbody>
    </table></div>
  </div>

  <!-- VISTA 2: MIS VENTAS REALES (desde la captura del juego) + VEREDICTO -->
  ${!canWrite ? "" : `
  <div class="view" id="view2">
    <h2>🧾 Sube tu captura de "Subastas" (lo vendido)</h2>
    <div class="note">Arrastra la captura del juego donde salen los <b>"Vendido"</b> en verde. Intento <b>leerla con OCR</b> y precargar las filas; la fuente de WoW no siempre se lee bien, así que <b>revisa y corrige</b> antes de guardar. Se guarda en la <b>base de datos</b> (durable, no en el navegador) y comparo cada venta con lo que te sugerí para darte un <b>veredicto</b>.</div>

    <div class="import">
      <div class="drop" id="drop">📷 Arrastra la captura aquí, o haz clic para elegir una imagen
        <input type="file" id="file" accept="image/*" hidden>
      </div>
      <div id="ocrStatus" class="muted"></div>
      <img id="preview" style="display:none" alt="vista previa">
    </div>

    <div class="card"><table>
      <thead><tr><th>Fecha</th><th>Ítem</th><th>Cant.</th><th>Oro recibido (total)</th><th></th></tr></thead>
      <tbody id="draft"></tbody>
    </table></div>
    <div class="actions">
      <button class="btn2" onclick="addRow()">➕ Fila</button>
      <button class="btn" onclick="guardar()">💾 Guardar al histórico</button>
    </div>
    <datalist id="itemlist"></datalist>

    <div class="cards" id="cards" style="margin-top:22px"></div>

    <h2>📚 Mi histórico y veredicto</h2>
    <div class="note">Veredicto de <b>precio</b>: comparo tu precio/unidad contra la mediana que teníamos ese día. Veredicto de <b>IA</b>: si el ítem estaba marcado VENDER/ESPERAR/CHOLLO/PICO, te digo si hacerle caso convino.</div>
    <div class="card"><table>
      <thead><tr><th>Fecha</th><th>Ítem</th><th>Cant.</th><th>Precio/u</th><th>Total</th><th>Mediana entonces</th><th>¿Buen precio?</th><th>IA</th><th></th></tr></thead>
      <tbody id="hist"><tr><td colspan="9" class="empty">Cargando…</td></tr></tbody>
    </table></div>
  </div>`}

  <footer>Generado el ${new Date().toISOString()} · WoW: Forever AH Monitor</footer>
</div>

<script>
  var API = (location.protocol === "http:" || location.protocol === "https:") ? "" : "http://localhost:8080";
  var PUBLIC = ${canWrite ? "false" : "true"};
  function mostrar(n){
    var v1=document.getElementById("view1"), v2=document.getElementById("view2");
    var t1=document.getElementById("tab1"), t2=document.getElementById("tab2");
    if(v1) v1.classList.toggle("active", n===1);
    if(v2) v2.classList.toggle("active", n===2);
    if(t1) t1.classList.toggle("active", n===1);
    if(t2) t2.classList.toggle("active", n===2);
  }
  function esc(s){ return String(s).replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"); }
  function today(){ return new Date().toISOString().slice(0,10); }
  function gsc(copper){
    copper = Math.max(0, Math.round(copper));
    var o = Math.floor(copper/10000), p = Math.floor((copper%10000)/100), k = copper%100;
    var s = "";
    if(o>0) s += o.toLocaleString("es-MX") + "o ";
    if(o>0 || p>0) s += p + "p ";
    s += k + "c";
    return s;
  }
  function status(t){ document.getElementById("ocrStatus").textContent = t; }

  // ---- filas editables ----
  function addRow(d){
    d = d || {};
    var tb = document.getElementById("draft");
    var tr = document.createElement("tr");
    tr.innerHTML =
      '<td><input type="date" class="dDate"></td>'
      + '<td><input type="text" class="dName" list="itemlist" placeholder="ej. Paño de lana" oninput="sugerir(this)"></td>'
      + '<td><input type="number" class="dQty" min="1" value="1" style="width:66px"></td>'
      + '<td class="coins"><input type="number" class="dG" min="0" placeholder="o"><input type="number" class="dP" min="0" max="99" placeholder="p"><input type="number" class="dC" min="0" max="99" placeholder="c"></td>'
      + '<td><button class="del" title="quitar" onclick="rm(this)">✕</button></td>';
    tb.appendChild(tr);
    tr.querySelector(".dDate").value = d.fecha || today();
    if(d.name) tr.querySelector(".dName").value = d.name;
    if(d.qty) tr.querySelector(".dQty").value = d.qty;
    if(d.g) tr.querySelector(".dG").value = d.g;
    if(d.p) tr.querySelector(".dP").value = d.p;
    if(d.c) tr.querySelector(".dC").value = d.c;
  }
  function rm(btn){ btn.closest("tr").remove(); }

  var tmo;
  function sugerir(inp){
    var q = inp.value.trim();
    if(q.length < 2) return;
    clearTimeout(tmo);
    tmo = setTimeout(function(){
      fetch(API + "/api/items?q=" + encodeURIComponent(q)).then(function(r){ return r.json(); }).then(function(list){
        var dl = document.getElementById("itemlist");
        dl.innerHTML = "";
        for(var i=0;i<list.length;i++){ var o=document.createElement("option"); o.value=list[i].name; dl.appendChild(o); }
      }).catch(function(){});
    }, 180);
  }

  function guardar(){
    var rows = document.querySelectorAll("#draft tr");
    var sales = [];
    for(var i=0;i<rows.length;i++){
      var r = rows[i];
      var name = r.querySelector(".dName").value.trim();
      var qty = parseInt(r.querySelector(".dQty").value,10);
      if(!name || !(qty>0)) continue;
      var g = parseInt(r.querySelector(".dG").value,10)||0;
      var p = parseInt(r.querySelector(".dP").value,10)||0;
      var c = parseInt(r.querySelector(".dC").value,10)||0;
      var total = g*10000 + p*100 + c;
      var fecha = r.querySelector(".dDate").value || today();
      sales.push({ sold_at: fecha, item_name: name, quantity: qty, total_copper: total });
    }
    if(sales.length===0){ alert("Agrega al menos una fila con ítem y cantidad."); return; }
    fetch(API + "/api/ventas", { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({ sales: sales }) })
      .then(function(r){ return r.json(); }).then(function(p){
        document.getElementById("draft").innerHTML = "";
        render(p);
        status("Guardado: " + sales.length + " venta(s) añadidas al histórico.");
      }).catch(function(e){ alert("No se pudo guardar (¿el monitor está encendido?): " + e); });
  }

  function borrar(id){
    if(!confirm("¿Borrar esta venta del histórico?")) return;
    fetch(API + "/api/ventas/delete", { method:"POST", headers:{"content-type":"application/json"}, body: JSON.stringify({ id: id }) })
      .then(function(r){ return r.json(); }).then(render).catch(function(){});
  }

  // ---- render histórico + tarjetas ----
  function card(t, big, extra){ return '<div class="card3"><div class="muted">'+t+'</div><div class="big">'+big+'</div>'+(extra||"")+'</div>'; }
  function render(p){
    var s = p.summary, sales = p.sales || [];
    document.getElementById("cards").innerHTML =
      card("Oro registrado", gsc(s.total), '<div class="bar"><div class="fill" style="width:'+s.pct+'%"></div></div><div class="muted">Meta 100o · '+s.pct+'%</div>')
      + card("Aciertos de precio", (s.accuracy==null?"—":s.accuracy+"%"), '<div class="muted">'+s.good+' de '+s.withRef+' con referencia a buen precio</div>')
      + card("Ventas registradas", String(s.count), '<div class="muted">líneas en tu histórico</div>');
    var hb = document.getElementById("hist");
    if(sales.length===0){ hb.innerHTML = '<tr><td colspan="9" class="empty">Aún no hay ventas. Sube tu captura o agrega filas arriba.</td></tr>'; return; }
    var html = "";
    for(var i=0;i<sales.length;i++){
      var x = sales[i];
      html += '<tr><td>'+x.sold_at+'</td><td class="item">'+esc(x.item_name)+'</td>'
        + '<td class="num">'+x.quantity+'</td><td>'+gsc(x.unit_copper)+'</td><td><b>'+gsc(x.total_copper)+'</b></td>'
        + '<td>'+(x.advised_median!=null?gsc(x.advised_median):'<span class="muted">—</span>')+'</td>'
        + '<td class="v-'+x.priceTone+'">'+esc(x.priceTag)+'</td>'
        + '<td class="v-'+x.iaTone+'">'+esc(x.iaTag)+'</td>'
        + '<td><button class="del" title="borrar" onclick="borrar('+x.id+')">✕</button></td></tr>';
    }
    hb.innerHTML = html;
  }

  // ---- OCR (best-effort) ----
  function ensureTesseract(cb){
    if(window.Tesseract){ cb(true); return; }
    var sc = document.createElement("script");
    sc.src = "https://cdnjs.cloudflare.com/ajax/libs/tesseract.js/5.1.1/tesseract.min.js";
    sc.onload = function(){ cb(!!window.Tesseract); };
    sc.onerror = function(){ cb(false); };
    document.head.appendChild(sc);
  }
  function parseOCR(text){
    var lines = text.split(/\\r?\\n/);
    var out = [];
    for(var i=0;i<lines.length;i++){
      var ln = lines[i];
      if(!/endido/i.test(ln)) continue; // "Vendido"
      var rest = ln.replace(/^.*?endido[:\\s]*/i, "");
      var qty = 1;
      var qm = rest.match(/x\\s*(\\d+)/i);
      if(qm) qty = parseInt(qm[1],10);
      // El nombre termina en la cantidad (xNN) o en la cola "Cantidad recibida…".
      var name = rest.split(/x\\s*\\d+|cantidad|recibida/i)[0]
                     .replace(/[^0-9A-Za-zÁÉÍÓÚáéíóúÑñ'\\s-]/g,"").replace(/\\s+/g," ").trim();
      // El OCR lee el icono del ítem como 1-3 letras/dígitos basura al principio
      // ("AB Paño", "w Barra", "7 Modulador"): si hay un token corto seguido de una
      // palabra de verdad (>=4 letras) lo quitamos. Y números sueltos al final.
      name = name.replace(/^[0-9A-Za-zÁÉÍÓÚáéíóúÑñ]{1,3}\\s+(?=[A-Za-zÁÉÍÓÚáéíóúÑñ]{4,})/,"");
      name = name.replace(/[\\s-]*\\b\\d+\\s*$/,"").trim();
      var after = (ln.split(/recibida/i)[1] || ln);
      var nums = (after.match(/\\d+/g) || []).map(Number);
      // WoW muestra oro·plata·cobre de izq. a der. pero OMITE las monedas en 0
      // (p.ej. "61p 30c" no trae oro), así que mapeamos desde la DERECHA:
      // la última cifra es cobre, la anterior plata y lo que quede, oro.
      var g=0,p=0,c=0;
      if(nums.length===1){ p=nums[0]; }
      else if(nums.length>=2){
        c=nums[nums.length-1];
        p=nums[nums.length-2];
        if(nums.length>=3) g=nums[nums.length-3];
      }
      // Plata y cobre SIEMPRE son 0..99 (100 cobre = 1 plata, 100 plata = 1 oro).
      // Si el OCR los deja >=100 es que pegó el icono de la moneda como un dígito
      // de más a la derecha (61 -> 619); lo quitamos. El oro es libre, no se toca.
      while(p>=100) p=Math.floor(p/10);
      while(c>=100) c=Math.floor(c/10);
      // Tope de cordura del oro: ninguna pila de materiales vale más de 100 oro
      // (tu meta entera), así que un oro >100 es basura del OCR (p.ej. "148" por
      // pegar la cola numérica). Lo dejamos en 0 para que salte a la vista y lo
      // corrijas en la tabla antes de guardar. (El OCR de monedas no es perfecto.)
      if(g>100) g=0;
      if(name) out.push({ name:name, qty:qty, g:g, p:p, c:c });
    }
    return out;
  }
  function runOCR(file){
    status("Cargando OCR…");
    ensureTesseract(function(ok){
      if(!ok){ status("No se pudo cargar el OCR (¿sin internet?). Llena las filas a mano abajo."); return; }
      status("Leyendo la imagen… (puede tardar unos segundos)");
      window.Tesseract.recognize(file, "spa").then(function(r){
        var rows = parseOCR(r.data.text || "");
        if(rows.length===0){ status("No reconocí ventas claras. Agrega las filas a mano abajo."); return; }
        for(var i=0;i<rows.length;i++) addRow(rows[i]);
        status("Leí " + rows.length + " línea(s). ⚠️ Revisa nombres y oro antes de guardar.");
      }).catch(function(e){ status("Error de OCR: " + e + ". Llena a mano."); });
    });
  }

  function handleImg(f){
    var img = document.getElementById("preview");
    img.src = URL.createObjectURL(f); img.style.display = "block";
    runOCR(f);
  }
  // Llamadas desde el panel (botón "Subir captura"): recibe la imagen ya elegida.
  function receiveImage(file){ mostrar(2); handleImg(file); }
  function openUpload(){ mostrar(2); document.getElementById("file").click(); }

  // init — la parte editable (captura/histórico) solo fuera de modo público.
  if(!PUBLIC){
    var drop = document.getElementById("drop"), file = document.getElementById("file");
    drop.onclick = function(){ file.click(); };
    file.onchange = function(){ if(file.files[0]) handleImg(file.files[0]); };
    drop.ondragover = function(e){ e.preventDefault(); drop.classList.add("over"); };
    drop.ondragleave = function(){ drop.classList.remove("over"); };
    drop.ondrop = function(e){ e.preventDefault(); drop.classList.remove("over"); var f = e.dataTransfer.files[0]; if(f) handleImg(f); };
    addRow();
    // Abierta como "sitio de datos" (#mis): entra directo a Mis ventas y oculta
    // la barra interna de pestañas para que se vea como una página dedicada.
    if(location.hash && location.hash.indexOf("mis") >= 0){
      mostrar(2);
      var tb = document.querySelector(".tabs");
      if(tb) tb.style.display = "none";
    }
    fetch(API + "/api/ventas").then(function(r){ return r.json(); }).then(render).catch(function(){
      document.getElementById("hist").innerHTML = '<tr><td colspan="9" class="empty">No pude conectar con el monitor para leer el histórico (enciéndelo con Docker).</td></tr>';
    });
  }
</script>
</body></html>`;
}
