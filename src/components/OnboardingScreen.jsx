import { useRef, useState } from "react";
import { Icon } from "./Icon.jsx";
import { CATEGORY_PALETTE } from "../data/categories.js";

// Primer uso: la app no trae categorías propias, le pregunta a cada persona
// en qué quiere dividir sus pendientes. Cada fila será un nodo del Árbol.
// Todo se puede cambiar después con clic derecho sobre el nodo.
const IDEAS = [
  { label: "Estudio", emoji: "🎓" },
  { label: "Trabajo", emoji: "💼" },
  { label: "Personal", emoji: "🏡" },
  { label: "Proyectos", emoji: "🚀", groups: true },
  { label: "Salud", emoji: "💪" },
  { label: "Finanzas", emoji: "💰" },
];
const MAX_ROWS = 12;

const normalize = (s) => s.trim().toLowerCase();

export function OnboardingScreen({ onSubmit, onSignOut }) {
  const nextId = useRef(0);
  const makeRow = (index, preset = {}) => ({
    key: nextId.current++, label: "", emoji: "📌", groups: false,
    color: CATEGORY_PALETTE[index % CATEGORY_PALETTE.length], ...preset,
  });
  const [rows, setRows] = useState(() => [0, 1, 2].map((i) => makeRow(i)));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const filled = rows.filter((r) => r.label.trim());

  function patchRow(key, patch) {
    setError(null);
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }
  function removeRow(key) { setError(null); setRows((prev) => prev.filter((r) => r.key !== key)); }
  function addRow() { setRows((prev) => (prev.length < MAX_ROWS ? [...prev, makeRow(prev.length)] : prev)); }
  // Una idea llena la primera fila vacía; si no hay, agrega una.
  function pickIdea(idea) {
    setError(null);
    const empty = rows.find((r) => !r.label.trim());
    if (empty) patchRow(empty.key, idea);
    else if (rows.length < MAX_ROWS) setRows([...rows, makeRow(rows.length, idea)]);
  }

  async function save(list) {
    setBusy(true);
    setError(null);
    try {
      await onSubmit(list);
    } catch (err) {
      setError(err && err.message ? `No se pudo guardar: ${err.message}` : "No se pudo guardar. Revisa tu conexión.");
      setBusy(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (filled.length === 0) { setError("Escribe al menos un nombre, o elige \"Empezar sin categorías\"."); return; }
    const names = [normalize("Sin categorizar"), ...filled.map((r) => normalize(r.label))];
    const repeated = filled.find((r) => names.filter((n) => n === normalize(r.label)).length > 1);
    if (repeated) { setError(`El nombre "${repeated.label.trim()}" está repetido o reservado.`); return; }
    save(filled.map((r) => ({
      label: r.label.trim(), emoji: r.emoji.trim() || "📌", color: r.color,
      projectField: r.groups ? { label: "Proyecto", required: false } : null,
    })));
  }

  return (
    <div className="pnd-app center-screen">
      <form className="pnd-modal onboarding-card" style={{ position: "static" }} onSubmit={handleSubmit}>
        <div className="auth-logo" aria-hidden="true" />
        <div className="onboarding-head">
          <h3>¿Qué quieres organizar?</h3>
          <p className="pnd-sub">Ponle nombre a las áreas de tu vida. Cada una será un nodo de tu árbol, y podrás cambiarlas cuando quieras.</p>
        </div>

        <div className="onboarding-ideas" role="group" aria-label="Ideas">
          {IDEAS.map((idea) => {
            const used = rows.some((r) => normalize(r.label) === normalize(idea.label));
            return (
              <button key={idea.label} type="button" className="chip" disabled={used || busy} onClick={() => pickIdea(idea)}>
                {idea.emoji} {idea.label}
              </button>
            );
          })}
        </div>

        <div className="onboarding-rows">
          {rows.map((row, i) => (
            <div className="onboarding-row" key={row.key}>
              <input className="form-control onboarding-emoji" type="text" maxLength={8} aria-label={`Ícono de la categoría ${i + 1}`}
                value={row.emoji} onChange={(e) => patchRow(row.key, { emoji: e.target.value })} />
              <input className="form-control" type="text" maxLength={40} aria-label={`Nombre de la categoría ${i + 1}`} autoFocus={i === 0}
                placeholder="Nombre" value={row.label} onChange={(e) => patchRow(row.key, { label: e.target.value })} />
              <input className="onboarding-color" type="color" aria-label={`Color de la categoría ${i + 1}`}
                value={row.color} onChange={(e) => patchRow(row.key, { color: e.target.value })} />
              <button type="button" className="icon-btn" aria-label={`Quitar la categoría ${i + 1}`} disabled={busy} onClick={() => removeRow(row.key)}>
                <Icon name="close" size={14} />
              </button>
              {row.label.trim() && (
                <label className="onboarding-groups">
                  <input type="checkbox" checked={row.groups} onChange={(e) => patchRow(row.key, { groups: e.target.checked })} />
                  Dividirla en proyectos
                </label>
              )}
            </div>
          ))}
        </div>
        {rows.length < MAX_ROWS && (
          <button type="button" className="link-btn onboarding-add" disabled={busy} onClick={addRow}>+ Agregar otra</button>
        )}

        {error && <p className="field-error" role="alert">{error}</p>}

        <button type="submit" className="btn btn-primary btn-block" disabled={busy}>{busy ? "Creando…" : "Crear mi árbol"}</button>
        <div className="auth-links">
          <button type="button" className="link-btn" disabled={busy} onClick={() => save([])}>Empezar sin categorías</button>
          {onSignOut && <button type="button" className="link-btn" disabled={busy} onClick={onSignOut}>Cerrar sesión</button>}
        </div>
      </form>
    </div>
  );
}
