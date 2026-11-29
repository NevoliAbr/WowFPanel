// ===========================================================================
// ⭐ Favoritos (watchlist) — los ítems que marcaste con estrella, con su precio
// actual y un aviso si AHORA mismo son un chollo (flip o anomalía IA).
// ===========================================================================
import { config } from "./config.js";
import { db, listFavorites, getItemName, recordReportRun } from "./db.js";
import { computeChollos } from "./chollos.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Nombre de archivo seguro a partir de un id de usuario (para no mezclar datos).
function safeTag(s: string): string {
  return (s || "anon").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40) || "anon";
}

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

function latestMarket(itemId: number, date: string): { min: number | null; median: number | null } {
  const r = db.prepare(
    `SELECT min_unit, median_unit FROM snapshots
      WHERE item_id=? AND substr(snapshot_hour,1,10)=? AND faccion=?
      ORDER BY snapshot_hour DESC LIMIT 1`
  ).get(itemId, date, config.faccion) as { min_unit: number | null; median_unit: number | null } | undefined;
  return { min: r?.min_unit ?? null, median: r?.median_unit ?? null };
}

export async function generateFavoritesReport(dateStr?: string, userId?: string | null): Promise<{ htmlPath: string }> {
  const date = dateStr ?? new Date().toISOString().slice(0, 10);
  mkdirSync(config.reportsDir, { recursive: true });

  const favs = userId ? listFavorites(userId) : [];
  const chollos = new Map(computeChollos(date).map((c) => [c.itemId, c]));

  const rows = favs.length
    ? favs.map((f) => {
        const nombre = f.name || getItemName(f.item_id);
        const m = latestMarket(f.item_id, date);
        const ch = chollos.get(f.item_id);
        return `<tr data-id="${f.item_id}">
      <td class="item">${escapeHtml(nombre)}<div class="id">#${f.item_id}</div></td>
      <td>${copperToHtml(m.min)}</td>
      <td>${copperToHtml(m.median)}</td>
      <td>${ch ? `<span class="action a-buy">💎 ${escapeHtml(ch.tag)}</span>` : `<span class="muted">—</span>`}</td>
      <td>${ch ? `<b class="net">${copperToHtml(ch.net)}/u</b>` : `<span class="muted">—</span>`}</td>
      <td><button class="rm" onclick="quitar(${f.item_id})" title="Quitar de favoritos">★</button></td>
    </tr>`;
      }).join("")
    : `<tr><td colspan="6" class="empty">Aún no tienes favoritos. En el 🔎 Buscador toca la ☆ de un ítem para seguirlo aquí.</td></tr>`;

  const html = `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Favoritos — WoW: Forever</title>
<style>
  :root{--bg:#140f0a;--panel:#1e1812;--panel2:#241d15;--line:#3a2f20;--gold:#f4c430;--gold2:#ffe9a8;--text:#e8ddc8;--muted:#9a8f7a;--green:#8fd14f}
  *{box-sizing:border-box} body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#2a2012 0,transparent 60%),var(--bg);color:var(--text);font-family:"Segoe UI",Roboto,Arial,sans-serif;line-height:1.5;padding:0 16px 60px}
  .wrap{max-width:960px;margin:0 auto}
  header{text-align:center;padding:26px 16px 10px}
  h1{margin:0 0 4px;font-size:26px;color:var(--gold);text-shadow:0 2px 0 #000}
  .meta{color:var(--muted);font-size:13px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden}
  table{width:100%;border-collapse:collapse;font-size:13.5px}
  thead th{background:var(--panel2);color:var(--gold2);text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);white-space:nowrap}
  td{padding:9px 12px;border-bottom:1px solid #2a2218;vertical-align:middle}
  tbody tr:hover{background:rgba(244,196,48,.06)}
  .item{font-weight:600;color:var(--gold2)} .id{color:var(--muted);font-size:11px}
  .net{color:var(--green)}
  .money{white-space:nowrap}.money i{font-style:normal;font-size:.78em;opacity:.7;margin-left:1px}.money .g{color:var(--gold)}.money .s{color:#cdd3da}.money .co{color:#e0a06b}
  .muted{color:var(--muted)}
  .action{display:inline-block;padding:2px 8px;border-radius:9px;font-weight:700;font-size:11px;white-space:nowrap}
  .a-buy{background:rgba(143,209,79,.18);color:var(--green)}
  .rm{cursor:pointer;background:none;border:0;color:var(--gold);font-size:18px;line-height:1}
  .rm:hover{color:#fff}
  .empty{color:var(--muted);text-align:center;padding:22px}
  .note{background:var(--panel);border:1px solid var(--line);border-left:3px solid var(--green);border-radius:8px;padding:10px 14px;color:var(--muted);font-size:12.5px;margin:12px 0}
</style></head><body><div class="wrap">
  <header>
    <h1>⭐ Favoritos</h1>
    <div class="meta">${date} · Casa ${escapeHtml(config.faccion)} · ${favs.length} ítem(s) en seguimiento</div>
  </header>
  <div class="card"><table>
    <thead><tr><th>Ítem</th><th>Precio mín</th><th>Mediana</th><th>¿Chollo ahora?</th><th>Margen neto/u</th><th></th></tr></thead>
    <tbody id="body">${rows}</tbody>
  </table></div>
  <div class="note">Los favoritos se guardan en el servidor. Si configuras un webhook (<code>ALERT_WEBHOOK_URL</code>) y <code>ALERT_ONLY_FAVORITES=true</code>, recibirás un aviso cuando uno de estos se vuelva un chollo.</div>
</div>
<script>
  function quitar(id){
    fetch("/api/favorite",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({item_id:id})})
      .then(function(r){return r.json();})
      .then(function(){ var tr=document.querySelector('tr[data-id="'+id+'"]'); if(tr) tr.remove(); })
      .catch(function(e){ alert("No se pudo quitar: "+e); });
  }
</script>
</body></html>`;

  const htmlPath = join(config.reportsDir, `favoritos-${safeTag(userId || "anon")}.html`);
  writeFileSync(htmlPath, html, "utf8");
  recordReportRun(`${date}-favoritos`, htmlPath, htmlPath);
  return { htmlPath };
}
