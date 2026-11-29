// ===========================================================================
// Base de conocimiento GENÉRICA de profesiones (WoW Classic Vanilla 1.60.1).
//
// Reemplaza los catálogos hardcodeados por persona. El plan de cada perfil se
// genera cruzando:
//   (a) esta base  →  "con profesión X a skill Y puedo obtener el ítem Z"
//   (b) el mercado en vivo del monitor  →  "qué se vende bien hoy"
//
// enTuNivel deja de escribirse a mano: se CALCULA (reqSkill <= tu skill).
//
// Estrategia híbrida: la ESTRUCTURA (ids, reqSkill, materiales) se puede ampliar
// importando un dataset; los CONSEJOS ("comoVender"/"donde") y las reglas de
// farmeo por clase se curan a mano aquí. Esto es una SEMILLA sólida y correcta;
// no pretende ser exhaustiva. Items sin consejo propio igual funcionan (el motor
// los rankea por mercado). IDs reutilizados de catalog.ts (ya verificados).
// ===========================================================================

export type ProfKind = "gather" | "craft";
export type FaccionTag = "horde" | "alliance" | "both";

export interface Reagent {
  id: number;
  qty: number;
}

export interface ProfItem {
  id: number;
  nombre: string;
  prof: string; // clave de profesión (ver PROFESSIONS)
  tipo: ProfKind;
  reqSkill: number; // skill mínimo para obtenerlo/craftearlo
  reagents?: Reagent[]; // solo craft (para calcular margen)
  faccion?: FaccionTag; // disponibilidad (default both)
  categoria?: string; // etiqueta para agrupar en la UI
  donde?: string; // pista de dónde conseguirlo (curado)
  comoVender?: string; // consejo de venta (curado)
}

// --------------------------------------------------------------------------
// Metadatos de profesiones
// --------------------------------------------------------------------------
export type ProfType = "primaria" | "secundaria";

export interface ProfessionMeta {
  key: string;
  nombre: string;
  tipo: ProfType;
  gathering: boolean; // true = recolección pura (sin materiales)
  emoji: string;
  maxSkill: number;
}

export const PROFESSIONS: ProfessionMeta[] = [
  { key: "mining", nombre: "Minería", tipo: "primaria", gathering: true, emoji: "⛏️", maxSkill: 300 },
  { key: "herbalism", nombre: "Herboristería", tipo: "primaria", gathering: true, emoji: "🌿", maxSkill: 300 },
  { key: "skinning", nombre: "Desuello", tipo: "primaria", gathering: true, emoji: "🔪", maxSkill: 300 },
  { key: "blacksmithing", nombre: "Herrería", tipo: "primaria", gathering: false, emoji: "🔨", maxSkill: 300 },
  { key: "leatherworking", nombre: "Peletería", tipo: "primaria", gathering: false, emoji: "🧵", maxSkill: 300 },
  { key: "tailoring", nombre: "Sastrería", tipo: "primaria", gathering: false, emoji: "🪡", maxSkill: 300 },
  { key: "engineering", nombre: "Ingeniería", tipo: "primaria", gathering: false, emoji: "⚙️", maxSkill: 300 },
  { key: "alchemy", nombre: "Alquimia", tipo: "primaria", gathering: false, emoji: "⚗️", maxSkill: 300 },
  { key: "enchanting", nombre: "Encantamiento", tipo: "primaria", gathering: false, emoji: "✨", maxSkill: 300 },
  { key: "cooking", nombre: "Cocina", tipo: "secundaria", gathering: false, emoji: "🍳", maxSkill: 300 },
  { key: "fishing", nombre: "Pesca", tipo: "secundaria", gathering: true, emoji: "🎣", maxSkill: 300 },
  { key: "firstaid", nombre: "Primeros auxilios", tipo: "secundaria", gathering: false, emoji: "🩹", maxSkill: 300 },
];

export function professionMeta(key: string): ProfessionMeta | undefined {
  return PROFESSIONS.find((p) => p.key === key);
}

// --------------------------------------------------------------------------
// Clases + reglas de farmeo (consejos que dependen de la clase y a veces del
// nivel). Son ~pocas reglas por clase; esto SÍ se cura a mano.
// --------------------------------------------------------------------------
export interface ClassMeta {
  key: string;
  nombre: string;
  emoji: string;
  rules: { minLevel?: number; titulo: string; detalle: string }[];
}

export const CLASSES: ClassMeta[] = [
  { key: "mage", nombre: "Mago", emoji: "🧙", rules: [
    { minLevel: 22, titulo: "Farmeo AoE de tela", detalle: "Agrupa humanoides y mátalos con Ventisca/Nova de escarcha (Monasterio Escarlata ~34+). Caen tela, verdes y recetas: tu mejor ingreso por hora." },
    { minLevel: 30, titulo: "Kitea elementales de agua", detalle: "Con escarcha kiteas elementales (Hillsbrad/Arathi) para 'Agua elemental', muy pedida en alquimia." },
  ]},
  { key: "warlock", nombre: "Brujo", emoji: "😈", rules: [
    { minLevel: 22, titulo: "Farmeo AoE de tela", detalle: "Con Hellfire/Rain of Fire y el mascota, agrupa humanoides y farmea tela y verdes. Muy rentable." },
  ]},
  { key: "druid", nombre: "Druida", emoji: "🌿", rules: [
    { minLevel: 30, titulo: "Forma de viaje gratis", detalle: "Tienes Forma de viaje desde nivel 30: te ahorras ~90o de montura y recolectas mucho más rápido. Ideal para Herboristería/Minería." },
    { minLevel: 1, titulo: "Formas para farmear", detalle: "En forma de oso/felino aguantas en zonas 40+ mientras recolectas materiales caros." },
  ]},
  { key: "hunter", nombre: "Cazador", emoji: "🏹", rules: [
    { minLevel: 1, titulo: "Desuello + tiro", detalle: "Matas a distancia y desuellas en cadena: Desuello rinde muchísimo. Guarda también cueros gruesos/endurecidos." },
  ]},
  { key: "rogue", nombre: "Pícaro", emoji: "🗡️", rules: [
    { minLevel: 1, titulo: "Sigilo para nodos peligrosos", detalle: "Con sigilo llegas a vetas/hierbas en zonas hostiles sin pelear. Bueno para Minería/Herboristería." },
  ]},
  { key: "warrior", nombre: "Guerrero", emoji: "⚔️", rules: [
    { minLevel: 1, titulo: "Aguante para farmear", detalle: "Aguantas mucho: encadena mobs para Desuello/Minería. Vende BoE verdes que dropeas." },
  ]},
  { key: "paladin", nombre: "Paladín", emoji: "🛡️", rules: [
    { minLevel: 40, titulo: "Farmeo AoE con Consagración", detalle: "Desde ~40 agrupas y farmeas con Consagración/Escudo. Bueno para tela y BoE." },
  ]},
  { key: "priest", nombre: "Sacerdote", emoji: "✨", rules: [
    { minLevel: 1, titulo: "Sostenibilidad", detalle: "Con escudo/sanación farmeas sin descanso mobs para Desuello o materiales; vende los verdes." },
  ]},
  { key: "shaman", nombre: "Chamán", emoji: "⚡", rules: [
    { minLevel: 1, titulo: "Tótems para farmear", detalle: "Con tótems y arma de roca aguantas tandas de mobs para materiales. Bueno para Minería/Desuello." },
  ]},
];

export function classMeta(key: string): ClassMeta | undefined {
  return CLASSES.find((c) => c.key === key);
}

export function classRules(key: string, nivel: number): { titulo: string; detalle: string }[] {
  const c = classMeta(key);
  if (!c) return [];
  return c.rules.filter((r) => (r.minLevel ?? 1) <= nivel).map((r) => ({ titulo: r.titulo, detalle: r.detalle }));
}

// Tip genérico por profesión (se suma al plan según las profesiones del perfil).
export const PROFESSION_TIPS: Record<string, string> = {
  mining: "Recoge cada veta a tu paso y compara mena vs barra en la casa: a veces conviene fundir. Guarda y vende las gemas sueltas (no en pila).",
  herbalism: "Herboliza en rutas; las hierbas de tu tope de skill son las más caras. Vende en pilas de 20 y no satures las caras.",
  skinning: "Desuella todo lo que mates. El cuero de tu tope de skill es el que más paga; vende en pilas de 20.",
  blacksmithing: "Tu venta estable son las piedras de afilar/pesas del nivel actual: baratas de material y siempre pedidas. Las piezas BoE que te salgan, véndelas sueltas.",
  leatherworking: "Los kits de armadura de tu nivel se venden solos a leveleadores. Reutiliza tu cuero o cómpralo barato.",
  tailoring: "Las BOLSAS son tu mejor ingreso (siempre hay demanda). Convierte tu tela en balas y bolsas del mayor tamaño que puedas.",
  engineering: "Vende explosivos y piezas intermedias en pila; el margen de crafteo suele ser peor que vender la mena/barra directo, así que prioriza consumibles pedidos (bombas/granadas).",
  alchemy: "Convierte tus hierbas en pociones/elixires: valen MÁS que la hierba cruda. Tus superventas son pociones de maná/sanación del nivel actual; vende en pilas de 5.",
  enchanting: "Desencanta verdes baratos de la casa y vende el polvo/esquirlas: es demanda infinita. Las esquirlas grandes, véndelas sueltas.",
  cooking: "Cocina comida de buff del nivel actual (sobre todo +Espíritu y +Agilidad); se vende en pilas antes de raids/PvP.",
  fishing: "Pesca los peces de buff/alquimia (descarriado, aletanegra, bocanegra): se venden crudos a cocineros/alquimistas. Pilas.",
  firstaid: "Las vendas dan margen bajo: suele convenir vender la tela. Útiles para subir skill o para pilas de PvP si el paño está barato.",
};
