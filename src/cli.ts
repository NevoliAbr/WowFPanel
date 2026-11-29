import { log } from "./logger.js";
import { runSnapshot, resolveRulesetId } from "./snapshot.js";
import { generateReport } from "./report.js";
import { generatePersonalReport } from "./personal.js";
import { generateVentasReport } from "./ventas.js";
import { generateBuscadorReport } from "./buscar.js";
import { importExternal } from "./importar.js";
import { importProfesiones } from "./importProfesiones.js";
import { getRulesetIndex, getRulesetDetail, getAuctionHouses, getAuctionHouse, getItem } from "./blizzard.js";
import { getPlaceholderItemIds, upsertItem } from "./db.js";
import { config } from "./config.js";

function localizedName(name: unknown): string | null {
  if (!name) return null;
  if (typeof name === "string") return name;
  const n = name as Record<string, string>;
  return n[config.locale] ?? n.en_US ?? null;
}

// Reintenta resolver todos los ítems guardados como placeholder "Ítem #<id>".
// Útil tras añadir el respaldo oficial de Classic: recupera nombres que antes
// daban 404 en la base de Forever. Los que sigan 404 en ambas se dejan igual.
async function renombrar(): Promise<void> {
  const ids = getPlaceholderItemIds();
  if (ids.length === 0) {
    log.info("No hay ítems sin nombre. Nada que hacer.");
    return;
  }
  log.info(`Re-resolviendo ${ids.length} ítems sin nombre (respaldo Classic)...`);
  let ok = 0;
  let sigue404 = 0;
  let i = 0;
  for (const id of ids) {
    i++;
    try {
      const item = await getItem(id);
      const name = localizedName(item?.name);
      if (name) {
        upsertItem({
          item_id: id,
          name,
          locale: config.locale,
          quality: item?.quality?.name ?? item?.quality?.type ?? null,
          item_class: item?.item_class?.name ?? null,
          vendor_sell: item?.sell_price != null ? Number(item.sell_price) : null,
        });
        ok++;
      } else {
        sigue404++;
      }
    } catch (err) {
      if (String(err).includes("404")) sigue404++;
      else log.warn(`Ítem ${id}: error transitorio (se reintentará): ${String(err).slice(0, 80)}`);
    }
    if (i % 250 === 0) log.info(`  progreso: ${i}/${ids.length} (recuperados ${ok})`);
  }
  log.info(`Listo. Recuperados ${ok} nombres. Siguen sin existir (404 en ambas): ${sigue404}.`);
}

function summarizeShape(obj: unknown, depth = 0): string {
  const indent = "  ".repeat(depth);
  if (Array.isArray(obj)) {
    return `Array(${obj.length})` + (obj.length ? `\n${indent}  [0] -> ${summarizeShape(obj[0], depth + 1)}` : "");
  }
  if (obj && typeof obj === "object") {
    const keys = Object.keys(obj as object);
    return (
      `{ ${keys.join(", ")} }` +
      keys
        .slice(0, 12)
        .map((k) => `\n${indent}  ${k}: ${shortVal((obj as any)[k], depth + 1)}`)
        .join("")
    );
  }
  return typeof obj;
}
function shortVal(v: unknown, depth: number): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return `Array(${v.length})` + (v.length ? ` ej: ${summarizeShape(v[0], depth)}` : "");
  if (typeof v === "object") return summarizeShape(v, depth);
  if (typeof v === "string") return `"${v.slice(0, 40)}"`;
  return String(v);
}

async function probe() {
  log.info("── PROBE: índice y detalle de rulesets ──");
  const index = await getRulesetIndex();
  for (const r of index.rulesets ?? []) {
    const d = await getRulesetDetail(r.id);
    const name = typeof d.name === "string" ? d.name : (d.name as any)?.en_US;
    console.log(`  ruleset ${r.id}: ${name}`);
  }

  const id = await resolveRulesetId();
  log.info(`Ruleset configurado "${id}" resuelto.`);

  log.info(`── PROBE: casas de subasta del ruleset ${id} ──`);
  const houses = await getAuctionHouses(id);
  for (const h of houses) {
    const name = typeof h.name === "string" ? h.name : (h.name as any)?.es_MX ?? (h.name as any)?.en_US;
    console.log(`  casa ${h.id}: ${name}`);
  }

  const first = houses[0];
  if (first) {
    log.info(`── PROBE: contenido de la casa ${first.id} ──`);
    const data = await getAuctionHouse(id, first.id);
    console.log("Forma:", summarizeShape(data));
    console.log("Ejemplo de subasta:", JSON.stringify(data.auctions?.[0], null, 2));
  }
}

async function main() {
  const cmd = process.argv[2];
  switch (cmd) {
    case "probe":
      await probe();
      break;
    case "snapshot":
      // Manual: fuerza el escaneo aunque la hora ya esté capturada.
      await runSnapshot({ force: true });
      break;
    case "report": {
      const date = process.argv[3]; // opcional YYYY-MM-DD
      await generateReport(date);
      break;
    }
    case "personal": {
      // Uso: personal [perfil] [YYYY-MM-DD]   (perfil: mago | druida)
      const a = process.argv[3];
      const b = process.argv[4];
      const isDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
      let profile: string | undefined;
      let date: string | undefined;
      if (isDate(a)) date = a;
      else {
        profile = a;
        date = b;
      }
      await generatePersonalReport(date, profile);
      break;
    }
    case "ventas": {
      const date = process.argv[3];
      await generateVentasReport(date);
      break;
    }
    case "buscar": {
      const date = process.argv[3];
      await generateBuscadorReport(date);
      break;
    }
    case "importar": {
      await importExternal();
      break;
    }
    case "renombrar": {
      await renombrar();
      break;
    }
    case "importar-profesiones": {
      await importProfesiones();
      break;
    }
    default:
      console.log("Uso: node dist/cli.js <probe|snapshot|report|personal [perfil]|ventas|buscar|importar|renombrar|importar-profesiones [YYYY-MM-DD]>");
      process.exit(1);
  }
  process.exit(0);
}

main().catch((err) => {
  log.error("Error en CLI.", err);
  process.exit(1);
});
