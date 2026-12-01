// ===========================================================================
// Núcleo PURO del calculador de crafteo (sin BD ni HTML, para poder testearlo).
//
// Idea: comprar los materiales en la Casa, craftear y revender el producto.
//   coste      = Σ (precio_unitario_del_material × cantidad)
//   neto       = precio_venta × (1 − comisión de la Casa)     (vender paga, comprar no)
//   margen/u   = neto − coste
// Solo merece la pena si margen > 0. Igual que Flips/Arbitraje, los números son
// NETOS (ya descuentan la comisión). Yield asumido = 1 unidad por crafteo.
// ===========================================================================

export interface ReagentLike {
  id: number;
  qty: number;
}

export interface CostLine {
  id: number;
  qty: number;
  unit: number; // precio unitario en cobre
}

export interface CostResult {
  cost: number; // coste total de materiales en cobre (redondeado)
  missing: number[]; // ids de materiales sin precio (no se pudo valuar)
  lines: CostLine[]; // desglose de los materiales que SÍ tienen precio
}

/**
 * Suma el coste de los materiales. `priceOf` devuelve el precio unitario en
 * cobre, o null/0 si no hay precio para ese material (entonces se marca como
 * "falta" y la receta no se puede valuar del todo).
 */
export function reagentCost(
  reagents: ReagentLike[],
  priceOf: (id: number) => number | null
): CostResult {
  let cost = 0;
  const missing: number[] = [];
  const lines: CostLine[] = [];
  for (const r of reagents) {
    const unit = priceOf(r.id);
    if (unit == null || unit <= 0) {
      missing.push(r.id);
      continue;
    }
    cost += unit * r.qty;
    lines.push({ id: r.id, qty: r.qty, unit });
  }
  return { cost: Math.round(cost), missing, lines };
}

export interface CraftMargin {
  net: number; // lo que cobras tras la comisión de la Casa
  margin: number; // neto − coste de materiales
  marginPct: number; // margen sobre el coste (0.5 = 50%)
}

/**
 * Margen neto de craftear y revender una unidad.
 * @param sell  precio de venta BRUTO sugerido (antes de comisión), en cobre
 * @param cost  coste total de los materiales, en cobre
 * @param ahCut comisión de la Casa como fracción (0.05 = 5%)
 */
export function craftMargin(sell: number, cost: number, ahCut: number): CraftMargin {
  const cut = Math.min(Math.max(ahCut, 0), 1); // acota [0,1] por seguridad
  const net = Math.round(sell * (1 - cut));
  const margin = net - cost;
  const marginPct = cost > 0 ? margin / cost : 0;
  return { net, margin, marginPct };
}

/**
 * "Tiro largo": margen desorbitado con poca liquidez en la venta → probablemente
 * un listado caro aislado que casi nunca se vende. No se oculta, se marca y se
 * manda al fondo (misma filosofía que el Arbitraje).
 */
export function isLongshot(
  marginPct: number,
  sellListings: number,
  pctThresh = 3,
  listThresh = 4
): boolean {
  return marginPct >= pctThresh && sellListings < listThresh;
}
