// ===========================================================================
// SEMILLA del catálogo de conocimiento por profesión (Vanilla 1.60.1).
// IDs reutilizados de catalog.ts/profiles.ts (verificados) + extensiones de
// alta confianza. reqSkill = skill mínimo para obtener/craftear. 'reagents' se
// usa para calcular el margen de crafteo. Ampliable por importador de dataset.
//
// Filosofía: ser CORRECTO antes que exhaustivo. El motor cruza esto con el
// mercado en vivo, así que una cobertura parcial ya produce un plan útil.
// ===========================================================================
import type { ProfItem, Reagent } from "./professions.js";

// --------------------------------------------------------------------------
// MINERÍA (recolección + fundición)
// --------------------------------------------------------------------------
const MINING: ProfItem[] = [
  { id: 2770, nombre: "Mena de cobre", prof: "mining", tipo: "gather", reqSkill: 1, categoria: "Menas y barras",
    donde: "Vetas de cobre: Tirisfal, Silverpine, Mulgore, Durotar, Barrens norte.",
    comoVender: "Pilas de 10–20. Barata/u pero demanda enorme de herreros e ingenieros nuevos." },
  { id: 2840, nombre: "Barra de cobre", prof: "mining", tipo: "gather", reqSkill: 1, categoria: "Menas y barras",
    donde: "Funde la mena de cobre en una fragua (1 mena = 1 barra).",
    comoVender: "Compara: si la barra vale más que la mena, funde y vende barras." },
  { id: 2771, nombre: "Mena de estaño", prof: "mining", tipo: "gather", reqSkill: 65, categoria: "Menas y barras",
    donde: "Vetas de estaño: Silverpine, Hillsbrad, Alterac, Barrens.",
    comoVender: "Más valiosa que el cobre. Pilas de 10–20." },
  { id: 3576, nombre: "Barra de estaño", prof: "mining", tipo: "gather", reqSkill: 65, categoria: "Menas y barras",
    donde: "Funde mena de estaño.", comoVender: "Clave para fabricar bronce; vende a herreros/ingenieros." },
  { id: 2841, nombre: "Barra de bronce", prof: "mining", tipo: "craft", reqSkill: 50, categoria: "Menas y barras",
    reagents: [{ id: 2840, qty: 1 }, { id: 3576, qty: 1 }],
    donde: "Funde 1 barra de cobre + 1 de estaño.", comoVender: "Muy demandada. Si compras mena barata, fundir bronce deja buen margen." },
  { id: 2775, nombre: "Mena de plata", prof: "mining", tipo: "gather", reqSkill: 75, categoria: "Menas y barras",
    donde: "Vetas de plata (raras), junto a las de estaño.", comoVender: "Poca oferta = buen precio. Vende de a pocas." },
  { id: 2842, nombre: "Barra de plata", prof: "mining", tipo: "gather", reqSkill: 75, categoria: "Menas y barras",
    donde: "Funde mena de plata.", comoVender: "Joyería/ingeniería la piden; vende por unidad." },
  { id: 2772, nombre: "Mena de hierro", prof: "mining", tipo: "gather", reqSkill: 125, categoria: "Menas y barras",
    donde: "Vetas de hierro: Tierras del Interior, Arathi, Desolace, Pantano de las Penas.",
    comoVender: "Gran demanda de herrería/ingeniería media. Pilas de 10–20." },
  { id: 3575, nombre: "Barra de hierro", prof: "mining", tipo: "gather", reqSkill: 125, categoria: "Menas y barras",
    donde: "Funde mena de hierro.", comoVender: "Muy pedida; a veces conviene vender barra, a veces mena. Compara." },
  { id: 2776, nombre: "Mena de oro", prof: "mining", tipo: "gather", reqSkill: 115, categoria: "Menas y barras",
    donde: "Vetas de oro (raras), en zonas de hierro.", comoVender: "Para aleaciones; precio alto por unidad." },
  { id: 3858, nombre: "Mena de mithril", prof: "mining", tipo: "gather", reqSkill: 175, categoria: "Menas y barras",
    donde: "Vetas de mithril: Tierras de la Peste, Tanaris, Feralas, Picos Torcidos.",
    comoVender: "Superventas de nivel medio-alto. Pilas de 10–20; demanda constante." },
  { id: 3860, nombre: "Barra de mithril", prof: "mining", tipo: "gather", reqSkill: 175, categoria: "Menas y barras",
    donde: "Funde mena de mithril.", comoVender: "Muy pedida por herrería/ingeniería. Compara barra vs mena." },
  { id: 7911, nombre: "Mena de veraplata", prof: "mining", tipo: "gather", reqSkill: 230, categoria: "Menas y barras",
    donde: "Vetas de veraplata, junto al mithril.", comoVender: "Para crafteos caros; precio alto por unidad." },
  { id: 10620, nombre: "Mena de torio", prof: "mining", tipo: "gather", reqSkill: 230, categoria: "Menas y barras",
    donde: "Vetas de torio: Un'Goro, Silithus, Marjal Revolcafango, Cumbres de Invierno.",
    comoVender: "El material de endgame. Altísima demanda para consumibles/equipo. Pilas." },
  // Piedra
  { id: 2835, nombre: "Piedra férrea", prof: "mining", tipo: "gather", reqSkill: 1, categoria: "Piedra",
    donde: "Sale al minar vetas de cobre.", comoVender: "Ingeniería (pólvora) y herrería la usan. Pilas grandes." },
  { id: 2836, nombre: "Piedra burda", prof: "mining", tipo: "gather", reqSkill: 65, categoria: "Piedra",
    donde: "Sale al minar vetas de estaño.", comoVender: "Para pólvora burda y herrería; demanda estable." },
  { id: 2838, nombre: "Piedra pesada", prof: "mining", tipo: "gather", reqSkill: 100, categoria: "Piedra",
    donde: "Sale al minar hierro/plata.", comoVender: "Más valiosa; guárdala y vende en pila." },
  { id: 7912, nombre: "Piedra sólida", prof: "mining", tipo: "gather", reqSkill: 150, categoria: "Piedra",
    donde: "Sale al minar mithril.", comoVender: "Piedras de afilar sólidas; demanda media." },
  { id: 12365, nombre: "Piedra densa", prof: "mining", tipo: "gather", reqSkill: 175, categoria: "Piedra",
    donde: "Sale al minar torio.", comoVender: "Piedras de afilar densas y herrería; buen vendedor." },
  // Gemas (caen al minar, sin skill extra sobre la veta)
  { id: 774, nombre: "Malaquita", prof: "mining", tipo: "gather", reqSkill: 1, categoria: "Gemas",
    donde: "De vetas de cobre.", comoVender: "Joyería/ingeniería de bajo nivel; de a una o pocas." },
  { id: 818, nombre: "Ojo de tigre", prof: "mining", tipo: "gather", reqSkill: 1, categoria: "Gemas",
    donde: "De vetas de cobre.", comoVender: "Mejor que la malaquita; no satures." },
  { id: 1210, nombre: "Gema de las Sombras", prof: "mining", tipo: "gather", reqSkill: 65, categoria: "Gemas",
    donde: "De vetas de estaño.", comoVender: "¡Gema estrella de nivel bajo! Ingeniería (gafas) y joyería la pelean." },
  { id: 1206, nombre: "Ágata musgosa", prof: "mining", tipo: "gather", reqSkill: 65, categoria: "Gemas",
    donde: "De vetas de estaño/plata.", comoVender: "Valiosa; si te cae una, véndela sola." },
  { id: 1705, nombre: "Piedra lunar inferior", prof: "mining", tipo: "gather", reqSkill: 75, categoria: "Gemas",
    donde: "De vetas de estaño/plata.", comoVender: "Demanda de joyería; precio alto por unidad." },
  { id: 1529, nombre: "Rubí estrella", prof: "mining", tipo: "gather", reqSkill: 125, categoria: "Gemas",
    donde: "De vetas de hierro/oro.", comoVender: "Gema cara; véndela individual, no satures." },
  { id: 7909, nombre: "Aguamarina", prof: "mining", tipo: "gather", reqSkill: 175, categoria: "Gemas",
    donde: "De vetas de mithril/veraplata.", comoVender: "Joyería/ingeniería alta; precio alto por unidad." },
];

// --------------------------------------------------------------------------
// HERBORISTERÍA (recolección)
// --------------------------------------------------------------------------
const HERBALISM: ProfItem[] = [
  { id: 2447, nombre: "Flor de paz", prof: "herbalism", tipo: "gather", reqSkill: 1, categoria: "Hierbas",
    donde: "Zonas iniciales por todos lados.", comoVender: "Barata pero muy pedida por alquimistas nuevos. Pilas de 20." },
  { id: 765, nombre: "Hoja de plata", prof: "herbalism", tipo: "gather", reqSkill: 1, categoria: "Hierbas",
    donde: "Zonas iniciales, cerca de árboles.", comoVender: "Alquimia baja; pilas de 20." },
  { id: 2449, nombre: "Terrónico", prof: "herbalism", tipo: "gather", reqSkill: 15, categoria: "Hierbas",
    donde: "Zonas 10–20.", comoVender: "Elixires de bajo nivel; pilas." },
  { id: 2453, nombre: "Hierba cardenal", prof: "herbalism", tipo: "gather", reqSkill: 100, categoria: "Hierbas",
    donde: "Zonas 10–30 por todos lados.", comoVender: "Muy pedida por alquimistas. Pilas de 20." },
  { id: 3820, nombre: "Alga estranguladora", prof: "herbalism", tipo: "gather", reqSkill: 85, categoria: "Hierbas",
    donde: "Bajo el agua en costas (Desolace, Arathi, Hillsbrad).", comoVender: "Elixir de agilidad y otros; buen vendedor." },
  { id: 3356, nombre: "Sangrerregia", prof: "herbalism", tipo: "gather", reqSkill: 125, categoria: "Hierbas",
    donde: "Arathi, Desolace, Tierras del Interior.", comoVender: "Elixires de estadísticas; vende en pilas." },
  { id: 3357, nombre: "Vidarraíz", prof: "herbalism", tipo: "gather", reqSkill: 150, categoria: "Hierbas",
    donde: "Orillas de ríos en Hillsbrad, Arathi, Tierras del Interior.", comoVender: "Pociones de sanación; demanda constante." },
  { id: 3358, nombre: "Mostacho de Khadgar", prof: "herbalism", tipo: "gather", reqSkill: 160, categoria: "Hierbas",
    donde: "Tierras del Interior, Hinterlands, Alterac.", comoVender: "Elixir de intelecto/maná; buena demanda." },
  { id: 3818, nombre: "Pálida", prof: "herbalism", tipo: "gather", reqSkill: 160, categoria: "Hierbas",
    donde: "Hillsbrad, Arathi (zonas boscosas).", comoVender: "Base de la Poción de invisibilidad; nicho que paga bien." },
  { id: 3821, nombre: "Espina de oro", prof: "herbalism", tipo: "gather", reqSkill: 170, categoria: "Hierbas",
    donde: "Arathi, Tierras del Interior, Desolace.", comoVender: "Para varios elixires; vende en pilas." },
  { id: 4625, nombre: "Flor de fuego", prof: "herbalism", tipo: "gather", reqSkill: 205, categoria: "Hierbas",
    donde: "Desolace, Tanaris, Garganta Abrasadora.", comoVender: "Elixires de fuego/resistencia; buen precio." },
  { id: 8831, nombre: "Loto cárdeno", prof: "herbalism", tipo: "gather", reqSkill: 210, categoria: "Hierbas",
    donde: "Zonas 40+: Tierras del Interior, Hinterlands, Feralas, Tanaris.", comoVender: "¡Hierba estrella! Base de pociones de maná. No satures." },
  { id: 8836, nombre: "Lágrimas de Arthas", prof: "herbalism", tipo: "gather", reqSkill: 220, categoria: "Hierbas",
    donde: "Tierras de la Peste del Este, Tierras del Interior.", comoVender: "Alquimia media-alta; demanda estable." },
  { id: 8838, nombre: "Solea", prof: "herbalism", tipo: "gather", reqSkill: 230, categoria: "Hierbas",
    donde: "Feralas, Tierras del Interior, Tanaris.", comoVender: "Muy demandada para consumibles; superventas." },
  { id: 8839, nombre: "Carolina", prof: "herbalism", tipo: "gather", reqSkill: 235, categoria: "Hierbas",
    donde: "Pantanos (Marisma Turbia).", comoVender: "Nicho (pociones específicas); precio alto por unidad." },
  { id: 13463, nombre: "Flor de ensueño", prof: "herbalism", tipo: "gather", reqSkill: 270, categoria: "Hierbas",
    donde: "Cumbres de Invierno, Marjal Revolcafango, Tierras de la Peste del Oeste.", comoVender: "Base de consumibles de raid; altísima demanda." },
  { id: 13464, nombre: "Salvia plateada de montaña", prof: "herbalism", tipo: "gather", reqSkill: 280, categoria: "Hierbas",
    donde: "Cumbres de Invierno, Burgo de Corona del Oeste, Silithus.", comoVender: "Flasks/elixires top; precio alto. Vende en pilas." },
];

// --------------------------------------------------------------------------
// DESUELLO (cueros; reqSkill aproxima el nivel de mob)
// --------------------------------------------------------------------------
const SKINNING: ProfItem[] = [
  { id: 2934, nombre: "Cuero gastado", prof: "skinning", tipo: "gather", reqSkill: 1, categoria: "Cueros",
    donde: "Bestias de zonas iniciales.", comoVender: "Barato; pilas de 20 para peleteros nuevos." },
  { id: 2318, nombre: "Cuero ligero", prof: "skinning", tipo: "gather", reqSkill: 1, categoria: "Cueros",
    donde: "Bestias nivel 5–25.", comoVender: "Superventas base de peletería. Pilas de 20, flujo constante." },
  { id: 2319, nombre: "Cuero mediano", prof: "skinning", tipo: "gather", reqSkill: 100, categoria: "Cueros",
    donde: "Bestias 20–35.", comoVender: "Buen vendedor; pilas de 20." },
  { id: 4234, nombre: "Cuero grueso", prof: "skinning", tipo: "gather", reqSkill: 150, categoria: "Cueros",
    donde: "Bestias 30–45.", comoVender: "Demanda media-alta; pilas de 20." },
  { id: 4304, nombre: "Cuero resistente", prof: "skinning", tipo: "gather", reqSkill: 200, categoria: "Cueros",
    donde: "Bestias 40–55.", comoVender: "Muy pedido para equipo de nivel medio-alto." },
  { id: 8170, nombre: "Cuero recio", prof: "skinning", tipo: "gather", reqSkill: 250, categoria: "Cueros",
    donde: "Bestias 50–60 (Un'Goro, Cumbres, Silithus).", comoVender: "Material de endgame de peletería; buen precio. Pilas." },
  { id: 15417, nombre: "Cuero recio grueso", prof: "skinning", tipo: "gather", reqSkill: 250, categoria: "Cueros",
    donde: "Devilsaurs de Un'Goro y bestias grandes 55+.", comoVender: "Caro; véndelo de a pocos." },
  { id: 15415, nombre: "Escama azul oscuro", prof: "skinning", tipo: "gather", reqSkill: 250, categoria: "Escamas",
    donde: "Dragontados/bestias escamosas de endgame.", comoVender: "Nicho de peletería de resistencia; precio alto." },
];

// --------------------------------------------------------------------------
// ALQUIMIA (crafteo)
// --------------------------------------------------------------------------
const ALCHEMY: ProfItem[] = [
  { id: 1710, nombre: "Poción de sanación superior", prof: "alchemy", tipo: "craft", reqSkill: 140, categoria: "Pociones",
    reagents: [{ id: 3357, qty: 1 }, { id: 3356, qty: 1 }],
    donde: "Crafteas: Vidarraíz + Sangrerregia.", comoVender: "Para leveleo; volumen alto, margen bajo." },
  { id: 3825, nombre: "Elixir de entereza inferior", prof: "alchemy", tipo: "craft", reqSkill: 175, categoria: "Elixires",
    donde: "Crafteas.", comoVender: "Buff de vida barato; se vende en pilas." },
  { id: 8949, nombre: "Elixir de agilidad", prof: "alchemy", tipo: "craft", reqSkill: 185, categoria: "Elixires",
    reagents: [{ id: 3820, qty: 1 }],
    donde: "Crafteas con Alga estranguladora.", comoVender: "Pícaros/cazadores/druidas felinos lo piden. Buen vendedor." },
  { id: 6149, nombre: "Poción de maná superior", prof: "alchemy", tipo: "craft", reqSkill: 205, categoria: "Pociones",
    reagents: [{ id: 8831, qty: 1 }, { id: 3356, qty: 1 }],
    donde: "Crafteas: Loto cárdeno + Sangrerregia.", comoVender: "SUPERVENTAS. Toda clase con maná la compra. Pilas de 5." },
  { id: 3928, nombre: "Poción de sanación excelente", prof: "alchemy", tipo: "craft", reqSkill: 215, categoria: "Pociones",
    reagents: [{ id: 3357, qty: 1 }, { id: 3356, qty: 1 }],
    donde: "Crafteas: Vidarraíz + Sangrerregia.", comoVender: "Muy demandada (mazmorras/PvP). Pilas de 5." },
  { id: 8951, nombre: "Elixir de defensa", prof: "alchemy", tipo: "craft", reqSkill: 215, categoria: "Elixires",
    donde: "Crafteas.", comoVender: "Tanques y PvP; demanda media-alta." },
  { id: 5634, nombre: "Poción de acción libre", prof: "alchemy", tipo: "craft", reqSkill: 225, categoria: "Pociones",
    donde: "Crafteas.", comoVender: "¡Muy pedida en PvP! De las mejores ventas de alquimia media." },
  { id: 13444, nombre: "Poción de maná sublime", prof: "alchemy", tipo: "craft", reqSkill: 260, categoria: "Pociones",
    reagents: [{ id: 13463, qty: 3 }],
    donde: "Crafteas con Flor de ensueño.", comoVender: "Consumible de raid: altísima demanda. Pilas de 5–20." },
  { id: 13446, nombre: "Poción de sanación sublime", prof: "alchemy", tipo: "craft", reqSkill: 275, categoria: "Pociones",
    donde: "Crafteas.", comoVender: "Superventas de endgame (raid/PvP). Pilas grandes." },
  { id: 13452, nombre: "Elixir de la mangosta", prof: "alchemy", tipo: "craft", reqSkill: 265, categoria: "Elixires",
    donde: "Crafteas.", comoVender: "El elixir top de DPS físico; muy demandado en raid." },
];

// --------------------------------------------------------------------------
// COCINA (crafteo)
// --------------------------------------------------------------------------
const COOKING: ProfItem[] = [
  { id: 3665, nombre: "Tortilla con un sabor curioso", prof: "cooking", tipo: "craft", reqSkill: 60, categoria: "Comida",
    donde: "Cocinas con huevos (de aves/kodos).", comoVender: "Buff de +Espíritu barato; vende a clases de maná." },
  { id: 6657, nombre: "Delicia sabrosa descarriada", prof: "cooking", tipo: "craft", reqSkill: 125, categoria: "Comida",
    reagents: [{ id: 6522, qty: 1 }],
    donde: "Cocinas con Pez descarriado (receta del libro de los Barrens).", comoVender: "Buff popular barato; venta constante. Pilas." },
  { id: 13851, nombre: "Costillas de lobo picantes", prof: "cooking", tipo: "craft", reqSkill: 225, categoria: "Comida",
    donde: "Cocinas con Costillar de lobo.", comoVender: "Comida de +Espíritu, popular para recuperar maná. Pilas." },
  { id: 13931, nombre: "Sopa de aletas nocturnas", prof: "cooking", tipo: "craft", reqSkill: 175, categoria: "Comida",
    donde: "Cocinas con Aletanegra nocturno (pesca nocturna).", comoVender: "Comida de +Espíritu top para sanadores; muy pedida en raid." },
  { id: 13928, nombre: "Calamares a la parrilla", prof: "cooking", tipo: "craft", reqSkill: 240, categoria: "Comida",
    donde: "Cocinas con Calamar de invierno.", comoVender: "Buff de +Agilidad; demanda de físicos (pícaros/guerreros)." },
  { id: 18045, nombre: "Filete de lobo tierno", prof: "cooking", tipo: "craft", reqSkill: 225, categoria: "Comida",
    donde: "Cocinas con Costillar de lobo tierno + Flor de ensueño.", comoVender: "Buff de +Espíritu/Resistencia; muy pedido en raid." },
];

// --------------------------------------------------------------------------
// PESCA (recolección)
// --------------------------------------------------------------------------
const FISHING: ProfItem[] = [
  { id: 6358, nombre: "Bocanegra graso", prof: "fishing", tipo: "gather", reqSkill: 1, categoria: "Pescado",
    donde: "Costas de Silverpine, Hillsbrad, Barrens, El Páramo.", comoVender: "Para 'Aceite de bocanegra' (alquimia). Pilas a alquimistas." },
  { id: 6289, nombre: "Pargo de lodo boquilargo crudo", prof: "fishing", tipo: "gather", reqSkill: 1, categoria: "Pescado",
    donde: "Aguas dulces de zonas iniciales.", comoVender: "Cocina de bajo nivel; valor bajo." },
  { id: 6308, nombre: "Siluro mostacherizo crudo", prof: "fishing", tipo: "gather", reqSkill: 55, categoria: "Pescado",
    donde: "Ríos/lagos de Hillsbrad, Arathi.", comoVender: "Cocina ('Bagre al vapor'); demanda media." },
  { id: 6317, nombre: "Furia del Loch Modan crudo", prof: "fishing", tipo: "gather", reqSkill: 55, categoria: "Pescado",
    donde: "Loch Modan y lagos similares.", comoVender: "Cocina; vende en pila." },
  { id: 6522, nombre: "Pez descarriado", prof: "fishing", tipo: "gather", reqSkill: 25, categoria: "Pescado",
    donde: "Oasis de los Barrens (Lushwater, Aguaturbia).", comoVender: "¡Pescado clave! Para 'Delicia sabrosa descarriada'. Crudo o cocinado." },
  { id: 13422, nombre: "Aletas de acero crudo", prof: "fishing", tipo: "gather", reqSkill: 175, categoria: "Pescado",
    donde: "Aguas de Cumbres de Invierno.", comoVender: "Cocina de buff; demanda de nivel alto." },
  { id: 13759, nombre: "Aletanegra nocturno crudo", prof: "fishing", tipo: "gather", reqSkill: 205, categoria: "Pescado",
    donde: "Lagos de noche (Feralas, Tierras de la Peste, Azshara).", comoVender: "Para la Sopa de aletas nocturnas (buff de maná top). Muy pedido." },
  { id: 13760, nombre: "Boca de fuego crudo", prof: "fishing", tipo: "gather", reqSkill: 205, categoria: "Pescado",
    donde: "Zonas de lava/fuego (Garganta Abrasadora, Un'Goro).", comoVender: "Alquimia (Aceite de boca de fuego); nicho que paga." },
];

// --------------------------------------------------------------------------
// PRIMEROS AUXILIOS (vendas; reagents = tela)
// --------------------------------------------------------------------------
const FIRSTAID: ProfItem[] = [
  { id: 1251, nombre: "Venda de lino", prof: "firstaid", tipo: "craft", reqSkill: 1, categoria: "Vendas",
    reagents: [{ id: 2589, qty: 1 }], donde: "Crafteas con Paño de lino.", comoVender: "Margen bajo; mejor vender la tela. Útil para subir skill." },
  { id: 3530, nombre: "Venda de lana", prof: "firstaid", tipo: "craft", reqSkill: 80, categoria: "Vendas",
    reagents: [{ id: 2592, qty: 1 }], donde: "Crafteas con Paño de lana.", comoVender: "Nicho; suele convenir vender la tela." },
  { id: 6450, nombre: "Venda de seda", prof: "firstaid", tipo: "craft", reqSkill: 150, categoria: "Vendas",
    reagents: [{ id: 4306, qty: 1 }], donde: "Crafteas con Paño de seda.", comoVender: "Demanda de PvP; vende en pilas si el paño está barato." },
  { id: 8544, nombre: "Venda de tejido mágico", prof: "firstaid", tipo: "craft", reqSkill: 210, categoria: "Vendas",
    donde: "Crafteas con Paño de tejido mágico.", comoVender: "PvP/raid; demanda estable." },
  { id: 14529, nombre: "Venda de tela rúnica", prof: "firstaid", tipo: "craft", reqSkill: 260, categoria: "Vendas",
    donde: "Crafteas con Tela rúnica.", comoVender: "Consumible de PvP/raid; se vende en pilas grandes." },
];

// --------------------------------------------------------------------------
// HERRERÍA (piedras de afilar = ventas base; reagents = piedra)
// --------------------------------------------------------------------------
const BLACKSMITHING: ProfItem[] = [
  { id: 2862, nombre: "Piedra de afilar burda", prof: "blacksmithing", tipo: "craft", reqSkill: 1, categoria: "Piedras de afilar",
    reagents: [{ id: 2835, qty: 1 }], donde: "Crafteas con Piedra férrea.", comoVender: "Consumible barato de físicos; venta constante." },
  { id: 2863, nombre: "Piedra de afilar basta", prof: "blacksmithing", tipo: "craft", reqSkill: 50, categoria: "Piedras de afilar",
    reagents: [{ id: 2836, qty: 1 }], donde: "Crafteas con Piedra burda.", comoVender: "Para armas de nivel bajo; pilas." },
  { id: 2871, nombre: "Piedra de afilar pesada", prof: "blacksmithing", tipo: "craft", reqSkill: 100, categoria: "Piedras de afilar",
    reagents: [{ id: 2838, qty: 1 }], donde: "Crafteas con Piedra pesada.", comoVender: "Físicos de nivel medio; demanda estable." },
  { id: 7966, nombre: "Piedra de afilar sólida", prof: "blacksmithing", tipo: "craft", reqSkill: 150, categoria: "Piedras de afilar",
    reagents: [{ id: 7912, qty: 1 }], donde: "Crafteas con Piedra sólida.", comoVender: "Buen vendedor para físicos 40+." },
  { id: 12404, nombre: "Piedra de afilar densa", prof: "blacksmithing", tipo: "craft", reqSkill: 200, categoria: "Piedras de afilar",
    reagents: [{ id: 12365, qty: 1 }], donde: "Crafteas con Piedra densa.", comoVender: "Consumible de físicos de endgame; muy pedida. Pilas." },
];

// --------------------------------------------------------------------------
// SASTRERÍA (bolsas/rollos; la tela se consigue como drop, ver FARM_ITEMS)
// --------------------------------------------------------------------------
const TAILORING: ProfItem[] = [
  { id: 2996, nombre: "Bala de paño de lino", prof: "tailoring", tipo: "craft", reqSkill: 1, categoria: "Balas de tela",
    reagents: [{ id: 2589, qty: 2 }], donde: "Crafteas con 2 Paño de lino.", comoVender: "Para otros sastres; margen pequeño sobre la tela." },
  { id: 2997, nombre: "Bala de paño de lana", prof: "tailoring", tipo: "craft", reqSkill: 60, categoria: "Balas de tela",
    reagents: [{ id: 2592, qty: 3 }], donde: "Crafteas con 3 Paño de lana.", comoVender: "Intermedio para sastrería; demanda media." },
  { id: 4305, nombre: "Bala de paño de seda", prof: "tailoring", tipo: "craft", reqSkill: 125, categoria: "Balas de tela",
    reagents: [{ id: 4306, qty: 3 }], donde: "Crafteas con 3 Paño de seda.", comoVender: "Muy usado por sastres; buen vendedor." },
  { id: 4339, nombre: "Bala de paño de tejido mágico", prof: "tailoring", tipo: "craft", reqSkill: 175, categoria: "Balas de tela",
    donde: "Crafteas con Paño de tejido mágico.", comoVender: "Para equipo de clóth 40+; demanda estable." },
  { id: 14048, nombre: "Bala de tela rúnica", prof: "tailoring", tipo: "craft", reqSkill: 250, categoria: "Balas de tela",
    donde: "Crafteas con Tela rúnica.", comoVender: "Base de todo el crafteo de endgame de sastrería; superventas." },
  { id: 4240, nombre: "Bolsa de lana", prof: "tailoring", tipo: "craft", reqSkill: 85, categoria: "Bolsas",
    donde: "Crafteas (bolsa de 8 huecos).", comoVender: "¡Las bolsas siempre se venden! Demanda altísima de alts nuevos." },
  { id: 4245, nombre: "Petate de seda pequeño", prof: "tailoring", tipo: "craft", reqSkill: 125, categoria: "Bolsas",
    donde: "Crafteas (bolsa de 10 huecos).", comoVender: "Superventas: bolsa de 10 muy pedida. Haz y vende en serie." },
  { id: 4250, nombre: "Petate de tejido mágico", prof: "tailoring", tipo: "craft", reqSkill: 175, categoria: "Bolsas",
    donde: "Crafteas (bolsa de 12 huecos).", comoVender: "Bolsa de 12: de lo más rentable de sastrería media. Siempre vende." },
];

// --------------------------------------------------------------------------
// PELETERÍA (kits de armadura; cuero = drop de desuello)
// --------------------------------------------------------------------------
const LEATHERWORKING: ProfItem[] = [
  { id: 2304, nombre: "Kit de armadura ligera", prof: "leatherworking", tipo: "craft", reqSkill: 1, categoria: "Kits de armadura",
    reagents: [{ id: 2318, qty: 1 }], donde: "Crafteas con Cuero ligero.", comoVender: "Mejora barata de armadura; venta constante a leveleadores." },
  { id: 15564, nombre: "Kit de armadura gruesa", prof: "leatherworking", tipo: "craft", reqSkill: 150, categoria: "Kits de armadura",
    reagents: [{ id: 4234, qty: 1 }], donde: "Crafteas con Cuero grueso.", comoVender: "Mejora de armadura de nivel medio; buena demanda." },
  { id: 19058, nombre: "Kit de armadura resistente", prof: "leatherworking", tipo: "craft", reqSkill: 250, categoria: "Kits de armadura",
    reagents: [{ id: 8170, qty: 2 }], donde: "Crafteas con 2 Cuero recio.", comoVender: "Mejora top de armadura para físicos; superventas de endgame." },
];

// --------------------------------------------------------------------------
// ENCANTAMIENTO (los MATERIALES de desencantar son lo que se vende)
// --------------------------------------------------------------------------
const ENCHANTING: ProfItem[] = [
  { id: 10940, nombre: "Polvo mágico", prof: "enchanting", tipo: "gather", reqSkill: 1, categoria: "Materiales de encantar",
    donde: "Desencanta objetos verdes/grises de nivel bajo.", comoVender: "¡Superventas! Todo encantador de bajo nivel lo compra. Pilas." },
  { id: 10978, nombre: "Esquirla reluciente pequeña", prof: "enchanting", tipo: "gather", reqSkill: 1, categoria: "Materiales de encantar",
    donde: "Desencanta objetos verdes con bonus.", comoVender: "Demanda constante para encantes de nivel bajo." },
  { id: 11083, nombre: "Polvo del alma", prof: "enchanting", tipo: "gather", reqSkill: 100, categoria: "Materiales de encantar",
    donde: "Desencanta verdes de nivel medio.", comoVender: "Encantes de nivel medio; buen vendedor." },
  { id: 11137, nombre: "Polvo de visión", prof: "enchanting", tipo: "gather", reqSkill: 150, categoria: "Materiales de encantar",
    donde: "Desencanta verdes de nivel medio-alto.", comoVender: "Demanda estable; pilas." },
  { id: 11176, nombre: "Polvo de ensueño", prof: "enchanting", tipo: "gather", reqSkill: 200, categoria: "Materiales de encantar",
    donde: "Desencanta verdes 40+.", comoVender: "Muy pedido para encantes buenos; vende en pilas." },
  { id: 16204, nombre: "Polvo de ilusión", prof: "enchanting", tipo: "gather", reqSkill: 250, categoria: "Materiales de encantar",
    donde: "Desencanta verdes de endgame (51–60).", comoVender: "Material top de encantes; altísima demanda de raiders. Pilas." },
  { id: 16202, nombre: "Esencia etérea menor", prof: "enchanting", tipo: "gather", reqSkill: 250, categoria: "Materiales de encantar",
    donde: "Desencanta verdes de endgame.", comoVender: "Para encantes de stats; muy demandada." },
  { id: 14344, nombre: "Esquirla brillante grande", prof: "enchanting", tipo: "gather", reqSkill: 250, categoria: "Materiales de encantar",
    donde: "Desencanta objetos azules de endgame.", comoVender: "¡Carísima! Encantes de arma top. Véndela individual." },
];

// --------------------------------------------------------------------------
// INGENIERÍA (crafteo)
// --------------------------------------------------------------------------
const ENGINEERING: ProfItem[] = [
  { id: 4357, nombre: "Pólvora férrea", prof: "engineering", tipo: "craft", reqSkill: 1, categoria: "Materiales",
    reagents: [{ id: 2835, qty: 1 }], donde: "Crafteas con Piedra férrea.", comoVender: "Base de explosivos; muchos la compran para no minar. Pilas." },
  { id: 4359, nombre: "Puñado de tornillos de cobre", prof: "engineering", tipo: "craft", reqSkill: 30, categoria: "Materiales",
    reagents: [{ id: 2840, qty: 1 }], donde: "Crafteas con barras de cobre.", comoVender: "Pieza básica; mejor úsala tú. Vende excedentes." },
  { id: 4358, nombre: "Dinamita férrea", prof: "engineering", tipo: "craft", reqSkill: 1, categoria: "Explosivos",
    reagents: [{ id: 4357, qty: 1 }, { id: 2589, qty: 1 }], donde: "Crafteas: Pólvora férrea + Paño de lino.", comoVender: "Explosivo barato para AoE/leveleo; pilas. Margen modesto." },
  { id: 4363, nombre: "Modulador de cobre", prof: "engineering", tipo: "craft", reqSkill: 90, categoria: "Materiales",
    donde: "Crafteas con cobre.", comoVender: "Pieza para bombas/dispositivos; demanda media." },
  { id: 10507, nombre: "Dinamita sólida", prof: "engineering", tipo: "craft", reqSkill: 175, categoria: "Explosivos",
    donde: "Crafteas con pólvora sólida.", comoVender: "Explosivo de nivel medio; demanda de leveleo/PvP. Pilas." },
  { id: 15993, nombre: "Granada de torio", prof: "engineering", tipo: "craft", reqSkill: 260, categoria: "Explosivos",
    donde: "Crafteas con torio + pólvora.", comoVender: "¡Aturde en PvP! Superventas de ingeniería de endgame. Pilas." },
];

// --------------------------------------------------------------------------
// FARMEO POR NIVEL (drops que cualquier clase puede vender; no ligados a skill
// de profesión, sino al nivel de personaje). minLevel = nivel sugerido.
// --------------------------------------------------------------------------
export interface FarmItem extends ProfItem {
  minLevel: number;
}

export const FARM_ITEMS: FarmItem[] = [
  { id: 2589, nombre: "Paño de lino", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 5, categoria: "Tela (drop de humanoides)",
    donde: "Humanoides nivel 5–25: Tirisfal, Silverpine, Barrens.", comoVender: "Primeros auxilios/sastres. Pilas de 20; flujo constante." },
  { id: 2592, nombre: "Paño de lana", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 20, categoria: "Tela (drop de humanoides)",
    donde: "Humanoides 20–35: Hillsbrad, Arathi, Desolace.", comoVender: "Buen vendedor; pilas de 20." },
  { id: 4306, nombre: "Paño de seda", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 30, categoria: "Tela (drop de humanoides)",
    donde: "Humanoides 30–45. ¡Monasterio Escarlata es ideal para AoE!", comoVender: "Alto valor y demanda. Pilas de 20." },
  { id: 4338, nombre: "Paño de tejido mágico", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 40, categoria: "Tela (drop de humanoides)",
    donde: "Humanoides 40+: Tierras del Interior, Hinterlands, Zul'Farrak.", comoVender: "Caro; demanda de sastres. Pilas de 20." },
  { id: 14047, nombre: "Tela rúnica", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 50, categoria: "Tela (drop de humanoides)",
    donde: "Humanoides 50–60: Tierras de la Peste, Dire Maul, Stratholme.", comoVender: "Superventas de endgame (sastrería/primeros auxilios). Pilas de 20." },
  { id: 7070, nombre: "Agua elemental", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 30, categoria: "Elementales",
    donde: "Elementales de agua: Hillsbrad, Arathi, Alterac, Feralas.", comoVender: "¡Nicho fuerte! Alquimia (pociones de maná). Buen precio/u." },
  { id: 7068, nombre: "Fuego elemental", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 45, categoria: "Elementales",
    donde: "Elementales de fuego: Garganta Abrasadora, Cráter de Un'Goro.", comoVender: "Alquimia/herrería; valioso." },
  { id: 7067, nombre: "Tierra elemental", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 40, categoria: "Elementales",
    donde: "Elementales de tierra: Picos Torcidos, Desolace.", comoVender: "Herrería/encantar; vende en pila." },
  { id: 7069, nombre: "Aire elemental", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 40, categoria: "Elementales",
    donde: "Elementales de aire: Páramos de Poniente, Mil Agujas.", comoVender: "Encantar/ingeniería; precio alto por unidad." },
  { id: 12803, nombre: "Esencia viva", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 50, categoria: "Elementales",
    donde: "Elementales 50+ (Un'Goro, Silithus).", comoVender: "Alquimia/herrería de endgame; muy demandada." },
  { id: 7972, nombre: "Tripa viscosa", prof: "farm", tipo: "gather", reqSkill: 0, minLevel: 35, categoria: "Varios (drop)",
    donde: "Limos/oozes de zonas 35+.", comoVender: "Para 'Aceite viscoso' (alquimia); nicho que paga bien." },
];

// --------------------------------------------------------------------------
// Índice por profesión
// --------------------------------------------------------------------------
export const PROF_ITEMS_BY_KEY: Record<string, ProfItem[]> = {
  mining: MINING,
  herbalism: HERBALISM,
  skinning: SKINNING,
  blacksmithing: BLACKSMITHING,
  leatherworking: LEATHERWORKING,
  tailoring: TAILORING,
  engineering: ENGINEERING,
  alchemy: ALCHEMY,
  enchanting: ENCHANTING,
  cooking: COOKING,
  fishing: FISHING,
  firstaid: FIRSTAID,
};

export const ALL_PROF_ITEMS: ProfItem[] = Object.values(PROF_ITEMS_BY_KEY).flat();

export type { Reagent };
