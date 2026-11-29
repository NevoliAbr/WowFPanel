// ===========================================================================
// Perfiles de personaje — ahora DATA-DRIVEN.
//
// Un perfil vive en la BD (tabla profiles): clase + nivel + profesiones con su
// skill. A partir de eso se GENERA el catálogo (qué puede vender) y el plan
// (consejos por clase + profesión), cruzando con la base de conocimiento
// (professions-data.ts). enTuNivel se calcula: reqSkill <= tu skill.
//
// Compatibilidad: mantiene getProfile()/listProfiles() y el tipo Profile que
// consume personal.ts, para no tocar el render.
// ===========================================================================
import { type CatalogItem } from "./catalog.js";
import {
  listProfilesDb, getProfileDb, upsertProfileDb, countProfiles,
  getKbItemsByProf, getItemRealName,
  type ProfileRow,
} from "./db.js";
import {
  professionMeta, classMeta, classRules, PROFESSION_TIPS, PROFESSIONS, CLASSES,
} from "./professions.js";
import { PROF_ITEMS_BY_KEY, FARM_ITEMS } from "./professions-data.js";

export interface PlanStep {
  titulo: string;
  detalle: string;
}

export interface Profile {
  id: string;
  nombre: string;       // nombre para mostrar
  clase: string;        // nombre de clase para mostrar (ej "Mago")
  claseKey: string;     // clave interna (ej "mage")
  nivel: number;
  faccion: string | null;
  skills: string[];     // ej "Minería 80"
  metaTitulo: string;
  plan: PlanStep[];
  catalog: CatalogItem[];
}

// --------------------------------------------------------------------------
// Semillas de ejemplo (se insertan la 1ª vez; luego el usuario crea las suyas).
// --------------------------------------------------------------------------
const SEED_PROFILES = [
  {
    id: "mago", nombre: "Mago No-muerto (ejemplo)", clase: "mage", raza: "No-muerto",
    faccion: "horde", nivel: 34, is_default: true,
    professions: [
      { key: "mining", skill: 80 },
      { key: "engineering", skill: 100 },
      { key: "fishing", skill: 170 },
    ],
  },
  {
    id: "druida", nombre: "Druida Tauren (ejemplo)", clase: "druid", raza: "Tauren",
    faccion: "horde", nivel: 38, is_default: true,
    professions: [
      { key: "herbalism", skill: 222 },
      { key: "alchemy", skill: 223 },
      { key: "cooking", skill: 251 },
      { key: "fishing", skill: 51 },
      { key: "firstaid", skill: 150 },
    ],
  },
];

let seeded = false;
function ensureSeeded(): void {
  if (seeded) return;
  seeded = true;
  if (countProfiles() === 0) {
    for (const s of SEED_PROFILES) upsertProfileDb(s);
  }
}

// --------------------------------------------------------------------------
// Construcción del catálogo a partir del perfil
// --------------------------------------------------------------------------
// Traduce las subclases en inglés del dataset a etiquetas en español.
const SUBCLASE_ES: Record<string, string> = {
  "Metal & Stone": "Metal y piedra", "Cloth": "Tela", "Leather": "Cuero",
  "Mail": "Malla", "Plate": "Placas", "Potion": "Pociones", "Elixir": "Elixires",
  "Flask": "Frascos", "Bag": "Bolsas", "Soul Bag": "Bolsas de almas",
  "Herb Bag": "Bolsas de hierbas", "Enchanting Bag": "Bolsas de encantar",
  "Food & Drink": "Comida y bebida", "Bandage": "Vendas", "Explosives": "Explosivos",
  "Devices": "Dispositivos", "Parts": "Piezas", "Item Enhancement": "Mejoras de objeto",
  "Other": "Otros", "Trade Goods": "Materiales", "Consumable": "Consumibles",
  "Miscellaneous": "Varios", "Scope": "Miras", "Ammo Pouch": "Carcajes",
  "Quiver": "Carcajes", "Arrow": "Flechas", "Bullet": "Balas", "Projectile": "Munición",
  "Jewelry": "Joyería", "Shield": "Escudos", "Enchanting": "Encantes",
  // Tipos de arma
  "Mace": "Mazas", "Sword": "Espadas", "Axe": "Hachas", "Dagger": "Dagas",
  "Polearm": "Astas", "Staff": "Bastones", "Gun": "Armas de fuego", "Bow": "Arcos",
  "Crossbow": "Ballestas", "Fist Weapon": "Armas de puño", "Thrown": "Arrojadizas",
  "Wand": "Varitas", "Two-Handed": "A dos manos",
};
function subclaseEs(s: string): string {
  return SUBCLASE_ES[s] ?? s;
}

function buildCatalog(p: ProfileRow): CatalogItem[] {
  const items: CatalogItem[] = [];
  const seen = new Set<number>();

  for (const sel of p.professions) {
    const meta = professionMeta(sel.key);
    const profLabel = `${meta?.emoji ?? ""} ${meta?.nombre ?? sel.key}`.trim();

    // 1) Semilla curada (lleva los mejores consejos de "cómo vender").
    const list = PROF_ITEMS_BY_KEY[sel.key] ?? [];
    for (const it of list) {
      if (seen.has(it.id)) continue;
      seen.add(it.id);
      const sub = it.categoria ? ` · ${it.categoria}` : "";
      items.push({
        id: it.id,
        nombre: it.nombre,
        categoria: `${profLabel}${sub}`,
        enTuNivel: it.reqSkill <= sel.skill,
        donde: it.donde ?? "",
        comoVender: it.comoVender ?? "",
        reqSkill: it.reqSkill,
        tipo: it.tipo,
        reagents: it.reagents,
      });
    }

    // 2) Recetas importadas (amplían cobertura; consejo genérico conciso).
    for (const kb of getKbItemsByProf(sel.key)) {
      if (seen.has(kb.item_id)) continue;
      seen.add(kb.item_id);
      const nombre = getItemRealName(kb.item_id) ?? kb.name_en ?? `Ítem #${kb.item_id}`;
      const sub = kb.categoria ? ` · ${subclaseEs(kb.categoria)}` : " · Crafteos";
      items.push({
        id: kb.item_id,
        nombre,
        categoria: `${profLabel}${sub}`,
        enTuNivel: kb.req_skill <= sel.skill,
        donde: `Crafteo de ${meta?.nombre ?? sel.key} (skill ${kb.req_skill}).`,
        comoVender: "Revisa el margen (precio − materiales) y la demanda antes de producir.",
        reqSkill: kb.req_skill,
        tipo: kb.tipo,
        reagents: kb.reagents,
      });
    }
  }

  // Farmeo por nivel (cualquier clase lo puede vender; gated por nivel de clase)
  for (const f of FARM_ITEMS) {
    if (seen.has(f.id)) continue;
    seen.add(f.id);
    const sub = f.categoria ? ` · ${f.categoria}` : "";
    items.push({
      id: f.id,
      nombre: f.nombre,
      categoria: `🎒 Farmeo${sub}`.trim(),
      enTuNivel: f.minLevel <= p.nivel,
      donde: f.donde ?? "",
      comoVender: f.comoVender ?? "",
      reqSkill: 0,
      tipo: f.tipo,
    });
  }

  return items;
}

// --------------------------------------------------------------------------
// Construcción del plan (consejos de clase + por profesión)
// --------------------------------------------------------------------------
function buildPlan(p: ProfileRow): PlanStep[] {
  const steps: PlanStep[] = [];
  const cm = classMeta(p.clase);

  for (const r of classRules(p.clase, p.nivel)) {
    steps.push({ titulo: `${cm?.emoji ?? "🎯"} ${r.titulo}`, detalle: r.detalle });
  }
  for (const sel of p.professions) {
    const meta = professionMeta(sel.key);
    const tip = PROFESSION_TIPS[sel.key];
    if (meta && tip) {
      steps.push({ titulo: `${meta.emoji} ${meta.nombre} (${sel.skill})`, detalle: tip });
    }
  }
  if (p.clase === "druid") {
    // nota ya cubierta por regla de clase; nada extra
  }
  if (steps.length === 0) {
    steps.push({ titulo: "🎯 Recoge y vende", detalle: "Añade profesiones a tu perfil para obtener un plan a medida de qué vender." });
  }
  return steps;
}

function toProfile(p: ProfileRow): Profile {
  const cm = classMeta(p.clase);
  const skills = p.professions
    .map((s) => {
      const m = professionMeta(s.key);
      return m ? `${m.nombre} ${s.skill}` : `${s.key} ${s.skill}`;
    });
  return {
    id: p.id,
    nombre: p.nombre,
    clase: cm?.nombre ?? p.clase,
    claseKey: p.clase,
    nivel: p.nivel,
    faccion: p.faccion,
    skills,
    metaTitulo: "🎯 Plan de venta a medida de tu clase, profesiones y nivel",
    plan: buildPlan(p),
    catalog: buildCatalog(p),
  };
}

// --------------------------------------------------------------------------
// API pública (compatibilidad)
// --------------------------------------------------------------------------
export function getProfile(id?: string, userId?: string | null): Profile {
  ensureSeeded();
  const key = (id || "").toLowerCase();
  const row = (key && getProfileDb(key, userId)) || listProfilesDb(userId)[0];
  if (!row) {
    // No hay perfiles: perfil vacío mínimo
    return toProfile({
      id: "nuevo", nombre: "Nuevo perfil", clase: "mage", raza: null, faccion: null,
      nivel: 1, professions: [], is_default: false,
      created_at: "", updated_at: "",
    });
  }
  return toProfile(row);
}

export function listProfiles(userId?: string | null): Profile[] {
  ensureSeeded();
  return listProfilesDb(userId).map(toProfile);
}

// Metadatos para el formulario del panel (clases y profesiones disponibles).
export function profileFormMeta() {
  return {
    clases: CLASSES.map((c) => ({ key: c.key, nombre: c.nombre, emoji: c.emoji })),
    professions: PROFESSIONS.map((p) => ({
      key: p.key, nombre: p.nombre, tipo: p.tipo, emoji: p.emoji, maxSkill: p.maxSkill,
    })),
  };
}
