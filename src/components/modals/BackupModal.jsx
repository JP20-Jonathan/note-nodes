import { describeCounts } from "../../data/backup.js";
import { MONTH_NAMES } from "../../data/dateUtils.js";
import { Icon } from "../Icon.jsx";

function dayLabel(dayStr) {
  const [y, m, d] = dayStr.split("-").map(Number);
  return `${d} de ${MONTH_NAMES[m - 1]} de ${y}`;
}

// Todo lo de respaldos en un solo lugar: descargar una copia, restaurar
// desde un archivo, y las copias automáticas diarias de este navegador.
export function BackupModal({ counts, autoBackups, daysSinceDownload, draftsInDb, busy, onDownload, onPickFile, onDownloadAuto, onRestoreAuto, onClose }) {
  const sorted = autoBackups.slice().sort((a, b) => (a.day < b.day ? 1 : -1));
  return (
    <div className="modal-backdrop" onClick={busy ? undefined : onClose}>
      <div className="pnd-modal" style={{ width: "min(520px, 100%)" }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Respaldos</h3>
          <button className="icon-btn" onClick={onClose} disabled={busy} aria-label="Cerrar"><Icon name="close" size={16} /></button>
        </div>

        <p className="pnd-sub">
          Ahora mismo tienes {describeCounts(counts)}.{" "}
          {daysSinceDownload == null
            ? "Todavía no has descargado un respaldo desde este navegador."
            : daysSinceDownload === 0 ? "Descargaste un respaldo hoy."
            : `Tu última descarga fue hace ${daysSinceDownload} día${daysSinceDownload === 1 ? "" : "s"}.`}
        </p>

        <div className="backup-actions">
          <button className="btn btn-primary" onClick={onDownload} disabled={busy}><Icon name="download" size={16} /> Descargar respaldo</button>
          <button className="btn btn-ghost" onClick={onPickFile} disabled={busy}><Icon name="upload" size={16} /> Restaurar desde archivo…</button>
        </div>
        <p className="cap-note">
          El archivo incluye categorías, pendientes, subpendientes, proyectos, notas flotantes, la nota rápida y los borradores. Guárdalo fuera de este
          computador (iCloud, correo, USB): es la única copia que no depende de Supabase.
        </p>

        {busy && <p className="cap-note" style={{ color: "var(--accent)" }}>Restaurando… no cierres esta pestaña.</p>}

        <div className="backup-section">
          <div className="section-label">Copias automáticas de este navegador</div>
          {sorted.length === 0 ? (
            <div className="empty-state">Aún no hay ninguna — se guarda una por día al abrir la app.</div>
          ) : (
            <ul className="backup-list">
              {sorted.map((b) => (
                <li key={b.day} className="backup-row">
                  <div className="backup-row-body">
                    <div className="backup-row-day">{dayLabel(b.day)}</div>
                    <div className="cap-note">{describeCounts(b.counts)}</div>
                  </div>
                  <button className="btn-ghost" onClick={() => onDownloadAuto(b)} disabled={busy} title="Descargar esta copia"><Icon name="download" size={15} /></button>
                  <button className="btn-ghost" onClick={() => onRestoreAuto(b)} disabled={busy}>Restaurar</button>
                </li>
              ))}
            </ul>
          )}
          <p className="cap-note">Se conservan las últimas 7. Se pierden si borras los datos del navegador, por eso no reemplazan la descarga.</p>
        </div>

        {!draftsInDb && (
          <p className="cap-note" style={{ color: "var(--sema-yellow)" }}>
            Los borradores de pendientes se están guardando solo en este navegador: falta actualizar la base en Supabase
            (archivo supabase/schema.sql).
          </p>
        )}
      </div>
    </div>
  );
}
