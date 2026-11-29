// ===========================================================================
// Importa recetas de profesión de un dataset de Classic (nexus-devs/
// wow-classic-items) a la tabla kb_items, para AMPLIAR la cobertura del plan
// más allá de la semilla curada (professions-data.ts).
//
// El dataset es combinado (Vanilla+TBC+WotLK): filtramos a VANILLA 1.60.1:
//   - solo las 9 profesiones de Vanilla (sin Joyería/Inscripción)
//   - requiredSkill <= 300  y  requiredLevel <= 60
//   - consumibles/trade goods/bolsas/munición completos; equipo solo Raro/Épico
//     (los BoE que de verdad se venden), para no inundar con piezas grises.
//
// Nombres: el dataset viene en inglés; resolvemos el nombre en español con la
// API oficial de Classic (mismo respaldo que getItem) y lo cacheamos.
// ===========================================================================
import { log } from "./logger.js";
import { config } from "./config.js";
import {
  upsertKbItem, clearKbSource, countKbItems, getItemRealName, upsertItem,
} from "./db.js";
import { getItem } from "./blizzard.js";

const SOURCE = "nexus";
const DATASET_URL =
  process.env.PROFESIONES_DATASET_URL ||
  "https://raw.githubusercontent.com/nexus-devs/wow-classic-items/master/data/json/data.json";

// Dataset (category en inglés) → nuestra clave de profesión. Vanilla únicamente.
const CATEGORY_TO_KEY: Record<string, string> = {
  Mining: "mining",
  Blacksmithing: "blacksmithing",
  Leatherworking: "leatherworking",
  Tailoring: "tailoring",
  Engineering: "engineering",
  Alchemy: "alchemy",
  Enchanting: "enchanting",
  Cooking: "cooking",
  "First Aid": "firstaid",
  // Jewelcrafting / Inscription: no existen en Vanilla → se omiten.
};

const CLASS_INCLUIR = new Set(["Consumable", "Trade Goods", "Container", "Quiver", "Projectile", "Miscellaneous"]);
const CLASS_EQUIPO = new Set(["Armor", "Weapon"]);
const CALIDAD_EQUIPO = new Set(["Rare", "Epic"]); // BoE que valen la pena

interface RawItem {
  itemId: number;
  name?: string;
  class?: string;
  subclass?: string;
  quality?: string;
  requiredLevel?: number;
  createdBy?: {
    category?: string;
    requiredSkill?: number;
    reagents?: { itemId: number; amount: number }[];
  }[];
}

function localizedName(name: unknown): string | null {
  if (!name) return null;
  if (typeof name === "string") return name;
  const n = name as Record<string, string>;
  return n[config.locale] ?? n.en_US ?? null;
}

export async function importProfesiones(): Promise<void> {
  log.info(`Descargando dataset de recetas: ${DATASET_URL}`);
  const res = await fetch(DATASET_URL);
  if (!res.ok) throw new Error(`No se pudo descargar el dataset (HTTP ${res.status}).`);
  const data = (await res.json()) as RawItem[];
  log.info(`Dataset: ${data.length} ítems. Filtrando a Vanilla + sellers...`);

  clearKbSource(SOURCE);

  let importados = 0;
  const descartadosProf = new Set<string>();
  const necesitanNombre = new Set<number>();

  for (const it of data) {
    const cb = it.createdBy?.[0];
    if (!cb) continue;
    const prof = CATEGORY_TO_KEY[cb.category ?? ""];
    if (!prof) { if (cb.category) descartadosProf.add(cb.category); continue; }

    const reqSkill = Number(cb.requiredSkill ?? 0);
    if (reqSkill > 300) continue;                         // TBC/WotLK
    if (Number(it.requiredLevel ?? 0) > 60) continue;     // gear de otra expansión

    const cls = it.class ?? "";
    let incluir = CLASS_INCLUIR.has(cls);
    if (!incluir && CLASS_EQUIPO.has(cls)) incluir = CALIDAD_EQUIPO.has(it.quality ?? "");
    if (!incluir) continue;

    const reagents = (cb.reagents ?? [])
      .filter((r) => r && r.itemId)
      .map((r) => ({ id: r.itemId, qty: Math.max(1, Number(r.amount) || 1) }));

    upsertKbItem({
      item_id: it.itemId,
      prof,
      tipo: "craft",
      req_skill: reqSkill,
      reagents,
      categoria: it.subclass || cls || null,
      name_en: it.name ?? null,
      source: SOURCE,
    });
    importados++;
    if (!getItemRealName(it.itemId)) necesitanNombre.add(it.itemId);
    for (const r of reagents) if (!getItemRealName(r.id)) necesitanNombre.add(r.id);
  }

  log.info(`Importados ${importados} crafteos (total kb_items: ${countKbItems()}).`);
  if (descartadosProf.size)
    log.info(`Profesiones omitidas (no-Vanilla): ${[...descartadosProf].join(", ")}`);

  // Resolver nombres en español de lo nuevo (producidos + materiales).
  const ids = [...necesitanNombre];
  if (ids.length) {
    log.info(`Resolviendo ${ids.length} nombres nuevos (ES, respaldo Classic)...`);
    let ok = 0, i = 0;
    for (const id of ids) {
      i++;
      try {
        const item = await getItem(id);
        const name = localizedName(item?.name);
        if (name) {
          upsertItem({
            item_id: id, name, locale: config.locale,
            quality: item?.quality?.name ?? item?.quality?.type ?? null,
            item_class: item?.item_class?.name ?? null,
            vendor_sell: item?.sell_price != null ? Number(item.sell_price) : null,
          });
          ok++;
        }
      } catch { /* 404 en ambas: se queda sin nombre, usaremos el inglés del dataset */ }
      if (i % 250 === 0) log.info(`  nombres: ${i}/${ids.length} (ok ${ok})`);
    }
    log.info(`Nombres resueltos: ${ok}/${ids.length}.`);
  }
  log.info("Importación de profesiones completa.");
}
