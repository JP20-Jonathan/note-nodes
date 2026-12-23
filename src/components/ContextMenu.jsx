import { useRef } from "react";
import { createPortal } from "react-dom";

// Menú de clic derecho genérico — mismo patrón que NoteColorMenu
// (FloatingNote.jsx): portal directo a <body> + backdrop fixed transparente
// + posición fixed en coordenadas de pantalla (clientX/Y), para que nunca
// quede recortado por el overflow:hidden del lienzo ni se mueva con el
// zoom/paneo del árbol debajo. Generalizado para reusarse en más de un
// lugar (clic derecho en el lienzo vacío → nueva nota; clic derecho en un
// nodo → borradores guardados) en vez de duplicar el patrón cada vez.
// items: [{ label, onClick }]
export function ContextMenu({ x, y, items, onClose }) {
  // En táctil el menú se abre manteniendo el dedo; al levantarlo llega un
  // toque "de regalo" sobre el fondo que lo cerraría al instante. Se ignora
  // cualquier toque en el fondo durante los primeros instantes.
  const openedAt = useRef(Date.now());
  const closeIfSettled = () => { if (Date.now() - openedAt.current > 350) onClose(); };
  // Que nunca se salga de la pantalla (importa sobre todo en el celular).
  const left = Math.min(x, window.innerWidth - 190);
  const top = Math.min(y, window.innerHeight - 20 - items.length * 38);
  return createPortal(
    <>
      <div className="context-menu-backdrop" onPointerDown={closeIfSettled} />
      <div className="context-menu" style={{ left: Math.max(8, left), top: Math.max(8, top) }} onPointerDown={(e) => e.stopPropagation()}>
        {items.map((item, i) => (
          <button key={i} className="context-menu-item" onClick={() => { item.onClick(); onClose(); }}>
            {item.label}
          </button>
        ))}
      </div>
    </>,
    document.body
  );
}
