import { test } from "node:test";
import assert from "node:assert/strict";
import { reagentCost, craftMargin, isLongshot } from "../src/crafting-core.js";

// ---------------------------------------------------------------------------
// reagentCost: suma precio×cantidad, marca los materiales sin precio.
// ---------------------------------------------------------------------------
test("reagentCost suma precio × cantidad de cada material", () => {
  // 1 barra de cobre a 50c + 1 de estaño a 80c = 130c
  const precios: Record<number, number> = { 2840: 50, 3576: 80 };
  const r = reagentCost(
    [
      { id: 2840, qty: 1 },
      { id: 3576, qty: 1 },
    ],
    (id) => precios[id] ?? null
  );
  assert.equal(r.cost, 130);
  assert.deepEqual(r.missing, []);
  assert.equal(r.lines.length, 2);
});

test("reagentCost respeta cantidades mayores a 1", () => {
  const r = reagentCost([{ id: 7, qty: 5 }], () => 20);
  assert.equal(r.cost, 100);
});

test("reagentCost marca como 'falta' el material sin precio (null o <=0)", () => {
  const precios: Record<number, number> = { 1: 100 };
  const r = reagentCost(
    [
      { id: 1, qty: 2 }, // 200
      { id: 2, qty: 1 }, // sin precio -> falta
      { id: 3, qty: 1 }, // precio 0 -> falta
    ],
    (id) => (id === 3 ? 0 : precios[id] ?? null)
  );
  assert.equal(r.cost, 200);
  assert.deepEqual(r.missing, [2, 3]);
  assert.equal(r.lines.length, 1);
});

test("reagentCost redondea el coste total", () => {
  const r = reagentCost([{ id: 1, qty: 3 }], () => 33.3);
  assert.equal(r.cost, 100); // 99.9 -> 100
});

// ---------------------------------------------------------------------------
// craftMargin: descuenta la comisión de la Casa sobre la VENTA, no la compra.
// ---------------------------------------------------------------------------
test("craftMargin descuenta la comisión y calcula margen neto", () => {
  // Vendes a 1000c con 5% de comisión -> cobras 950c; materiales 600c -> margen 350c
  const m = craftMargin(1000, 600, 0.05);
  assert.equal(m.net, 950);
  assert.equal(m.margin, 350);
  assert.ok(Math.abs(m.marginPct - 350 / 600) < 1e-9);
});

test("craftMargin puede dar margen negativo (no conviene craftear)", () => {
  const m = craftMargin(1000, 980, 0.05);
  assert.equal(m.net, 950);
  assert.equal(m.margin, -30); // pierdes dinero
});

test("craftMargin con comisión 0 devuelve la venta íntegra", () => {
  const m = craftMargin(500, 200, 0);
  assert.equal(m.net, 500);
  assert.equal(m.margin, 300);
});

test("craftMargin acota una comisión fuera de rango", () => {
  assert.equal(craftMargin(100, 0, 2).net, 0); // cut->1
  assert.equal(craftMargin(100, 0, -1).net, 100); // cut->0
});

test("craftMargin con coste 0 no divide por cero", () => {
  const m = craftMargin(100, 0, 0.05);
  assert.equal(m.marginPct, 0);
});

// ---------------------------------------------------------------------------
// isLongshot: margen enorme + poca liquidez = sospechoso.
// ---------------------------------------------------------------------------
test("isLongshot marca margen enorme con pocos listados", () => {
  assert.equal(isLongshot(5, 2), true); // 500% con 2 a la venta
});

test("isLongshot NO marca un margen sano con liquidez", () => {
  assert.equal(isLongshot(0.4, 10), false);
  assert.equal(isLongshot(5, 10), false); // margen alto pero hay mercado
  assert.equal(isLongshot(0.4, 1), false); // poca liquidez pero margen normal
});
