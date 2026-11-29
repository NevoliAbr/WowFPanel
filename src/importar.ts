import { config } from "./config.js";
import { log } from "./logger.js";
import { upsertExternalPrices, upsertItem, getNamedItemIds, type ExternalPrice } from "./db.js";
import { getItem } from "./blizzard.js";

const CSV_URL = "https://timesaver.gg/wow-forever/auction-prices.csv";
const SOURCE = "timesaver";

// Parser CSV minimalista con soporte de campos entre comillas.
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let field = "";
  let row: string[] = [];
  let inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQ = false;
      } else field += c;
    } else {
      if (c === '"') inQ = true;
      else if (c === ",") { row.push(field); field = ""; }
      else if (c === "\n") { row.push(field); rows.push(row); row = []; field = ""; }
      else if (c === "\r") { /* ignora */ }
      else field += c;
    }
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

function num(s: string | undefined): number | null {
  if (s == null || s.trim() === "") return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export async function importExternal(): Promise<{ imported: number }> {
  log.info(`Importando precios externos de ${CSV_URL} ...`);
  const res = await fetch(CSV_URL, { headers: { "User-Agent": "wow-ah-monitor/1.0" } });
  if (!res.ok) throw new Error(`Descarga CSV falló: HTTP ${res.status}`);
  const text = await res.text();

  const rows = parseCsv(text);
  if (rows.length < 2) throw new Error("CSV vacío o sin filas.");
  const header = rows[0].map((h) => h.trim());
  const idx = (name: string) => header.indexOf(name);
  const col = {
    item_id: idx("item_id"),
    item: idx("item"),
    region: idx("region"),
    median: idx("median_copper"),
    alliance: idx("alliance_median_copper"),
    horde: idx("horde_median_copper"),
    c7: idx("change_7d_pct"),
    c30: idx("change_30d_pct"),
    scanned: idx("scanned_at"),
  };
  if (col.item_id < 0 || col.region < 0) throw new Error("El CSV no tiene las columnas esperadas.");

  const region = config.region.toLowerCase();
  const out: (ExternalPrice & { region: string; source: string })[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    if (!r || r.length < header.length) continue;
    if ((r[col.region] || "").trim().toLowerCase() !== region) continue;
    const item_id = num(r[col.item_id]);
    if (item_id == null) continue;
    out.push({
      item_id,
      region,
      source: SOURCE,
      name: (r[col.item] || "").trim() || null,
      median: num(r[col.median]),
      alliance: num(r[col.alliance]),
      horde: num(r[col.horde]),
      change_7d: num(r[col.c7]),
      change_30d: num(r[col.c30]),
      scanned_at: (r[col.scanned] || "").trim() || null,
    });
  }

  upsertExternalPrices(out);

  // Resolver el nombre en español de estos materiales para poder buscarlos en es_MX.
  const named = getNamedItemIds();
  const missing = out.map((o) => o.item_id).filter((id) => !named.has(id));
  if (missing.length) {
    log.info(`Resolviendo ${missing.length} nombres (es_MX) de los materiales importados...`);
    for (const id of missing) {
      try {
        const item = await getItem(id);
        upsertItem({
          item_id: id,
          name: (item?.name && (typeof item.name === "string" ? item.name : item.name[config.locale] ?? item.name.en_US)) ?? null,
          locale: config.locale, quality: item?.quality?.name ?? null,
          item_class: item?.item_class?.name ?? null,
          vendor_sell: item?.sell_price != null ? Number(item.sell_price) : null,
        });
      } catch { /* deja el nombre en inglés del CSV */ }
    }
  }

  log.info(`Precios externos importados: ${out.length} ítems (región ${region}, fuente ${SOURCE}).`);
  return { imported: out.length };
}
