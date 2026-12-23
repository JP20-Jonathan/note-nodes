import { useState } from "react";
import { Icon } from "../Icon.jsx";

// Crear o editar una categoría (nodo padre del Árbol). Se abre con clic
// derecho (o dedo sostenido en el celular) sobre una categoría → "Editar",
// o sobre el lienzo vacío → "Nueva categoría".
//
// category: null = crear; un objeto = editar esa.
// onSubmit recibe { label, emoji, color, projectField } y devuelve una
// promesa; si falla, el error se muestra aquí sin cerrar la ventana.
export function CategoryFormModal({ category, categories, onSubmit, onCancel }) {
  const editing = !!category;
  const [label, setLabel] = useState(editing ? category.label : "");
  const [emoji, setEmoji] = useState(editing ? category.emoji : "📌");
  const [color, setColor] = useState(editing ? category.color : "#5B7FBF");
  const field = editing ? category.projectField : null;
  const [groups, setGroups] = useState(!!field);
  const [groupLabel, setGroupLabel] = useState(field ? field.label : "Proyecto");
  const [groupRequired, setGroupRequired] = useState(field ? !!field.required : false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  // Si la categoría toma prestados los proyectos de otra (como Diseño con
  // los de Proyectos Propios), se avisa y se conserva ese préstamo.
  const borrowsFrom = field && field.sourceCategory !== category.id
    ? categories.find((c) => c.id === field.sourceCategory) : null;

  async function handleSubmit(e) {
    e.preventDefault();
    const name = label.trim();
    if (!name) { setError("Escribe un nombre para la categoría."); return; }
    // Dos categorías con el mismo nombre confundirían la Nota rápida, que
    // reconoce una categoría por su nombre escrito en el texto.
    const taken = categories.some((c) => c.id !== (category && category.id) && c.label.trim().toLowerCase() === name.toLowerCase());
    if (taken) { setError("Ya tienes una categoría con ese nombre."); return; }
    if (groups && !groupLabel.trim()) { setError("Escribe cómo se llaman los grupos (por ejemplo: Proyecto, Área)."); return; }

    const projectField = groups
      ? {
        label: groupLabel.trim(),
        required: groupRequired,
        // null = "su propia lista"; App.jsx lo cambia por la clave real al
        // crearla (todavía no existe aquí).
        sourceCategory: field ? field.sourceCategory : (editing ? category.id : null),
      }
      : null;

    setBusy(true);
    setError(null);
    try {
      await onSubmit({ label: name, emoji: emoji.trim() || "📌", color, projectField });
    } catch (err) {
      setError(err && err.message ? `No se pudo guardar: ${err.message}` : "No se pudo guardar. Revisa tu conexión.");
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onCancel}>
      <form className="pnd-modal" onClick={(e) => e.stopPropagation()} onSubmit={handleSubmit}>
        <div className="modal-head">
          <h3>{editing ? "Editar categoría" : "Nueva categoría"}</h3>
          <button type="button" className="icon-btn" onClick={onCancel} disabled={busy} aria-label="Cerrar"><Icon name="close" size={16} /></button>
        </div>

        <div className="field">
          <label htmlFor="cat-name">Nombre</label>
          <input id="cat-name" className="form-control form-control-sm" type="text" value={label} maxLength={40} autoFocus
            onChange={(e) => { setLabel(e.target.value); if (error) setError(null); }} placeholder="Ej. Universidad, Trabajo, Gimnasio" />
        </div>

        <div style={{ display: "flex", gap: 12 }}>
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="cat-emoji">Ícono</label>
            <input id="cat-emoji" className="form-control form-control-sm" type="text" value={emoji} maxLength={8}
              onChange={(e) => setEmoji(e.target.value)} />
          </div>
          <div className="field" style={{ flex: 1 }}>
            <label htmlFor="cat-color">Color</label>
            <input id="cat-color" type="color" value={color} onChange={(e) => setColor(e.target.value)}
              style={{ width: "100%", height: 42, padding: 0, border: "none", borderRadius: 11, background: "none", cursor: "pointer" }} />
          </div>
        </div>

        <div className="field">
          <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
            <input type="checkbox" checked={groups} onChange={(e) => setGroups(e.target.checked)} />
            Agrupa sus pendientes en proyectos o áreas
          </label>
          {groups && (
            <>
              <input className="form-control form-control-sm" type="text" value={groupLabel} maxLength={24}
                onChange={(e) => { setGroupLabel(e.target.value); if (error) setError(null); }} placeholder="Cómo se llaman: Proyecto, Área, Materia…" />
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}>
                <input type="checkbox" checked={groupRequired} onChange={(e) => setGroupRequired(e.target.checked)} />
                Todo pendiente debe ir dentro de uno
              </label>
              {borrowsFrom && <p className="cap-note">Usa la lista de {borrowsFrom.label}.</p>}
            </>
          )}
          {editing && field && !groups && (
            <p className="cap-note">Sus pendientes no se borran: los que estaban dentro de un {field.label.toLowerCase()} se verán directo en la categoría.</p>
          )}
        </div>

        {error && <p className="field-error">{error}</p>}

        <div className="modal-actions">
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={busy}>Cancelar</button>
          <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? "Guardando…" : editing ? "Guardar" : "Crear"}</button>
        </div>
      </form>
    </div>
  );
}
