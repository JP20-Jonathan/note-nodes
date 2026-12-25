// Capa de acceso a datos sobre Supabase (tablas pendientes/subpendientes/
// categorias/notes en la base — "items"/"projects" en el nombre de tabla
// original, renombrada a "actividades" en 2026-09-23 y a "pendientes" en
// 2026-10-11 — una fila por registro, con RLS por user_id). Traduce entre
// las columnas de la base (snake_case, project_id/anchor_month/sort_order)
// y la forma que ya espera el resto de la app (camelCase, projects
// agrupados por categoría) para no tener que tocar businessRules.js/
// useArbolViewModel — el runtime JS sigue hablando de "items"/"projects",
// solo cambió el nombre de la tabla en Postgres.
import { supabase } from "./supabaseClient.js";
import { uuid } from "../data/ids.js";
import { toIso } from "../data/backup.js";

// Supabase devuelve como máximo 1000 filas por consulta. Los pendientes
// completados se van acumulando con los años, así que todo lo que se lee
// "completo" pasa por acá: pide páginas de 1000 hasta que una llegue corta.
// `build` recibe la consulta base y le agrega filtros/orden.
const PAGE = 1000;
async function selectAll(table, columns, build) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(supabase.from(table).select(columns)).range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

// La tabla "borradores" es posterior a la primera versión. Si todavía no se
// corrió, la base responde que la tabla no existe: en ese caso la app sigue
// funcionando y los borradores se quedan solo en este navegador.
function isMissingTable(error) {
  if (!error) return false;
  const msg = `${error.message || ""}`.toLowerCase();
  return error.code === "42P01" || error.code === "PGRST205" || error.code === "PGRST204"
    || msg.includes("could not find the table") || msg.includes("does not exist");
}

function rowToDraft(row) {
  return { ...(row.data || {}), id: row.id, updatedAt: row.updated_at ? new Date(row.updated_at).getTime() : Date.now(), nodeKey: row.node_key };
}

// Una fila de "nodos_padre" -> la forma que usa la app (ver categories.js).
// `id` es la clave ("estudio_a1b2c", por ejemplo), no el uuid de la fila: es lo que
// guardan los pendientes en su columna category.
function rowToCategory(row) {
  return {
    id: row.clave, label: row.nombre, color: row.color, emoji: row.emoji,
    projectField: row.campo_proyecto || null, order: row.orden,
  };
}
function categoryToRow(userId, cat) {
  return {
    user_id: userId, clave: cat.id, nombre: cat.label, color: cat.color, emoji: cat.emoji,
    campo_proyecto: cat.projectField || null, orden: cat.order ?? 0,
  };
}

function rowToItem(row) {
  return {
    id: row.id,
    name: row.name,
    category: row.category,
    projectId: row.project_id,
    tipificado: row.tipificado,
    anchorMonth: row.anchor_month,
    anchorWeek: row.anchor_week,
    deadline: row.deadline,
    order: row.sort_order,
    done: row.done,
    doneAt: row.done_at ? new Date(row.done_at).getTime() : null,
    seed: row.seed,
    notes: row.notes || "",
    createdAt: new Date(row.created_at).getTime(),
  };
}

function rowToProject(row) {
  return { id: row.id, name: row.name, seed: row.seed };
}

function rowToNote(row) {
  return {
    id: row.id, text: row.text, x: row.x, y: row.y, seed: row.seed,
    color: row.color || null, collapsed: !!row.collapsed,
    width: row.width || null, height: row.height || null,
  };
}

// Un SubPendiente solo tiene nombre y nota propios — categoría, proyecto,
// tipificado, fecha límite, etc. los hereda del pendiente padre (ver
// pendienteId), así que no se duplican acá.
function rowToSubPendiente(row) {
  return {
    id: row.id, pendienteId: row.pendiente_id, name: row.name, notes: row.notes || "",
    done: !!row.done, doneAt: row.done_at ? new Date(row.done_at).getTime() : null,
    createdAt: new Date(row.created_at).getTime(),
  };
}

export async function fetchAllData(userId) {
  const [itemRows, projectRows, noteRows, subRows, draftRes, categoryRes] = await Promise.all([
    selectAll("pendientes", "*", (q) => q.eq("user_id", userId).order("sort_order", { ascending: true }).order("id", { ascending: true })),
    selectAll("categorias", "*", (q) => q.eq("user_id", userId).order("created_at", { ascending: true }).order("id", { ascending: true })),
    selectAll("notes", "*", (q) => q.eq("user_id", userId).order("created_at", { ascending: true }).order("id", { ascending: true })),
    selectAll("subpendientes", "*", (q) => q.eq("user_id", userId).order("created_at", { ascending: true }).order("id", { ascending: true })),
    selectAll("borradores", "*", (q) => q.eq("user_id", userId).order("id", { ascending: true }))
      .then((rows) => ({ rows, available: true }))
      .catch((error) => { if (isMissingTable(error)) return { rows: [], available: false }; throw error; }),
    // Igual que borradores: si la tabla todavía no existe, la
    // app deduce las categorías de los pendientes que ya existen.
    selectAll("nodos_padre", "*", (q) => q.eq("user_id", userId).order("orden", { ascending: true }).order("created_at", { ascending: true }))
      .then((rows) => ({ rows, available: true }))
      .catch((error) => { if (isMissingTable(error)) return { rows: [], available: false }; throw error; }),
  ]);

  const projects = {};
  projectRows.forEach((row) => {
    (projects[row.category] || (projects[row.category] = [])).push(rowToProject(row));
  });

  const subPendientes = {};
  subRows.forEach((row) => {
    const sub = rowToSubPendiente(row);
    (subPendientes[sub.pendienteId] || (subPendientes[sub.pendienteId] = [])).push(sub);
  });

  // El borrador de la Nota Rápida vive en la misma tabla "notes", marcado
  // con is_draft — se saca aparte para que nunca se dibuje como nota
  // flotante en el lienzo. Si por abrir la app en dos dispositivos a la vez
  // llegara a haber más de una fila así, se usa la más reciente.
  const draftRows = noteRows.filter((row) => row.is_draft);
  const draftRow = draftRows.length > 0 ? draftRows[draftRows.length - 1] : null;
  const notes = noteRows.filter((row) => !row.is_draft).map(rowToNote);

  return {
    items: itemRows.map(rowToItem),
    projects,
    notes,
    clipboardDraft: draftRow ? { id: draftRow.id, text: draftRow.text || "" } : null,
    subPendientes,
    drafts: draftRes.rows.map(rowToDraft),
    draftsInDb: draftRes.available,
    categories: categoryRes.rows.map(rowToCategory),
    categoriesInDb: categoryRes.available,
  };
}

// ---- Categorías (nodos padre) ----

// Para guardar las del primer uso o rescatar una que falte. "ignoreDuplicates":
// si la Mac y el celular siembran a la vez, la regla unique (user_id, clave)
// evita duplicados y el segundo simplemente no inserta nada.
export async function insertCategories(userId, list) {
  if (list.length === 0) return;
  const { error } = await supabase.from("nodos_padre")
    .upsert(list.map((cat) => categoryToRow(userId, cat)), { onConflict: "user_id,clave", ignoreDuplicates: true });
  if (error) throw error;
}

export async function insertCategory(userId, cat) {
  const { data: row, error } = await supabase.from("nodos_padre").insert(categoryToRow(userId, cat)).select().single();
  if (error) throw error;
  return rowToCategory(row);
}

export async function updateCategory(categoryId, patch) {
  const row = {};
  if ("label" in patch) row.nombre = patch.label;
  if ("color" in patch) row.color = patch.color;
  if ("emoji" in patch) row.emoji = patch.emoji;
  if ("projectField" in patch) row.campo_proyecto = patch.projectField || null;
  if ("order" in patch) row.orden = patch.order;
  const { error } = await supabase.from("nodos_padre").update(row).eq("clave", categoryId);
  if (error) throw error;
}

// Borra la categoría y todo lo que cuelga de ella en una sola transacción
// en la base (función eliminar_nodo_padre, ver supabase/schema.sql).
export async function deleteCategory(categoryId) {
  const { error } = await supabase.rpc("eliminar_nodo_padre", { p_clave: categoryId });
  if (error) throw error;
}

// Borradores de "nuevo pendiente" a medio escribir (ver data/itemDrafts.js).
export async function upsertDraft(userId, nodeKey, draft) {
  const { id, updatedAt, nodeKey: _ignored, synced: _s, ...data } = draft;
  const { error } = await supabase.from("borradores").upsert({
    id, user_id: userId, node_key: nodeKey, data, updated_at: toIso(updatedAt) || new Date().toISOString(),
  });
  if (error) throw error;
}

export async function deleteDraft(id) {
  const { error } = await supabase.from("borradores").delete().eq("id", id);
  if (error) throw error;
}

export async function insertItem(userId, data) {
  const { data: row, error } = await supabase
    .from("pendientes")
    .insert({
      user_id: userId,
      name: data.name,
      category: data.category,
      project_id: data.projectId || null,
      tipificado: data.tipificado,
      anchor_month: data.anchorMonth || null,
      anchor_week: data.anchorWeek || null,
      deadline: data.deadline || null,
      sort_order: data.order ?? 0,
      seed: !!data.seed,
      notes: data.notes || null,
    })
    .select()
    .single();
  if (error) throw error;
  return rowToItem(row);
}

export async function updateItem(id, patch) {
  const row = {};
  if ("name" in patch) row.name = patch.name;
  if ("category" in patch) row.category = patch.category;
  if ("projectId" in patch) row.project_id = patch.projectId || null;
  if ("tipificado" in patch) row.tipificado = patch.tipificado;
  if ("anchorMonth" in patch) row.anchor_month = patch.anchorMonth || null;
  if ("anchorWeek" in patch) row.anchor_week = patch.anchorWeek || null;
  if ("deadline" in patch) row.deadline = patch.deadline || null;
  if ("order" in patch) row.sort_order = patch.order;
  if ("done" in patch) row.done = patch.done;
  if ("doneAt" in patch) row.done_at = patch.doneAt;
  if ("notes" in patch) row.notes = patch.notes || null;
  const { error } = await supabase.from("pendientes").update(row).eq("id", id);
  if (error) throw error;
}

export async function deleteItem(id) {
  const { error } = await supabase.from("pendientes").delete().eq("id", id);
  if (error) throw error;
}

export async function updateItemsOrder(updates) {
  await Promise.all(updates.map(({ id, order }) => updateItem(id, { order })));
}

export async function insertSubPendiente(userId, pendienteId, data) {
  const { data: row, error } = await supabase
    .from("subpendientes")
    .insert({ user_id: userId, pendiente_id: pendienteId, name: data.name, notes: data.notes || null })
    .select()
    .single();
  if (error) throw error;
  return rowToSubPendiente(row);
}

export async function updateSubPendiente(id, patch) {
  const row = {};
  if ("name" in patch) row.name = patch.name;
  if ("notes" in patch) row.notes = patch.notes || null;
  if ("done" in patch) row.done = patch.done;
  if ("doneAt" in patch) row.done_at = patch.doneAt;
  const { error } = await supabase.from("subpendientes").update(row).eq("id", id);
  if (error) throw error;
}

export async function deleteSubPendiente(id) {
  const { error } = await supabase.from("subpendientes").delete().eq("id", id);
  if (error) throw error;
}

export async function insertProject(userId, categoryId, name) {
  const { data: row, error } = await supabase
    .from("categorias")
    .insert({ user_id: userId, category: categoryId, name })
    .select()
    .single();
  if (error) throw error;
  return rowToProject(row);
}

export async function deleteProject(id) {
  const { error } = await supabase.from("categorias").delete().eq("id", id);
  if (error) throw error;
}

export async function insertNote(userId, note) {
  const payload = { user_id: userId, text: note.text || "", x: Math.round(note.x), y: Math.round(note.y) };
  // is_draft solo se manda cuando aplica (borrador de la Nota Rápida) para
  // que crear una nota flotante normal siga funcionando aunque todavía no
  // se haya corrido la migración que agrega esa columna.
  if (note.isDraft) payload.is_draft = true;
  const { data: row, error } = await supabase.from("notes").insert(payload).select().single();
  if (error) throw error;
  return rowToNote(row);
}

export async function updateNoteText(id, text) {
  const { error } = await supabase.from("notes").update({ text }).eq("id", id);
  if (error) throw error;
}

export async function updateNotePosition(id, x, y) {
  const { error } = await supabase.from("notes").update({ x: Math.round(x), y: Math.round(y) }).eq("id", id);
  if (error) throw error;
}

export async function updateNoteColor(id, color) {
  const { error } = await supabase.from("notes").update({ color }).eq("id", id);
  if (error) throw error;
}

export async function updateNoteCollapsed(id, collapsed) {
  const { error } = await supabase.from("notes").update({ collapsed }).eq("id", id);
  if (error) throw error;
}

export async function updateNoteSize(id, width, height) {
  const { error } = await supabase.from("notes").update({ width, height }).eq("id", id);
  if (error) throw error;
}

export async function deleteNote(id) {
  const { error } = await supabase.from("notes").delete().eq("id", id);
  if (error) throw error;
}

// ---- Restaurar un respaldo ----
// Orden a propósito: primero se INSERTA todo lo del respaldo y solo cuando
// eso terminó bien se borra lo que había antes. Así, si algo falla a mitad
// de camino (red caída, un dato inválido), se deshace lo recién insertado y
// los datos de siempre quedan intactos — antes era al revés (borrar y
// después insertar) y un fallo dejaba la base a medias.
// `data` ya viene validado por validateBackup (data/backup.js).
const CHUNK = 200;
async function insertChunks(table, rows, insertedIds) {
  for (let i = 0; i < rows.length; i += CHUNK) {
    const chunk = rows.slice(i, i + CHUNK);
    const { error } = await supabase.from(table).insert(chunk);
    if (error) throw error;
    insertedIds.push(...chunk.map((r) => r.id));
  }
}
async function deleteByIds(table, ids) {
  for (let i = 0; i < ids.length; i += 100) {
    const { error } = await supabase.from(table).delete().in("id", ids.slice(i, i + 100));
    if (error) throw error;
  }
}
async function idsOf(table, userId) {
  const rows = await selectAll(table, "id", (q) => q.eq("user_id", userId).order("id", { ascending: true }));
  return rows.map((r) => r.id);
}

export async function replaceAllData(userId, data) {
  // 1. Qué hay hoy (solo ids) — es lo único que se va a borrar al final.
  const old = {
    pendientes: await idsOf("pendientes", userId),
    categorias: await idsOf("categorias", userId),
    notes: await idsOf("notes", userId),
    borradores: null,
  };
  try { old.borradores = await idsOf("borradores", userId); } catch (e) { if (!isMissingTable(e)) throw e; }

  // 2. Filas nuevas con ids generados acá — los del archivo no se reusan
  //    porque seguirían ocupados por las filas viejas hasta el paso 4.
  const projectIdByOldId = {};
  const projectRows = [];
  for (const [categoryId, list] of Object.entries(data.projects || {})) {
    for (const project of list) {
      const id = uuid();
      if (project.id) projectIdByOldId[project.id] = id;
      projectRows.push({ id, user_id: userId, category: categoryId, name: project.name });
    }
  }

  const itemIdByOldId = {};
  const itemRows = (data.items || []).map((item) => {
    const id = uuid();
    if (item.id) itemIdByOldId[item.id] = id;
    return {
      id, user_id: userId, name: item.name, category: item.category,
      project_id: item.projectId ? projectIdByOldId[item.projectId] || null : null,
      tipificado: item.tipificado,
      anchor_month: item.anchorMonth || null, anchor_week: item.anchorWeek || null,
      deadline: item.deadline || null, sort_order: item.order || 0,
      done: !!item.done, done_at: item.done ? toIso(item.doneAt) : null,
      notes: item.notes || null,
      created_at: toIso(item.createdAt) || new Date().toISOString(),
    };
  });

  const subRows = [];
  for (const [oldItemId, subs] of Object.entries(data.subPendientes || {})) {
    const pendienteId = itemIdByOldId[oldItemId];
    if (!pendienteId) continue;
    for (const sub of subs) {
      subRows.push({
        id: uuid(), user_id: userId, pendiente_id: pendienteId, name: sub.name, notes: sub.notes || null,
        done: !!sub.done, done_at: sub.done ? toIso(sub.doneAt) : null,
        created_at: toIso(sub.createdAt) || new Date().toISOString(),
      });
    }
  }

  const noteRows = (data.notes || []).map((n) => ({
    id: uuid(), user_id: userId, text: n.text || "", x: Math.round(n.x || 0), y: Math.round(n.y || 0),
    color: n.color || null, collapsed: !!n.collapsed, width: n.width || null, height: n.height || null, is_draft: false,
  }));
  if (data.clipboardDraft && data.clipboardDraft.text) {
    noteRows.push({
      id: uuid(), user_id: userId, text: data.clipboardDraft.text, x: 0, y: 0,
      color: null, collapsed: false, width: null, height: null, is_draft: true,
    });
  }

  // Los borradores se guardan por nodo ("categoria:idDeProyecto") — el id
  // del proyecto cambió con la restauración, así que la llave se traduce.
  const draftRows = [];
  if (old.borradores) {
    for (const [nodeKey, list] of Object.entries(data.drafts || {})) {
      if (!Array.isArray(list)) continue;
      const [cat, proj] = nodeKey.split(":");
      const newKey = `${cat}:${proj && proj !== "none" ? projectIdByOldId[proj] || "none" : "none"}`;
      for (const draft of list) {
        if (!draft || typeof draft !== "object") continue;
        const { id: _id, updatedAt, nodeKey: _k, synced: _s, ...rest } = draft;
        if (rest.projectChoice && projectIdByOldId[rest.projectChoice]) rest.projectChoice = projectIdByOldId[rest.projectChoice];
        draftRows.push({ id: uuid(), user_id: userId, node_key: newKey, data: rest, updated_at: toIso(updatedAt) || new Date().toISOString() });
      }
    }
  }

  // 3. Insertar. Si algo falla, se borra lo que alcanzó a entrar y se
  //    vuelve a lanzar el error: la base queda como estaba.
  const inserted = { categorias: [], pendientes: [], subpendientes: [], notes: [], borradores: [] };
  try {
    await insertChunks("categorias", projectRows, inserted.categorias);
    await insertChunks("pendientes", itemRows, inserted.pendientes);
    await insertChunks("subpendientes", subRows, inserted.subpendientes);
    await insertChunks("notes", noteRows, inserted.notes);
    await insertChunks("borradores", draftRows, inserted.borradores);
  } catch (error) {
    try {
      await deleteByIds("pendientes", inserted.pendientes); // arrastra sus subpendientes (on delete cascade)
      await deleteByIds("categorias", inserted.categorias);
      await deleteByIds("notes", inserted.notes);
      await deleteByIds("borradores", inserted.borradores);
    } catch (cleanupError) {
      error.message = `${error.message || "Error"} — además no se pudo limpiar lo que alcanzó a copiarse; puede haber pendientes duplicados, pero no se borró nada de lo que ya tenías.`;
    }
    throw error;
  }

  // 4. Recién ahora se retira lo anterior. Si esto fallara, lo peor que
  //    pasa es que queden datos duplicados (viejos + nuevos), nunca perdidos.
  await deleteByIds("pendientes", old.pendientes);
  await deleteByIds("categorias", old.categorias);
  await deleteByIds("notes", old.notes);
  if (old.borradores) await deleteByIds("borradores", old.borradores);

  // 5. Categorías (solo respaldos que las traen, versión 3 en adelante).
  //    Van de últimas y como "upsert" por clave: no se pueden insertar
  //    primero y borrar después como lo demás, porque la clave es única
  //    por usuario y chocaría con la fila vieja. Si el respaldo es más
  //    viejo y no las trae, se dejan las actuales; App.jsx igual crea las
  //    que falten para que ningún pendiente restaurado quede sin su nodo.
  if (Array.isArray(data.categories) && data.categories.length > 0) {
    try {
      const { error } = await supabase.from("nodos_padre")
        .upsert(data.categories.map((cat, i) => categoryToRow(userId, { ...cat, order: i })), { onConflict: "user_id,clave" });
      if (error) throw error;
      const keep = new Set(data.categories.map((c) => c.id));
      const current = await selectAll("nodos_padre", "id,clave", (q) => q.eq("user_id", userId).order("id", { ascending: true }));
      await deleteByIds("nodos_padre", current.filter((r) => !keep.has(r.clave)).map((r) => r.id));
    } catch (e) { if (!isMissingTable(e)) throw e; }
  }
}
