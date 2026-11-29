import { config } from "./config.js";
import { log } from "./logger.js";
import {
  getRulesetIndex,
  getRulesetDetail,
  getAuctionHouses,
  getAuctionHouse,
  getAuctionHouseCommodities,
  getItem,
  type AuctionHouseRef,
  type RawAuction,
} from "./blizzard.js";
import {
  insertSnapshotRows,
  upsertItem,
  getNamedItemIds,
  startSnapshotRun,
  finishSnapshotRun,
  getLatestSnapshotHour,
  type SnapshotRow,
} from "./db.js";

type Localized = string | { [k: string]: string } | null | undefined;

function localized(name: Localized): string | null {
  if (!name) return null;
  if (typeof name === "string") return name;
  const o = name as Record<string, string>;
  return o[config.locale] ?? o["en_US"] ?? o["es_ES"] ?? Object.values(o)[0] ?? null;
}

// Clasifica una casa por su nombre localizado -> faccion.
function factionOfHouse(ref: AuctionHouseRef): string {
  const n = (localized(ref.name) ?? "").toLowerCase();
  if (n.includes("horda") || n.includes("horde")) return "horde";
  if (n.includes("alianza") || n.includes("alliance")) return "alliance";
  if (n.includes("aguasnegras") || n.includes("neutral") || n.includes("blackwater") || n.includes("goblin"))
    return "neutral";
  return "desconocida";
}

// ---------------------------------------------------------------------------
// Resolver el ID del ruleset: acepta ID numerico o nombre (PvP, Normal, ...).
// El indice solo trae ids, asi que pedimos el detalle de cada uno.
// ---------------------------------------------------------------------------
let cachedRulesetId: number | null = null;

export async function resolveRulesetId(): Promise<number> {
  if (cachedRulesetId != null) return cachedRulesetId;

  const asNum = Number(config.ruleset);
  if (Number.isInteger(asNum) && asNum > 0) {
    cachedRulesetId = asNum;
    return asNum;
  }

  const index = await getRulesetIndex();
  const wanted = config.ruleset.trim().toLowerCase();
  const disponibles: { id: number; name: string | null }[] = [];

  for (const r of index.rulesets ?? []) {
    const detail = await getRulesetDetail(r.id);
    const name = localized(detail.name);
    disponibles.push({ id: r.id, name });

    // El nombre viene localizado; el usuario puede escribir cualquier variante
    // (p. ej. "PvP" = en_US pero es_MX = "JcJ"). Comparamos contra TODOS los locales.
    const variants =
      typeof detail.name === "string"
        ? [detail.name]
        : Object.values((detail.name ?? {}) as Record<string, string>);
    if (variants.some((v) => v.toLowerCase() === wanted)) {
      cachedRulesetId = r.id;
      log.info(`Ruleset "${config.ruleset}" = id ${r.id} (${name}).`);
      return r.id;
    }
  }
  throw new Error(
    `No se pudo resolver el ruleset "${config.ruleset}". Disponibles: ${JSON.stringify(disponibles)}`
  );
}

// ---------------------------------------------------------------------------
// Acumulador por item: juntamos precios/cantidades de todas las casas elegidas.
// ---------------------------------------------------------------------------
interface ItemAgg {
  units: number[]; // buyout por unidad (cobre) de cada listado
  listings: number;
  quantity: number;
  minUnit: number;
  minUnitQty: number;
  minBidUnit: number | null;
}

function median(sorted: number[]): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = n >> 1;
  return n % 2 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function foldAuction(agg: Map<number, ItemAgg>, a: RawAuction): void {
  const itemId = a.item?.id;
  if (!Number.isInteger(itemId)) return;
  const qty = Number(a.quantity) || 1;

  // buyout es el total del lote; unit_price (si existe) ya es por unidad.
  let unit: number | null = null;
  if (a.unit_price != null) unit = Number(a.unit_price);
  else if (a.buyout != null) unit = Math.round(Number(a.buyout) / qty);

  const bidUnit = a.bid != null ? Math.round(Number(a.bid) / qty) : null;

  let e = agg.get(itemId);
  if (!e) {
    e = { units: [], listings: 0, quantity: 0, minUnit: Infinity, minUnitQty: qty, minBidUnit: null };
    agg.set(itemId, e);
  }
  e.listings += 1;
  e.quantity += qty;
  if (unit != null && unit > 0) {
    e.units.push(unit);
    if (unit < e.minUnit) {
      e.minUnit = unit;
      e.minUnitQty = qty;
    }
  }
  if (bidUnit != null && bidUnit > 0) {
    e.minBidUnit = e.minBidUnit == null ? bidUnit : Math.min(e.minBidUnit, bidUnit);
  }
}

// ---------------------------------------------------------------------------
// Cachear nombres de items faltantes (con tope por snapshot).
// ---------------------------------------------------------------------------
async function cacheItemNames(itemIds: Iterable<number>): Promise<void> {
  const known = getNamedItemIds();
  const missing = [...itemIds].filter((id) => !known.has(id));
  if (missing.length === 0) return;

  const limit = Math.max(0, config.itemLookupsPerSnapshot);
  const batch = missing.slice(0, limit);
  log.info(
    `Items sin nombre: ${missing.length}. Resolviendo ${batch.length} este ciclo (resto en próximos).`
  );

  let ok = 0;
  for (const id of batch) {
    try {
      const item = await getItem(id);
      upsertItem({
        item_id: id,
        name: localized(item?.name) ?? `Ítem #${id}`,
        locale: config.locale,
        quality: item?.quality?.name ?? item?.quality?.type ?? null,
        item_class: item?.item_class?.name ?? null,
        vendor_sell: item?.sell_price != null ? Number(item.sell_price) : null,
      });
      ok++;
    } catch (err) {
      const msg = String(err);
      if (msg.includes("404")) {
        // El item no existe en los datos estaticos: lo marcamos con placeholder
        // para no reintentarlo cada ciclo.
        upsertItem({
          item_id: id,
          name: `Ítem #${id}`,
          locale: config.locale,
          quality: null,
          item_class: null,
          vendor_sell: null,
        });
      } else {
        // Error transitorio (red/5xx/429): se reintentara el proximo ciclo.
        log.warn(`No se pudo cachear item ${id} (se reintentará): ${msg}`);
      }
    }
  }
  log.info(`Nombres procesados: ${ok} con nombre real, resto marcados o a reintentar (de ${batch.length}).`);
}

// ---------------------------------------------------------------------------
// Escanea un conjunto de casas (gear + commodities) y las agrega por item.
// Cada grupo (faccion) se agrega por separado para poder comparar precios
// entre casas (p. ej. arbitraje Aguasnegras<->Horda).
// ---------------------------------------------------------------------------
interface GroupScan {
  agg: Map<number, ItemAgg>;
  rawAuctions: number;
  rawCommodities: number;
  labels: string[];
}

async function scanHouses(rulesetId: number, houses: AuctionHouseRef[]): Promise<GroupScan> {
  const agg = new Map<number, ItemAgg>();
  const seen = new Set<number>(); // dedup de listados por id (gear + commodities)
  let rawAuctions = 0;
  let rawCommodities = 0;
  const labels: string[] = [];

  for (const h of houses) {
    try {
      // Gear / objetos no apilables
      const data = await getAuctionHouse(rulesetId, h.id);
      const auctions = Array.isArray(data.auctions) ? data.auctions : [];
      // Commodities / materiales apilables (menas, tela, pescado, gemas...).
      // Pueden venir vacios por las ventanas de publicacion del servidor.
      let commodities: RawAuction[] = [];
      try {
        commodities = await getAuctionHouseCommodities(rulesetId, h.id);
      } catch (err) {
        log.warn(`Commodities de la casa ${h.id} fallaron: ${String(err)}`);
      }

      let added = 0;
      for (const a of [...auctions, ...commodities]) {
        if (a?.id != null) {
          if (seen.has(a.id)) continue; // mismo listado en otra casa del grupo
          seen.add(a.id);
        }
        foldAuction(agg, a);
        added++;
      }
      rawAuctions += auctions.length;
      rawCommodities += commodities.length;
      labels.push(`${h.id}[g:${auctions.length} c:${commodities.length}]`);
      log.debug(`Casa ${h.id}: gear=${auctions.length} commodities=${commodities.length} (nuevos=${added}).`);
    } catch (err) {
      // No frenamos el snapshot por una casa; seguimos con las demas.
      log.warn(`Fallo la casa ${h.id}, se omite: ${String(err)}`);
    }
  }
  return { agg, rawAuctions, rawCommodities, labels };
}

// ---------------------------------------------------------------------------
// Snapshot completo
// ---------------------------------------------------------------------------
interface HouseGroup {
  fac: string;
  houses: AuctionHouseRef[];
}

export async function runSnapshot(
  opts: { force?: boolean } = {}
): Promise<{ itemRows: number; rawAuctions: number; houses: string[] }> {
  const nowIso = new Date().toISOString();
  const hour = nowIso.slice(0, 13); // "YYYY-MM-DDTHH"

  // Idempotente por hora: si la hora en curso ya está capturada, NO se re-escanea.
  // Así se actualiza una sola vez por hora aunque el contenedor se reinicie o alguien
  // lo dispare a mano/desde el botón. `force: true` (CLI) salta este guard.
  if (!opts.force && getLatestSnapshotHour() === hour) {
    log.info(`La hora ${hour} ya está capturada; se omite el snapshot (está al día).`);
    return { itemRows: 0, rawAuctions: 0, houses: [] };
  }

  const runId = startSnapshotRun();

  try {
    const rulesetId = await resolveRulesetId();
    const allHouses = await getAuctionHouses(rulesetId);

    // Agrupar las casas a escanear por faccion. Ademas de la faccion configurada,
    // SIEMPRE capturamos la casa neutral (Aguasnegras) para poder comparar precios
    // y detectar arbitraje entre casas. Cada grupo se agrega y etiqueta por separado.
    let groups: HouseGroup[];
    if (config.faccion === "all") {
      const byFac = new Map<string, AuctionHouseRef[]>();
      for (const h of allHouses) {
        const f = factionOfHouse(h);
        if (f === "desconocida") continue;
        if (!byFac.has(f)) byFac.set(f, []);
        byFac.get(f)!.push(h);
      }
      groups = [...byFac].map(([fac, houses]) => ({ fac, houses }));
    } else {
      const mine = allHouses.filter((h) => factionOfHouse(h) === config.faccion);
      groups = [{ fac: config.faccion, houses: mine }];
      // Casa neutral (Aguasnegras), salvo que la faccion configurada YA sea neutral.
      if (config.faccion !== "neutral") {
        const neutral = allHouses.filter((h) => factionOfHouse(h) === "neutral");
        if (neutral.length) groups.push({ fac: "neutral", houses: neutral });
      }
    }

    // Filtro por realm: si HOUSE_IDS esta definido, nos quedamos SOLO con esas
    // casas (cada casa = un realm/servidor distinto en Forever). Asi los precios
    // son exactos al realm en el que juegas, sin mezclar otros servidores.
    if (config.houseIds.length > 0) {
      const allow = new Set(config.houseIds);
      groups = groups
        .map((g) => ({ ...g, houses: g.houses.filter((h) => allow.has(h.id)) }))
        .filter((g) => g.houses.length > 0);
      log.info(`Filtro de realm activo (HOUSE_IDS): solo casas ${config.houseIds.join(", ")}.`);
    }

    // La faccion PRINCIPAL (la configurada) debe tener al menos una casa.
    const primary = groups.find((g) => g.fac === config.faccion || config.faccion === "all");
    if (!primary || primary.houses.length === 0) {
      throw new Error(
        `Ninguna casa coincide con FACCION="${config.faccion}". Casas: ` +
          JSON.stringify(allHouses.map((h) => ({ id: h.id, name: localized(h.name), fac: factionOfHouse(h) })))
      );
    }

    const rows: SnapshotRow[] = [];
    const allItemIds = new Set<number>();
    let rawAuctions = 0;
    let rawCommodities = 0;
    const houseLabels: string[] = [];

    for (const g of groups) {
      if (g.houses.length === 0) continue;
      const scan = await scanHouses(rulesetId, g.houses);
      rawAuctions += scan.rawAuctions;
      rawCommodities += scan.rawCommodities;
      houseLabels.push(`${g.fac}:{${scan.labels.join(" ")}}`);

      // Filas agregadas por item para este grupo (faccion).
      for (const [itemId, e] of scan.agg) {
        allItemIds.add(itemId);
        const sorted = e.units.sort((a, b) => a - b);
        rows.push({
          snapshot_time: nowIso,
          snapshot_hour: hour,
          faccion: g.fac,
          item_id: itemId,
          listings: e.listings,
          quantity_total: e.quantity,
          min_unit: sorted.length ? sorted[0] : null,
          median_unit: sorted.length ? median(sorted) : null,
          min_bid_unit: e.minBidUnit,
          cheapest_qty: sorted.length ? e.minUnitQty : null,
        });
      }
    }

    if (rawCommodities === 0)
      log.warn(
        "Sin commodities en esta ventana (menas/tela/pescado se publican por ventanas en Forever; se capturaran en otro ciclo)."
      );

    insertSnapshotRows(rows);
    await cacheItemNames(allItemIds);

    const totalRaw = rawAuctions + rawCommodities;
    finishSnapshotRun(runId, "ok", houseLabels.join(" "), rows.length, totalRaw);
    log.info(
      `Snapshot OK: gear=${rawAuctions} + commodities=${rawCommodities} -> ${rows.length} items agregados. Grupos: ${houseLabels.join(" ")}`
    );
    return { itemRows: rows.length, rawAuctions: totalRaw, houses: houseLabels };
  } catch (err) {
    finishSnapshotRun(runId, "error", config.faccion, 0, 0, String(err));
    log.error("Snapshot FALLÓ (el monitor sigue vivo).", err);
    throw err;
  }
}
