import {
  config,
  apiBase,
  oauthTokenUrl,
  staticNamespace,
  dynamicNamespace,
  classicNamespace,
} from "./config.js";
import { log } from "./logger.js";

// ---------------------------------------------------------------------------
// Rate limiter sencillo: espaciado minimo entre peticiones para quedar
// comodamente por debajo de 100 req/s. 25 ms => ~40 req/s.
// ---------------------------------------------------------------------------
const MIN_SPACING_MS = 25;
let lastRequestAt = 0;
let chain: Promise<void> = Promise.resolve();

function throttle(): Promise<void> {
  chain = chain.then(async () => {
    const now = Date.now();
    const wait = Math.max(0, lastRequestAt + MIN_SPACING_MS - now);
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
  });
  return chain;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ---------------------------------------------------------------------------
// Token OAuth (client_credentials) cacheado hasta expirar.
// ---------------------------------------------------------------------------
interface CachedToken {
  token: string;
  expiresAt: number; // epoch ms
}
let cachedToken: CachedToken | null = null;

async function getToken(): Promise<string> {
  const now = Date.now();
  // margen de 60s antes de la expiracion real
  if (cachedToken && cachedToken.expiresAt - 60_000 > now) {
    return cachedToken.token;
  }

  const basic = Buffer.from(
    `${config.clientId}:${config.clientSecret}`
  ).toString("base64");

  const res = await fetchWithRetry(oauthTokenUrl(), {
    method: "POST",
    headers: {
      Authorization: `Basic ${basic}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: "grant_type=client_credentials",
  });

  const data = (await res.json()) as {
    access_token: string;
    expires_in: number;
  };
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  log.info(
    `Token OAuth obtenido (expira en ${Math.round(data.expires_in / 60)} min).`
  );
  return cachedToken.token;
}

// ---------------------------------------------------------------------------
// fetch con reintentos y backoff exponencial en 429 / 5xx y errores de red.
// ---------------------------------------------------------------------------
const MAX_RETRIES = 6;

async function fetchWithRetry(
  url: string,
  init: RequestInit
): Promise<Response> {
  let attempt = 0;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    await throttle();
    try {
      const res = await fetch(url, init);
      if (res.status === 429 || (res.status >= 500 && res.status <= 599)) {
        if (attempt >= MAX_RETRIES) return res;
        const retryAfter = res.headers.get("retry-after");
        const backoff = retryAfter
          ? Number(retryAfter) * 1000
          : Math.min(30_000, 500 * 2 ** attempt);
        log.warn(
          `HTTP ${res.status} en ${url}. Reintento ${attempt + 1}/${MAX_RETRIES} en ${backoff} ms.`
        );
        await sleep(backoff + Math.random() * 250);
        attempt++;
        continue;
      }
      return res;
    } catch (err) {
      if (attempt >= MAX_RETRIES) throw err;
      const backoff = Math.min(30_000, 500 * 2 ** attempt);
      log.warn(
        `Error de red en ${url} (${String(err)}). Reintento ${attempt + 1}/${MAX_RETRIES} en ${backoff} ms.`
      );
      await sleep(backoff + Math.random() * 250);
      attempt++;
    }
  }
}

// ---------------------------------------------------------------------------
// GET autenticado contra la API con namespace y locale.
// ---------------------------------------------------------------------------
async function apiGet<T>(
  path: string,
  namespace: string,
  params: Record<string, string> = {}
): Promise<T> {
  const token = await getToken();
  const url = new URL(path.startsWith("http") ? path : apiBase() + path);
  url.searchParams.set("namespace", namespace);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const res = await fetchWithRetry(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(
      `GET ${url.pathname} -> HTTP ${res.status}. ${body.slice(0, 300)}`
    );
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Endpoints concretos de WoW: Forever
// ---------------------------------------------------------------------------

type Localized = string | { [locale: string]: string } | null | undefined;

export interface RulesetIndexResponse {
  rulesets: { id: number; key?: { href: string } }[];
}
export interface RulesetDetail {
  id: number;
  name: Localized;
}
export interface AuctionHouseRef {
  id: number;
  name: Localized;
  key?: { href: string };
}
export interface RawAuction {
  id: number;
  item: { id: number; bonus_lists?: number[]; modifiers?: unknown[] };
  buyout?: number;
  bid?: number;
  unit_price?: number;
  quantity: number;
  time_left?: string;
}
export interface AuctionHouseData {
  id: number;
  name: Localized;
  auctions?: RawAuction[];
  commodities?: RawAuction[];
}

// Indice de rulesets (solo ids).
export async function getRulesetIndex(): Promise<RulesetIndexResponse> {
  return apiGet<RulesetIndexResponse>("/data/wow/ruleset/index", dynamicNamespace());
}

// Detalle de un ruleset (incluye el nombre localizado).
export async function getRulesetDetail(id: number): Promise<RulesetDetail> {
  return apiGet<RulesetDetail>(`/data/wow/ruleset/${id}`, dynamicNamespace());
}

// Lista de casas de subasta de un ruleset.
export async function getAuctionHouses(rulesetId: number): Promise<AuctionHouseRef[]> {
  const res = await apiGet<{ auctions?: AuctionHouseRef[] }>(
    `/data/wow/ruleset/${rulesetId}/auctions/`,
    dynamicNamespace()
  );
  return res.auctions ?? [];
}

// Subastas (gear/objetos no apilables) de una casa concreta.
export async function getAuctionHouse(
  rulesetId: number,
  houseId: number
): Promise<AuctionHouseData> {
  return apiGet<AuctionHouseData>(
    `/data/wow/ruleset/${rulesetId}/auctions/${houseId}`,
    dynamicNamespace()
  );
}

// Commodities (materiales apilables: menas, tela, pescado, gemas, elementales,
// explosivos...). Viven en un sublistado aparte y usan unit_price (por unidad).
// OJO: en Forever el endpoint /commodities devuelve los listados bajo la clave
// "auctions" (NO "commodities"). Leemos "auctions" y dejamos "commodities" como
// respaldo por si otro servidor/version usa esa clave.
export async function getAuctionHouseCommodities(
  rulesetId: number,
  houseId: number
): Promise<RawAuction[]> {
  const res = await apiGet<{ auctions?: RawAuction[]; commodities?: RawAuction[] }>(
    `/data/wow/ruleset/${rulesetId}/auctions/${houseId}/commodities`,
    dynamicNamespace()
  );
  if (Array.isArray(res.auctions)) return res.auctions;
  if (Array.isArray(res.commodities)) return res.commodities;
  return [];
}

export async function getItem(itemId: number): Promise<any> {
  try {
    return await apiGet<any>(`/data/wow/item/${itemId}`, staticNamespace(), {
      locale: config.locale,
    });
  } catch (err) {
    // Forever no publica la ficha de mucho equipo/BoE: responde 404 aunque el
    // ítem se venda en la casa. Respaldo: la API oficial de Classic (mismo host
    // y token) sí lo tiene, con nombre localizado. Si también da 404, el ítem es
    // realmente desconocido y dejamos que el llamador guarde el placeholder.
    if (String(err).includes("404")) {
      return await apiGet<any>(`/data/wow/item/${itemId}`, classicNamespace(), {
        locale: config.locale,
      });
    }
    throw err;
  }
}

// Exponer para herramientas de diagnostico
export { apiGet, getToken };
