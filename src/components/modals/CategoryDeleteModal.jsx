import { useState } from "react";
import { Icon } from "../Icon.jsx";

// Confirmar que se elimina una categoría con TODO lo que tiene adentro.
// Borrar es lo único de la app que no se puede deshacer con un clic, así
// que aquí se frena a propósito:
//   1) se muestra exactamente cuánto se va a borrar,
//   2) hay que escribir el nombre de la categoría para habilitar el botón
//      (evita borrar la equivocada por un toque accidental en el celular),
//   3) antes de borrar se descarga un respaldo automáticamente (App.jsx).
export function CategoryDeleteModal({ category, counts, borrowers, onConfirm, onCancel }) {
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const matches = typed.trim().toLowerCase() === category.label.trim().toLowerCase();

  async function handleDelete() {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      setError(`No se pudo eliminar: ${(err && err.message) || "revisa tu conexión."} No se borró nada.`);
      setBusy(false);
    }
  }

  const parts = [
    `${counts.active} pendiente${counts.active === 1 ? "" : "s"} activo${counts.active === 1 ? "" : "s"}`,
    `${counts.done} completado${counts.done === 1 ? "" : "s"}`,
    `${counts.subs} subpendiente${counts.subs === 1 ? "" : "s"}`,
  ];
  if (counts.projects > 0) parts.push(`${counts.projects} proyecto${counts.projects === 1 ? "" : "s"}/área${counts.projects === 1 ? "" : "s"}`);
  if (counts.drafts > 0) parts.push(`${counts.drafts} borrador${counts.drafts === 1 ? "" : "es"}`);

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onCancel}>
      <div className="pnd-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Eliminar {category.emoji} {category.label}</h3>
          <button className="icon-btn" onClick={onCancel} disabled={busy} aria-label="Cerrar"><Icon name="close" size={16} /></button>
        </div>

        <p className="pnd-sub">
          Se borrará la categoría y todo lo que tiene: <strong>{parts.join(", ")}</strong>. Esto no se puede deshacer desde la app.
        </p>
        {borrowers.length > 0 && (
          <p className="pnd-sub">
            {borrowers.map((b) => b.label).join(", ")} usa{borrowers.length === 1 ? "" : "n"} sus proyectos: esos pendientes no se borran, quedan directo en su categoría.
          </p>
        )}
        <p className="cap-note">Antes de borrar se descarga automáticamente un respaldo con todo lo que tienes ahora, por si te arrepientes.</p>

        <div className="field">
          <label htmlFor="cat-confirm">Para confirmar, escribe <strong>{category.label}</strong></label>
          <input id="cat-confirm" className="form-control form-control-sm" type="text" value={typed} autoFocus autoComplete="off"
            onChange={(e) => setTyped(e.target.value)} disabled={busy} />
        </div>

        {error && <p className="field-error">{error}</p>}

        <div className="modal-actions">
          <button className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancelar</button>
          <button className="btn btn-primary btn-danger" onClick={handleDelete} disabled={!matches || busy}>
            {busy ? "Eliminando…" : "Eliminar todo"}
          </button>
        </div>
      </div>
    </div>
  );
}
