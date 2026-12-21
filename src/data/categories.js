// Categorías = los nodos padre del Árbol. No hay ninguna fija en el código:
// cada persona pone las suyas la primera vez que entra (OnboardingScreen) y
// después las crea, edita o elimina desde el Árbol (clic derecho). Viven en
// la tabla "nodos_padre" de Supabase.
//
// La única que existe siempre es "Sin categorizar", donde caen los
// pendientes sin clasificar.
//
// El `id` de cada una es la "clave" que guardan los pendientes en su columna
// category — por eso nunca cambia al renombrar una categoría.
//
// projectField: null si la categoría no agrupa en proyectos. Si agrupa:
//   label  — cómo se llama el subnivel ("Proyecto", "Área"...)
//   required — si un pendiente de esta categoría DEBE ir en uno
//   sourceCategory — de qué categoría sale la lista de opciones: normalmente
//     la misma, pero puede tomar prestada la de otra (por ejemplo, "Diseño"
//     con los proyectos de "Proyectos propios").
export const UNCATEGORIZED_ID = "sin_categorizar";

export const UNCATEGORIZED = {
  id: UNCATEGORIZED_ID, label: "Sin categorizar", color: "#6C7A89", emoji: "❔", projectField: null, order: 0,
};

// Colores para ir asignando a categorías nuevas, en orden.
export const CATEGORY_PALETTE = ["#4FA6A0", "#D65DB1", "#8C6FC9", "#E8A33D", "#5B7FBF", "#6FB36B", "#D9705A", "#9CA3A8"];

// Decide qué categorías mostrar a partir de lo que devolvió la base:
// - isNew: cuenta sin nada todavía → la app pregunta qué categorías crear.
// - list: la lista completa para dibujar.
// - missing: las que hay que guardar porque algún pendiente o proyecto
//   apunta a ellas y no están en la tabla (una base de antes de que existiera
//   nodos_padre, o un respaldo viejo). Sin esto, esos pendientes quedarían
//   invisibles por no tener nodo padre. Su nombre sale de la clave; se puede
//   cambiar después con "Editar categoría".
export function resolveCategories({ categories = [], categoriesInDb, items = [], projects = {} }) {
  const usedKeys = new Set([...items.map((i) => i.category), ...Object.keys(projects)].filter(Boolean));
  if (categoriesInDb && categories.length === 0 && usedKeys.size === 0) {
    return { list: [UNCATEGORIZED], missing: [], isNew: true };
  }

  const known = new Set(categories.map((c) => c.id));
  const missing = [];
  if (!known.has(UNCATEGORIZED_ID)) { missing.push(UNCATEGORIZED); known.add(UNCATEGORIZED_ID); }

  const ownerOfProject = {};
  Object.entries(projects).forEach(([key, list]) => list.forEach((p) => { ownerOfProject[p.id] = key; }));

  let order = categories.reduce((m, c) => Math.max(m, c.order || 0), 0);
  usedKeys.forEach((key) => {
    if (known.has(key)) return;
    known.add(key);
    // ¿Agrupa en proyectos? Si tiene propios, sí. Si no, pero sus pendientes
    // están dentro de proyectos de otra categoría, los toma prestados de ella.
    const borrowed = items.find((i) => i.category === key && i.projectId && ownerOfProject[i.projectId]);
    const source = (projects[key] || []).length > 0 ? key : borrowed ? ownerOfProject[borrowed.projectId] : null;
    const words = key.replace(/_+/g, " ").trim() || key;
    missing.push({
      id: key, label: words.charAt(0).toUpperCase() + words.slice(1),
      color: CATEGORY_PALETTE[order % CATEGORY_PALETTE.length], emoji: "📌",
      projectField: source ? { label: "Proyecto", required: false, sourceCategory: source } : null,
      order: ++order,
    });
  });
  const list = [...categories, ...missing].sort((a, b) => (a.order || 0) - (b.order || 0));
  return { list, missing, isNew: false };
}

// ---- Registro de las categorías actuales ----
// App.jsx carga las categorías de la base y las deja aquí (registerCategories)
// en cada render, ANTES de dibujar a sus hijos. Así cualquier archivo puede
// preguntar getCategory(id) sin que haya que pasarle la lista por props
// a cada componente. Donde la lista se recorre o se memoriza (el Árbol, los
// formularios), App la pasa además como prop `categories`, para que React
// sepa que tiene que recalcular cuando cambia.
let current = [UNCATEGORIZED];

export function registerCategories(list) {
  current = list && list.length > 0 ? list : [UNCATEGORIZED];
}

export function getCategories() {
  return current;
}

// Si un pendiente apunta a una categoría que no existe (no debería pasar),
// se muestra como "Sin categorizar" en vez de romper la pantalla.
export function getCategory(id) {
  return current.find((c) => c.id === id)
    || current.find((c) => c.id === UNCATEGORIZED_ID)
    || UNCATEGORIZED;
}

export function projectFieldFor(categoryId) {
  const cat = current.find((c) => c.id === categoryId);
  return cat ? cat.projectField || null : null;
}

// Clave para una categoría nueva: corta, sin espacios ni tildes, y con un
// sufijo al azar para que nunca choque con una existente (ni con una que se
// borró y cuyo nombre se reusa).
export function newCategoryKey(label) {
  const base = (label || "categoria")
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "")
    .slice(0, 24) || "categoria";
  return `${base}_${Math.random().toString(36).slice(2, 7)}`;
}

// Versión más clara (mezclada hacia blanco) del color de una categoría —
// el nodo de la categoría usa el color base (el más intenso), y cada capa
// hacia adentro (proyecto, luego item) se aclara un poco más, para que se
// note el anidamiento sin necesitar un color aparte por capa.
export function lightenHex(hex, amount) {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  const r = Math.min(255, Math.round(((num >> 16) & 0xff) + (255 - ((num >> 16) & 0xff)) * amount));
  const g = Math.min(255, Math.round(((num >> 8) & 0xff) + (255 - ((num >> 8) & 0xff)) * amount));
  const b = Math.min(255, Math.round((num & 0xff) + (255 - (num & 0xff)) * amount));
  return `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
}

