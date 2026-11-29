// Sparkline SVG en línea (serie temporal de una sola serie).
// Línea fina de 2px con punto final; color por dirección (verde sube / rojo baja /
// gris estable). El % de tendencia va aparte en texto, así la identidad no depende
// solo del color.
const UP = "#8fd14f";
const DOWN = "#e06c54";
const FLAT = "#9a8f7a";

export function sparklineSvg(
  values: (number | null | undefined)[],
  opts: { w?: number; h?: number } = {}
): string {
  const w = opts.w ?? 104;
  const h = opts.h ?? 26;
  const pad = 3;
  const pts = values.filter((v): v is number => v != null && v > 0);
  if (pts.length < 2) {
    return `<span class="muted" style="font-size:11px">sin histórico</span>`;
  }
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const span = max - min || 1;
  const n = pts.length;
  const x = (i: number) => pad + (i / (n - 1)) * (w - 2 * pad);
  const y = (v: number) => h - pad - ((v - min) / span) * (h - 2 * pad);
  const d = pts.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(" ");

  const change = (pts[n - 1] - pts[0]) / (pts[0] || 1);
  const color = Math.abs(change) < 0.02 ? FLAT : change > 0 ? UP : DOWN;
  const lx = x(n - 1).toFixed(1);
  const ly = y(pts[n - 1]).toFixed(1);

  return (
    `<svg class="spark" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" role="img" aria-label="evolución del precio (${n} puntos)">` +
    `<path d="${d}" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>` +
    `<circle cx="${lx}" cy="${ly}" r="2.4" fill="${color}"/>` +
    `</svg>`
  );
}
