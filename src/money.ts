// ---------------------------------------------------------------------------
// Entrada de dinero estilo WoW (oro / plata / cobre) para los limitadores de
// presupuesto. La plata y el cobre se topan en 99 (1o = 100p, 1p = 100c).
// Todo el estado interno sigue siendo en COBRE, así los valores guardados en
// localStorage de versiones anteriores siguen funcionando.
// ---------------------------------------------------------------------------

/** HTML del rango "entre [o p c] y [o p c]". `prefix` debe ser único por widget. */
export function moneyRangeHtml(prefix: string): string {
  const field = (side: "min" | "max") => `
      <span class="mny">
        <input id="${prefix}_${side}_o" class="mo" type="number" min="0" step="1" placeholder="0" inputmode="numeric"><i>o</i>
        <input id="${prefix}_${side}_p" type="number" min="0" max="99" step="1" placeholder="0" inputmode="numeric"><i>p</i>
        <input id="${prefix}_${side}_c" type="number" min="0" max="99" step="1" placeholder="0" inputmode="numeric"><i>c</i>
      </span>`;
  return `<span class="brange">o entre${field("min")} y${field("max")}</span>`;
}

/** CSS de los cuadros o/p/c. Se inyecta una vez por página (usa las vars del tema). */
export const MONEY_CSS = `
  .brange .mny{display:inline-flex;align-items:center;gap:1px;background:#0e0a06;border:1px solid var(--line);border-radius:7px;padding:2px 5px}
  .brange .mny:focus-within{border-color:var(--gold)}
  .brange .mny input{width:30px;border:0;background:transparent;color:var(--text);padding:3px 0;font-size:13px;text-align:right;outline:none;-moz-appearance:textfield}
  .brange .mny input.mo{width:48px}
  .brange .mny input::-webkit-outer-spin-button,.brange .mny input::-webkit-inner-spin-button{-webkit-appearance:none;margin:0}
  .brange .mny i{font-style:normal;color:var(--gold2);font-weight:700;font-size:11px;margin:0 5px 0 1px}
  @media(max-width:720px){ .brange .mny input{padding:6px 0} }`;

/** Funciones globales del input de dinero. Se inyecta una vez por página. */
export const MONEY_JS = `
  // --- Input de dinero o/p/c (plata y cobre topados en 99) ---
  function mnyRead(pfx, side){
    var o=document.getElementById(pfx+'_'+side+'_o'), p=document.getElementById(pfx+'_'+side+'_p'), c=document.getElementById(pfx+'_'+side+'_c');
    if(!o) return null;
    if(o.value===''&&p.value===''&&c.value==='') return null;
    var O=Math.max(0,Math.floor(Number(o.value)||0));
    var P=Math.min(99,Math.max(0,Math.floor(Number(p.value)||0)));
    var C=Math.min(99,Math.max(0,Math.floor(Number(c.value)||0)));
    return O*10000+P*100+C;
  }
  function mnyWrite(pfx, side, cop){
    var o=document.getElementById(pfx+'_'+side+'_o'), p=document.getElementById(pfx+'_'+side+'_p'), c=document.getElementById(pfx+'_'+side+'_c');
    if(!o) return;
    if(cop==null){ o.value=''; p.value=''; c.value=''; return; }
    cop=Math.max(0,Math.round(cop));
    var O=Math.floor(cop/10000), P=Math.floor((cop%10000)/100), C=cop%100;
    o.value=O?O:''; p.value=P?P:''; c.value=C?C:'';
  }
  function mnyClamp(e){
    var t=e.target; if(!t||t.tagName!=='INPUT') return;
    var max=Number(t.getAttribute('max'));
    if(max && Number(t.value)>max) t.value=max;
    if(Number(t.value)<0) t.value='';
  }
  function mnyFmt(cop){
    cop=Math.max(0,Math.round(cop));
    var O=Math.floor(cop/10000), P=Math.floor((cop%10000)/100), C=cop%100, out=[];
    if(O) out.push(O.toLocaleString('es-MX')+'o');
    if(P) out.push(P+'p');
    if(C||!out.length) out.push(C+'c');
    return out.join(' ');
  }
  function mnyRango(min, max){
    if(min!=null && max!=null) return mnyFmt(min)+'–'+mnyFmt(max);
    if(max!=null) return 'hasta '+mnyFmt(max);
    return 'desde '+mnyFmt(min);
  }
  function mnyAttach(pfx, cb){
    var ids=['_min_o','_min_p','_min_c','_max_o','_max_p','_max_c'];
    for(var i=0;i<ids.length;i++){
      var el=document.getElementById(pfx+ids[i]);
      if(!el) continue;
      el.addEventListener('input', function(e){ mnyClamp(e); cb(); });
    }
  }`;
