// "Mantener presionado" en pantallas táctiles = clic derecho. iOS no dispara
// el evento contextmenu al mantener el dedo, así que los menús de clic
// derecho (nueva nota en el lienzo, borradores de un nodo, color de una
// nota) no tenían forma de abrirse desde el celular. Devuelve los handlers
// de puntero para pegar en el elemento; solo reacciona a dedo/lápiz, el
// mouse sigue usando su clic derecho de siempre.
const HOLD_MS = 520;
const MOVE_TOLERANCE = 9;

export function longPressHandlers(onLongPress) {
  let timer = null;
  let start = null;
  const clear = () => { if (timer) { clearTimeout(timer); timer = null; } start = null; };
  return {
    onPointerDown(e) {
      if (e.pointerType === "mouse") return;
      clear();
      const info = { clientX: e.clientX, clientY: e.clientY, target: e.target };
      start = info;
      timer = setTimeout(() => { timer = null; start = null; onLongPress(info); }, HOLD_MS);
    },
    onPointerMove(e) {
      if (start && Math.hypot(e.clientX - start.clientX, e.clientY - start.clientY) > MOVE_TOLERANCE) clear();
    },
    onPointerUp: clear,
    onPointerCancel: clear,
    onPointerLeave: clear,
  };
}
