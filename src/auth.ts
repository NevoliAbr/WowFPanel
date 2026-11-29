// Login con Google (OAuth 2.0) + sesiones. Sin dependencias externas:
// usa fetch nativo (Node 18+) y el módulo crypto.
import http from "node:http";
import crypto from "node:crypto";
import { config, authEnabled, googleRedirectUri } from "./config.js";
import {
  upsertUser, createSession, getUserBySession, destroySession,
  claimLegacyData, type User,
} from "./db.js";
import { log } from "./logger.js";

const SESSION_COOKIE = "wowsid";
const STATE_COOKIE = "wowoauth";
const SESSION_DAYS = 30;

// Secreto para firmar cookies. Si no se define, se genera al arrancar (las
// sesiones y estados dejan de ser válidos tras un reinicio, pero funciona).
const SECRET =
  config.sessionSecret && config.sessionSecret.length >= 16
    ? config.sessionSecret
    : crypto.randomBytes(32).toString("hex");
if (!config.sessionSecret) {
  log.warn("SESSION_SECRET vacío: se generó uno temporal (las sesiones se cerrarán al reiniciar). Defínelo en producción.");
}

const isHttps = config.baseUrl.startsWith("https://");

// ---------------------------------------------------------------------------
// Cookies
// ---------------------------------------------------------------------------
function parseCookies(req: http.IncomingMessage): Record<string, string> {
  const out: Record<string, string> = {};
  const raw = req.headers.cookie;
  if (!raw) return out;
  for (const part of raw.split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function setCookie(
  res: http.ServerResponse,
  name: string,
  value: string,
  maxAgeSec: number
): void {
  const attrs = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) attrs.push("Secure");
  appendHeader(res, "Set-Cookie", attrs.join("; "));
}

function clearCookie(res: http.ServerResponse, name: string): void {
  const attrs = [`${name}=`, "Path=/", "HttpOnly", "SameSite=Lax", "Max-Age=0"];
  if (isHttps) attrs.push("Secure");
  appendHeader(res, "Set-Cookie", attrs.join("; "));
}

function appendHeader(res: http.ServerResponse, name: string, value: string): void {
  const prev = res.getHeader(name);
  if (prev === undefined) res.setHeader(name, value);
  else if (Array.isArray(prev)) res.setHeader(name, [...prev, value]);
  else res.setHeader(name, [String(prev), value]);
}

// Firma HMAC para el estado anti-CSRF (valor.firma).
function sign(value: string): string {
  const mac = crypto.createHmac("sha256", SECRET).update(value).digest("hex").slice(0, 32);
  return `${value}.${mac}`;
}
function verifySigned(signed: string): string | null {
  const i = signed.lastIndexOf(".");
  if (i < 0) return null;
  const value = signed.slice(0, i);
  const mac = signed.slice(i + 1);
  const expect = crypto.createHmac("sha256", SECRET).update(value).digest("hex").slice(0, 32);
  // Comparación en tiempo constante.
  if (mac.length !== expect.length) return null;
  return crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expect)) ? value : null;
}

// ---------------------------------------------------------------------------
// Usuario actual (a partir de la cookie de sesión)
// ---------------------------------------------------------------------------
export function currentUser(req: http.IncomingMessage): User | null {
  const sid = parseCookies(req)[SESSION_COOKIE];
  if (!sid) return null;
  return getUserBySession(sid) ?? null;
}

// ---------------------------------------------------------------------------
// Flujo OAuth
// ---------------------------------------------------------------------------
// 1) /auth/google/login -> redirige a Google con un "state" firmado.
export function startLogin(res: http.ServerResponse, returnTo: string): void {
  if (!authEnabled()) {
    res.writeHead(302, { Location: "/login?e=config" });
    res.end();
    return;
  }
  const nonce = crypto.randomBytes(16).toString("hex");
  const safeReturn = returnTo && returnTo.startsWith("/") ? returnTo : "/";
  const statePayload = `${nonce}|${Buffer.from(safeReturn).toString("base64url")}`;
  setCookie(res, STATE_COOKIE, sign(statePayload), 600); // 10 min

  const params = new URLSearchParams({
    client_id: config.googleClientId,
    redirect_uri: googleRedirectUri(),
    response_type: "code",
    scope: "openid email profile",
    state: nonce,
    access_type: "online",
    prompt: "select_account",
  });
  res.writeHead(302, { Location: `https://accounts.google.com/o/oauth2/v2/auth?${params}` });
  res.end();
}

// 2) /auth/google/callback -> valida state, canjea el código, crea sesión.
export async function handleCallback(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  url: URL
): Promise<void> {
  const err = url.searchParams.get("error");
  if (err) { redirectLogin(res, "denied"); return; }

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const signedState = parseCookies(req)[STATE_COOKIE];
  clearCookie(res, STATE_COOKIE);

  const verified = signedState ? verifySigned(signedState) : null;
  if (!code || !state || !verified) { redirectLogin(res, "state"); return; }
  const [nonce, returnB64] = verified.split("|");
  if (nonce !== state) { redirectLogin(res, "state"); return; }
  let returnTo = "/";
  try { returnTo = Buffer.from(returnB64 || "", "base64url").toString("utf8") || "/"; } catch { /* keep */ }
  if (!returnTo.startsWith("/")) returnTo = "/";

  try {
    // Canje del código por tokens.
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: config.googleClientId,
        client_secret: config.googleClientSecret,
        redirect_uri: googleRedirectUri(),
        grant_type: "authorization_code",
      }),
    });
    if (!tokenRes.ok) {
      log.error(`Google token ${tokenRes.status}: ${await tokenRes.text()}`);
      redirectLogin(res, "token");
      return;
    }
    const tok = (await tokenRes.json()) as { access_token?: string };
    if (!tok.access_token) { redirectLogin(res, "token"); return; }

    // Datos del usuario.
    const uiRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${tok.access_token}` },
    });
    if (!uiRes.ok) { redirectLogin(res, "userinfo"); return; }
    const info = (await uiRes.json()) as {
      sub: string; email?: string; name?: string; picture?: string; email_verified?: boolean;
    };
    if (!info.sub) { redirectLogin(res, "userinfo"); return; }

    const user = upsertUser({
      id: info.sub,
      email: info.email ?? null,
      name: info.name ?? null,
      picture: info.picture ?? null,
    });

    // El dueño hereda los datos previos (modo de un solo usuario) una vez.
    if (config.ownerEmail && (user.email || "").toLowerCase() === config.ownerEmail) {
      claimLegacyData(user.id);
    }

    // Sesión + cookie.
    const sid = crypto.randomBytes(32).toString("hex");
    const expires = new Date(Date.now() + SESSION_DAYS * 86400_000).toISOString();
    createSession(sid, user.id, expires);
    setCookie(res, SESSION_COOKIE, sid, SESSION_DAYS * 86400);

    res.writeHead(302, { Location: returnTo });
    res.end();
  } catch (e) {
    log.error("Error en callback de Google:", e);
    redirectLogin(res, "exception");
  }
}

// 3) /logout
export function logout(req: http.IncomingMessage, res: http.ServerResponse): void {
  const sid = parseCookies(req)[SESSION_COOKIE];
  if (sid) destroySession(sid);
  clearCookie(res, SESSION_COOKIE);
  res.writeHead(302, { Location: "/login?e=bye" });
  res.end();
}

function redirectLogin(res: http.ServerResponse, e: string): void {
  res.writeHead(302, { Location: `/login?e=${encodeURIComponent(e)}` });
  res.end();
}
