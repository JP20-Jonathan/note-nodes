// Borradores de "nuevo pendiente" sin terminar — uno o varios por nodo
// (categoría, o categoría+proyecto), cada uno con su propio id.
//
// Dónde viven: en la base de datos (tabla "borradores", ver
// supabase/schema.sql), para que no se pierdan al limpiar el
// navegador y se vean igual en la Mac y en el celular. localStorage queda
// solo como copia local: es lo que se usa si la tabla todavía no existe o si
// un guardado falla por falta de conexión, y lo que quedó sin subir se sube
// solo la próxima vez que se abre la app.
//
// La lectura es síncrona (los formularios la usan al abrirse), por eso hay
// una copia en memoria que se llena una vez al cargar (initDrafts).
import { uuid } from "./ids.js";
import { storage } from "../lib/storage.js";

const STORAGE_KEY = "nn-item-drafts";

let memory = {}; // nodeKey -> [draft]
let remote = null; // { upsert(nodeKey, draft), remove(id) } o null si no hay tabla

function loadLocal() {
  try {
    const parsed = JSON.parse(storage.getItem(STORAGE_KEY) || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch (e) { return {}; }
}
function saveLocal() {
  try { storage.setItem(STORAGE_KEY, JSON.stringify(memory)); } catch (e) { /* sin copia local esta vez */ }
}
function setSynced(nodeKey, id, synced) {
  const list = memory[nodeKey];
  if (!list) return;
  const idx = list.findIndex((d) => d.id === id);
  if (idx === -1 || !!list[idx].synced === synced) return;
  list[idx] = { ...list[idx], synced };
  saveLocal();
}
function push(nodeKey, draft) {
  if (!remote) return;
  remote.upsert(nodeKey, draft).then(() => setSynced(nodeKey, draft.id, true)).catch(() => setSynced(nodeKey, draft.id, false));
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Se llama una vez al cargar los datos. rows = borradores que ya están en la
// base; remoteApi = cómo escribir en ella (null si la tabla no existe).
export function initDrafts({ rows, remoteApi }) {
  remote = remoteApi || null;
  const local = loadLocal();
  if (!remote) { memory = local; return; }

  const next = {};
  const known = new Set();
  (rows || []).forEach((row) => {
    const { nodeKey, ...draft } = row;
    known.add(draft.id);
    (next[nodeKey] = next[nodeKey] || []).push({ ...draft, synced: true });
  });
  // Lo que hay en este navegador y no en la base: si nunca se subió (venía
  // de antes de la migración, o falló la red), se sube ahora. Si ya se había
  // subido y no está, es que se descartó desde otro dispositivo: se suelta.
  const toUpload = [];
  Object.entries(local).forEach(([nodeKey, list]) => {
    if (!Array.isArray(list)) return;
    list.forEach((draft) => {
      if (!draft || known.has(draft.id) || draft.synced) return;
      const fixed = { ...draft, id: UUID_RE.test(draft.id || "") ? draft.id : uuid(), synced: false };
      (next[nodeKey] = next[nodeKey] || []).push(fixed);
      toUpload.push([nodeKey, fixed]);
    });
  });
  memory = next;
  saveLocal();
  toUpload.forEach(([nodeKey, draft]) => push(nodeKey, draft));
}

export function draftNodeKey(categoryId, projectId) {
  return `${categoryId}:${projectId || "none"}`;
}

export function listDrafts(nodeKey) {
  return memory[nodeKey] || [];
}

// Todos, agrupados por nodo — para incluirlos en el respaldo.
export function allDrafts() {
  const out = {};
  Object.entries(memory).forEach(([k, list]) => { out[k] = list.map(({ synced, ...d }) => d); });
  return out;
}

// draft trae su propio `id` (generado una vez, al escribir el primer campo
// del formulario — ver ItemFormModal): si ya existe se reemplaza en el
// lugar, si no se agrega.
export function saveDraft(nodeKey, draft) {
  const list = memory[nodeKey] ? memory[nodeKey].slice() : [];
  const entry = { ...draft, synced: false };
  const idx = list.findIndex((d) => d.id === draft.id);
  if (idx === -1) list.push(entry); else list[idx] = entry;
  memory = { ...memory, [nodeKey]: list };
  saveLocal();
  push(nodeKey, entry);
}

export function discardDraft(nodeKey, draftId) {
  if (memory[nodeKey]) {
    const next = memory[nodeKey].filter((d) => d.id !== draftId);
    memory = { ...memory };
    if (next.length === 0) delete memory[nodeKey]; else memory[nodeKey] = next;
    saveLocal();
  }
  if (remote) remote.remove(draftId).catch(() => { /* sin conexión: el borrador reaparece la próxima vez y se puede descartar de nuevo */ });
}

export function newDraftId() { return uuid(); }
