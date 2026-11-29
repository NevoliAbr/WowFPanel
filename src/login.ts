// Página de inicio de sesión (login con Google).
import { authEnabled } from "./config.js";

const MSGS: Record<string, string> = {
  config: "El login con Google aún no está configurado. Añade GOOGLE_CLIENT_ID y GOOGLE_CLIENT_SECRET en el .env.",
  denied: "Cancelaste el inicio de sesión.",
  state: "La sesión de login caducó o no es válida. Inténtalo de nuevo.",
  token: "Google rechazó el intercambio de credenciales. Revisa el Client ID/Secret y la URI de redirección.",
  userinfo: "No se pudieron leer tus datos de Google. Inténtalo de nuevo.",
  exception: "Hubo un error al iniciar sesión. Inténtalo de nuevo.",
  bye: "Sesión cerrada. ¡Hasta la próxima!",
  need: "Inicia sesión para ver tus datos personales (favoritos, perfiles y ventas).",
};

export function loginHtml(errorCode?: string): string {
  const configured = authEnabled();
  const msg = errorCode ? MSGS[errorCode] ?? "" : "";
  const tone = errorCode === "bye" ? "ok" : errorCode ? "warn" : "";

  const googleBtn = configured
    ? `<a class="gbtn" href="/auth/google/login" target="_top">
         <span class="gicon" aria-hidden="true">
           <svg width="20" height="20" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>
         </span>
         Iniciar sesión con Google
       </a>`
    : `<div class="pending">⚙️ Login con Google pendiente de configurar.<br>
         <small>Añade <code>GOOGLE_CLIENT_ID</code> y <code>GOOGLE_CLIENT_SECRET</code> en el <code>.env</code> y reinicia.</small></div>`;

  return `<!doctype html>
<html lang="es"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Entrar — Panel WoW: Forever</title>
<style>
  :root{--bg:#140f0a;--panel:#1e1812;--line:#3a2f20;--gold:#f4c430;--gold2:#ffe9a8;--text:#e8ddc8;--muted:#9a8f7a;--green:#8fd14f;--red:#e06c54}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
    background:radial-gradient(1000px 500px at 50% -10%,#2a2012 0%,transparent 60%),var(--bg);
    color:var(--text);font-family:"Segoe UI",Roboto,Arial,sans-serif;padding:20px}
  .card{background:var(--panel);border:1px solid var(--line);border-radius:16px;max-width:420px;width:100%;
    padding:34px 30px;text-align:center;box-shadow:0 14px 50px rgba(0,0,0,.5)}
  .logo{font-size:40px;margin-bottom:6px}
  h1{margin:0 0 6px;color:var(--gold);font-size:22px;text-shadow:0 2px 0 #000,0 0 18px rgba(244,196,48,.25)}
  p.sub{color:var(--muted);font-size:14px;margin:0 0 24px}
  .gbtn{display:flex;align-items:center;justify-content:center;gap:12px;width:100%;
    background:#fff;color:#3c4043;text-decoration:none;border-radius:10px;padding:13px 16px;
    font-size:15px;font-weight:700;border:1px solid #dadce0;transition:box-shadow .15s}
  .gbtn:hover{box-shadow:0 2px 12px rgba(0,0,0,.4)}
  .gicon{display:flex}
  .pending{background:#241d15;border:1px solid var(--line);border-radius:10px;padding:16px;color:var(--gold2);font-size:14px}
  .pending code{color:var(--green)}
  .msg{border-radius:9px;padding:11px 14px;font-size:13.5px;margin-bottom:18px}
  .msg.warn{background:rgba(224,108,84,.14);border:1px solid rgba(224,108,84,.4);color:#f0b4a6}
  .msg.ok{background:rgba(143,209,79,.14);border:1px solid rgba(143,209,79,.4);color:#c7e8a0}
  .foot{margin-top:22px;color:var(--muted);font-size:12px}
  .foot a{color:var(--gold2)}
  a:focus-visible{outline:2px solid var(--gold);outline-offset:3px;border-radius:6px}
  @media(prefers-reduced-motion:reduce){*{transition:none!important}}
  @media(max-width:460px){.card{padding:26px 20px}}
</style></head>
<body>
  <div class="card">
    <div class="logo">⚔️</div>
    <h1>Panel WoW: Forever</h1>
    <p class="sub">Monitor de la Casa de Subastas</p>
    ${msg ? `<div class="msg ${tone}">${msg}</div>` : ""}
    ${googleBtn}
    <div class="foot">Entra con tu cuenta de Google para tener tus propios favoritos, perfiles y ventas.<br>
      <a href="/" target="_top">← Ver precios sin iniciar sesión</a></div>
  </div>
</body></html>`;
}
