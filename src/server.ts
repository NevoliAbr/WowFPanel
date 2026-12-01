import http from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { config, authEnabled } from "./config.js";
import { log } from "./logger.js";
import { generateReport } from "./report.js";
import { generatePersonalReport } from "./personal.js";
import { generateVentasReport } from "./ventas.js";
import { generateBuscadorReport } from "./buscar.js";
import { generateChollosReport } from "./chollos.js";
import { generateArbitrajeReport } from "./arbitraje.js";
import { generateCraftingReport } from "./crafting.js";
import { importExternal } from "./importar.js";
import { getMySales, insertMySale, deleteMySale, searchItemsByName, MySale,
  listProfilesDb, upsertProfileDb, deleteProfileDb, getProfileDb, type ProfessionSel,
  listFavorites, getFavoriteIds, toggleFavorite, purgeExpiredSessions, profileIdExists,
  LEGACY_USER, type User } from "./db.js";
import { generateFavoritesReport } from "./favoritos.js";
import { profileFormMeta } from "./profiles.js";
import { currentUser, startLogin, handleCallback, logout } from "./auth.js";
import { loginHtml } from "./login.js";

const PORT = Number(process.env.PORT || 8080);
const today = () => new Date().toISOString().slice(0, 10);
const META_COPPER = 100 * 10000; // meta: 100 de oro

const CORS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "content-type",
  "access-control-allow-methods": "GET,POST,OPTIONS",
};

function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let d = "";
    req.on("data", (c) => {
      d += c;
      if (d.length > 1_000_000) req.destroy();
    });
    req.on("end", () => resolve(d));
    req.on("error", reject);
  });
}

// Usuario "efectivo" para operar sobre datos personales (favoritos/perfiles/ventas):
//  - con sesión iniciada  -> su id
//  - sin login configurado (modo abierto) -> LEGACY_USER (comporta como un solo usuario)
//  - login activo pero sin sesión -> null (hay que iniciar sesión)
function effectiveUserId(req: http.IncomingMessage): string | null {
  const u = currentUser(req);
  if (u) return u.id;
  if (!authEnabled()) return LEGACY_USER;
  return null;
}

// Veredicto de una venta: ¿buen precio? y ¿la IA acertó?
function withVerdict(s: MySale) {
  const ref = s.advised_median ?? s.advised_suggested ?? null;
  let priceTag: string, priceTone: string;
  if (ref == null) {
    priceTag = "sin referencia (no teníamos dato)";
    priceTone = "flat";
  } else {
    const ratio = s.unit_copper / ref;
    if (ratio >= 1.05) { priceTag = "✅ por encima de la mediana"; priceTone = "up"; }
    else if (ratio >= 0.9) { priceTag = "≈ en línea con el mercado"; priceTone = "flat"; }
    else { priceTag = "⚠️ por debajo de la mediana (lo regalaste)"; priceTone = "down"; }
  }
  const a = (s.advised_action || "").toUpperCase();
  const an = (s.advised_anomaly || "").toUpperCase();
  let iaTag: string, iaTone: string;
  if (an === "PICO") { iaTag = "🚨 La IA marcaba PICO (alto): buen momento para vender"; iaTone = "up"; }
  else if (an === "CHOLLO") { iaTag = "🚨 La IA marcaba CHOLLO (barato): quizá malvendiste"; iaTone = "down"; }
  else if (a === "VENDER") { iaTag = "✅ La IA decía VENDER: le hiciste caso"; iaTone = "up"; }
  else if (a === "ESPERAR") { iaTag = "⏳ La IA sugería ESPERAR; vendiste igual"; iaTone = "down"; }
  else if (a === "COMPRAR") { iaTag = "↘ La IA lo veía barato (COMPRAR): no era momento de vender"; iaTone = "down"; }
  else if (a === "ESTABLE") { iaTag = "La IA lo veía ESTABLE"; iaTone = "flat"; }
  else { iaTag = "sin recomendación de IA"; iaTone = "flat"; }
  return { ...s, priceTag, priceTone, iaTag, iaTone };
}

function salesPayload(userId: string) {
  const sales = getMySales(userId).map(withVerdict);
  const total = sales.reduce((a, s) => a + s.total_copper, 0);
  const withRef = sales.filter((s) => s.advised_median != null || s.advised_suggested != null);
  const good = withRef.filter((s) => s.priceTone === "up" || s.priceTone === "flat").length;
  const accuracy = withRef.length ? Math.round((good / withRef.length) * 100) : null;
  return {
    sales,
    summary: {
      total,
      meta: META_COPPER,
      pct: Math.min(100, Math.round((total / META_COPPER) * 100)),
      count: sales.length,
      withRef: withRef.length,
      good,
      accuracy,
    },
  };
}

function slugify(s: string): string {
  return (s || "")
    .toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "perfil";
}

// Valida y persiste un perfil enviado desde el formulario del panel.
function saveProfileFromBody(body: any, userId: string): { id: string } | { error: string } {
  const meta = profileFormMeta();
  const claseKeys = new Set(meta.clases.map((c) => c.key));
  const profKeys = new Set(meta.professions.map((p) => p.key));

  const nombre = String(body?.nombre || "").trim().slice(0, 60);
  const clase = String(body?.clase || "").trim();
  const nivel = Math.max(1, Math.min(60, Math.round(Number(body?.nivel) || 1)));
  const faccion = body?.faccion === "alliance" ? "alliance" : body?.faccion === "horde" ? "horde" : null;
  if (!nombre) return { error: "Falta el nombre del perfil." };
  if (!claseKeys.has(clase)) return { error: "Clase inválida." };

  const rawProfs = Array.isArray(body?.professions) ? body.professions : [];
  const professions: ProfessionSel[] = [];
  const usados = new Set<string>();
  for (const p of rawProfs) {
    const key = String(p?.key || "");
    if (!profKeys.has(key) || usados.has(key)) continue;
    usados.add(key);
    professions.push({ key, skill: Math.max(0, Math.min(300, Math.round(Number(p?.skill) || 0))) });
  }

  // id: si viene uno existente Y es del usuario, se edita; si no, se genera único.
  let id = String(body?.id || "").trim();
  if (id) {
    // edición: debe existir y pertenecer a este usuario
    if (!getProfileDb(id, userId)) id = "";
  }
  if (!id) {
    const base = slugify(nombre);
    id = base;
    let n = 2;
    while (profileIdExists(id)) id = `${base}-${n++}`; // id único global (slug libre)
  }

  upsertProfileDb(
    { id, nombre, clase, raza: body?.raza ? String(body.raza).slice(0, 30) : null, faccion, nivel, professions, is_default: false },
    userId
  );
  return { id };
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL): Promise<boolean> {
  if (!url.pathname.startsWith("/api/")) return false;
  const H = { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS };
  if (req.method === "OPTIONS") { res.writeHead(204, CORS); res.end(); return true; }

  const uid = effectiveUserId(req);

  // Las escrituras y los datos personales requieren un usuario. Si el login
  // está activo y no hay sesión -> 401 (hay que iniciar sesión con Google).
  if (req.method === "POST" && uid == null) {
    res.writeHead(401, H);
    res.end('{"error":"inicia sesión para guardar tus datos.","login":"/login"}');
    return true;
  }

  if (url.pathname === "/api/items") {
    res.writeHead(200, H);
    res.end(JSON.stringify(searchItemsByName(url.searchParams.get("q") || "", 15)));
    return true;
  }
  if (url.pathname === "/api/ventas" && req.method === "GET") {
    res.writeHead(200, H);
    res.end(uid == null ? '{"sales":[],"summary":null,"login":"/login"}' : JSON.stringify(salesPayload(uid)));
    return true;
  }
  if (url.pathname === "/api/ventas" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}");
    const arr = Array.isArray(body.sales) ? body.sales : [];
    for (const s of arr) {
      if (!s || !s.item_name || !(Number(s.quantity) > 0)) continue;
      insertMySale(uid!, {
        sold_at: typeof s.sold_at === "string" && s.sold_at ? s.sold_at.slice(0, 10) : today(),
        item_name: String(s.item_name).slice(0, 120),
        item_id: s.item_id != null ? Number(s.item_id) : null,
        quantity: Number(s.quantity),
        total_copper: Math.max(0, Math.round(Number(s.total_copper) || 0)),
      });
    }
    res.writeHead(200, H);
    res.end(JSON.stringify(salesPayload(uid!)));
    return true;
  }
  if (url.pathname === "/api/ventas/delete" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}");
    if (body.id != null) deleteMySale(uid!, Number(body.id));
    res.writeHead(200, H);
    res.end(JSON.stringify(salesPayload(uid!)));
    return true;
  }

  // ---- Perfiles de personaje ----
  if (url.pathname === "/api/profiles" && req.method === "GET") {
    res.writeHead(200, H);
    res.end(JSON.stringify({ profiles: listProfilesDb(uid), meta: profileFormMeta() }));
    return true;
  }
  if (url.pathname === "/api/profile" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}");
    const r = saveProfileFromBody(body, uid!);
    if ("error" in r) { res.writeHead(400, H); res.end(JSON.stringify(r)); return true; }
    res.writeHead(200, H);
    res.end(JSON.stringify({ profiles: listProfilesDb(uid), saved: r.id }));
    return true;
  }
  if (url.pathname === "/api/profile/delete" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}");
    if (body.id) deleteProfileDb(String(body.id), uid!);
    res.writeHead(200, H);
    res.end(JSON.stringify({ profiles: listProfilesDb(uid) }));
    return true;
  }

  // ---- Favoritos (watchlist) ----
  if (url.pathname === "/api/favorites" && req.method === "GET") {
    res.writeHead(200, H);
    const favs = uid == null ? [] : listFavorites(uid);
    const ids = uid == null ? [] : [...getFavoriteIds(uid)];
    res.end(JSON.stringify({ favorites: favs, ids }));
    return true;
  }
  if (url.pathname === "/api/favorite" && req.method === "POST") {
    const body = JSON.parse((await readBody(req)) || "{}");
    const id = Number(body.item_id);
    if (!Number.isFinite(id) || id <= 0) { res.writeHead(400, H); res.end('{"error":"item_id inválido"}'); return true; }
    const name = body.name != null ? String(body.name).slice(0, 120) : null;
    const nowFav = toggleFavorite(uid!, id, name);
    res.writeHead(200, H);
    res.end(JSON.stringify({ item_id: id, favorite: nowFav, ids: [...getFavoriteIds(uid!)] }));
    return true;
  }

  res.writeHead(404, H);
  res.end('{"error":"ruta api desconocida"}');
  return true;
}

function escapeAttr(s: string): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

async function serveFile(res: http.ServerResponse, path: string): Promise<void> {
  const buf = await readFile(path);
  res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(buf);
}

function sendHtml(res: http.ServerResponse, html: string, status = 200): void {
  res.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
  res.end(html);
}

// Cada vista se REGENERA al vuelo (toma el último dato de la base) y se sirve.
async function handleView(req: http.IncomingMessage, res: http.ServerResponse, kind: string, profile?: string): Promise<void> {
  const date = today();
  const uid = effectiveUserId(req);            // null => login activo y sin sesión
  const loggedIn = uid != null;

  // Sin sesión (login activo) solo se permite el Resumen (incluye el Top 30).
  // Cualquier otra vista pide iniciar sesión con Google.
  if (uid == null && kind !== "general") {
    sendHtml(res, loginHtml("need"));
    return;
  }

  let file: string;
  if (kind === "general") file = (await generateReport(date)).htmlPath;
  else if (kind === "chollos") file = (await generateChollosReport(date)).htmlPath;
  else if (kind === "arbitraje") file = (await generateArbitrajeReport(date)).htmlPath;
  else if (kind === "crafting") file = (await generateCraftingReport(date, uid)).htmlPath;
  else if (kind === "favoritos") file = (await generateFavoritesReport(date, uid)).htmlPath;
  else if (kind === "plan") file = (await generatePersonalReport(date, profile || "mago", uid)).htmlPath;
  else if (kind === "ventas") file = (await generateVentasReport(date, loggedIn)).htmlPath;
  else if (kind === "buscar") {
    try { await importExternal(); } catch (e) { log.warn(`Import externo falló: ${String(e)}`); }
    file = (await generateBuscadorReport(date, loggedIn)).htmlPath;
  } else {
    res.writeHead(404); res.end("vista desconocida"); return;
  }
  await serveFile(res, file);
}

export function startServer(): void {
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    try {
      if (await handleApi(req, res, url)) return;

      // --- Autenticación (login con Google) ---
      if (url.pathname === "/login") {
        if (currentUser(req)) { res.writeHead(302, { Location: "/" }); res.end(); return; }
        return void sendHtml(res, loginHtml(url.searchParams.get("e") || undefined));
      }
      if (url.pathname === "/auth/google/login") {
        return void startLogin(res, url.searchParams.get("returnTo") || "/");
      }
      if (url.pathname === "/auth/google/callback") {
        return void (await handleCallback(req, res, url));
      }
      if (url.pathname === "/logout") { return void logout(req, res); }

      if (url.pathname === "/" || url.pathname === "/panel") {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
        res.end(dashboardHtml(currentUser(req)));
        return;
      }
      if (url.pathname === "/view/general") return void (await handleView(req, res, "general"));
      if (url.pathname === "/view/chollos") return void (await handleView(req, res, "chollos"));
      if (url.pathname === "/view/arbitraje") return void (await handleView(req, res, "arbitraje"));
      if (url.pathname === "/view/crafting") return void (await handleView(req, res, "crafting"));
      if (url.pathname === "/view/favoritos") return void (await handleView(req, res, "favoritos"));
      if (url.pathname === "/view/ventas") return void (await handleView(req, res, "ventas"));
      if (url.pathname === "/view/buscar") return void (await handleView(req, res, "buscar"));
      if (url.pathname.startsWith("/view/plan/")) {
        const prof = url.pathname.split("/")[3] || "mago";
        return void (await handleView(req, res, "plan", prof));
      }
      if (url.pathname === "/salud") { res.writeHead(200); res.end("ok"); return; }
      // Archivos ya generados (por si acaso)
      if (url.pathname.startsWith("/r/")) {
        const name = url.pathname.slice(3).replace(/[^a-zA-Z0-9._-]/g, "");
        return void (await serveFile(res, join(config.reportsDir, name)));
      }
      res.writeHead(404); res.end("no encontrado");
    } catch (e) {
      log.error("Error en el servidor web:", e);
      res.writeHead(500, { "content-type": "text/plain; charset=utf-8" });
      res.end("Error generando la vista: " + String(e));
    }
  });
  purgeExpiredSessions();
  setInterval(purgeExpiredSessions, 6 * 3600_000).unref(); // limpia sesiones caducadas cada 6 h
  server.listen(PORT, () => log.info(`🌐 Panel web en http://localhost:${PORT}`));
}

function dashboardHtml(user: User | null): string {
  const authOn = authEnabled();
  const loggedIn = !!user;
  // "público" (oculta controles de dueño) cuando el login está activo y no hay sesión.
  const asPublic = authOn && !loggedIn;
  const avatar = user?.picture
    ? `<img class="avatar" src="${escapeAttr(user.picture)}" alt="" referrerpolicy="no-referrer">`
    : `<span class="avatar ph">👤</span>`;
  const acctName = escapeAttr(user?.name || user?.email || "Mi cuenta");
  const account = loggedIn
    ? `<div class="acct" title="${escapeAttr(user?.email || "")}">${avatar}<span class="aname">${acctName}</span>
         <a class="logout" href="/logout" title="Cerrar sesión">Salir</a></div>`
    : (authOn
        ? `<a class="btn gin" href="/login">🔑 Entrar con Google</a>`
        : "");
  return `<!doctype html><html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Panel — WoW: Forever</title>
<style>
  :root{--bg:#140f0a;--panel:#1e1812;--panel2:#241d15;--line:#3a2f20;--gold:#f4c430;--gold2:#ffe9a8;--text:#e8ddc8;--muted:#9a8f7a;--green:#8fd14f}
  *{box-sizing:border-box} html,body{height:100%}
  body{margin:0;background:radial-gradient(1200px 500px at 50% -10%,#2a2012 0,transparent 60%),var(--bg);color:var(--text);font-family:"Segoe UI",Roboto,Arial,sans-serif;display:flex;flex-direction:column}
  /* Foco visible y respeto a reduce-motion (accesibilidad) */
  a:focus-visible,button:focus-visible,select:focus-visible,input:focus-visible,.tab:focus-visible{outline:2px solid var(--gold);outline-offset:2px}
  @media(prefers-reduced-motion:reduce){*{transition:none!important;animation:none!important}}
  .top{display:flex;align-items:center;gap:12px;flex-wrap:wrap;padding:10px 14px;background:linear-gradient(180deg,#201810,#140f0a);border-bottom:2px solid var(--line)}
  .brand{font-weight:800;color:var(--gold);font-size:17px;text-shadow:0 1px 0 #000;white-space:nowrap}
  .tabs{display:flex;gap:6px;flex-wrap:wrap}
  .tab{cursor:pointer;border:1px solid var(--line);background:var(--panel);color:var(--text);padding:8px 14px;border-radius:9px;font-size:14px;font-weight:600;transition:border-color .15s,background .15s}
  .tab:hover{border-color:var(--gold)}
  .tab.active{background:linear-gradient(180deg,#3a2c12,#241a0c);border-color:var(--gold);color:var(--gold)}
  .spacer{flex:1}
  .prof{display:none;align-items:center;gap:6px;background:var(--panel);border:1px solid var(--line);border-radius:30px;padding:4px}
  .prof.show{display:flex}
  .prof .opt{cursor:pointer;padding:6px 12px;border-radius:24px;font-size:13px;font-weight:700;color:var(--muted);white-space:nowrap}
  .prof .opt.active{background:linear-gradient(180deg,#3a2c12,#241a0c);color:var(--gold)}
  .prof select{background:var(--panel2);color:var(--gold);border:1px solid var(--line);border-radius:20px;padding:6px 10px;font-size:13px;font-weight:700;max-width:230px}
  .miniBtn{cursor:pointer;border:1px solid var(--line);background:var(--panel2);color:var(--gold2);border-radius:50%;width:30px;height:30px;font-size:14px;line-height:1;padding:0}
  .miniBtn:hover{border-color:var(--gold)}
  /* Modal de perfil */
  .overlay{position:fixed;inset:0;background:rgba(0,0,0,.6);display:none;align-items:flex-start;justify-content:center;z-index:50;overflow:auto;padding:30px 14px}
  .overlay.show{display:flex}
  .modal{background:var(--panel);border:1px solid var(--gold);border-radius:14px;max-width:620px;width:100%;padding:20px 22px;box-shadow:0 10px 40px rgba(0,0,0,.5)}
  .modal h3{margin:0 0 14px;color:var(--gold)}
  .modal label{display:block;font-size:13px;color:var(--muted);margin:10px 0 4px;font-weight:600}
  .modal input[type=text],.modal input[type=number],.modal select{width:100%;background:var(--panel2);color:var(--text);border:1px solid var(--line);border-radius:8px;padding:8px 10px;font-size:14px}
  .row2{display:flex;gap:12px}.row2>div{flex:1}
  .profGrid{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;margin-top:6px}
  .profRow{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:8px;padding:6px 8px;background:var(--panel2)}
  .profRow.on{border-color:var(--gold)}
  .profRow label{margin:0;flex:1;color:var(--text);font-size:13px;cursor:pointer}
  .profRow input[type=number]{width:62px;padding:4px 6px}
  .profRow input[type=number]:disabled{opacity:.3}
  .modal .acts{display:flex;gap:10px;justify-content:flex-end;margin-top:18px}
  .modal .ghost{background:transparent;border:1px solid var(--line);color:var(--muted)}
  .modal small{color:var(--muted)}
  .btn{cursor:pointer;border:1px solid var(--gold);background:linear-gradient(180deg,#3a2c12,#241a0c);color:var(--gold);padding:8px 14px;border-radius:9px;font-weight:700;font-size:14px;white-space:nowrap}
  .btn:hover{box-shadow:0 0 14px rgba(244,196,48,.25)}
  .btn.spin{opacity:.6;pointer-events:none}
  .frameWrap{flex:1;position:relative;background:var(--bg)}
  iframe{width:100%;height:100%;border:0;display:none}
  iframe.active{display:block}
  body.public .ownerOnly{display:none !important}
  .pubtag{display:none;background:rgba(108,192,255,.14);color:var(--green);border:1px solid var(--line);border-radius:20px;padding:4px 10px;font-size:12px;font-weight:700;white-space:nowrap}
  body.public .pubtag{display:inline-block}
  .acct{display:flex;align-items:center;gap:8px;background:var(--panel);border:1px solid var(--line);border-radius:30px;padding:3px 6px 3px 3px}
  .avatar{width:28px;height:28px;border-radius:50%;object-fit:cover;background:var(--panel2);display:flex;align-items:center;justify-content:center;font-size:15px}
  .acct .aname{font-size:13px;font-weight:700;color:var(--gold2);max-width:160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .acct .logout{font-size:12px;color:var(--muted);text-decoration:none;border:1px solid var(--line);border-radius:16px;padding:4px 9px}
  .acct .logout:hover{color:var(--gold);border-color:var(--gold)}
  .gin{text-decoration:none}
  .hint{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;color:var(--muted);font-size:14px}
  .stamp{color:var(--muted);font-size:12px;white-space:nowrap}
  @media(max-width:720px){
    .brand{font-size:15px}.tab{padding:7px 10px;font-size:13px}
    .top{gap:8px;padding:8px 10px}
    .acct .aname{max-width:90px}
  }
  @media(max-width:460px){ .acct .aname{display:none} }  /* en móvil mínimo deja solo el avatar */
</style></head><body class="${asPublic ? "public" : ""}">
  <div class="top">
    <div class="brand">⚔️ Panel WoW: Forever</div>
    <div class="tabs">
      <div class="tab active" data-v="general" onclick="go('general')">⚔️ Resumen</div>
      <div class="tab ownerOnly" data-v="chollos" onclick="go('chollos')">💎 Chollos</div>
      <div class="tab ownerOnly" data-v="arbitraje" onclick="go('arbitraje')">💱 Arbitraje</div>
      <div class="tab ownerOnly" data-v="crafting" onclick="go('crafting')">🛠️ Crafteo</div>
      <div class="tab ownerOnly" data-v="plan" onclick="go('plan')">📜 Plan</div>
      <div class="tab ownerOnly" data-v="ventas" onclick="go('ventas')">💹 Ventas</div>
      <div class="tab ownerOnly" data-v="misventas" onclick="go('misventas')">🧾 Mis ventas</div>
      <div class="tab ownerOnly" data-v="favoritos" onclick="go('favoritos')">⭐ Favoritos</div>
      <div class="tab ownerOnly" data-v="buscar" onclick="go('buscar')">🔎 Buscador</div>
    </div>
    <div class="prof" id="prof">
      <select id="profSel" onchange="onProfSel()"></select>
      <button class="miniBtn ownerOnly" title="Nuevo perfil" aria-label="Nuevo perfil" onclick="openForm()">➕</button>
      <button class="miniBtn ownerOnly" title="Editar perfil actual" aria-label="Editar perfil actual" onclick="editCurrent()">✏️</button>
      <button class="miniBtn ownerOnly" title="Borrar perfil actual" aria-label="Borrar perfil actual" onclick="delCurrent()">🗑️</button>
    </div>
    <div class="spacer"></div>
    ${account}
    <span class="pubtag" title="Inicia sesión con Google para ver Chollos, Plan, Buscador, Favoritos y tus ventas">👁️ Solo Resumen — entra para ver todo</span>
    <span class="stamp" id="stamp"></span>
    <button class="btn ownerOnly" id="upBtn" onclick="subirCaptura()">📷 Subir captura</button>
    <button class="btn" id="refBtn" onclick="refrescar()">🔄 Actualizar</button>
    <input type="file" id="panelFile" accept="image/*" hidden>
  </div>
  <div class="frameWrap">
    <iframe id="fGeneral" class="active"></iframe>
    <iframe id="fChollos"></iframe>
    <iframe id="fArbitraje"></iframe>
    <iframe id="fCrafting"></iframe>
    <iframe id="fPlan"></iframe>
    <iframe id="fVentas"></iframe>
    <iframe id="fMisventas"></iframe>
    <iframe id="fFavoritos"></iframe>
    <iframe id="fBuscar"></iframe>
    <div class="hint" id="hint">Cargando…</div>
  </div>
  <div class="overlay" id="overlay">
    <div class="modal">
      <h3 id="formTitle">Nuevo perfil</h3>
      <input type="hidden" id="fId">
      <label>Nombre del personaje</label>
      <input type="text" id="fNombre" maxlength="60" placeholder="Ej: Mi Pícaro Elfo">
      <div class="row2">
        <div>
          <label>Clase</label>
          <select id="fClase"></select>
        </div>
        <div>
          <label>Nivel de clase (1–60)</label>
          <input type="number" id="fNivel" min="1" max="60" value="1">
        </div>
        <div>
          <label>Facción</label>
          <select id="fFaccion"><option value="horde">Horda</option><option value="alliance">Alianza</option></select>
        </div>
      </div>
      <label>Profesiones y su nivel de skill <small>(marca las que tengas y pon su skill 0–300)</small></label>
      <div class="profGrid" id="fProfs"></div>
      <div class="acts">
        <button class="btn ghost" onclick="closeForm()">Cancelar</button>
        <button class="btn" id="fSave" onclick="saveForm()">Guardar</button>
      </div>
    </div>
  </div>
<script>
  var cur = "general";
  var PUBLIC = ${asPublic ? "true" : "false"};
  var prof = "";
  try { prof = localStorage.getItem("wowforever_perfil") || ""; } catch(e){}
  var PROFILES = [];
  var PMETA = { clases: [], professions: [] };
  var loaded = {};
  var srcs = {
    general: "/view/general",
    chollos: "/view/chollos",
    arbitraje: "/view/arbitraje",
    crafting: "/view/crafting",
    plan: function(){ return "/view/plan/" + prof; },
    ventas: "/view/ventas",
    misventas: "/view/ventas#mis",
    favoritos: "/view/favoritos",
    buscar: "/view/buscar"
  };
  function frameOf(v){ return document.getElementById("f"+v.charAt(0).toUpperCase()+v.slice(1)); }
  function srcOf(v){ return (typeof srcs[v]==="function") ? srcs[v]() : srcs[v]; }
  function ensureLoaded(v, force){
    var f = frameOf(v);
    if(force || !loaded[v] || v==="plan" || v==="chollos" || v==="arbitraje" || v==="crafting" || v==="favoritos"){ document.getElementById("hint").style.display="flex"; f.src = srcOf(v); loaded[v]=true; f.onload=function(){ document.getElementById("hint").style.display="none"; stamp(); }; }
  }
  function go(v){
    cur = v;
    var tabs = document.querySelectorAll(".tab");
    for(var i=0;i<tabs.length;i++) tabs[i].classList.toggle("active", tabs[i].getAttribute("data-v")===v);
    var fr = document.querySelectorAll("iframe");
    for(var j=0;j<fr.length;j++) fr[j].classList.remove("active");
    frameOf(v).classList.add("active");
    document.getElementById("prof").classList.toggle("show", v==="plan");
    ensureLoaded(v, false);
  }
  // ---- Perfiles ----
  function loadProfiles(cb){
    fetch("/api/profiles").then(function(r){return r.json();}).then(function(d){
      PROFILES = d.profiles || [];
      PMETA = d.meta || PMETA;
      if(!PROFILES.length){ prof=""; }
      else if(!prof || !PROFILES.some(function(p){return p.id===prof;})){ prof = PROFILES[0].id; }
      renderProfSel();
      if(cb) cb();
    }).catch(function(e){ console.warn("No se pudieron cargar perfiles", e); if(cb) cb(); });
  }
  function renderProfSel(){
    var sel = document.getElementById("profSel");
    sel.innerHTML = "";
    for(var i=0;i<PROFILES.length;i++){
      var p = PROFILES[i];
      var cm = claseMeta(p.clase);
      var o = document.createElement("option");
      o.value = p.id;
      o.textContent = (cm?cm.emoji+" ":"") + p.nombre + " · nv " + p.nivel;
      if(p.id===prof) o.selected = true;
      sel.appendChild(o);
    }
    if(!PROFILES.length){
      var o2 = document.createElement("option");
      o2.textContent = "— sin perfiles —"; o2.value=""; sel.appendChild(o2);
    }
  }
  function claseMeta(key){ for(var i=0;i<PMETA.clases.length;i++) if(PMETA.clases[i].key===key) return PMETA.clases[i]; return null; }
  function curProfile(){ for(var i=0;i<PROFILES.length;i++) if(PROFILES[i].id===prof) return PROFILES[i]; return null; }
  function onProfSel(){
    prof = document.getElementById("profSel").value;
    try{ localStorage.setItem("wowforever_perfil", prof); }catch(e){}
    ensureLoaded("plan", true);
  }

  // ---- Formulario ----
  function buildProfGrid(selected){
    var g = document.getElementById("fProfs"); g.innerHTML="";
    var bySel = {}; (selected||[]).forEach(function(s){ bySel[s.key]=s.skill; });
    PMETA.professions.forEach(function(p){
      var on = bySel.hasOwnProperty(p.key);
      var row = document.createElement("div"); row.className = "profRow"+(on?" on":"");
      var cb = document.createElement("input"); cb.type="checkbox"; cb.checked=on; cb.id="pc_"+p.key;
      var lab = document.createElement("label"); lab.htmlFor="pc_"+p.key; lab.textContent=p.emoji+" "+p.nombre+(p.tipo==="secundaria"?" ·2ª":"");
      var sk = document.createElement("input"); sk.type="number"; sk.min=0; sk.max=p.maxSkill; sk.id="ps_"+p.key;
      sk.value = on?bySel[p.key]:0; sk.disabled=!on;
      cb.onchange = function(){ sk.disabled=!cb.checked; row.classList.toggle("on",cb.checked); };
      row.appendChild(cb); row.appendChild(lab); row.appendChild(sk);
      g.appendChild(row);
    });
  }
  function openForm(){
    document.getElementById("formTitle").textContent = "Nuevo perfil";
    document.getElementById("fId").value = "";
    document.getElementById("fNombre").value = "";
    document.getElementById("fNivel").value = 1;
    document.getElementById("fFaccion").value = "horde";
    var cs = document.getElementById("fClase"); cs.innerHTML="";
    PMETA.clases.forEach(function(c){ var o=document.createElement("option"); o.value=c.key; o.textContent=c.emoji+" "+c.nombre; cs.appendChild(o); });
    buildProfGrid([]);
    document.getElementById("overlay").classList.add("show");
  }
  function editCurrent(){
    var p = curProfile(); if(!p){ openForm(); return; }
    document.getElementById("formTitle").textContent = "Editar perfil";
    document.getElementById("fId").value = p.id;
    document.getElementById("fNombre").value = p.nombre;
    document.getElementById("fNivel").value = p.nivel;
    document.getElementById("fFaccion").value = p.faccion || "horde";
    var cs = document.getElementById("fClase"); cs.innerHTML="";
    PMETA.clases.forEach(function(c){ var o=document.createElement("option"); o.value=c.key; o.textContent=c.emoji+" "+c.nombre; if(c.key===p.clase)o.selected=true; cs.appendChild(o); });
    buildProfGrid(p.professions||[]);
    document.getElementById("overlay").classList.add("show");
  }
  function closeForm(){ document.getElementById("overlay").classList.remove("show"); }
  function saveForm(){
    var profs = [];
    PMETA.professions.forEach(function(p){
      if(document.getElementById("pc_"+p.key).checked){
        profs.push({ key:p.key, skill: Number(document.getElementById("ps_"+p.key).value)||0 });
      }
    });
    var body = {
      id: document.getElementById("fId").value || undefined,
      nombre: document.getElementById("fNombre").value.trim(),
      clase: document.getElementById("fClase").value,
      nivel: Number(document.getElementById("fNivel").value)||1,
      faccion: document.getElementById("fFaccion").value,
      professions: profs
    };
    if(!body.nombre){ alert("Pon un nombre al perfil."); return; }
    var btn = document.getElementById("fSave"); btn.classList.add("spin");
    fetch("/api/profile",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})
      .then(function(r){return r.json();}).then(function(d){
        btn.classList.remove("spin");
        if(d.error){ alert(d.error); return; }
        if(d.saved) prof = d.saved;
        try{ localStorage.setItem("wowforever_perfil", prof); }catch(e){}
        closeForm();
        loadProfiles(function(){ go("plan"); ensureLoaded("plan", true); });
      }).catch(function(e){ btn.classList.remove("spin"); alert("Error guardando: "+e); });
  }
  function delCurrent(){
    var p = curProfile(); if(!p){ return; }
    if(!confirm("¿Borrar el perfil \\""+p.nombre+"\\"? Esto no se puede deshacer.")) return;
    fetch("/api/profile/delete",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({id:p.id})})
      .then(function(r){return r.json();}).then(function(){
        prof=""; loadProfiles(function(){ ensureLoaded("plan", true); });
      });
  }
  function refrescar(){
    var b = document.getElementById("refBtn");
    b.classList.add("spin"); b.textContent="⏳ Actualizando…";
    ensureLoaded(cur, true);
    var f = frameOf(cur);
    f.onload = function(){
      document.getElementById("hint").style.display="none";
      b.classList.remove("spin"); b.textContent="🔄 Actualizar"; stamp();
    };
  }
  function stamp(){
    var d = new Date();
    document.getElementById("stamp").textContent = "Actualizado " + d.toLocaleTimeString("es-MX");
  }
  function preload(v){ var f=frameOf(v); if(!loaded[v]){ f.src=srcOf(v); loaded[v]=true; } }
  function subirCaptura(){ document.getElementById("panelFile").click(); }
  document.getElementById("panelFile").onchange = function(){
    var f = this.files[0]; this.value=""; if(!f) return;
    go("misventas");
    var fr = frameOf("misventas"); var tries=0;
    function send(){
      try{ if(fr.contentWindow && fr.contentWindow.receiveImage){ fr.contentWindow.receiveImage(f); return; } }catch(e){}
      if(tries++ < 50) setTimeout(send, 100);
    }
    send();
  };
  loadProfiles();
  ensureLoaded("general", false);
  preload("misventas"); // listo para recibir la captura desde el botón del panel
</script>
</body></html>`;
}
