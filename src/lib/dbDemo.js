// Datos de ejemplo en memoria para el modo demo (/demo o npm run demo). Misma
// interfaz que db.js, pero nada de esto sale del navegador ni se guarda: al
// recargar vuelve a empezar. Ver supabaseClient.js (DEMO_MODE).
import { uuid } from "../data/ids.js";
import { UNCATEGORIZED } from "../data/categories.js";
import { DEMO_EMPTY } from "./supabaseClient.js";
import { todayInMedellin, monthKey, addMonthKey, mondayOf, addDaysToDateStr, pad2 } from "../data/dateUtils.js";

// Categorías de ejemplo, solo para la demo: en la app real cada quien crea
// las suyas.
const DEMO_CATEGORIES = [
  UNCATEGORIZED,
  { id: "estudio", label: "Estudio", color: "#D65DB1", emoji: "🎓", projectField: { label: "Área", required: false, sourceCategory: "estudio" } },
  { id: "proyectos", label: "Proyectos propios", color: "#4FA6A0", emoji: "🚀", projectField: { label: "Proyecto", required: true, sourceCategory: "proyectos" } },
  { id: "aprendizaje", label: "Aprendizaje", color: "#8C6FC9", emoji: "🧠", projectField: null },
  { id: "personal", label: "Personal", color: "#9CA3A8", emoji: "🏡", projectField: null },
  { id: "vehiculo", label: "Vehículo", color: "#5B7FBF", emoji: "🚗", projectField: null },
  { id: "diseno", label: "Diseño", color: "#E8A33D", emoji: "🎨", projectField: { label: "Proyecto", required: true, sourceCategory: "proyectos" } },
];

const wait = () => new Promise((r) => setTimeout(r, 30));

function seed() {
  const { year, month, day } = todayInMedellin();
  const today = `${year}-${pad2(month)}-${pad2(day)}`;
  const mKey = monthKey(year, month);
  const week = mondayOf(year, month, day);
  const nextWeek = addDaysToDateStr(week, 7);
  const lastWeek = addDaysToDateStr(week, -7);

  const projects = { estudio: [], proyectos: [] };
  const P = (cat, name) => { const p = { id: uuid(), name, seed: false }; projects[cat].push(p); return p.id; };
  const backend = P("estudio", "Backend"), frontend = P("estudio", "Frontend"), newTech = P("estudio", "New Tech");
  P("estudio", "Bases de datos");
  const noteNodes = P("proyectos", "Note Nodes"), portafolio = P("proyectos", "Portafolio"), tienda = P("proyectos", "Tienda en línea");

  const items = [];
  const subPendientes = {};
  let order = 0;
  const I = (name, category, projectId, tipificado, extra = {}) => {
    const anchors = tipificado === "este_mes" ? { anchorMonth: mKey }
      : tipificado === "proximo_mes" ? { anchorMonth: addMonthKey(mKey, 1) }
      : tipificado === "esta_semana" || tipificado === "en_curso" ? { anchorWeek: week }
      : tipificado === "proxima_semana" ? { anchorWeek: nextWeek } : {};
    const item = {
      id: uuid(), name, category, projectId: projectId || null, tipificado,
      anchorMonth: null, anchorWeek: null, deadline: null, order: order++, done: false, doneAt: null,
      seed: false, notes: "", createdAt: Date.now() - order * 3600000, ...anchors, ...extra,
    };
    items.push(item);
    return item.id;
  };
  const S = (pendienteId, name, notes = "", done = false) => {
    (subPendientes[pendienteId] = subPendientes[pendienteId] || []).push({
      id: uuid(), pendienteId, name, notes, done, doneAt: done ? Date.now() : null, createdAt: Date.now(),
    });
  };

  const api = I("Terminar API de autenticación", "estudio", backend, "en_curso", { notes: "Falta el **refresh token** y las pruebas." });
  S(api, "Endpoint de login"); S(api, "Refresh token", "Rotar en cada uso"); S(api, "Pruebas de integración"); S(api, "Documentar en Postman", "", true);
  I("Entregar taller de SQL", "estudio", backend, "esta_semana", { deadline: addDaysToDateStr(today, 2) });
  I("Repasar joins y subconsultas", "estudio", backend, "este_mes");
  I("Maquetar landing responsive", "estudio", frontend, "esta_semana");
  I("Componentes con React Router", "estudio", frontend, "proxima_semana");
  I("Exposición de IA generativa", "estudio", newTech, "urgentes", { deadline: addDaysToDateStr(today, 1) });
  I("Leer documentación de Docker", "estudio", newTech, "proximo_mes");
  I("Pagar matrícula del semestre", "estudio", null, "importantisimas", { deadline: addDaysToDateStr(today, 9) });

  const deploy = I("Desplegar en Netlify", "proyectos", noteNodes, "esta_semana");
  S(deploy, "Variables de entorno"); S(deploy, "Probar en el celular");
  I("Rediseñar los nodos del árbol", "proyectos", noteNodes, "en_curso");
  I("Respaldo automático semanal", "proyectos", noteNodes, "este_mes");
  I("Sección de proyectos destacados", "proyectos", portafolio, "este_mes");
  I("Escribir el 'sobre mí'", "proyectos", portafolio, "sin_tipificar");
  I("Carrito de compras", "proyectos", tienda, "esta_semana", { anchorWeek: lastWeek });
  I("Pasarela de pagos", "proyectos", tienda, "proximo_mes");

  I("Curso de TypeScript avanzado", "aprendizaje", null, "este_mes");
  I("Practicar algoritmos de grafos", "aprendizaje", null, "proxima_semana");
  I("Leer 'Clean Architecture'", "aprendizaje", null, "sin_tipificar");

  I("Cita médica de control", "personal", null, "esta_semana", { deadline: addDaysToDateStr(today, 3) });
  I("Renovar la cédula", "personal", null, "importantisimas");
  I("Llevar el computador a mantenimiento", "personal", null, "proximo_mes");

  I("Revisión de los 10.000 km", "vehiculo", null, "este_mes");
  I("Cambiar pastillas de freno", "vehiculo", null, "urgentes");

  I("Logo para Note Nodes", "diseno", noteNodes, "proxima_semana");
  I("Paleta de colores del portafolio", "diseno", portafolio, "este_mes");

  I("Idea: app de recetas", "sin_categorizar", null, "sin_tipificar");
  I("Comprar cable HDMI", "sin_categorizar", null, "sin_tipificar");

  I("Configurar el repositorio", "proyectos", noteNodes, "esta_semana", { done: true, doneAt: Date.now() - 86400000 });
  I("Inscribir materias", "estudio", null, "este_mes", { done: true, doneAt: Date.now() - 3 * 86400000 });

  const notes = [
    { id: uuid(), text: "Preguntar al profe por la fecha del parcial", x: 20, y: 490, seed: false, color: null, collapsed: false, width: 230, height: null },
    { id: uuid(), text: "Ideas para el fin de semana", x: 0, y: 0, seed: false, color: "#C8ECD9", collapsed: true, width: null, height: null },
  ];
  const categories = DEMO_CATEGORIES.map((c, i) => ({ ...c, order: i }));
  return { items, projects, notes, subPendientes, clipboardDraft: null, drafts: [], categories };
}

const emptyState = () => ({ items: [], projects: {}, notes: [], subPendientes: {}, clipboardDraft: null, drafts: [], categories: [] });

let state = DEMO_EMPTY ? emptyState() : seed();
const clone = (v) => JSON.parse(JSON.stringify(v));

export async function fetchAllData() {
  await wait();
  return { ...clone(state), draftsInDb: true, categoriesInDb: true };
}

export async function insertCategories(_userId, list) {
  await wait();
  list.forEach((cat) => { if (!state.categories.some((c) => c.id === cat.id)) state.categories.push(clone(cat)); });
}
export async function insertCategory(_userId, cat) {
  await wait();
  if (state.categories.some((c) => c.id === cat.id)) throw new Error("Ya existe una categoría con esa clave.");
  state.categories.push(clone(cat));
  return clone(cat);
}
export async function updateCategory(categoryId, patch) {
  await wait();
  state.categories = state.categories.map((c) => (c.id === categoryId ? { ...c, ...clone(patch) } : c));
}
// Mismo comportamiento que la función eliminar_nodo_padre de la base.
export async function deleteCategory(categoryId) {
  await wait();
  if (categoryId === "sin_categorizar") throw new Error('La categoría "Sin categorizar" no se puede eliminar.');
  const goneItems = new Set(state.items.filter((i) => i.category === categoryId).map((i) => i.id));
  state.items = state.items.filter((i) => !goneItems.has(i.id));
  goneItems.forEach((id) => { delete state.subPendientes[id]; });
  const goneProjects = new Set((state.projects[categoryId] || []).map((p) => p.id));
  delete state.projects[categoryId];
  state.items = state.items.map((i) => (goneProjects.has(i.projectId) ? { ...i, projectId: null } : i));
  state.drafts = state.drafts.filter((d) => (d.nodeKey || "").split(":")[0] !== categoryId);
  state.categories = state.categories
    .filter((c) => c.id !== categoryId)
    .map((c) => (c.projectField && c.projectField.sourceCategory === categoryId
      ? { ...c, projectField: { ...c.projectField, sourceCategory: c.id } } : c));
}

export async function insertItem(_userId, data) {
  await wait();
  const row = {
    id: uuid(), name: data.name, category: data.category, projectId: data.projectId || null, tipificado: data.tipificado,
    anchorMonth: data.anchorMonth || null, anchorWeek: data.anchorWeek || null, deadline: data.deadline || null,
    order: data.order ?? 0, done: false, doneAt: null, seed: false, notes: data.notes || "", createdAt: Date.now(),
  };
  state.items.push(row);
  return clone(row);
}
export async function updateItem(id, patch) {
  await wait();
  const p = { ...patch };
  if ("doneAt" in p) p.doneAt = p.doneAt ? new Date(p.doneAt).getTime() : null;
  state.items = state.items.map((i) => (i.id === id ? { ...i, ...p } : i));
}
export async function deleteItem(id) {
  await wait();
  state.items = state.items.filter((i) => i.id !== id);
  delete state.subPendientes[id];
}
export async function updateItemsOrder(updates) {
  await Promise.all(updates.map(({ id, order }) => updateItem(id, { order })));
}

export async function insertSubPendiente(_userId, pendienteId, data) {
  await wait();
  const row = { id: uuid(), pendienteId, name: data.name, notes: data.notes || "", done: false, doneAt: null, createdAt: Date.now() };
  (state.subPendientes[pendienteId] = state.subPendientes[pendienteId] || []).push(row);
  return clone(row);
}
export async function updateSubPendiente(id, patch) {
  await wait();
  const p = { ...patch };
  if ("doneAt" in p) p.doneAt = p.doneAt ? new Date(p.doneAt).getTime() : null;
  Object.keys(state.subPendientes).forEach((k) => {
    state.subPendientes[k] = state.subPendientes[k].map((s) => (s.id === id ? { ...s, ...p } : s));
  });
}
export async function deleteSubPendiente(id) {
  await wait();
  Object.keys(state.subPendientes).forEach((k) => { state.subPendientes[k] = state.subPendientes[k].filter((s) => s.id !== id); });
}

export async function insertProject(_userId, categoryId, name) {
  await wait();
  const row = { id: uuid(), name, seed: false };
  (state.projects[categoryId] = state.projects[categoryId] || []).push(row);
  return clone(row);
}
export async function deleteProject(id) {
  await wait();
  Object.keys(state.projects).forEach((k) => { state.projects[k] = state.projects[k].filter((p) => p.id !== id); });
}

export async function insertNote(_userId, note) {
  await wait();
  const row = { id: uuid(), text: note.text || "", x: Math.round(note.x), y: Math.round(note.y), seed: false, color: null, collapsed: false, width: null, height: null };
  if (note.isDraft) { state.clipboardDraft = { id: row.id, text: row.text }; return clone(row); }
  state.notes.push(row);
  return clone(row);
}
function patchNote(id, patch) {
  if (state.clipboardDraft && state.clipboardDraft.id === id) { state.clipboardDraft = { ...state.clipboardDraft, ...patch }; return; }
  state.notes = state.notes.map((n) => (n.id === id ? { ...n, ...patch } : n));
}
export async function updateNoteText(id, text) { await wait(); patchNote(id, { text }); }
export async function updateNotePosition(id, x, y) { await wait(); patchNote(id, { x: Math.round(x), y: Math.round(y) }); }
export async function updateNoteColor(id, color) { await wait(); patchNote(id, { color }); }
export async function updateNoteCollapsed(id, collapsed) { await wait(); patchNote(id, { collapsed }); }
export async function updateNoteSize(id, width, height) { await wait(); patchNote(id, { width, height }); }
export async function deleteNote(id) {
  await wait();
  if (state.clipboardDraft && state.clipboardDraft.id === id) { state.clipboardDraft = null; return; }
  state.notes = state.notes.filter((n) => n.id !== id);
}

export async function upsertDraft(_userId, nodeKey, draft) {
  await wait();
  state.drafts = state.drafts.filter((d) => d.id !== draft.id).concat([{ ...draft, nodeKey }]);
}
export async function deleteDraft(id) { await wait(); state.drafts = state.drafts.filter((d) => d.id !== id); }

export async function replaceAllData(_userId, data) {
  await wait();
  const projectIdByOldId = {};
  const projects = {};
  Object.entries(data.projects || {}).forEach(([cat, list]) => {
    projects[cat] = list.map((p) => { const id = uuid(); projectIdByOldId[p.id] = id; return { id, name: p.name, seed: false }; });
  });
  const itemIdByOldId = {};
  const items = (data.items || []).map((i) => {
    const id = uuid(); itemIdByOldId[i.id] = id;
    return { ...i, id, projectId: i.projectId ? projectIdByOldId[i.projectId] || null : null, doneAt: i.doneAt ? new Date(i.doneAt).getTime() : null };
  });
  const subPendientes = {};
  Object.entries(data.subPendientes || {}).forEach(([oldId, subs]) => {
    const pid = itemIdByOldId[oldId];
    if (pid) subPendientes[pid] = subs.map((s) => ({ ...s, id: uuid(), pendienteId: pid }));
  });
  state = {
    items, projects, subPendientes,
    notes: (data.notes || []).map((n) => ({ ...n, id: uuid() })),
    clipboardDraft: data.clipboardDraft ? { id: uuid(), text: data.clipboardDraft.text } : null,
    drafts: [],
    categories: Array.isArray(data.categories) && data.categories.length > 0 ? clone(data.categories) : state.categories,
  };
}
