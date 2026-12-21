import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { supabase, DEMO_MODE, DEMO_EMPTY, CONFIG_MISSING } from "./lib/supabaseClient.js";
import { db } from "./lib/dataSource.js";
import { AuthScreen } from "./components/auth/AuthScreen.jsx";
import { OnboardingScreen } from "./components/OnboardingScreen.jsx";
import { monthKey, addMonthKey, mondayOf, addDaysToDateStr, pad2 } from "./data/dateUtils.js";
import { anchorFor, countActiveForCap, matchQuickNoteTarget } from "./data/businessRules.js";
import { getTipificado } from "./data/tipificados.js";
import { UNCATEGORIZED, UNCATEGORIZED_ID, registerCategories, resolveCategories, newCategoryKey } from "./data/categories.js";
import { loadColorOverrides, saveColorOverrides, categoryColorKey } from "./data/colorOverrides.js";
import { useArbolViewModel } from "./hooks/useArbolViewModel.js";
import { useDragGhost } from "./hooks/useDragGhost.js";
import { ForceGraph } from "./components/tree/ForceGraph.jsx";
import { IndicatorsPanel } from "./components/tree/IndicatorsPanel.jsx";
import { ColorLegend } from "./components/tree/ColorLegend.jsx";
import { ContextMenu } from "./components/ContextMenu.jsx";
import { ClipboardComposer } from "./components/tree/ClipboardComposer.jsx";
import { draftNodeKey, listDrafts, initDrafts, allDrafts } from "./data/itemDrafts.js";
import {
  buildBackup, validateBackup, backupCounts, describeCounts, downloadJson,
  listAutoBackups, saveAutoBackup, markBackupDownloaded, daysSinceBackupDownload,
} from "./data/backup.js";
import { useToday } from "./hooks/useToday.js";
import { longPressHandlers } from "./hooks/longPress.js";
import { Starfield } from "./components/Starfield.jsx";
import { Icon } from "./components/Icon.jsx";
import { BackupModal } from "./components/modals/BackupModal.jsx";
import { FloatingNote, CollapsedNoteChip } from "./components/tree/FloatingNote.jsx";
import { ItemDetailPopover } from "./components/modals/ItemDetailPopover.jsx";
import { ItemFormModal } from "./components/modals/ItemFormModal.jsx";
import { CompletedItemsModal } from "./components/modals/CompletedItemsModal.jsx";
import { ColorControllerModal } from "./components/modals/ColorControllerModal.jsx";
import { CategoryFormModal } from "./components/modals/CategoryFormModal.jsx";
import { CategoryDeleteModal } from "./components/modals/CategoryDeleteModal.jsx";
import { TableroView } from "./components/tablero/TableroView.jsx";
import { CategoriaBoardView } from "./components/tablero/CategoriaBoardView.jsx";

const DEMO_USER = { id: "demo-user", email: "modo demo — datos de ejemplo" };

export function App() {
  const [session, setSession] = useState(undefined);
  // true mientras el usuario llegó desde el enlace de "olvidé mi contraseña"
  // y todavía no eligió la nueva (Supabase ya lo dejó con sesión en ese
  // momento, pero no tiene sentido mostrarle la app antes de que la cambie).
  const [recovering, setRecovering] = useState(false);

  useEffect(() => {
    if (!supabase) return undefined;
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((event, sess) => {
      if (event === "PASSWORD_RECOVERY") setRecovering(true);
      setSession(sess);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  if (DEMO_MODE) {
    return <><Starfield /><PendientesApp userId={DEMO_USER.id} userEmail={DEMO_USER.email} /></>;
  }
  if (CONFIG_MISSING) {
    return (
      <div className="pnd-app center-screen">
        <div className="pnd-modal" style={{ position: "static" }}>
          <h3 style={{ margin: 0, fontSize: 18 }}>Falta configurar Supabase</h3>
          <p className="pnd-sub">Define VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY (archivo .env en local, o las variables de entorno del sitio en Netlify) y vuelve a compilar.</p>
        </div>
      </div>
    );
  }
  if (session === undefined) {
    return <><Starfield /><div className="pnd-app center-screen"><div className="loading-dot" /><p className="pnd-sub">Cargando…</p></div></>;
  }
  if (!session) return <><Starfield /><AuthScreen /></>;
  if (recovering) return <><Starfield /><AuthScreen recovery onRecoveryDone={() => setRecovering(false)} /></>;
  return <><Starfield /><PendientesApp key={session.user.id} userId={session.user.id} userEmail={session.user.email} /></>;
}

function PendientesApp({ userId, userEmail }) {
  const [items, setItems] = useState([]);
  const [projects, setProjects] = useState({});
  const [notes, setNotes] = useState([]);
  // Borrador de la Nota Rápida (ClipboardComposer) — vive en la tabla
  // "notes" marcado con is_draft, separado de `notes` (que son las notas
  // flotantes del lienzo) para que nunca se dibuje como una de ellas.
  // null = todavía no hay nada guardado en la base para este usuario.
  const [clipboardDraft, setClipboardDraft] = useState(null);
  const draftCreatingRef = useRef(null);
  // Subpendientes agrupados por id de pendiente padre (mismo patrón que
  // `projects`, agrupado por categoría) para que ItemDetailPopover los
  // busque en O(1) en vez de filtrar un array plano en cada render.
  const [subPendientes, setSubPendientes] = useState({});
  // Categorías = nodos padre del Árbol (tabla nodos_padre, ver
  // data/categories.js). categoriesInDb = false si la tabla todavía
  // no existe en la base: se deducen de los pendientes y no se pueden editar.
  const [categories, setCategories] = useState([UNCATEGORIZED]);
  // Cuenta sin nada todavía: antes del Árbol se pregunta qué categorías crear.
  const [isNewAccount, setIsNewAccount] = useState(false);
  const [categoriesInDb, setCategoriesInDb] = useState(false);
  // Se publica en el registro en cada render, ANTES de que se dibujen los
  // hijos, para que getCategory() en cualquier componente vea la lista al día.
  registerCategories(categories);
  // Ventanas de categoría: { mode: "create" } | { mode: "edit", category }
  const [categoryForm, setCategoryForm] = useState(null);
  const [categoryToDelete, setCategoryToDelete] = useState(null);
  const [loaded, setLoaded] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [tab, setTab] = useState("tree");
  const [tableroView, setTableroView] = useState("tipificacion");
  const [completeDragOver, setCompleteDragOver] = useState(false);
  const [treeExpanded, setTreeExpanded] = useState(false);
  // Indicadores y leyenda flotan encima del grafo; en una pantalla de
  // celular lo tapan casi entero, así que ahí arrancan ocultos y se
  // muestran con el botón de capas del lienzo.
  const [panelsVisible, setPanelsVisible] = useState(() => (typeof window === "undefined" ? true : window.innerWidth > 640));
  const [detailItem, setDetailItem] = useState(null);
  // De dónde se abrió el popover de detalle — "grafo" exige un segundo clic
  // para marcar hecho (ver ItemDetailPopover), el Tablero no.
  const [detailSource, setDetailSource] = useState(null);
  const openDetailFromTablero = useCallback((item) => { setDetailItem(item); setDetailSource("tablero"); }, []);
  // Filtro de tipificado del panel de indicadores — a propósito NO se
  // persiste (ver IndicatorsPanel.jsx): es una exploración puntual de la
  // sesión, no algo que tenga sentido recordar entre recargas.
  const [tipificadoFilter, setTipificadoFilter] = useState(() => new Set());
  const toggleTipificadoFilter = useCallback((tipId) => {
    setTipificadoFilter((prev) => {
      const next = new Set(prev);
      if (next.has(tipId)) next.delete(tipId);
      else next.add(tipId);
      return next;
    });
  }, []);
  const [editingNoteId, setEditingNoteId] = useState(null);
  const [showCompletedModal, setShowCompletedModal] = useState(false);
  const [showBackupModal, setShowBackupModal] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [draftsInDb, setDraftsInDb] = useState(true);
  const [autoBackups, setAutoBackups] = useState(() => listAutoBackups(userId));
  const [backupAge, setBackupAge] = useState(() => daysSinceBackupDownload());
  const [showColorController, setShowColorController] = useState(false);
  const [colorOverrides, setColorOverrides] = useState(() => loadColorOverrides());
  const handleColorOverrideChange = useCallback((key, hex) => {
    setColorOverrides((prev) => {
      const next = { ...prev, [key]: hex };
      saveColorOverrides(next);
      return next;
    });
  }, []);
  const handleColorOverrideReset = useCallback((key) => {
    setColorOverrides((prev) => {
      const next = { ...prev };
      delete next[key];
      saveColorOverrides(next);
      return next;
    });
  }, []);
  const [formState, setFormState] = useState(null);
  const fileInputRef = useRef(null);
  const canvasRef = useRef(null);
  const treeAreaRef = useRef(null);
  // Posición inicial de IndicatorsPanel/ColorLegend: se miden en vivo contra
  // el lienzo del Árbol (esquina superior izquierda / inferior derecha, "como
  // están" hoy) para que arranquen ahí mismo aunque ahora vivan por fuera del
  // lienzo (necesario para poder arrastrarlos también al fondo sin usar). Si
  // el usuario ya los arrastró antes, cada componente ignora este default
  // (ver useDraggablePosition + localStorage dentro de cada uno).
  const [indicatorsDefaultPos, setIndicatorsDefaultPos] = useState(null);
  const [legendDefaultPos, setLegendDefaultPos] = useState(null);
  // Tamaño del lienzo EN MODO NORMAL (relativo a treeAreaRef, mismo sistema
  // de coordenadas que las posiciones de ambos paneles) — se lo pasamos
  // para que cada uno sepa si lo arrastraron "al fondo sin usar" (fuera del
  // lienzo). A propósito solo se actualiza fuera de pantalla completa: el
  // lienzo expandido mide mucho más alto, y si tomáramos esa medida como
  // referencia, una posición que estaba afuera en modo normal pasaría a
  // leerse como "adentro" del lienzo gigante — justo el punto en el que el
  // panel aparece encimado en medio de la vista en vez de quedar oculto.
  const [canvasBounds, setCanvasBounds] = useState(null);
  useEffect(() => {
    const canvasEl = canvasRef.current;
    const areaEl = treeAreaRef.current;
    if (!canvasEl || !areaEl || typeof ResizeObserver === "undefined") return;
    function recompute() {
      const canvasRect = canvasEl.getBoundingClientRect();
      const areaRect = areaEl.getBoundingClientRect();
      setIndicatorsDefaultPos({ x: canvasRect.left - areaRect.left + 10, y: canvasRect.top - areaRect.top + 10 });
      setLegendDefaultPos({ x: canvasRect.right - areaRect.left - 230, y: canvasRect.bottom - areaRect.top - 120 });
      if (!treeExpanded) setCanvasBounds({ width: canvasRect.width, height: canvasRect.height });
    }
    recompute();
    const ro = new ResizeObserver(recompute);
    ro.observe(canvasEl);
    return () => ro.disconnect();
  }, [tab, loaded, treeExpanded, isNewAccount]);

  const { year, month, day } = useToday();
  const todayRef = useRef({ year, month, day });
  todayRef.current = { year, month, day };
  const currentMonthKey = useMemo(() => monthKey(year, month), [year, month]);
  const nextMonthKey = useMemo(() => addMonthKey(currentMonthKey, 1), [currentMonthKey]);
  const currentWeekStart = useMemo(() => mondayOf(year, month, day), [year, month, day]);
  const nextWeekStart = useMemo(() => addDaysToDateStr(currentWeekStart, 7), [currentWeekStart]);
  // Fecha real de HOY (no "el 1 del mes actual", que es lo que varios
  // componentes usaban a modo de aproximación — bug real: "vence"/"venció"
  // y el color de urgencia de los chips de deadline solo funcionaban bien
  // los primeros días del mes). Se calcula una sola vez acá y se pasa hacia
  // abajo a todo lo que compare contra "hoy".
  const todayStr = useMemo(() => `${year}-${pad2(month)}-${pad2(day)}`, [year, month, day]);
  const arbolViewModel = useArbolViewModel(categories, items, projects, currentMonthKey, currentWeekStart, nextWeekStart, colorOverrides, subPendientes);
  const dragGhost = useDragGhost();

  // Escape cierra la vista de pantalla completa del Árbol.
  useEffect(() => {
    if (!treeExpanded) return;
    function onKeyDown(e) { if (e.key === "Escape") setTreeExpanded(false); }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [treeExpanded]);

  // Pone en pantalla lo que devolvió la base (carga inicial, después de
  // restaurar un respaldo, o al refrescar tras volver a la pestaña).
  const applyData = useCallback((data) => {
    setItems(data.items);
    setProjects(data.projects);
    setNotes(data.notes);
    setClipboardDraft(data.clipboardDraft);
    setSubPendientes(data.subPendientes);
    const resolved = resolveCategories(data);
    setCategories(resolved.list);
    setIsNewAccount(resolved.isNew);
    setCategoriesInDb(!!data.categoriesInDb);
    setDraftsInDb(!!data.draftsInDb);
    initDrafts({
      rows: data.drafts,
      remoteApi: data.draftsInDb
        ? { upsert: (nodeKey, draft) => db.upsertDraft(userId, nodeKey, draft), remove: (id) => db.deleteDraft(id) }
        : null,
    });
  }, [userId]);

  // Lee todo de la base y guarda en nodos_padre las categorías que falten
  // (ver resolveCategories). Una cuenta nueva no guarda nada aquí: eso pasa
  // cuando la persona elige las suyas en OnboardingScreen.
  const loadAll = useCallback(async () => {
    const data = await db.fetchAllData(userId);
    const { missing } = resolveCategories(data);
    if (data.categoriesInDb && missing.length > 0) {
      await db.insertCategories(userId, missing);
      data.categories = [...data.categories, ...missing];
    }
    return data;
  }, [userId]);

  const [loadAttempt, setLoadAttempt] = useState(0);
  useEffect(() => {
    let cancelled = false;
    setLoadError(false);
    (async () => {
      try {
        const data = await loadAll();
        if (cancelled) return;
        applyData(data);
        setLoaded(true);
        // Copia automática del día (ver data/backup.js) — solo tras una
        // carga correcta, nunca con datos a medias.
        if (!DEMO_MODE) {
          const { year: y, month: m, day: d } = todayRef.current;
          const saved = saveAutoBackup(userId, `${y}-${pad2(m)}-${pad2(d)}`, buildBackup({ ...data, drafts: allDrafts() }));
          if (saved) setAutoBackups(listAutoBackups(userId));
        }
      } catch (e) {
        console.error("Error cargando los datos:", e);
        if (!cancelled) { setLoadError(true); setLoaded(true); }
      }
    })();
    return () => { cancelled = true; };
  }, [userId, loadAll, applyData, loadAttempt]);

  // Mac y celular a la vez: al volver a esta pestaña después de un rato sin
  // verla, se vuelve a leer la base para no trabajar sobre datos viejos.
  // Solo si no hay nada abierto a medio editar, para no pisarlo.
  const busyUiRef = useRef(false);
  useEffect(() => {
    let hiddenAt = null;
    async function onVisibility() {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (hiddenAt == null || Date.now() - hiddenAt < 120000) return;
      hiddenAt = null;
      if (busyUiRef.current) return;
      try {
        const data = await db.fetchAllData(userId);
        if (!busyUiRef.current) applyData(data);
      } catch (e) { /* sin conexión: se queda con lo que ya tenía en pantalla */ }
    }
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [userId, applyData]);

  const addItem = useCallback(async (data) => {
    const monthActive = items.filter((i) => i.tipificado === data.tipificado && !i.done);
    const maxOrder = monthActive.reduce((m, i) => Math.max(m, i.order || 0), -1);
    try {
      const row = await db.insertItem(userId, { ...data, order: maxOrder + 1 });
      setItems((prev) => [...prev, row]);
      setSaveError(false);
    } catch (e) {
      setSaveError(true);
    }
  }, [items, userId]);

  const patchItem = useCallback(async (id, patch) => {
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    try { await db.updateItem(id, patch); setSaveError(false); } catch (e) { setSaveError(true); }
  }, []);

  const deleteItemById = useCallback(async (id) => {
    setItems((prev) => prev.filter((i) => i.id !== id));
    // Sus subpendientes se borran en cascada en la base (FK on delete
    // cascade) — acá solo se limpia el estado local para que no queden
    // huérfanos a la vista hasta la próxima recarga.
    setSubPendientes((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });
    try { await db.deleteItem(id); setSaveError(false); } catch (e) { setSaveError(true); }
  }, []);

  const addSubPendiente = useCallback(async (pendienteId, data) => {
    try {
      const row = await db.insertSubPendiente(userId, pendienteId, data);
      setSubPendientes((prev) => ({ ...prev, [pendienteId]: [...(prev[pendienteId] || []), row] }));
      setSaveError(false);
    } catch (e) {
      setSaveError(true);
    }
  }, [userId]);

  const deleteSubPendiente = useCallback(async (id, pendienteId) => {
    setSubPendientes((prev) => (
      prev[pendienteId] ? { ...prev, [pendienteId]: prev[pendienteId].filter((s) => s.id !== id) } : prev
    ));
    try { await db.deleteSubPendiente(id); setSaveError(false); } catch (e) { setSaveError(true); }
  }, []);

  const editSubPendiente = useCallback(async (id, pendienteId, data) => {
    setSubPendientes((prev) => (
      prev[pendienteId]
        ? { ...prev, [pendienteId]: prev[pendienteId].map((s) => (s.id === id ? { ...s, ...data } : s)) }
        : prev
    ));
    try { await db.updateSubPendiente(id, data); setSaveError(false); } catch (e) { setSaveError(true); }
  }, []);

  // Mismo patrón que toggleDone (abajo), pero sobre un subpendiente — el
  // reintento sin doneAt es por si todavía no corriste la migración
  // 2026-10-24 (done/done_at) en Supabase.
  const toggleSubPendienteDone = useCallback(async (id, pendienteId) => {
    const sub = (subPendientes[pendienteId] || []).find((s) => s.id === id);
    if (!sub) return;
    const done = !sub.done;
    const doneAt = done ? Date.now() : null;
    setSubPendientes((prev) => (
      prev[pendienteId]
        ? { ...prev, [pendienteId]: prev[pendienteId].map((s) => (s.id === id ? { ...s, done, doneAt } : s)) }
        : prev
    ));
    try {
      await db.updateSubPendiente(id, { done, doneAt: done ? new Date(doneAt).toISOString() : null });
      setSaveError(false);
    } catch (e) {
      try { await db.updateSubPendiente(id, { done }); setSaveError(false); } catch (e2) { setSaveError(true); }
    }
  }, [subPendientes]);

  const toggleDone = useCallback(async (id) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    const done = !item.done;
    const doneAt = done ? Date.now() : null;
    setItems((prev) => prev.map((i) => (i.id === id ? { ...i, done, doneAt } : i)));
    try {
      await db.updateItem(id, { done, doneAt: done ? new Date(doneAt).toISOString() : null });
      setSaveError(false);
    } catch (e) {
      // Si todavía no corriste la migración de done_at en Supabase, la
      // columna no existe y este update falla — reintenta sin ella para que
      // marcar hecho/pendiente nunca se rompa por eso (solo se pierde la
      // fecha de completado hasta que corras la migración).
      try { await db.updateItem(id, { done }); setSaveError(false); } catch (e2) { setSaveError(true); }
    }
  }, [items]);

  // Reordenar por arrastre: mueve draggedId a la posición de targetId dentro
  // de su mismo grupo (mismo tipificado, sin fecha límite, no completados) y
  // resecuencia el order de todo el grupo del 0 en adelante.
  const reorderItem = useCallback((draggedId, targetId) => {
    if (draggedId === targetId) return;
    setItems((prev) => {
      const dragged = prev.find((i) => i.id === draggedId);
      const target = prev.find((i) => i.id === targetId);
      if (!dragged || !target || dragged.tipificado !== target.tipificado) return prev;

      const siblings = prev
        .filter((i) => i.tipificado === dragged.tipificado && !i.done && !i.deadline)
        .sort((a, b) => (a.order || 0) - (b.order || 0));
      const fromIdx = siblings.findIndex((i) => i.id === draggedId);
      const toIdx = siblings.findIndex((i) => i.id === targetId);
      if (fromIdx === -1 || toIdx === -1) return prev;

      const reordered = siblings.filter((i) => i.id !== draggedId);
      reordered.splice(toIdx, 0, dragged);

      const orderById = {};
      reordered.forEach((i, idx) => { orderById[i.id] = idx; });
      const changed = [];
      const next = prev.map((i) => {
        if (orderById[i.id] == null || i.order === orderById[i.id]) return i;
        changed.push({ id: i.id, order: orderById[i.id] });
        return { ...i, order: orderById[i.id] };
      });
      if (changed.length > 0) db.updateItemsOrder(changed).then(() => setSaveError(false)).catch(() => setSaveError(true));
      return next;
    });
  }, []);

  // Reasignar por arrastre a una columna de otro tipificado (Tablero). El
  // ancla se recalcula igual que en ItemFormModal (misma tabla, anchorFor).
  // La fecha límite nunca se toca aquí: es un dato independiente del
  // tipificado, así que se conserva tal cual la tenía el pendiente.
  const reassignItem = useCallback(async (id, newTipificado) => {
    const item = items.find((i) => i.id === id);
    if (!item || item.tipificado === newTipificado) return;
    const tipDef = getTipificado(newTipificado);
    const anchors = anchorFor(newTipificado, { currentMonthKey, nextMonthKey, currentWeekStart, nextWeekStart });
    if (tipDef.cap != null) {
      const count = countActiveForCap(items, {
        category: item.category, projectId: item.projectId, tipificado: newTipificado,
        ...anchors, excludeId: item.id,
      });
      if (count >= tipDef.cap) {
        window.alert(`Ya tienes ${tipDef.cap} pendientes de "${tipDef.label}" en ${item.projectId ? "este proyecto" : "esta categoría"}.`);
        return;
      }
    }
    await patchItem(id, {
      tipificado: newTipificado,
      anchorMonth: anchors.anchorMonth,
      anchorWeek: anchors.anchorWeek,
    });
  }, [items, currentMonthKey, nextMonthKey, currentWeekStart, nextWeekStart, patchItem]);

  // Punto único de entrada para cualquier soltar dentro del Tablero: si el
  // pendiente arrastrado ya era de ese tipificado, es un reorden manual
  // (mismo grupo); si es de otro, es una reasignación.
  const handleTableroDrop = useCallback((draggedId, targetId, tipificadoId) => {
    const dragged = items.find((i) => i.id === draggedId);
    if (!dragged) return;
    if (dragged.tipificado === tipificadoId) {
      if (targetId) reorderItem(draggedId, targetId);
    } else {
      reassignItem(draggedId, tipificadoId);
    }
  }, [items, reorderItem, reassignItem]);

  // Renovar: mantiene el mismo tipificado pero actualiza su ancla al
  // período que le corresponde ahora (este_mes/esta_semana -> el actual,
  // proximo_mes/proxima_semana -> el siguiente a partir de hoy). Es la
  // opción rápida cuando no quieres reasignar a otro tipificado, solo
  // "renovar el plazo" del que ya tenía.
  const renewItem = useCallback(async (id) => {
    const item = items.find((i) => i.id === id);
    if (!item) return;
    const anchors = anchorFor(item.tipificado, { currentMonthKey, nextMonthKey, currentWeekStart, nextWeekStart });
    if (anchors.anchorMonth == null && anchors.anchorWeek == null) return;
    await patchItem(id, anchors);
  }, [items, currentMonthKey, nextMonthKey, currentWeekStart, nextWeekStart, patchItem]);

  // ---- Notas flotantes tipo Post-it — clic derecho sobre el lienzo vacío
  // abre un menú con "+ Nueva nota aquí" (ver ContextMenu.jsx). Antes era
  // doble-clic, detectado "a mano" porque el dblclick nativo choca con los
  // listeners de arrastre/zoom de d3 — un parche frágil que ya se rompió
  // una vez (ver historial de App.jsx). El clic derecho es un evento propio
  // que d3 no toca, y ya es el lenguaje que usa el resto de la app (clic
  // derecho en una nota = menú de color).
  const [canvasMenu, setCanvasMenu] = useState(null);
  const [nodeMenu, setNodeMenu] = useState(null);
  function openCanvasMenuAt(target, clientX, clientY) {
    // Misma exclusión por forma concreta de nodo que ya se necesitaba antes
    // (ver FloatingNote.jsx/ForceGraph.jsx): no abrir este menú si el clic
    // derecho fue sobre un nodo del árbol, una nota (que tiene su propio
    // menú de color) o cualquier control de la UI encima del lienzo.
    const NODE_SHAPE_TAGS = new Set(["circle", "polygon", "path", "text", "line", "ellipse", "foreignobject", "div"]);
    const tag = target.tagName ? target.tagName.toLowerCase() : "";
    if (NODE_SHAPE_TAGS.has(tag) || target.closest(".floating-note, button, input, textarea, select, .indicators-panel, .color-legend")) return false;
    // Las notas se posicionan relativas a treeAreaRef (todo el tab, no solo
    // el lienzo) — ver el comentario junto a su render más abajo.
    const rect = treeAreaRef.current.getBoundingClientRect();
    const rawX = clientX - rect.left;
    const rawY = clientY - rect.top;
    // -190 = mitad del ancho de .floating-note (380px), para que la nota
    // nazca centrada en el punto donde se hizo clic derecho, no con su
    // esquina ahí.
    const half = Math.min(190, (rect.width - 20) / 2);
    setCanvasMenu({ screenX: clientX, screenY: clientY, noteX: Math.round(Math.max(0, rawX - half)), noteY: Math.round(Math.max(0, rawY - 29)) });
    return true;
  }
  function handleCanvasContextMenu(e) {
    if (openCanvasMenuAt(e.target, e.clientX, e.clientY)) e.preventDefault();
  }
  // En el celular no hay clic derecho: mantener el dedo sobre el lienzo
  // vacío abre el mismo menú (ver hooks/longPress.js).
  const canvasLongPress = useMemo(
    () => longPressHandlers((info) => openCanvasMenuAt(info.target, info.clientX, info.clientY)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  async function createNoteAt(x, y) {
    try {
      const row = await db.insertNote(userId, { text: "", x, y });
      setNotes((prev) => [...prev, row]);
      setEditingNoteId(row.id);
      setSaveError(false);
    } catch (e) { setSaveError(true); }
  }
  // Desde ClipboardComposer: la "Nota rápida" crea un pendiente directo (no
  // una nota flotante) — el primer renglón que el usuario escribió es el
  // nombre, el resto (texto plano tal cual) es la nota opcional; categoría/
  // tipificado/fecha límite son el respaldo manual del composer, pero el
  // texto manda si menciona algo reconocible (ver matchQuickNoteTarget):
  // - Si menciona el título de un pendiente YA EXISTENTE, esta nota se suma
  //   como SUBPENDIENTE de ese en vez de crear uno nuevo (categoría,
  //   proyecto, tipificado y fecha del formulario se descartan — un
  //   subpendiente hereda todo eso de su padre).
  // - Si menciona una categoría (sola o como "categoria/proyecto", ej.
  //   "estudio/frontend"), esa categoría/proyecto pisa lo elegido a mano en
  //   el dropdown del composer.
  // - Si no menciona nada reconocible, se usa tal cual lo del composer
  //   (comportamiento de siempre).
  async function createItemFromComposer({ name, notes, category, tipificado, deadline }) {
    const text = [name, notes].filter(Boolean).join("\n");
    const match = matchQuickNoteTarget(text, { items, categories, projects });
    if (match.type === "pendiente") {
      await addSubPendiente(match.itemId, { name, notes });
      return;
    }
    const finalCategory = match.type === "category" ? match.categoryId : category;
    const projectId = match.type === "category" ? match.projectId : null;
    const anchors = anchorFor(tipificado, { currentMonthKey, nextMonthKey, currentWeekStart, nextWeekStart });
    await addItem({
      name, category: finalCategory, projectId, tipificado,
      anchorMonth: anchors.anchorMonth, anchorWeek: anchors.anchorWeek,
      deadline: deadline || null, notes,
    });
  }
  // Guarda el borrador de la Nota Rápida en la base — crea la fila
  // is_draft la primera vez que hay algo que guardar, la actualiza después,
  // y la borra cuando el texto queda vacío (nota convertida o vaciada a
  // mano). `draftCreatingRef` evita crear dos filas si el composer dispara
  // varios guardados mientras el primer insert todavía no vuelve.
  async function saveClipboardDraft(text) {
    const trimmed = text || "";
    if (!trimmed.trim()) {
      const id = clipboardDraft?.id;
      if (id) {
        setClipboardDraft(null);
        try { await db.deleteNote(id); setSaveError(false); } catch (e) { setSaveError(true); }
      }
      return;
    }
    let id = clipboardDraft?.id;
    if (!id) {
      if (!draftCreatingRef.current) {
        draftCreatingRef.current = db.insertNote(userId, { text: trimmed, x: 0, y: 0, isDraft: true })
          .finally(() => { draftCreatingRef.current = null; });
      }
      try {
        const row = await draftCreatingRef.current;
        id = row.id;
        setClipboardDraft({ id, text: trimmed });
        setSaveError(false);
        if (row.text !== trimmed) {
          try { await db.updateNoteText(id, trimmed); } catch (e) { setSaveError(true); }
        }
      } catch (e) { setSaveError(true); }
      return;
    }
    setClipboardDraft((prev) => (prev ? { ...prev, text: trimmed } : prev));
    try { await db.updateNoteText(id, trimmed); setSaveError(false); } catch (e) { setSaveError(true); }
  }
  async function commitNoteText(id, text) {
    const trimmed = text.trim();
    setEditingNoteId(null);
    if (!trimmed) {
      setNotes((prev) => prev.filter((n) => n.id !== id));
      try { await db.deleteNote(id); setSaveError(false); } catch (e) { setSaveError(true); }
    } else {
      setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, text: trimmed } : n)));
      try { await db.updateNoteText(id, trimmed); setSaveError(false); } catch (e) { setSaveError(true); }
    }
  }
  // Guardado silencioso mientras se sigue escribiendo una nota flotante (ver
  // FloatingNote) — no cierra la edición ni borra la nota si queda vacía;
  // eso solo lo decide commitNoteText al terminar.
  async function autosaveNoteText(id, text) {
    if (!text.trim()) return;
    try { await db.updateNoteText(id, text); setSaveError(false); } catch (e) { setSaveError(true); }
  }
  async function deleteNote(id) {
    setNotes((prev) => prev.filter((n) => n.id !== id));
    try { await db.deleteNote(id); setSaveError(false); } catch (e) { setSaveError(true); }
  }
  function startEditNote(id) { setEditingNoteId(id); }

  // Arrastrar una nota reposiciona su ancla libremente por el lienzo — así
  // el usuario puede sacarlas de en medio del árbol en vez de que floten
  // fijas estorbando la vista, sobre todo en pantalla completa.
  async function moveNote(id, x, y) {
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, x, y } : n)));
    try { await db.updateNotePosition(id, x, y); setSaveError(false); } catch (e) { setSaveError(true); }
  }
  // Doble clic colapsa/expande (acordeón): una nota que estorba se encoge a
  // una burbuja chica sin perder su texto ni su posición.
  async function toggleNoteCollapsed(id) {
    const note = notes.find((n) => n.id === id);
    if (!note) return;
    const collapsed = !note.collapsed;
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, collapsed } : n)));
    try { await db.updateNoteCollapsed(id, collapsed); setSaveError(false); } catch (e) { setSaveError(true); }
  }
  async function changeNoteColor(id, color) {
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, color } : n)));
    try { await db.updateNoteColor(id, color); setSaveError(false); } catch (e) { setSaveError(true); }
  }
  async function changeNoteSize(id, width, height) {
    setNotes((prev) => prev.map((n) => (n.id === id ? { ...n, width, height } : n)));
    try { await db.updateNoteSize(id, width, height); setSaveError(false); } catch (e) { setSaveError(true); }
  }

  // ---- Categorías: crear, editar, eliminar (clic derecho en el Árbol) ----
  function needCategoriesMigration() {
    if (categoriesInDb) return false;
    window.alert("Para crear, editar o eliminar categorías primero hay que actualizar la base: corre supabase/schema.sql en Supabase (SQL Editor). No borra ni cambia tus datos.");
    return true;
  }
  // Primer uso: guarda las categorías elegidas en OnboardingScreen. "Sin
  // categorizar" va siempre, también si no se eligió ninguna — así la tabla
  // deja de estar vacía y no se vuelve a preguntar.
  async function finishOnboarding(chosen) {
    const list = [UNCATEGORIZED, ...chosen.map((values, i) => {
      const id = newCategoryKey(values.label);
      return { id, ...values, projectField: values.projectField ? { ...values.projectField, sourceCategory: id } : null, order: i + 1 };
    })];
    await db.insertCategories(userId, list);
    setCategories(list);
    setIsNewAccount(false);
  }
  // Recibe lo que llenaste en CategoryFormModal. Si la base falla, el error
  // sube hasta la ventana, que lo muestra sin cerrarse.
  async function submitCategory(values) {
    if (categoryForm.mode === "create") {
      const id = newCategoryKey(values.label);
      const projectField = values.projectField ? { ...values.projectField, sourceCategory: values.projectField.sourceCategory || id } : null;
      const order = categories.reduce((m, c) => Math.max(m, c.order || 0), 0) + 1;
      const row = await db.insertCategory(userId, { id, ...values, projectField, order });
      setCategories((prev) => [...prev, row]);
    } else {
      const { id } = categoryForm.category;
      const patch = { ...values, projectField: values.projectField ? { ...values.projectField, sourceCategory: values.projectField.sourceCategory || id } : null };
      await db.updateCategory(id, patch);
      setCategories((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
      // Si el color se eligió aquí, manda sobre el que se hubiera puesto
      // antes en la paleta (que vive solo en este navegador).
      if (patch.color !== categoryForm.category.color) handleColorOverrideReset(categoryColorKey(id));
    }
    setSaveError(false);
    setCategoryForm(null);
  }
  // Cuánto se va a borrar, para mostrarlo ANTES de confirmar.
  function deletionSummary(cat) {
    const own = items.filter((i) => i.category === cat.id);
    const draftCount = Object.entries(allDrafts())
      .filter(([key]) => key.split(":")[0] === cat.id)
      .reduce((n, [, list]) => n + list.length, 0);
    return {
      counts: {
        active: own.filter((i) => !i.done).length,
        done: own.filter((i) => i.done).length,
        subs: own.reduce((n, i) => n + (subPendientes[i.id] || []).length, 0),
        projects: (projects[cat.id] || []).length,
        drafts: draftCount,
      },
      borrowers: categories.filter((c) => c.id !== cat.id && c.projectField && c.projectField.sourceCategory === cat.id),
    };
  }
  async function confirmDeleteCategory() {
    const cat = categoryToDelete;
    // Respaldo automático justo antes de borrar: si te arrepientes, se
    // restaura desde Respaldos → "Restaurar desde archivo".
    downloadJson(`note-nodes-antes-de-eliminar-${cat.id}-${fileStamp()}.json`, currentBackup());
    markBackupDownloaded();
    setBackupAge(0);
    await db.deleteCategory(cat.id); // si falla, CategoryDeleteModal muestra el error y no se borró nada
    // Se vuelve a leer todo de la base en vez de "adivinar" qué quitar de la
    // pantalla: así lo que ves es exactamente lo que quedó guardado.
    try {
      applyData(await loadAll());
      setSaveError(false);
    } catch (e) {
      window.alert("La categoría se eliminó, pero no se pudo volver a leer la base. Recarga la página.");
    }
    setCategoryToDelete(null);
  }

  const createProject = useCallback(async (categoryId, name) => {
    const row = await db.insertProject(userId, categoryId, name);
    setProjects((prev) => ({ ...prev, [categoryId]: [...(prev[categoryId] || []), row] }));
    return row.id;
  }, [userId]);

  // ---- Respaldos (ver data/backup.js y replaceAllData en lib/db.js) ----
  function currentBackup() {
    return buildBackup({ items, projects, notes, subPendientes, clipboardDraft, drafts: allDrafts(), categories: categoriesInDb ? categories : [] });
  }
  function fileStamp() {
    const now = new Date();
    return `${year}-${pad2(month)}-${pad2(day)}-${pad2(now.getHours())}${pad2(now.getMinutes())}`;
  }
  function handleExport() {
    downloadJson(`note-nodes-respaldo-${fileStamp()}.json`, currentBackup());
    markBackupDownloaded();
    setBackupAge(0);
  }
  function handleImportClick() { fileInputRef.current && fileInputRef.current.click(); }

  // Único camino para restaurar, venga de un archivo o de una copia
  // automática: validar → confirmar mostrando qué se reemplaza por qué →
  // descargar lo actual por si acaso → restaurar (inserta primero, borra
  // después) → volver a leer la base.
  async function restoreBackup(parsed) {
    let data;
    try {
      data = validateBackup(parsed);
    } catch (err) {
      window.alert(`${err.message}\n\nNo se hizo ningún cambio.`);
      return;
    }
    const incoming = describeCounts(backupCounts(data));
    const current = describeCounts(backupCounts(currentBackup()));
    const ok = window.confirm(
      `Vas a REEMPLAZAR todo lo que tienes ahora:\n  ${current}\n\npor lo que trae el respaldo:\n  ${incoming}\n\nAntes de empezar se descarga una copia de lo actual. ¿Continuar?`,
    );
    if (!ok) return;
    downloadJson(`note-nodes-antes-de-restaurar-${fileStamp()}.json`, currentBackup());
    setRestoring(true);
    try {
      await db.replaceAllData(userId, data);
    } catch (err) {
      console.error("Error restaurando el respaldo:", err);
      setRestoring(false);
      window.alert(`No se pudo restaurar el respaldo: ${err.message || "revisa tu conexión."}\n\nTus datos siguen como estaban.`);
      return;
    }
    try {
      applyData(await loadAll());
      setSaveError(false);
    } catch (err) {
      window.alert("El respaldo se restauró, pero no se pudo volver a leer la base. Recarga la página.");
    }
    setRestoring(false);
    setShowBackupModal(false);
  }
  function handleImportFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      let parsed;
      try {
        parsed = JSON.parse(reader.result);
      } catch (err) {
        window.alert("Ese archivo no es un JSON válido — no parece un respaldo de Note Nodes. No se hizo ningún cambio.");
        return;
      }
      restoreBackup(parsed);
    };
    reader.readAsText(file);
  }

  // Lo que cuenta como "hay algo abierto a medio editar" para no refrescar
  // los datos por debajo (ver el efecto de visibilitychange más arriba).
  busyUiRef.current = !!(formState || detailItem || editingNoteId || restoring || showBackupModal || categoryForm || categoryToDelete || isNewAccount);

  if (!loaded) {
    return <div className="pnd-app center-screen"><div className="loading-dot" /><p className="pnd-sub">Cargando tus pendientes…</p></div>;
  }
  // Si la carga falló NO se muestra la app vacía: parecería que se perdió
  // todo, y cualquier cosa que se creara ahí se mezclaría después con los
  // datos reales. Se ofrece reintentar.
  if (loadError) {
    return (
      <div className="pnd-app center-screen">
        <div className="pnd-modal" style={{ position: "static" }}>
          <h3 style={{ margin: 0, fontSize: 18 }}>No se pudieron cargar tus pendientes</h3>
          <p className="pnd-sub">Tus datos siguen guardados — no se pudo llegar a la base. Revisa tu conexión (o, si llevas días sin entrar, que el proyecto de Supabase no esté en pausa) y vuelve a intentar.</p>
          <div className="modal-actions">
            <button className="btn btn-ghost" onClick={() => supabase && supabase.auth.signOut()}>Cerrar sesión</button>
            <button className="btn btn-primary" onClick={() => { setLoaded(false); setLoadAttempt((n) => n + 1); }}>Reintentar</button>
          </div>
        </div>
      </div>
    );
  }

  if (isNewAccount) {
    return (
      <OnboardingScreen
        onSubmit={finishOnboarding}
        onSignOut={DEMO_MODE ? null : () => supabase.auth.signOut()}
      />
    );
  }

  const backupDue = !DEMO_MODE && (backupAge == null || backupAge >= 7);

  return (
    <div className="pnd-app">
      <header className="pnd-topbar">
        <div className="pnd-brand">
          <span className="pnd-logo" aria-hidden="true" />
          <h1>Note Nodes</h1>
        </div>

        <nav className="pnd-tabs" aria-label="Vistas">
          <button className={`pnd-tab ${tab === "tree" ? "active" : ""}`} onClick={() => setTab("tree")}><Icon name="graph" size={16} /> Árbol</button>
          <button className={`pnd-tab ${tab === "tablero" ? "active" : ""}`} onClick={() => setTab("tablero")}><Icon name="board" size={16} /> Tablero</button>
        </nav>

        <div className="pnd-actions">
          <button
            className="btn btn-primary" title="Nuevo pendiente"
            onClick={() => setFormState({ mode: "create", defaultCategory: UNCATEGORIZED_ID, defaultProject: null })}
          >
            <Icon name="plus" size={16} strokeWidth={2.2} /> <span className="hide-sm">Nuevo</span>
          </button>
          <button className="icon-btn" title="Completados" aria-label="Completados" onClick={() => setShowCompletedModal(true)}><Icon name="checkCircle" /></button>
          <button className="icon-btn" title="Colores" aria-label="Colores" onClick={() => setShowColorController(true)}><Icon name="palette" /></button>
          <button
            className={`icon-btn ${backupDue ? "has-dot" : ""}`} aria-label="Respaldos"
            title={backupDue ? "Respaldos — hace más de una semana que no descargas uno" : "Respaldos"}
            onClick={() => setShowBackupModal(true)}
          >
            <Icon name="shield" />
          </button>
          {!DEMO_MODE && (
            <button className="icon-btn" title={`Cerrar sesión (${userEmail})`} aria-label="Cerrar sesión" onClick={() => supabase.auth.signOut()}><Icon name="logout" /></button>
          )}
        </div>
        <input type="file" accept="application/json,.json" ref={fileInputRef} style={{ display: "none" }} onChange={handleImportFile} />
      </header>

      {DEMO_MODE && (
        <div className="status-banner demo-banner">
          <span>Modo demo: prueba lo que quieras. Los datos son de ejemplo, viven solo en esta pestaña y se borran al recargar.</span>
          <span className="demo-banner-links">
            {DEMO_EMPTY ? <a href="/demo">Ver con datos de ejemplo</a> : <a href="/demo/nuevo">Empezar desde cero</a>}
            <a href="/">Salir</a>
          </span>
        </div>
      )}
      {saveError && <div className="status-banner status-error">No se pudo guardar el último cambio — revisa tu conexión. Lo que ves en pantalla puede no estar guardado.</div>}

      {showBackupModal && (
        <BackupModal
          counts={backupCounts(currentBackup())} autoBackups={autoBackups} daysSinceDownload={backupAge}
          draftsInDb={draftsInDb} busy={restoring}
          onDownload={handleExport} onPickFile={handleImportClick}
          onDownloadAuto={(b) => downloadJson(`note-nodes-copia-automatica-${b.day}.json`, b.backup)}
          onRestoreAuto={(b) => restoreBackup(b.backup)}
          onClose={() => setShowBackupModal(false)}
        />
      )}

      {showCompletedModal && (
        <CompletedItemsModal items={items} projects={projects} onRevert={toggleDone} onClose={() => setShowCompletedModal(false)} />
      )}

      {showColorController && (
        <ColorControllerModal
          categories={categories}
          projects={projects}
          overrides={colorOverrides}
          onChange={handleColorOverrideChange}
          onReset={handleColorOverrideReset}
          onClose={() => setShowColorController(false)}
        />
      )}

      <main className="pnd-main">
        {tab === "tree" && (
          <div className={`tree-tab-area ${treeExpanded ? "tree-expanded" : ""}`} ref={treeAreaRef}>
            <div className="cosmos-stage tree-canvas" ref={canvasRef} onContextMenu={handleCanvasContextMenu} {...canvasLongPress}>
              <button
                type="button"
                className="icon-btn tree-expand-btn"
                title={treeExpanded ? "Salir de pantalla completa" : "Ver en pantalla completa"}
                onClick={() => setTreeExpanded((v) => !v)}
              >
                <Icon name={treeExpanded ? "collapse" : "expand"} size={16} />
              </button>
              <button
                type="button"
                className="icon-btn tree-panels-btn"
                title={panelsVisible ? "Ocultar indicadores y leyenda" : "Mostrar indicadores y leyenda"}
                aria-pressed={panelsVisible}
                onClick={() => setPanelsVisible((v) => !v)}
              >
                <Icon name="layers" size={16} />
              </button>
              <ForceGraph
                nodes={arbolViewModel.nodes} links={arbolViewModel.links} byId={arbolViewModel.byId}
                tipificadoFilter={tipificadoFilter}
                onNodeClick={(node) => {
                  // Un subpendiente no tiene detalle propio — abre el mismo
                  // popover de su pendiente padre (node.itemId apunta al
                  // padre en ambos tipos, ver useArbolViewModel.js).
                  if (node.type !== "item" && node.type !== "subpendiente") return;
                  const item = items.find((i) => i.id === node.itemId);
                  if (item) { setDetailItem(item); setDetailSource("grafo"); }
                }}
                onNodeDoubleClick={(node) => {
                  if (node.type === "category") {
                    setFormState({ mode: "create", defaultCategory: node.categoryId, defaultProject: null });
                  } else if (node.type === "project") {
                    setFormState({ mode: "create", defaultCategory: node.categoryId, defaultProject: node.projectId });
                  }
                }}
                onNodeContextMenu={(node, x, y) => {
                  // Clic derecho (o dedo sostenido) sobre un nodo: sus
                  // borradores sin terminar y, si es una categoría,
                  // editarla o eliminarla.
                  const menuItems = listDrafts(draftNodeKey(node.categoryId, node.projectId))
                    .slice()
                    .sort((a, b) => b.updatedAt - a.updatedAt)
                    .map((draft) => ({
                      label: `📝 ${draft.name || "(sin título)"}`,
                      onClick: () => setFormState({ mode: "create", defaultCategory: node.categoryId, defaultProject: node.projectId, resumeDraft: draft }),
                    }));
                  const cat = node.type === "category" ? categories.find((c) => c.id === node.categoryId) : null;
                  if (cat) {
                    menuItems.push({ label: "✏️ Editar categoría", onClick: () => { if (!needCategoriesMigration()) setCategoryForm({ mode: "edit", category: cat }); } });
                    if (cat.id !== UNCATEGORIZED_ID) {
                      menuItems.push({ label: "🗑 Eliminar categoría", onClick: () => { if (!needCategoriesMigration()) setCategoryToDelete(cat); } });
                    }
                  }
                  if (menuItems.length === 0) return;
                  setNodeMenu({ screenX: x, screenY: y, items: menuItems });
                }}
              />
            </div>

            {/* Indicadores, leyenda de colores y notas expandidas viven por
                fuera del lienzo (aunque su posición se siga midiendo desde
                este mismo wrapper) para que se puedan arrastrar libremente
                por toda esta área — incluso fuera del grafo, sobre el fondo
                sin usar — sin quedar recortadas por el overflow:hidden del
                lienzo. */}
            {panelsVisible && <IndicatorsPanel
              items={items} projects={projects} notes={notes}
              tipificadoFilter={tipificadoFilter} onToggleFilter={toggleTipificadoFilter}
              defaultPos={indicatorsDefaultPos} canvasBounds={canvasBounds} hideWhenOutside={treeExpanded}
            />}
            {panelsVisible && <ColorLegend
              items={items} currentMonthKey={currentMonthKey} currentWeekStart={currentWeekStart}
              defaultPos={legendDefaultPos} canvasBounds={canvasBounds} hideWhenOutside={treeExpanded}
              tipificadoFilter={tipificadoFilter} onToggleFilter={toggleTipificadoFilter}
            />}
            {notes.filter((n) => !n.collapsed).map((note) => (
              <FloatingNote key={note.id} note={note} editing={editingNoteId === note.id}
                onStartEdit={startEditNote} onCommit={(text) => commitNoteText(note.id, text)} onAutosave={autosaveNoteText} onDelete={deleteNote}
                onMove={moveNote} onToggleCollapse={toggleNoteCollapsed} onColorChange={changeNoteColor} onResize={changeNoteSize} />
            ))}

            {/* Las colapsadas ya no usan su x/y libre — se apilan en un riel
                fijo al lado derecho, cada una con su primera línea de texto
                como título, para no perderlas de vista ni que terminen fuera
                de la pantalla. */}
            {notes.some((n) => n.collapsed) && (
              <div className="notes-rail">
                {notes.filter((n) => n.collapsed).map((note) => (
                  <CollapsedNoteChip key={note.id} note={note}
                    onExpand={toggleNoteCollapsed} onDelete={deleteNote} onColorChange={changeNoteColor} />
                ))}
              </div>
            )}
          </div>
        )}
        {tab === "tablero" && (
          <div>
            {tableroView === "tipificacion" && (
              <div
                className={`tablero-complete-zone ${completeDragOver ? "drag-over" : ""}`}
                onDragOver={(e) => { e.preventDefault(); setCompleteDragOver(true); }}
                onDragLeave={() => setCompleteDragOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setCompleteDragOver(false);
                  const draggedId = e.dataTransfer.getData("text/plain");
                  if (draggedId) toggleDone(draggedId);
                  dragGhost.end();
                }}
                title="Arrastra un pendiente aquí para marcarlo como completado"
              >
                <Icon name="check" size={15} strokeWidth={2.2} /> Completar
              </div>
            )}
            <nav className="pnd-tabs" style={{ marginTop: 0, marginBottom: 20 }}>
              <button className={`pnd-tab ${tableroView === "tipificacion" ? "active" : ""}`} onClick={() => setTableroView("tipificacion")}>Por Temporalidad</button>
              <button className={`pnd-tab ${tableroView === "categoria" ? "active" : ""}`} onClick={() => setTableroView("categoria")}>Backlog</button>
            </nav>
            {tableroView === "tipificacion" ? (
              <TableroView
                items={items} projects={projects} currentMonthKey={currentMonthKey} currentWeekStart={currentWeekStart} todayStr={todayStr}
                onDropItem={handleTableroDrop} onRenew={renewItem}
                onEditOverdue={(item) => setFormState({ mode: "edit", item })}
                onOpenDetail={openDetailFromTablero} dragGhost={dragGhost}
              />
            ) : (
              <CategoriaBoardView
                categories={categories} items={items} projects={projects} todayStr={todayStr} onSchedule={reassignItem}
                currentMonthKey={currentMonthKey} currentWeekStart={currentWeekStart}
                onCreate={(categoryId) => setFormState({ mode: "create", defaultCategory: categoryId, defaultProject: null })}
                onOpenDetail={openDetailFromTablero} dragGhost={dragGhost}
              />
            )}
          </div>
        )}
      </main>

      {detailItem && (
        <ItemDetailPopover
          key={detailItem.id}
          item={detailItem} projects={projects} subPendientes={subPendientes[detailItem.id]} currentMonthKey={currentMonthKey} currentWeekStart={currentWeekStart} todayStr={todayStr}
          confirmDone={detailSource === "grafo"}
          onClose={() => { setDetailItem(null); setDetailSource(null); }}
          onToggleDone={(id) => { toggleDone(id); setDetailItem(null); setDetailSource(null); }}
          onEdit={(item) => { setDetailItem(null); setDetailSource(null); setFormState({ mode: "edit", item }); }}
          onDelete={(id) => { deleteItemById(id); setDetailItem(null); setDetailSource(null); }}
          onRenew={(id) => { renewItem(id); setDetailItem(null); setDetailSource(null); }}
          onAddSubPendiente={addSubPendiente}
          onDeleteSubPendiente={deleteSubPendiente}
          onEditSubPendiente={editSubPendiente}
          onToggleSubPendienteDone={toggleSubPendienteDone}
        />
      )}

      {formState && (
        <ItemFormModal
          formState={formState} categories={categories}
          currentMonthKey={currentMonthKey} nextMonthKey={nextMonthKey}
          currentWeekStart={currentWeekStart} nextWeekStart={nextWeekStart}
          items={items} projects={projects} onEnsureProject={createProject}
          onCancel={() => setFormState(null)}
          onSubmit={async (data) => {
            if (formState.mode === "edit") await patchItem(formState.item.id, data);
            else await addItem(data);
            setFormState(null);
          }}
        />
      )}

      {dragGhost.preview && (
        <div className="drag-ghost" style={{ left: dragGhost.preview.x, top: dragGhost.preview.y }}>{dragGhost.preview.label}</div>
      )}

      {canvasMenu && (
        <ContextMenu
          x={canvasMenu.screenX} y={canvasMenu.screenY}
          items={[
            { label: "+ Nueva nota aquí", onClick: () => createNoteAt(canvasMenu.noteX, canvasMenu.noteY) },
            { label: "+ Nueva categoría", onClick: () => { if (!needCategoriesMigration()) setCategoryForm({ mode: "create" }); } },
          ]}
          onClose={() => setCanvasMenu(null)}
        />
      )}

      {nodeMenu && (
        <ContextMenu x={nodeMenu.screenX} y={nodeMenu.screenY} items={nodeMenu.items} onClose={() => setNodeMenu(null)} />
      )}

      {categoryForm && (
        <CategoryFormModal
          category={categoryForm.mode === "edit" ? categoryForm.category : null}
          categories={categories}
          onSubmit={submitCategory}
          onCancel={() => setCategoryForm(null)}
        />
      )}

      {categoryToDelete && (
        <CategoryDeleteModal
          category={categoryToDelete}
          {...deletionSummary(categoryToDelete)}
          onConfirm={confirmDeleteCategory}
          onCancel={() => setCategoryToDelete(null)}
        />
      )}

      <ClipboardComposer categories={categories} draft={clipboardDraft} onSaveDraft={saveClipboardDraft} onConvert={createItemFromComposer} />
    </div>
  );
}
