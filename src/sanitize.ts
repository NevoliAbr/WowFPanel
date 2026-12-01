// Lógica PURA de saneado de las ventas leídas por OCR. Sin efectos secundarios
// ni dependencias (no importa config ni la BD) para poder testearla aislada.
// `db.ts` (servidor) y el parser cliente de `ventas.ts` comparten estas reglas.

const LETTERS = "A-Za-zÁÉÍÓÚáéíóúÑñ";

/**
 * Limpia los restos que deja el OCR en el nombre del ítem:
 *  - la cola "Cantidad recibida…",
 *  - el prefijo corto del icono ("AB Paño", "w Barra", "7 Modulador"): 1-3
 *    caracteres sueltos seguidos de una palabra de verdad (>=4 letras),
 *  - un número suelto pegado al final.
 * Nunca deja el nombre vacío: si todo era basura, devuelve el original recortado.
 */
export function cleanSaleName(raw: string): string {
  const orig = (raw || "").trim();
  let s = orig.split(/\s*(?:cantidad|recibida)/i)[0];
  s = s.replace(new RegExp(`[^0-9${LETTERS}'\\s-]`, "g"), " ").replace(/\s+/g, " ").trim();
  s = s.replace(new RegExp(`^[0-9${LETTERS}]{1,3}\\s+(?=[${LETTERS}]{4,})`), "");
  s = s.replace(/[\s-]*\b\d+\s*$/, "").trim();
  return s || orig;
}

export interface ParsedSale {
  name: string;
  qty: number;
  g: number;
  p: number;
  c: number;
}

/**
 * Convierte UNA línea del OCR en una venta, o null si no es una línea "Vendido".
 * WoW muestra oro·plata·cobre de izq. a der. pero OMITE las monedas en 0, así que
 * los números se mapean desde la DERECHA: el último es cobre, el anterior plata y
 * lo que quede, oro. Plata y cobre siempre son 0..99 (si el OCR pegó el icono como
 * dígito de más, se recorta). Tope de cordura: ninguna pila de materiales se vende
 * por más de 100 oro (la meta entera del dueño), así que un oro >100 es casi seguro
 * basura del OCR → se deja en 0 para que salte a la vista en la tabla de revisión.
 * OJO: el OCR de monedas es imperfecto; el tope solo frena disparates, hay que
 * revisar la tabla antes de guardar.
 */
export const GOLD_SANITY_CAP = 100;
export function parseSaleLine(line: string): ParsedSale | null {
  const ln = line || "";
  if (!/endido/i.test(ln)) return null; // "Vendido"
  const rest = ln.replace(/^.*?endido[:\s]*/i, "");
  let qty = 1;
  const qm = rest.match(/x\s*(\d+)/i);
  if (qm) qty = parseInt(qm[1], 10);
  let name = rest
    .split(/x\s*\d+|cantidad|recibida/i)[0]
    .replace(new RegExp(`[^0-9${LETTERS}'\\s-]`, "g"), "")
    .replace(/\s+/g, " ")
    .trim();
  name = name.replace(new RegExp(`^[0-9${LETTERS}]{1,3}\\s+(?=[${LETTERS}]{4,})`), "");
  name = name.replace(/[\s-]*\b\d+\s*$/, "").trim();

  const after = ln.split(/recibida/i)[1] ?? ln;
  const nums = (after.match(/\d+/g) || []).map(Number);
  let g = 0,
    p = 0,
    c = 0;
  if (nums.length === 1) {
    p = nums[0];
  } else if (nums.length >= 2) {
    c = nums[nums.length - 1];
    p = nums[nums.length - 2];
    if (nums.length >= 3) g = nums[nums.length - 3];
  }
  while (p >= 100) p = Math.floor(p / 10);
  while (c >= 100) c = Math.floor(c / 10);
  if (g > GOLD_SANITY_CAP) g = 0;

  if (!name) return null;
  return { name, qty, g, p, c };
}

/** Oro/plata/cobre → cobre total (100 cobre = 1 plata, 100 plata = 1 oro). */
export function coinsToCopper(g: number, p: number, c: number): number {
  return Math.round((g || 0) * 10000 + (p || 0) * 100 + (c || 0));
}
