// Catálogo personalizado para un MAGO NO-MUERTO con
//   Ingeniería 100 · Minería 80 · Pesca 170   (servidor Classic Vanilla 1.60.1)
// Todos los IDs y nombres verificados contra la API de Forever (static-forever-us, es_MX).
//
// "enTuNivel" = lo puedes recolectar/craftear con tus niveles actuales.
// "donde" = dónde conseguirlo.  "comoVender" = cómo/cuándo venderlo.

export type Categoria =
  | "Minería · menas y barras"
  | "Minería · piedra"
  | "Minería · gemas"
  | "Pesca"
  | "Mago · tela (farmeo AoE)"
  | "Mago · elementales"
  | "Ingeniería · crafteo"
  | "Herboristería · hierbas"
  | "Alquimia · pociones y elixires"
  | "Cocina";

export interface CatalogItem {
  id: number;
  nombre: string;
  categoria: Categoria | string; // dinámica en perfiles generados
  enTuNivel: boolean;
  donde: string;
  comoVender: string;
  // Opcionales (perfiles data-driven): permiten calcular margen de crafteo.
  reqSkill?: number;
  tipo?: "gather" | "craft";
  reagents?: { id: number; qty: number }[];
}

// Catálogo del Mago No-muerto (Minería / Pesca / Ingeniería + farmeo de clase).
export const CATALOG_MAGO: CatalogItem[] = [
  // ─────────────── MINERÍA: menas y barras ───────────────
  { id: 2770, nombre: "Mena de cobre", categoria: "Minería · menas y barras", enTuNivel: true,
    donde: "Vetas de cobre: Tirisfal, Silverpine, Mulgore, Durotar, Barrens norte.",
    comoVender: "Pilas de 10–20. Barata/u pero demanda enorme de herreros e ingenieros nuevos." },
  { id: 2840, nombre: "Barra de cobre", categoria: "Minería · menas y barras", enTuNivel: true,
    donde: "Funde la mena de cobre en una fragua (1 mena = 1 barra).",
    comoVender: "Compara: si la barra vale más que la mena, funde y vende barras." },
  { id: 2771, nombre: "Mena de estaño", categoria: "Minería · menas y barras", enTuNivel: true,
    donde: "Vetas de estaño (minería 65+): Silverpine, Hillsbrad, Alterac, Barrens.",
    comoVender: "Más valiosa que el cobre. Pilas de 10–20." },
  { id: 3576, nombre: "Barra de estaño", categoria: "Minería · menas y barras", enTuNivel: true,
    donde: "Funde mena de estaño.",
    comoVender: "Clave para fabricar bronce; vende a herreros/ingenieros." },
  { id: 2841, nombre: "Barra de bronce", categoria: "Minería · menas y barras", enTuNivel: true,
    donde: "Funde 1 barra de cobre + 1 de estaño (requiere receta de fundición de bronce).",
    comoVender: "Muy demandada. Si compras mena barata, fundir bronce deja buen margen." },
  { id: 2775, nombre: "Mena de plata", categoria: "Minería · menas y barras", enTuNivel: true,
    donde: "Vetas de plata (minería 75+), raras, junto a las de estaño.",
    comoVender: "Poca oferta = buen precio. Vende de a pocas, no satures." },
  { id: 2842, nombre: "Barra de plata", categoria: "Minería · menas y barras", enTuNivel: true,
    donde: "Funde mena de plata.",
    comoVender: "Joyería/ingeniería la piden; vende por unidad." },

  // ─────────────── MINERÍA: piedra ───────────────
  { id: 2835, nombre: "Piedra férrea", categoria: "Minería · piedra", enTuNivel: true,
    donde: "Sale junto con la mena al minar vetas de cobre.",
    comoVender: "Ingeniería (pólvora) y herrería la usan. Pilas grandes." },
  { id: 2836, nombre: "Piedra burda", categoria: "Minería · piedra", enTuNivel: true,
    donde: "Sale al minar vetas de estaño.",
    comoVender: "Para pólvora burda y herrería; demanda estable." },
  { id: 2838, nombre: "Piedra pesada", categoria: "Minería · piedra", enTuNivel: true,
    donde: "Sale al minar hierro/plata (vetas de más nivel).",
    comoVender: "Más valiosa; guárdala y vende en pila." },

  // ─────────────── MINERÍA: gemas (caen al minar, sin skill extra) ───────────────
  { id: 774, nombre: "Malaquita", categoria: "Minería · gemas", enTuNivel: true,
    donde: "De vetas de cobre.",
    comoVender: "Joyería/ingeniería de bajo nivel; de a una o pocas." },
  { id: 818, nombre: "Ojo de tigre", categoria: "Minería · gemas", enTuNivel: true,
    donde: "De vetas de cobre.",
    comoVender: "Mejor que la malaquita; no satures, vende de a pocas." },
  { id: 1210, nombre: "Gema de las Sombras", categoria: "Minería · gemas", enTuNivel: true,
    donde: "De vetas de estaño.",
    comoVender: "¡Tu gema estrella! Ingeniería (gafas) y joyería la pelean. Vende individual." },
  { id: 1206, nombre: "Ágata musgosa", categoria: "Minería · gemas", enTuNivel: false,
    donde: "De vetas de estaño/plata (sale poco en tu rango).",
    comoVender: "Valiosa; si te cae una, véndela sola." },
  { id: 1705, nombre: "Piedra lunar inferior", categoria: "Minería · gemas", enTuNivel: false,
    donde: "De vetas de estaño/plata (ocasional).",
    comoVender: "Demanda de joyería; precio alto por unidad." },

  // ─────────────── PESCA (Pesca 170) ───────────────
  { id: 6522, nombre: "Pez descarriado", categoria: "Pesca", enTuNivel: true,
    donde: "Oasis de los Barrens (Lushwater, Aguaturbia). Pesca en los charcos del oasis.",
    comoVender: "¡TU MEJOR PESCADO! Para 'Delicia sabrosa descarriada' (buff). Se vende muy bien crudo o cocinado." },
  { id: 6358, nombre: "Bocanegra graso", categoria: "Pesca", enTuNivel: true,
    donde: "Costas de Silverpine, Hillsbrad, Barrens, El Páramo.",
    comoVender: "Para 'Aceite de bocanegra' (alquimia). Vende pilas a alquimistas." },
  { id: 6289, nombre: "Pargo de lodo boquilargo crudo", categoria: "Pesca", enTuNivel: true,
    donde: "Aguas dulces de zonas iniciales.",
    comoVender: "Cocina de bajo nivel; valor bajo, vende en pila o cocínalo para subir cocina." },
  { id: 6308, nombre: "Siluro mostacherizo crudo", categoria: "Pesca", enTuNivel: true,
    donde: "Ríos/lagos de Hillsbrad, Arathi.",
    comoVender: "Cocina ('Bagre al vapor'); demanda media." },
  { id: 6317, nombre: "Furia del Loch Modan crudo", categoria: "Pesca", enTuNivel: true,
    donde: "Loch Modan y lagos similares.",
    comoVender: "Cocina; vende en pila." },

  // ─────────────── MAGO: tela (AoE a humanoides) — tu ingreso #1 ───────────────
  { id: 2589, nombre: "Paño de lino", categoria: "Mago · tela (farmeo AoE)", enTuNivel: true,
    donde: "Humanoides nivel 5–25: Tirisfal, Silverpine, Barrens.",
    comoVender: "Primeros auxilios/sastres. Pilas de 20; flujo constante." },
  { id: 2592, nombre: "Paño de lana", categoria: "Mago · tela (farmeo AoE)", enTuNivel: true,
    donde: "Humanoides 20–35: Hillsbrad, Arathi, Desolace.",
    comoVender: "Buen vendedor; pilas de 20." },
  { id: 4306, nombre: "Paño de seda", categoria: "Mago · tela (farmeo AoE)", enTuNivel: true,
    donde: "Humanoides 30–45. ¡Monasterio Escarlata es ideal para AoE de mago!",
    comoVender: "Alto valor y demanda (sastres/primeros auxilios). Pilas de 20." },
  { id: 4338, nombre: "Paño de tejido mágico", categoria: "Mago · tela (farmeo AoE)", enTuNivel: false,
    donde: "Humanoides 40+ (si subes nivel): Tierras del Interior, Hinterlands.",
    comoVender: "Caro; véndelo cuando llegues a esos niveles." },

  // ─────────────── MAGO: elementales (kiteo/AoE) ───────────────
  { id: 7070, nombre: "Agua elemental", categoria: "Mago · elementales", enTuNivel: true,
    donde: "Elementales de agua: Hillsbrad, Arathi, Alterac, Feralas. Un mago los kitea genial.",
    comoVender: "¡Nicho fuerte! Alquimia (pociones de maná). Alta demanda, buen precio/u." },
  { id: 7068, nombre: "Fuego elemental", categoria: "Mago · elementales", enTuNivel: false,
    donde: "Elementales de fuego: Garganta Abrasadora, Cráter de Un'Goro.",
    comoVender: "Alquimia/herrería; valioso si llegas a esas zonas." },
  { id: 7067, nombre: "Tierra elemental", categoria: "Mago · elementales", enTuNivel: false,
    donde: "Elementales de tierra: Picos Torcidos, Desolace.",
    comoVender: "Herrería/encantar; vende en pila." },
  { id: 7069, nombre: "Aire elemental", categoria: "Mago · elementales", enTuNivel: false,
    donde: "Elementales de aire: Páramos de Poniente, Mil Agujas.",
    comoVender: "Encantar/ingeniería; precio alto por unidad." },

  // ─────────────── INGENIERÍA (Ing. 100): vende excedentes, consume tu cobre ───────────────
  { id: 4358, nombre: "Dinamita férrea", categoria: "Ingeniería · crafteo", enTuNivel: true,
    donde: "Crafteas: 1 Pólvora férrea + 1 Paño de lino.",
    comoVender: "Explosivo barato para AoE/leveleo; vende en pila. Margen modesto." },
  { id: 4360, nombre: "Bomba de cobre férrea", categoria: "Ingeniería · crafteo", enTuNivel: true,
    donde: "Crafteas con cobre + pólvora (ing. ~75).",
    comoVender: "Aturde en PvP/AoE; nicho. Vende de a pocas." },
  { id: 4361, nombre: "Tubo de cobre", categoria: "Ingeniería · crafteo", enTuNivel: true,
    donde: "Crafteas: barras de cobre (ing. ~100).",
    comoVender: "Pieza intermedia para miras/armas; otros ingenieros la compran." },
  { id: 4363, nombre: "Modulador de cobre", categoria: "Ingeniería · crafteo", enTuNivel: true,
    donde: "Crafteas con cobre (ing. ~90).",
    comoVender: "Pieza para bombas/dispositivos; demanda media." },
  { id: 4359, nombre: "Puñado de tornillos de cobre", categoria: "Ingeniería · crafteo", enTuNivel: true,
    donde: "Crafteas: barras de cobre (ing. bajo).",
    comoVender: "Pieza básica; mejor úsala tú. Vende excedentes en pila." },
  { id: 4357, nombre: "Pólvora férrea", categoria: "Ingeniería · crafteo", enTuNivel: true,
    donde: "Crafteas: 1 Piedra férrea (ing. 1+).",
    comoVender: "Base de explosivos; muchos la compran para no minar piedra. Pilas." },
];
