import { test } from "node:test";
import assert from "node:assert/strict";
import {
  cleanSaleName,
  parseSaleLine,
  coinsToCopper,
  GOLD_SANITY_CAP,
} from "../src/sanitize.js";

// ---------------------------------------------------------------------------
// cleanSaleName: quita el prefijo del icono, la cola "Cantidad recibida…" y
// números sueltos, sin estropear los nombres buenos.
// ---------------------------------------------------------------------------
test("cleanSaleName quita el prefijo corto del icono del OCR", () => {
  assert.equal(cleanSaleName("AB Paño de lana"), "Paño de lana");
  assert.equal(cleanSaleName("FE Paño de seda"), "Paño de seda");
  assert.equal(cleanSaleName("w Barra de estaño"), "Barra de estaño");
  assert.equal(cleanSaleName("7 Modulador de cobre"), "Modulador de cobre");
  assert.equal(cleanSaleName("4 Hoguera básica"), "Hoguera básica");
  assert.equal(cleanSaleName("FED Tubo de bronce"), "Tubo de bronce"); // prefijo de 3
  assert.equal(cleanSaleName("Eg Barra de bronce"), "Barra de bronce");
});

test("cleanSaleName conserva nombres de ítem con guion y ñ/acentos", () => {
  assert.equal(cleanSaleName("8 Muñeco-diana"), "Muñeco-diana");
  assert.equal(cleanSaleName("MI Cuero grueso"), "Cuero grueso");
  assert.equal(cleanSaleName("EJ Madeja de paño rúnico"), "Madeja de paño rúnico");
});

test("cleanSaleName corta la cola 'Cantidad recibida …' y el número suelto", () => {
  assert.equal(
    cleanSaleName("RO Paño de seda 18 Cantidad recibida 158 448 57m"),
    "Paño de seda"
  );
  assert.equal(
    cleanSaleName("E Seda de araña Cantidad recibida 148 08 59m"),
    "Seda de araña"
  );
  assert.equal(
    cleanSaleName("el Came misteriosa Cantidad recibida  20 908 om"),
    "Came misteriosa"
  );
});

test("cleanSaleName NO toca un nombre ya limpio (sin falsos positivos)", () => {
  for (const ok of [
    "Paño de lana",
    "Barra de bronce",
    "Cuero grueso",
    "Mena de hierro",
    "Anguila escama pétrea",
  ]) {
    assert.equal(cleanSaleName(ok), ok);
  }
});

test("cleanSaleName con entrada vacía o solo-basura no revienta", () => {
  assert.equal(cleanSaleName(""), "");
  assert.equal(cleanSaleName("   "), "");
  // Si todo es un token corto sin palabra de verdad, devuelve el original.
  assert.equal(cleanSaleName("AB"), "AB");
});

// ---------------------------------------------------------------------------
// parseSaleLine: mapeo de monedas desde la derecha, recorte de plata/cobre,
// tope del oro, cantidad y descarte de líneas que no son "Vendido".
// ---------------------------------------------------------------------------
test("parseSaleLine ignora líneas que no son 'Vendido'", () => {
  assert.equal(parseSaleLine("Comprado algo x2 por 3p"), null);
  assert.equal(parseSaleLine(""), null);
  assert.equal(parseSaleLine("Cantidad recibida 5p"), null);
});

test("parseSaleLine lee nombre, cantidad y monedas (o/p/c desde la derecha)", () => {
  const r = parseSaleLine("Vendido: Paño de lana x15 Cantidad recibida 31 8");
  assert.ok(r);
  assert.equal(r!.name, "Paño de lana");
  assert.equal(r!.qty, 15);
  assert.equal(r!.g, 0);
  assert.equal(r!.p, 31);
  assert.equal(r!.c, 8);
});

test("parseSaleLine: un solo número tras 'recibida' es plata", () => {
  const r = parseSaleLine("Vendido Barra de bronce x18 Cantidad recibida 49");
  assert.ok(r);
  assert.equal(r!.p, 49);
  assert.equal(r!.c, 0);
  assert.equal(r!.g, 0);
});

test("parseSaleLine: tres números = oro/plata/cobre", () => {
  const r = parseSaleLine("Vendido Madeja de paño rúnico x2 Cantidad recibida 3 5 25");
  assert.ok(r);
  assert.equal(r!.g, 3);
  assert.equal(r!.p, 5);
  assert.equal(r!.c, 25);
});

test("parseSaleLine recorta plata/cobre pegados por el icono (>=100)", () => {
  // El OCR pegó el icono: plata 619 -> 61, cobre 308 -> 30.
  const r = parseSaleLine("Vendido Mena de hierro x5 Cantidad recibida 619 308");
  assert.ok(r);
  assert.equal(r!.p, 61);
  assert.equal(r!.c, 30);
});

test("parseSaleLine aplica el tope de cordura del oro (basura del OCR -> 0)", () => {
  // "148 08 59" -> g=148 (imposible) -> 0 por el tope.
  const r = parseSaleLine("Vendido Seda de araña Cantidad recibida 148 08 59");
  assert.ok(r);
  assert.equal(r!.name, "Seda de araña");
  assert.equal(r!.g, 0);
  assert.ok(GOLD_SANITY_CAP === 100);
});

test("parseSaleLine quita el prefijo del icono también al parsear", () => {
  const r = parseSaleLine("Vendido: AB Paño de lana x15 Cantidad recibida 31 8");
  assert.ok(r);
  assert.equal(r!.name, "Paño de lana");
});

test("parseSaleLine sin cantidad explícita usa qty=1", () => {
  const r = parseSaleLine("Vendido Fuego elemental Cantidad recibida 47 78");
  assert.ok(r);
  assert.equal(r!.qty, 1);
});

// ---------------------------------------------------------------------------
// coinsToCopper
// ---------------------------------------------------------------------------
test("coinsToCopper convierte o/p/c a cobre total", () => {
  assert.equal(coinsToCopper(0, 31, 8), 3108);
  assert.equal(coinsToCopper(1, 0, 0), 10000);
  assert.equal(coinsToCopper(2, 50, 99), 25099);
  assert.equal(coinsToCopper(0, 0, 0), 0);
});
