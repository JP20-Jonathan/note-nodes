// Respaldos (.json) — funciones puras, sin red ni DOM: qué lleva un respaldo,
// cómo se valida ANTES de tocar la base, y las copias automáticas que se
// guardan en este navegador. La restauración en sí vive en lib/db.js.
// Versión 3 (2026-12-05): agrega `categories` (los nodos padre editables).
// Los respaldos versión 1 y 2 se siguen aceptando; no traen categorías.
import { storage } from "../lib/storage.js";

export const BACKUP_VERSION = 3;

export function buildBackup({ items, projects, notes, subPendientes, clipboardDraft, drafts, categories }) {
  return {
    app: "note-nodes",
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    items: items || [],
    projects: projects || {},
    notes: notes || [],
    subPendientes: subPendientes || {},
    clipboardDraft: clipboardDraft && clipboardDraft.text ? { text: clipboardDraft.text } : null,
    drafts: drafts || {},
    categories: (categories || []).map(({ id, label, color, emoji, projectField }) => ({ id, label, color, emoji, projectField: projectField || null })),
  };
}

export function backupCounts(data) {
  const projects = Object.values(data.projects || {}).reduce((n, list) => n + (Array.isArray(list) ? list.length : 0), 0);
  const subs = Object.values(data.subPendientes || {}).reduce((n, list) => n + (Array.isArray(list) ? list.length : 0), 0);
  const drafts = Object.values(data.drafts || {}).reduce((n, list) => n + (Array.isArray(list) ? list.length : 0), 0);
  return {
    items: (data.items || []).length,
    projects,
    notes: (data.notes || []).length,
    subs,
    drafts: drafts + (data.clipboardDraft && data.clipboardDraft.text ? 1 : 0),
  };
}

export function describeCounts(c) {
  return `${c.items} pendientes, ${c.subs} subpendientes, ${c.projects} proyectos/áreas, ${c.notes} notas y ${c.drafts} borradores`;
}

// Acepta fechas como número (milisegundos — así las guardaban los respaldos
// de la versión 1) o como texto ISO; devuelve siempre ISO o null. La columna
// de la base es timestamptz y rechaza un número suelto.
export function toIso(value) {
  if (value == null || value === "") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const isObj = (v) => v && typeof v === "object" && !Array.isArray(v);
const isText = (v) => typeof v === "string" && v.trim() !== "";

// Revisa que el archivo sea de verdad un respaldo de Note Nodes ANTES de que
// la restauración toque nada. Lanza un Error con un mensaje para mostrar tal
// cual; si pasa, devuelve los datos ya normalizados.
export function validateBackup(parsed) {
  if (!isObj(parsed)) throw new Error("El archivo no tiene la forma de un respaldo de Note Nodes.");
  if (!Array.isArray(parsed.items)) throw new Error("El archivo no trae la lista de pendientes — no parece un respaldo de Note Nodes.");
  if (parsed.projects != null && !isObj(parsed.projects)) throw new Error("La sección de proyectos del respaldo está dañada.");
  if (parsed.notes != null && !Array.isArray(parsed.notes)) throw new Error("La sección de notas del respaldo está dañada.");
  if (parsed.subPendientes != null && !isObj(parsed.subPendientes)) throw new Error("La sección de subpendientes del respaldo está dañada.");
  if (parsed.categories != null && (!Array.isArray(parsed.categories)
    || parsed.categories.some((c) => !isObj(c) || !isText(c.id) || !isText(c.label) || (c.projectField != null && !isObj(c.projectField))))) {
    throw new Error("La sección de categorías del respaldo está dañada.");
  }

  parsed.items.forEach((item, i) => {
    if (!isObj(item) || !isText(item.name) || !isText(item.category) || !isText(item.tipificado)) {
      throw new Error(`El pendiente número ${i + 1} del respaldo está incompleto (le falta nombre, categoría o tipificado).`);
    }
  });
  Object.entries(parsed.projects || {}).forEach(([cat, list]) => {
    if (!Array.isArray(list) || list.some((p) => !isObj(p) || !isText(p.name))) {
      throw new Error(`Los proyectos de "${cat}" en el respaldo están dañados.`);
    }
  });
  (parsed.notes || []).forEach((n, i) => {
    if (!isObj(n) || typeof n.text !== "string") throw new Error(`La nota número ${i + 1} del respaldo está dañada.`);
  });
  Object.values(parsed.subPendientes || {}).forEach((list) => {
    if (!Array.isArray(list) || list.some((s) => !isObj(s) || !isText(s.name))) {
      throw new Error("Los subpendientes del respaldo están dañados.");
    }
  });

  const data = {
    items: parsed.items,
    projects: parsed.projects || {},
    notes: parsed.notes || [],
    subPendientes: parsed.subPendientes || {},
    clipboardDraft: isObj(parsed.clipboardDraft) && isText(parsed.clipboardDraft.text) ? { text: parsed.clipboardDraft.text } : null,
    drafts: isObj(parsed.drafts) ? parsed.drafts : {},
    categories: Array.isArray(parsed.categories)
      ? parsed.categories.map((c) => ({
        id: c.id, label: c.label,
        color: typeof c.color === "string" && /^#[0-9a-f]{6}$/i.test(c.color) ? c.color : "#6C7A89",
        emoji: typeof c.emoji === "string" && c.emoji.trim() ? c.emoji : "📌",
        projectField: c.projectField || null,
      }))
      : null,
  };
  const c = backupCounts(data);
  if (c.items + c.projects + c.notes === 0) {
    throw new Error("El respaldo está vacío — restaurarlo borraría todo sin dejar nada. No se hizo ningún cambio.");
  }
  return data;
}

export function downloadJson(filename, payload) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---- Copias automáticas en este navegador ----
// Una por día (la primera vez que se abre la app ese día), se conservan las
// últimas MAX_AUTO. Son una red de seguridad extra contra un borrado
// accidental — NO reemplazan descargar un respaldo de vez en cuando, porque
// viven en el mismo navegador y se van si se limpian sus datos.
const AUTO_KEY = "nn-auto-backups";
const LAST_DOWNLOAD_KEY = "nn-last-backup-download";
const MAX_AUTO = 7;

export function listAutoBackups(userId) {
  try {
    const all = JSON.parse(storage.getItem(AUTO_KEY) || "[]");
    return Array.isArray(all) ? all.filter((b) => b && b.userId === userId) : [];
  } catch (e) { return []; }
}

export function saveAutoBackup(userId, dayStr, backup) {
  let all;
  try {
    all = JSON.parse(storage.getItem(AUTO_KEY) || "[]");
    if (!Array.isArray(all)) all = [];
  } catch (e) { all = []; }
  if (all.some((b) => b.userId === userId && b.day === dayStr)) return false;
  all.push({ userId, day: dayStr, counts: backupCounts(backup), backup });
  const mine = all.filter((b) => b.userId === userId).sort((a, b) => (a.day < b.day ? 1 : -1));
  const keep = new Set(mine.slice(0, MAX_AUTO).map((b) => b.day));
  all = all.filter((b) => b.userId !== userId || keep.has(b.day));
  // Si el navegador se queda sin espacio, se suelta la copia más vieja y se
  // reintenta, hasta que quepa o no quede ninguna.
  while (all.length > 0) {
    try { storage.setItem(AUTO_KEY, JSON.stringify(all)); return true; } catch (e) {
      const oldest = all.reduce((m, b) => (m == null || b.day < m.day ? b : m), null);
      all = all.filter((b) => b !== oldest);
    }
  }
  return false;
}

export function markBackupDownloaded() {
  try { storage.setItem(LAST_DOWNLOAD_KEY, String(Date.now())); } catch (e) { /* sin persistencia */ }
}
export function daysSinceBackupDownload() {
  try {
    const t = Number(storage.getItem(LAST_DOWNLOAD_KEY));
    if (!t) return null;
    return Math.floor((Date.now() - t) / 86400000);
  } catch (e) { return null; }
}
