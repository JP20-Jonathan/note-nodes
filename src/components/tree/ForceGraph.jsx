// ===========================================================
// ForceGraph — D3 (v7): colisión, arrastre, foco, urgencia y clic
// ===========================================================
// Consume { nodes, links } tal como los entrega useArbolViewModel,
// sin JSX ni DOM en esa capa. D3 se usa para calcular físicas
// (forceSimulation) y para el gesto de arrastre (d3.drag) — lo
// único verdaderamente imperativo, porque un arrastre multi-evento
// (down/move/up, con inercia y umbral) no tiene forma declarativa
// razonable en React. Todo lo demás (círculos, líneas, texto) lo
// sigue dibujando React, leyendo las posiciones que D3 va
// escribiendo en una copia local mutable (así no se ensucian los
// objetos inmutables que entrega el hook).
import { useEffect, useMemo, useRef, useState } from "react";
// Solo los módulos de D3 que de verdad se usan (fuerzas, arrastre, zoom) —
// importar el paquete "d3" completo metía en la app gráficas, mapas, escalas
// y demás que nunca se llaman.
import { forceSimulation, forceManyBody, forceLink, forceCollide } from "d3-force";
import { drag as d3Drag } from "d3-drag";
import { zoom as d3Zoom, zoomIdentity } from "d3-zoom";
import { select, pointer } from "d3-selection";
import "d3-transition";
import { easeCubicOut } from "d3-ease";
import { longPressHandlers } from "../../hooks/longPress.js";
import { Icon } from "../Icon.jsx";

// Corta el texto para que nunca desborde el nodo — solo afecta
// lo que se pinta, no el label real que guarda useArbolViewModel.
function truncateLabel(label, maxChars) {
  if (!label || label.length <= maxChars) return label;
  return `${label.slice(0, maxChars - 1)}…`;
}

const LABEL_STYLE_BY_TYPE = {
  sun: { maxChars: 16, fontSize: 13, fontWeight: 700 },
  category: { maxChars: 16, fontSize: 11, fontWeight: 600 },
  project: { maxChars: 14, fontSize: 9.5, fontWeight: 500 },
  item: { maxChars: 12, fontSize: 8.5, fontWeight: 400 },
};

// Receta estándar de D3 para conectar el gesto de arrastre con la
// simulación: al empezar, "recalienta" (alphaTarget) y fija el
// nodo (fx/fy) a donde está el mouse; al soltar, lo libera para
// que las fuerzas lo vuelvan a gobernar. dragStateRef.moved es lo
// que nos permite distinguir un clic de un arrastre (mismo patrón
// que ya usa FloatingNote con su bandera "moved").
// Cuánto hay que mover el dedo/mouse para que cuente como arrastre y no
// como toque (un toque real siempre se mueve uno o dos píxeles).
const DRAG_THRESHOLD = 4;

function makeDragBehavior(simulation, dragStateRef) {
  let start = null;
  let heated = false;
  function dragstarted(event, d) {
    // Sin esto, arrastrar un nodo también movería el lienzo entero (el
    // mousedown burbujea hasta el <svg>, donde vive el paneo de d3.zoom).
    event.sourceEvent.stopPropagation();
    // Todavía NO se le da energía a la simulación: un toque (abrir un
    // pendiente, enfocar una categoría) también empieza por aquí, y antes
    // eso sacudía el árbol entero en cada toque. La energía llega en
    // dragged, solo si el dedo de verdad se movió.
    dragStateRef.current.moved = false;
    start = { x: event.x, y: event.y };
    heated = false;
  }
  function dragged(event, d) {
    // El sol no se arrastra: es el ancla fija del árbol (tocarlo sigue
    // sirviendo para quitar el enfoque).
    if (d.type === "sun") return;
    if (!dragStateRef.current.moved) {
      if (Math.hypot(event.x - start.x, event.y - start.y) < DRAG_THRESHOLD) return;
      dragStateRef.current.moved = true;
    }
    if (!heated) {
      heated = true;
      // 0.22: lo justo para que el resto de la red reaccione al arrastre
      // sin ponerse a temblar de forma errática.
      simulation.alphaTarget(0.22).restart();
    }
    d.fx = event.x;
    d.fy = event.y;
  }
  function dragended(event, d) {
    if (heated) {
      simulation.alphaTarget(0);
      d.fx = null;
      d.fy = null;
    }
    heated = false;
  }
  return d3Drag().on("start", dragstarted).on("drag", dragged).on("end", dragended);
}

// Anillo/brillo de un pendiente (y de sus subpendientes) según su color de
// temporalidad — el nivel lo calcula temporalidadNivel (businessRules.js),
// la misma función que usan el Tablero y la leyenda, así nunca se
// contradicen. El relleno del nodo sigue siendo el color de su categoría
// (es lo que te dice de un vistazo de qué categoría es); la temporalidad va
// en el anillo de alrededor.
// - atrasado: rojo que titila (node-pulse-red) y, en la vista compacta,
//   además crece y se encoge un poco (growClass, ver .node-grow en index.css).
// - rojo (urgentes): rojo fijo, para no confundirlo con atrasado.
// - verde (esta semana / en curso): titila, "activo ahora".
// - gris: anillo tenue, sin brillo — lo que todavía no apremia.
const GLOW_BY_NIVEL = {
  atrasado: { stroke: "var(--glow-urgent-red)", strokeWidth: 3, filter: "drop-shadow(0 0 7px var(--glow-urgent-red))", pulseClass: "node-pulse-red", growClass: "node-grow" },
  rojo: { stroke: "var(--glow-urgent-red)", strokeWidth: 3, filter: "drop-shadow(0 0 7px var(--glow-urgent-red))", pulseClass: null, growClass: null },
  amarillo: { stroke: "var(--sema-yellow)", strokeWidth: 2, filter: "drop-shadow(0 0 4px var(--sema-yellow))", pulseClass: null, growClass: null },
  verde: { stroke: "var(--glow-active-green)", strokeWidth: 2, filter: null, pulseClass: "node-pulse-green", growClass: null },
  gris: { stroke: "var(--sema-gray)", strokeWidth: 1.2, filter: null, pulseClass: null, growClass: null },
};
function itemGlowStyle(meta) {
  return meta && meta.nivel ? GLOW_BY_NIVEL[meta.nivel] || null : null;
}

// Cuánto crece el nodo que se acaba de tocar (categoría o proyecto), para
// que se note claramente cuál es sin necesitar leer la etiqueta primero.
const FOCUS_GROWTH = 1.25;
// Espacio extra de colisión para una rama abierta (ver el force "collide"
// más abajo) — suficiente para que sus tarjetas de texto (~130px de ancho)
// no invadan el clúster de una rama vecina también abierta.
const FULL_BRANCH_COLLISION_PADDING = 90;

// Cierre genérico sobre un set de "semillas": cada semilla se expande hacia
// sus ancestros (hasta el sol) y hacia sus descendientes — el resultado es
// "esta rama completa, de punta a punta". Se usa para dos cosas distintas
// que necesitan la misma forma de "iluminar una rama":
// 1) el foco por clic en categoría/proyecto (focusedNodeIds más abajo —
//    varias ramas abiertas a la vez dan la UNIÓN de cada una, así se puede
//    comparar Trabajo y Estudio sin que una tape a la otra).
// 2) el filtro por tipificado del panel de indicadores (semillas = los
//    ítems que matchean; el cierre hacia arriba ilumina su categoría/
//    proyecto sin arrastrar a sus hermanos que no matchean).
// null = sin semillas, todo visible por igual.
function closureOverSeeds(nodes, seedIds) {
  if (!seedIds || seedIds.size === 0) return null;
  const byNodeId = {};
  nodes.forEach((n) => { byNodeId[n.id] = n; });
  const related = new Set();
  seedIds.forEach((seedId) => {
    let ancestor = byNodeId[seedId];
    while (ancestor) { related.add(ancestor.id); ancestor = ancestor.parentId ? byNodeId[ancestor.parentId] : null; }
  });
  nodes.forEach((n) => {
    let p = n;
    while (p) {
      if (seedIds.has(p.id)) { related.add(n.id); break; }
      p = p.parentId ? byNodeId[p.parentId] : null;
    }
  });
  return related;
}

// ===========================================================
// Estética "red neuronal de datos" — helpers puramente visuales.
// Nada de esto toca física, foco ni estados: solo cómo se pinta
// lo que D3 ya calculó.
// ===========================================================
function hexToRgb(hex) {
  const clean = hex.replace("#", "");
  const num = parseInt(clean, 16);
  return { r: (num >> 16) & 0xff, g: (num >> 8) & 0xff, b: num & 0xff };
}
function rgbToHex(r, g, b) {
  return `#${((1 << 24) + (Math.round(r) << 16) + (Math.round(g) << 8) + Math.round(b)).toString(16).slice(1)}`;
}
// Mezcla el color propio de la categoría con un tono azul/plateado — así
// las gemas quedan iluminadas "desde dentro" en la paleta sci-fi pedida,
// sin perder del todo la identidad de color de cada categoría.
function mixHex(hexA, hexB, t) {
  const a = hexToRgb(hexA), b = hexToRgb(hexB);
  return rgbToHex(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
}

// ===========================================================
// Volumen: gemas talladas, esferas y cuentas
// ===========================================================
// Cada nivel conserva su silueta propia (categoría = hexágono, proyecto =
// rombo alargado, sol = esfera, pendiente = cuenta redonda) para reconocerlo
// de un vistazo, pero ya no es un polígono plano con un degradado: se dibuja
// como una gema tallada vista desde arriba. El contorno se parte en facetas
// (una por lado) alrededor de una "mesa" central, y cada faceta se aclara u
// oscurece según cuánto mira hacia la luz, que viene de arriba a la
// izquierda — igual para todos los nodos, que es lo que hace que la escena
// se lea como objetos con volumen bajo una misma luz y no como dibujos.
const LIGHT = { x: -0.55, y: -0.83 };
const FACET_LIGHT = "#FFFFFF";
const FACET_DARK = "#04060C";

function shapeVertices(type, r) {
  if (type === "project") {
    return [[0, -r * 1.15], [r * 0.74, 0], [0, r * 1.15], [-r * 0.74, 0]];
  }
  const verts = [];
  for (let i = 0; i < 6; i++) {
    const angle = (Math.PI / 180) * (60 * i - 90);
    verts.push([r * Math.cos(angle), r * Math.sin(angle)]);
  }
  return verts;
}
const pts = (list) => list.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ");

// La geometría y los colores de una gema dependen solo de (tipo, radio,
// color) — nunca de su posición, porque se dibuja centrada en 0,0 dentro de
// un <g> que la traslada. Se calcula una vez y se reutiliza en cada tick.
const gemCache = new Map();
function gemGeometry(type, r, color) {
  const key = `${type}|${r}|${color}`;
  const hit = gemCache.get(key);
  if (hit) return hit;
  const outer = shapeVertices(type, r);
  const tableRatio = type === "project" ? 0.5 : 0.56;
  const table = outer.map(([x, y]) => [x * tableRatio, y * tableRatio]);
  const facets = outer.map((v, i) => {
    const j = (i + 1) % outer.length;
    const mx = (v[0] + outer[j][0]) / 2, my = (v[1] + outer[j][1]) / 2;
    const len = Math.hypot(mx, my) || 1;
    const lit = (mx / len) * LIGHT.x + (my / len) * LIGHT.y; // -1 (de espaldas a la luz) .. 1 (de frente)
    const fill = lit >= 0 ? mixHex(color, FACET_LIGHT, lit * 0.5) : mixHex(color, FACET_DARK, -lit * 0.62);
    return { points: pts([v, outer[j], table[j], table[i]]), fill };
  });
  const geo = {
    outerPoints: pts(outer),
    tablePoints: pts(table),
    tableFill: mixHex(color, FACET_LIGHT, 0.14),
    facets,
    glow: (() => { const { r: R, g, b } = hexToRgb(color); return `drop-shadow(0 0 ${type === "project" ? 7 : 11}px rgba(${R},${g},${b},0.5))`; })(),
  };
  gemCache.set(key, geo);
  return geo;
}

// Destello de 4 puntas, como el brillo de una piedra pulida.
function sparklePath(cx, cy, size) {
  const k = size * 0.22;
  return `M${cx},${cy - size} L${cx + k},${cy - k} L${cx + size},${cy} L${cx + k},${cy + k} L${cx},${cy + size} L${cx - k},${cy + k} L${cx - size},${cy} L${cx - k},${cy - k} Z`;
}

// El sol cambia de color (y a veces titila) según cuántos pendientes de
// "esta semana" hay activos ahora mismo — es la señal de "¿ya preparé mi
// semana?": rojo fijo si hay demasiados (sobrecarga, no hace falta que
// titile para notarse); verde titilando si el rango es sano (3-7); amarillo
// titilando si hay muy pocos o ninguno (2 o menos — probablemente la semana
// todavía no se preparó). 8-10 queda en el dorado neutro de siempre, con la
// misma respiración suave de fondo que ya tenía.
function sunLoadStyle(weekCount) {
  const n = weekCount || 0;
  if (n > 10) return { color: "#FF4D42", pulseClass: null };
  if (n >= 3 && n <= 7) return { color: "#4ADE80", pulseClass: "node-pulse-sun-green" };
  if (n <= 2) return { color: "#EAC54F", pulseClass: "node-pulse-sun-yellow" };
  return { color: "#F5D67B", pulseClass: "node-pulse-sun" };
}
function sunGlowFilter(hex) {
  const { r, g, b } = hexToRgb(hex);
  return `drop-shadow(0 0 16px rgba(${r},${g},${b},0.55))`;
}

// ---- Cada categoría en su porción del árbol ----
// El círculo alrededor del sol se reparte en porciones iguales, una por
// categoría (como rebanadas de pizza), en el orden de la lista de
// categorías. Una fuerza suave lleva a cada nodo hacia un punto dentro de
// la porción de su categoría, más lejos del sol cuanto más profundo está
// (categoría -> proyecto -> pendiente -> subpendiente). Así las ramas de
// dos categorías no se entrelazan; dentro de su porción, cada nodo se
// acomoda libre con las demás fuerzas (repulsión, choque, enlaces).
// Distancia al sol por nivel: categoría, proyecto, pendiente, subpendiente.
// Separadas de sobra para que cada nivel tenga su anillo y las porciones
// vecinas no se toquen.
const SECTOR_RADIUS_BY_DEPTH = [0, 200, 310, 390, 430];
// Qué tan fuerte jala cada nivel hacia su punto. Las categorías jalan
// fuerte: son las que marcan la porción y no deben moverse de ahí. Los
// niveles de más adentro jalan suave y se acomodan libres dentro de ella.
const SECTOR_STRENGTH_BY_TYPE = { category: 0.4, project: 0.2, item: 0.1, subpendiente: 0.05 };

// Le pone a cada nodo su ángulo (el de su categoría) y su distancia
// objetivo al sol. No toca x/y: solo deja los datos para la fuerza.
function assignSectors(simNodes) {
  const cats = simNodes.filter((n) => n.type === "category");
  const angleByCat = {};
  cats.forEach((c, i) => { angleByCat[c.categoryId] = -Math.PI / 2 + (2 * Math.PI * i) / Math.max(1, cats.length); });
  const byId = {};
  simNodes.forEach((n) => { byId[n.id] = n; });
  simNodes.forEach((n) => {
    if (n.type === "sun" || angleByCat[n.categoryId] == null) { n.sectorAngle = null; return; }
    let depth = 0;
    for (let p = n; p && p.type !== "sun"; p = byId[p.parentId]) depth += 1;
    n.sectorAngle = angleByCat[n.categoryId];
    n.sectorRadius = SECTOR_RADIUS_BY_DEPTH[Math.min(depth, SECTOR_RADIUS_BY_DEPTH.length - 1)];
    n.sectorStrength = SECTOR_STRENGTH_BY_TYPE[n.type] || 0.1;
  });
}

// Fuerza propia de D3: en cada paso empuja la velocidad de cada nodo un
// poquito hacia su punto objetivo. Multiplicar por alpha hace que, con la
// simulación en reposo (alpha 0), no mueva nada.
function forceSectors(centerRef) {
  let nodes = [];
  function force(alpha) {
    const c = centerRef.current;
    for (const n of nodes) {
      if (n.sectorAngle == null) continue;
      const k = n.sectorStrength * alpha;
      const tx = c.x + Math.cos(n.sectorAngle) * n.sectorRadius;
      const ty = c.y + Math.sin(n.sectorAngle) * n.sectorRadius;
      n.vx += (tx - n.x) * k;
      n.vy += (ty - n.y) * k;
    }
  }
  force.initialize = (list) => { nodes = list; };
  return force;
}

// Distancia jerárquica de los enlaces: el tronco (sol→categoría) necesita
// más aire que una rama corta, para que las categorías no amontonen sus
// propios proyectos unas sobre otras.
function linkDistance(targetType) {
  if (targetType === "subpendiente") return 20;
  if (targetType === "item") return 42;
  if (targetType === "project") return 64;
  return 130;
}

// Las ramas: un hilo de luz por enlace, más grueso cerca del sol y más fino
// hacia las hojas. Cada uno toma el color de la rama a la que llega (el
// tronco va degradado del dorado del sol al color de su categoría), así una
// categoría entera se lee como un mismo "sistema" de un vistazo. Por dentro
// corren pulsos de luz en dirección sol → hoja: es un trazo punteado
// animado con CSS (.link-flow en index.css), no un degradado animado por
// enlace como antes, que era lo más caro de pintar de todo el grafo.
const LINK_TIER_STYLE = {
  trunk: { core: 2.6, glow: 9, curve: 0.14, flowClass: "link-flow link-flow-trunk", dash: "1.5 30" },
  branch: { core: 1.7, glow: 6, curve: 0.1, flowClass: "link-flow link-flow-branch", dash: "1.2 22" },
  leaf: { core: 1, glow: 0, curve: 0, flowClass: null, dash: null },
};
function linkTier(targetType) {
  if (targetType === "item" || targetType === "subpendiente") return "leaf";
  if (targetType === "project") return "branch";
  return "trunk";
}
function trunkGradientId(nodeId) {
  return `trunk-${nodeId.replace(/[^a-zA-Z0-9_-]/g, "-")}`;
}
// Curva suave entre dos puntos — el lado hacia el que se comba sale del
// propio id del nodo destino (no del orden en la lista), para que una rama
// no cambie de lado cada vez que se agrega o quita otro pendiente.
function linkPath(x1, y1, x2, y2, curve, id) {
  if (!curve) return `M${x1.toFixed(1)},${y1.toFixed(1)} L${x2.toFixed(1)},${y2.toFixed(1)}`;
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash + id.charCodeAt(i)) % 97;
  const side = hash % 2 === 0 ? 1 : -1;
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const cx = mx - (y2 - y1) * curve * side, cy = my + (x2 - x1) * curve * side;
  return `M${x1.toFixed(1)},${y1.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`;
}

// Estrellas del fondo del lienzo — fijas (se generan una sola vez, con una
// semilla, para que no cambien entre recargas) y dibujadas en dos capas que
// se mueven más despacio que el árbol al panear: ese desfase (paralaje) es
// lo que da la sensación de profundidad, de un árbol flotando delante de un
// fondo lejano.
function makeStars(count, seed) {
  let s = seed;
  const rnd = () => { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  return Array.from({ length: count }, () => ({
    x: rnd() * 3600 - 1400, y: rnd() * 2800 - 1100, r: rnd() * 1.1 + 0.3, o: rnd() * 0.5 + 0.15,
  }));
}
const STARS_FAR = makeStars(110, 7);
const STARS_NEAR = makeStars(45, 23);

// Tarjetas flotantes para los ítems — ancho fijo, alto
// estimado por longitud de texto para que el label completo (sin truncar)
// quepa en varias líneas sin desbordar el panel HTML.
const ITEM_CARD_WIDTH = 130;
function estimateItemCardHeight(label) {
  const charsPerLine = 19;
  const lines = Math.min(6, Math.max(1, Math.ceil((label || "").length / charsPerLine)));
  return 20 + lines * 13;
}

// Tarjetitas de subpendiente alrededor de un ítem en detalle "full" — más
// chicas y sin resplandor, para que el pendiente siga teniendo más
// protagonismo que sus subpendientes (ver subChipPosition más abajo).
const SUB_CHIP_WIDTH = 72;
const SUB_CHIP_GAP = 10;
function estimateSubChipHeight(label) {
  const charsPerLine = 14;
  const lines = Math.min(4, Math.max(1, Math.ceil((label || "").length / charsPerLine)));
  return 14 + lines * 11;
}

// Nivel de detalle de un ítem — no hay que ver todo el árbol a la vez.
// En la vista general, cada ítem es un punto pequeño (barato de pintar,
// legible sin amontonarse). Solo se expande a la tarjeta completa con
// todo el texto cuando el usuario "entra" a esa rama (foco por clic) o
// hace zoom manual sobre esa zona — igual que pedía la referencia.
const ITEM_ZOOM_THRESHOLD = 1.7;
function itemDetailLevel(node, focusedNodeIds, focusSet, filterSet, zoomScale) {
  // Un filtro de tipificado activo manda primero: si este ítem no matchea,
  // se queda compacto aunque esté dentro de una rama enfocada o con zoom —
  // el filtro es "quiero ver SOLO esto", no solo un degradado de opacidad.
  if (filterSet && !filterSet.has(node.id)) return "compact";
  if (focusedNodeIds && focusedNodeIds.size > 0) return focusSet && focusSet.has(node.id) ? "full" : "compact";
  return zoomScale >= ITEM_ZOOM_THRESHOLD ? "full" : "compact";
}

// La física (forceCollide) solo evita que los ANCLAS de los nodos se
// toquen — no sabe nada del tamaño real de una tarjeta de texto. Por eso,
// cuando varios ítems del mismo padre están en detalle "full" a la vez,
// se acomodan en una columna/fila explícita (no simulada) según su alto
// real, para que ninguna tarjeta quede encima de otra. sign/horizontal
// se calculan según hacia dónde "crece" el padre respecto a su propio
// padre, así la columna sigue fluyendo hacia afuera del árbol.
//
// Nota: se probó una variante en espiral (tarjetas "orbitando" al nodo en
// vez de en fila) y se revirtió a pedido explícito — la fila ordenada se
// lee mejor para comparar pendientes por categoría de un vistazo.
const ITEM_LIST_GAP = 8;
const ITEM_NODE_GAP = 28;
function layoutItemGroup(parent, items, grandparent, parentRadius) {
  const dx = grandparent ? parent.x - grandparent.x : 1;
  const dy = grandparent ? parent.y - grandparent.y : 0;
  const horizontal = Math.abs(dx) >= Math.abs(dy);
  const sign = horizontal ? (dx >= 0 ? 1 : -1) : (dy >= 0 ? 1 : -1);
  const heights = items.map((n) => estimateItemCardHeight(n.label));
  const positions = {};
  if (horizontal) {
    const totalHeight = heights.reduce((a, b) => a + b, 0) + ITEM_LIST_GAP * (items.length - 1);
    const cardCenterX = parent.x + sign * (parentRadius + ITEM_NODE_GAP + ITEM_CARD_WIDTH / 2);
    let cursor = parent.y - totalHeight / 2;
    items.forEach((n, i) => {
      const h = heights[i];
      const cy = cursor + h / 2;
      positions[n.id] = {
        cx: cardCenterX, cy, w: ITEM_CARD_WIDTH, h,
        anchorX: cardCenterX - sign * (ITEM_CARD_WIDTH / 2), anchorY: cy,
      };
      cursor += h + ITEM_LIST_GAP;
    });
  } else {
    const totalWidth = items.length * ITEM_CARD_WIDTH + ITEM_LIST_GAP * (items.length - 1);
    let cursor = parent.x - totalWidth / 2;
    items.forEach((n, i) => {
      const h = heights[i];
      const cardCenterY = parent.y + sign * (parentRadius + ITEM_NODE_GAP + h / 2);
      const cx = cursor + ITEM_CARD_WIDTH / 2;
      positions[n.id] = {
        cx, cy: cardCenterY, w: ITEM_CARD_WIDTH, h,
        anchorX: cx, anchorY: cardCenterY - sign * (h / 2),
      };
      cursor += ITEM_CARD_WIDTH + ITEM_LIST_GAP;
    });
  }
  return positions;
}

// Zoom inicial / "recentrar": escala para que el árbol (unos 820px de ancho
// a tamaño natural) quepa en el lienzo, y pone el centro del árbol
// (`center`, donde la física lo mantiene) en el centro del lienzo.
function fitTransform(width, height, center) {
  // ~1000px = el diámetro del árbol a tamaño natural (ver SECTOR_RADIUS_BY_DEPTH).
  const k = Math.max(0.42, Math.min(1, width / 1000, height / 950));
  const c = center || { x: width / 2, y: height / 2 };
  return zoomIdentity.translate(width / 2 - c.x * k, height / 2 - c.y * k).scale(k);
}

export function ForceGraph({ nodes, links, byId, onNodeClick, onNodeDoubleClick, onNodeContextMenu, tipificadoFilter }) {
  const wrapRef = useRef(null);
  const svgRef = useRef(null);
  const simNodesRef = useRef([]);
  const simLinksRef = useRef([]);
  const dragBehaviorRef = useRef(null);
  const dragStateRef = useRef({ moved: false });
  const transformRef = useRef(zoomIdentity);
  const zoomBehaviorRef = useRef(null);
  const simulationRef = useRef(null);
  const [, bumpTick] = useState(0);
  // Set (no un solo id): se pueden tener varias ramas abiertas al mismo
  // tiempo — clic en una categoría/proyecto la agrega o la quita del set en
  // vez de reemplazar lo que ya estaba abierto (ver handleNodeClick).
  const [focusedNodeIds, setFocusedNodeIds] = useState(() => new Set());
  const focusedNodeIdsRef = useRef(focusedNodeIds);
  const [hoveredNodeId, setHoveredNodeId] = useState(null);
  const lastTapRef = useRef({ id: null, at: 0 });
  const lastDoubleRef = useRef(0);
  const longPressByIdRef = useRef({});
  const onNodeContextMenuRef = useRef(null);
  const resolveOriginalRef = useRef(null);
  const [size, setSize] = useState({ width: 880, height: 560 });
  const sizeMeasuredRef = useRef(false);
  // Punto alrededor del cual la física mantiene el árbol. Se fija con la
  // primera medida real del lienzo y ya no cambia: si el lienzo cambia de
  // tamaño después (pantalla completa, aparece un aviso arriba, el teclado
  // del celular), se mueve la CÁMARA, no los nodos — ver el efecto de tamaño.
  const centerRef = useRef({ x: 440, y: 280 });
  const sizeRef = useRef({ width: 880, height: 560 });

  // Si lo recién creado quedó fuera de la parte visible del lienzo, desliza
  // la cámara lo justo para mostrarlo (con margen), sin cambiar el zoom.
  function revealIfHidden(freeNodes) {
    const node = freeNodes.find((n) => n.type !== "subpendiente") || freeNodes[0];
    if (!node || node.x == null || !zoomBehaviorRef.current) return;
    const t = transformRef.current;
    const { width: w, height: h } = sizeRef.current;
    const margin = 70;
    const sx = t.applyX(node.x);
    const sy = t.applyY(node.y);
    const dx = sx < margin ? margin - sx : sx > w - margin ? w - margin - sx : 0;
    const dy = sy < margin ? margin - sy : sy > h - margin ? h - margin - sy : 0;
    if (dx === 0 && dy === 0) return;
    const svgSel = select(svgRef.current).transition().duration(450).ease(easeCubicOut);
    zoomBehaviorRef.current.translateBy(svgSel, dx / t.k, dy / t.k);
  }

  // La física de colisión (abajo) lee esta ref en cada tick para darle más
  // espacio a una rama abierta con tarjetas completas — así, cuando hay 2+
  // ramas enfocadas a la vez, la propia simulación las empuja separadas en
  // vez de que sus tarjetas de texto se encimen.
  useEffect(() => {
    focusedNodeIdsRef.current = focusedNodeIds;
    // Empujón suave (antes 0.35): con cada categoría anclada a su porción,
    // basta poco para que las tarjetas de la rama abierta hagan espacio, y
    // al cerrarla todo vuelve a su lugar sin revolverse.
    if (simulationRef.current) simulationRef.current.alpha(0.2).restart();
  }, [focusedNodeIds]);

  // El lienzo llena el contenedor que le dé App.jsx (normal o expandido a
  // pantalla completa) en vez de un tamaño fijo — así "pantalla completa"
  // solo es cuestión de CSS en el contenedor, este componente se adapta solo.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const { width, height } = entries[0].contentRect;
      if (width > 0 && height > 0) { sizeMeasuredRef.current = true; setSize({ width, height }); }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const { width, height } = size;

  useEffect(() => {
    // Mergeamos por id contra la simulación anterior para que un alta/edición
    // (que siempre trae un array `nodes` nuevo desde useArbolViewModel) no
    // "teletransporte" los nodos que ya existían: solo un nodo realmente
    // nuevo entra frío con la posición inicial por defecto de D3. Los ids
    // (sun / category:x / project:x / item:x) son estables entre renders,
    // incluso al cambiar de mes o semana, así que el merge es seguro.
    const prevById = {};
    simNodesRef.current.forEach((n) => { prevById[n.id] = n; });
    const hadNodes = simNodesRef.current.length > 0;
    // Un nodo nuevo nace pegado a su padre (con un ángulo al azar), no en la
    // posición por defecto de D3 — que es la esquina (0,0) del lienzo: desde
    // ahí cruzaba volando toda la pantalla y empujaba a los demás, y por eso
    // se perdía de vista lo recién creado. `placed` incluye a los nuevos ya
    // ubicados, porque un pendiente nuevo puede colgar de un proyecto también
    // nuevo (los padres siempre vienen antes que sus hijos en `nodes`).
    const placed = {};
    const simNodes = nodes.map((n) => {
      const prev = prevById[n.id];
      let node;
      if (prev) {
        node = { ...n, x: prev.x, y: prev.y, vx: prev.vx, vy: prev.vy, fx: prev.fx, fy: prev.fy };
      } else {
        const parent = n.parentId ? placed[n.parentId] : null;
        if (hadNodes && parent && parent.x != null) {
          // Hacia afuera: en la dirección abuelo -> padre (por donde crece
          // esa rama), con un poco de variación para que dos nuevos no
          // caigan exactamente en el mismo punto.
          const grand = parent.parentId ? placed[parent.parentId] : null;
          const outward = grand && grand.x != null ? Math.atan2(parent.y - grand.y, parent.x - grand.x) : Math.random() * Math.PI * 2;
          const angle = outward + (Math.random() - 0.5) * 1.2;
          const dist = (parent.radius || 10) + (n.radius || 10) + 12;
          node = { ...n, x: parent.x + Math.cos(angle) * dist, y: parent.y + Math.sin(angle) * dist, vx: 0, vy: 0 };
        } else {
          node = { ...n };
        }
      }
      placed[n.id] = node;
      return node;
    });
    const simLinks = links.map((l) => ({ ...l }));
    assignSectors(simNodes);
    // El sol va clavado en el centro (fx/fy). Es el ancla de todo: antes
    // estaba suelto, se iba corriendo con cada enfoque y las categorías se
    // iban detrás de él, amontonadas.
    const sun = simNodes.find((n) => n.type === "sun");
    if (sun) {
      sun.fx = centerRef.current.x;
      sun.fy = centerRef.current.y;
      if (sun.x == null) { sun.x = sun.fx; sun.y = sun.fy; }
    }
    simNodesRef.current = simNodes;
    simLinksRef.current = simLinks;

    const simulation = forceSimulation(simNodes)
      // velocityDecay más alto que el default (0.4) = fricción extra: la red
      // se asienta más suave y para de temblar antes, en vez de oscilar de
      // un lado a otro cada vez que se suelta o agrega un nodo.
      .velocityDecay(0.45)
      .force("charge", forceManyBody().strength(-200))
      // Sin forceCenter: el sol está clavado en el centro (ver más abajo) y
      // eso ya ancla todo el árbol. forceCenter movía el PROMEDIO de todos
      // los nodos, peleaba con las porciones y hacía que todo "girara".
      .force("sectors", forceSectors(centerRef))
      .force("link", forceLink(simLinks).id((d) => d.id).distance((l) => linkDistance(typeof l.target === "object" ? l.target.type : null)))
      // El radio de colisión de una categoría/proyecto crece mientras esté
      // enfocada (tiene tarjetas de texto completas alrededor) — así, con
      // 2+ ramas abiertas a la vez, la simulación las reparte con espacio de
      // sobra para sus tarjetas en vez de dejar que sus clústeres se
      // encimen. Lee focusedNodeIdsRef (no el estado) para no tener que
      // reconstruir toda la simulación cada vez que cambia el foco.
      .force("collide", forceCollide().radius((d) => {
        const isOpenBranch = (d.type === "category" || d.type === "project") && focusedNodeIdsRef.current.has(d.id);
        return isOpenBranch ? d.radius + 4 + FULL_BRANCH_COLLISION_PADDING : d.radius + 4;
      }))
      .on("tick", () => bumpTick((t) => t + 1));
    // Una simulación nueva arranca "caliente" (alpha 1) y sacude toda la red.
    // Eso está bien la primera vez (hay que desplegar el árbol). Después, lo
    // que ya estaba en pantalla NO se mueve:
    // - Si nada entró ni cambió de padre (se editó un nombre, un color, una
    //   fecha; se completó o borró algo; se abrió o cerró una ventana): la
    //   física arranca sin energía (alpha 0) y todo se queda quieto.
    // - Si llegó algo nuevo (o algo cambió de categoría/proyecto): solo eso
    //   se mueve. A los demás se les pone un "alfiler" (fx/fy = fijar su
    //   posición) mientras el nuevo se acomoda junto a su padre. Cuando la
    //   física se calma ("end"), se quitan los alfileres.
    let unpin = () => {};
    if (hadNodes) {
      const free = simNodes.filter((n) => !prevById[n.id] || prevById[n.id].parentId !== n.parentId);
      if (free.length === 0) {
        simulation.alpha(0);
      } else {
        const freeIds = new Set(free.map((n) => n.id));
        const pinned = simNodes.filter((n) => !freeIds.has(n.id) && n.fx == null && n.x != null);
        pinned.forEach((n) => { n.fx = n.x; n.fy = n.y; });
        let released = false;
        unpin = () => {
          if (released) return;
          released = true;
          pinned.forEach((n) => { n.fx = null; n.fy = null; });
        };
        simulation.alpha(0.3).on("end.settle", unpin);
        // La física tarda unos segundos en calmarse del todo, pero a los ~30
        // pasos (medio segundo) el nuevo ya está casi en su sitio: ahí se
        // revisa si quedó fuera de la vista.
        let ticks = 0;
        simulation.on("tick.reveal", () => {
          ticks += 1;
          if (ticks < 30) return;
          simulation.on("tick.reveal", null);
          revealIfHidden(free);
        });
      }
    }

    simulationRef.current = simulation;
    dragBehaviorRef.current = makeDragBehavior(simulation, dragStateRef);

    // Si llega otro cambio antes de que el nuevo termine de acomodarse, se
    // quitan los alfileres antes de armar la física siguiente (si no, esos
    // nodos quedarían fijos para siempre).
    return () => { simulation.stop(); unpin(); };
  }, [nodes, links]);

  // Cambios de tamaño del lienzo. Antes, el tamaño estaba en las
  // dependencias del efecto de arriba: cualquier cambio de alto o ancho (un
  // aviso que aparece arriba, el teclado del celular, pantalla completa)
  // reconstruía la física con otro centro y todo el árbol se desplazaba de
  // golpe. Ahora:
  // - La primera medida real fija el centro de la física (el árbol todavía
  //   se está desplegando, así que ahí no se nota).
  // - Después, la física no se toca: solo se corre la cámara la mitad de lo
  //   que creció o se encogió el lienzo, para que lo que estaba en el centro
  //   siga en el centro, sin sacudir ningún nodo.
  const prevSizeRef = useRef(null);
  useEffect(() => {
    if (!sizeMeasuredRef.current) return;
    sizeRef.current = { width, height };
    const prev = prevSizeRef.current;
    prevSizeRef.current = { width, height };
    if (!prev) {
      centerRef.current = { x: width / 2, y: height / 2 };
      const sun = simNodesRef.current.find((n) => n.type === "sun");
      if (sun) { sun.fx = width / 2; sun.fy = height / 2; }
      const sim = simulationRef.current;
      if (sim) {
        if (sim.alpha() < 0.3) sim.alpha(0.3);
        sim.restart();
      }
      return;
    }
    const dw = width - prev.width;
    const dh = height - prev.height;
    if ((dw !== 0 || dh !== 0) && zoomBehaviorRef.current) {
      const k = transformRef.current.k;
      zoomBehaviorRef.current.translateBy(select(svgRef.current), dw / 2 / k, dh / 2 / k);
    }
  }, [width, height]);

  // Paneo y zoom — en un efecto aparte, que solo corre una vez, para que
  // arrastrar/agregar un pendiente (que reconstruye la simulación de arriba)
  // no reinicie la posición de la cámara que el usuario ya movió.
  useEffect(() => {
    const svgSel = select(svgRef.current);
    const zoomBehavior = d3Zoom()
      .scaleExtent([0.25, 4])
      .on("zoom", (event) => {
        transformRef.current = event.transform;
        bumpTick((t) => t + 1);
      });

    svgSel.call(zoomBehavior).on("dblclick.zoom", null);
    zoomBehaviorRef.current = zoomBehavior;

    // Con trackpad, 2 dedos se sienten como "mover el lienzo" (paneo), no
    // como zoom — así que reinterpretamos la rueda: Ctrl+rueda (así reporta
    // el navegador un pellizco de trackpad, o Ctrl+scroll con mouse) hace
    // zoom; cualquier otra rueda es paneo natural con deltaX/deltaY.
    // Se registra bajo el mismo namespace ("wheel.zoom") que usa d3.zoom
    // por dentro, para reemplazar su manejo por defecto en vez de sumarle uno.
    //
    // El factor de zoom ya no es un paso fijo por evento (eso hacía que un
    // pellizco de trackpad, que dispara muchos eventos deltaY chicos en
    // ráfaga, se sintiera hipersensible): ahora es proporcional a deltaY, así
    // que un evento grande (rueda de mouse) da un paso visible y una ráfaga
    // de eventos chicos (trackpad) da un zoom continuo y suave.
    // 0.00129375 = 0.001035 * 1.25 — otro 25% más sensible al pellizcar
    // (agrandar y achicar), encima del +15% anterior. Historial: 0.0009 ->
    // 0.001035 (+15%) -> 0.00129375 (+25% más), pedido explícitamente tras
    // probar cada valor.
    const WHEEL_ZOOM_COEF = 0.00129375;
    svgSel.on("wheel.zoom", (event) => {
      event.preventDefault();
      if (event.ctrlKey) {
        const factor = Math.exp(-event.deltaY * WHEEL_ZOOM_COEF);
        zoomBehavior.scaleBy(svgSel, factor, pointer(event));
      } else {
        const k = transformRef.current.k;
        zoomBehavior.translateBy(svgSel, -event.deltaX / k, -event.deltaY / k);
      }
    });

    return () => svgSel.on(".zoom", null);
  }, []);

  // Los botones +/− usan una transición corta en vez de saltar de golpe al
  // nuevo zoom — con la rueda/pellizco se deja el zoom instantáneo (así
  // responde al ritmo real del gesto), pero un clic sí se beneficia de un
  // paso animado, se siente más intencional y menos brusco.
  function zoomBy(factor) {
    if (!zoomBehaviorRef.current) return;
    const svgSel = select(svgRef.current).transition().duration(260).ease(easeCubicOut);
    zoomBehaviorRef.current.scaleBy(svgSel, factor);
  }

  function resetView() {
    if (!zoomBehaviorRef.current) return;
    const svgSel = select(svgRef.current).transition().duration(320).ease(easeCubicOut);
    zoomBehaviorRef.current.transform(svgSel, fitTransform(width, height, centerRef.current));
  }

  // En pantallas angostas (celular) el árbol a tamaño natural no cabe: se
  // arranca ya alejado y centrado, una sola vez, apenas se conoce el tamaño
  // real del lienzo. Después manda lo que el usuario haga con el zoom.
  const fittedRef = useRef(false);
  useEffect(() => {
    if (fittedRef.current || !zoomBehaviorRef.current || !sizeMeasuredRef.current) return;
    fittedRef.current = true;
    const t = fitTransform(width, height, centerRef.current);
    if (t.k !== 1) zoomBehaviorRef.current.transform(select(svgRef.current), t);
  }, [width, height]);

  const simNodes = simNodesRef.current;
  const simLinks = simLinksRef.current;
  const tf = transformRef.current;
  // parentId es estable entre ticks (viene tal cual del hook), así que el
  // set de foco se puede calcular sobre "nodes" (los originales) en vez de
  // recalcularlo por cada tick de la simulación.
  const focusSet = useMemo(() => closureOverSeeds(nodes, focusedNodeIds), [nodes, focusedNodeIds]);
  // Mismo cierre, pero con semillas = los ítems que matchean el filtro de
  // tipificado del panel de indicadores (checkboxes esta_semana/próxima
  // semana/este_mes/próximo_mes). focusSet y filterSet se combinan por
  // INTERSECCIÓN (ver isVisible más abajo): si tengo una rama enfocada Y un
  // filtro activo a la vez, veo solo lo que cumple ambos — no la unión, que
  // mostraría ramas sin relación solo porque tienen algo del tipificado
  // filtrado en otro lado del árbol.
  const filterSet = useMemo(() => {
    if (!tipificadoFilter || tipificadoFilter.size === 0) return null;
    // Solo por tipificado (y atrasado): la fecha límite ya no cuenta, igual
    // que ya no cambia el color del nodo (ver temporalidadNivel).
    const matches = (n) => {
      const meta = n.meta;
      if (!meta) return false;
      if (tipificadoFilter.has(meta.tipificado)) return true;
      // "atrasado" no es un tipificado real (ver ColorLegend.jsx) — es el
      // mismo meta.overdue que ya pinta el glow rojo del nodo.
      if (tipificadoFilter.has("atrasado") && meta.overdue) return true;
      return false;
    };
    const seedIds = new Set(nodes.filter((n) => n.type === "item" && matches(n)).map((n) => n.id));
    return closureOverSeeds(nodes, seedIds);
  }, [nodes, tipificadoFilter]);
  function isVisible(id) {
    return (!focusSet || focusSet.has(id)) && (!filterSet || filterSet.has(id));
  }
  // Posición del nodo padre de cada ítem, para anclar su tarjeta flotante
  // del lado por donde entra el "hilo" — puramente de layout visual.
  const simById = {};
  simNodes.forEach((n) => { simById[n.id] = n; });

  function resolveOriginal(node) {
    return (byId && byId[node.id]) || node;
  }

  // Clic en el sol = quitar todo el foco ("volver"). Clic en categoría/
  // proyecto = alterna esa rama dentro/fuera del set de enfocadas — así se
  // pueden abrir varias a la vez (ej. Trabajo y Estudio) sin que abrir una cierre
  // la otra; un segundo clic sobre la misma rama la cierra. Clic en un item
  // abre su detalle (via onNodeClick). Si hubo arrastre, el clic que sigue
  // al soltar se ignora (mismo patrón "moved" que ya usa FloatingNote). El
  // objeto que se entrega hacia afuera es siempre el original del hook (vía
  // byId), no el clon con x/y/vx/vy de la simulación — quien escuche
  // onNodeClick no debería ver ruido físico.
  function handleNodeClick(node) {
    if (dragStateRef.current.moved) return;
    const original = resolveOriginal(node);
    // Doble toque en el celular: no todos los navegadores táctiles avisan
    // "doble clic", así que se detecta acá (dos toques seguidos sobre el
    // mismo nodo). En la Mac el doble clic real llega igual por
    // onDoubleClick; handleNodeDoubleClick descarta el repetido.
    const now = Date.now();
    const last = lastTapRef.current;
    lastTapRef.current = { id: original.id, at: now };
    if (last.id === original.id && now - last.at < 360) {
      lastTapRef.current = { id: null, at: 0 };
      handleNodeDoubleClick(node);
      return;
    }
    if (original.type === "sun") {
      setFocusedNodeIds(new Set());
    } else if (original.type === "category" || original.type === "project") {
      setFocusedNodeIds((prev) => {
        const next = new Set(prev);
        if (next.has(original.id)) next.delete(original.id);
        else next.add(original.id);
        return next;
      });
    }
    if (typeof onNodeClick === "function") onNodeClick(original);
  }

  // Doble clic en categoría/proyecto: asegura el foco en esa rama (la agrega
  // si no estaba, no la cierra si ya estaba abierta) y avisa hacia afuera
  // (onNodeDoubleClick) para que quien lo use abra el formulario de "nuevo
  // pendiente" ya preseleccionado ahí.
  function handleNodeDoubleClick(node) {
    if (dragStateRef.current.moved) return;
    const original = resolveOriginal(node);
    if (original.type !== "category" && original.type !== "project") return;
    const now = Date.now();
    if (now - lastDoubleRef.current < 450) return;
    lastDoubleRef.current = now;
    setFocusedNodeIds((prev) => new Set(prev).add(original.id));
    if (typeof onNodeDoubleClick === "function") onNodeDoubleClick(original);
  }

  // Clic derecho en categoría/proyecto: borradores de "nuevo pendiente" sin
  // terminar para ese nodo (ver App.jsx/itemDrafts.js). preventDefault+
  // stopPropagation para que ni el menú nativo del navegador ni el "+ Nueva
  // nota aquí" del lienzo (App.jsx, un nivel más arriba) se disparen a la vez.
  function handleNodeContextMenu(e, node) {
    const original = resolveOriginal(node);
    if (original.type !== "category" && original.type !== "project") return;
    if (typeof onNodeContextMenu !== "function") return;
    e.preventDefault();
    e.stopPropagation();
    onNodeContextMenu(original, e.clientX, e.clientY);
  }

  // Mantener el dedo sobre una categoría/proyecto (celular) = clic derecho:
  // abre sus borradores. `moved` se marca para que el toque que sigue al
  // levantar el dedo no cuente además como un clic sobre el nodo.
  function nodeLongPress(node) {
    const original = resolveOriginal(node);
    if (original.type !== "category" && original.type !== "project") return null;
    if (!longPressByIdRef.current[node.id]) {
      longPressByIdRef.current[node.id] = longPressHandlers((info) => {
        if (dragStateRef.current.moved || typeof onNodeContextMenuRef.current !== "function") return;
        dragStateRef.current.moved = true;
        onNodeContextMenuRef.current(resolveOriginalRef.current(node), info.clientX, info.clientY);
      });
    }
    return longPressByIdRef.current[node.id];
  }
  onNodeContextMenuRef.current = onNodeContextMenu;
  resolveOriginalRef.current = resolveOriginal;

  const gemNodes = simNodes.filter((n) => n.type !== "item" && n.type !== "subpendiente" && n.x != null);

  // Subpendientes agrupados por el id de su item padre — un nodo "hoja de
  // hoja", sin tarjeta propia en el sentido de layout explícito: su posición
  // sigue siendo la que ya calculó la física (forceLink con linkDistance 20,
  // igual que cualquier otro nodo atado a un padre) tanto en vista compacta
  // como en detalle completo — ver subChipPos más abajo, que solo REPROYECTA
  // esa posición física (su ángulo relativo al ítem) sobre donde el ítem
  // termine dibujado, sin inventar un layout nuevo.
  const subNodesByItemId = {};
  simNodes.forEach((n) => {
    if (n.type !== "subpendiente" || n.x == null) return;
    (subNodesByItemId[n.parentId] = subNodesByItemId[n.parentId] || []).push(n);
  });

  // Posición "de lectura" de cada ítem en detalle completo — no la que
  // calculó la física (esa solo evita que los anclas se toquen), sino un
  // layout explícito por padre (ver layoutItemGroup) para que ninguna
  // tarjeta de texto quede encima de otra. Se recalcula cada render, pero
  // solo recorre los ítems que están en foco/zoom — nunca el árbol entero.
  const itemLayout = {};
  {
    const fullItemsByParent = {};
    simNodes.forEach((n) => {
      if (n.type !== "item" || n.x == null) return;
      if (itemDetailLevel(n, focusedNodeIds, focusSet, filterSet, tf.k) !== "full") return;
      (fullItemsByParent[n.parentId] = fullItemsByParent[n.parentId] || []).push(n);
    });
    Object.keys(fullItemsByParent).forEach((parentId) => {
      const parent = simById[parentId];
      if (!parent || parent.x == null) return;
      const grandparent = parent.parentId ? simById[parent.parentId] : null;
      const parentRadius = focusedNodeIds.has(parent.id) ? parent.radius * FOCUS_GROWTH : parent.radius;
      Object.assign(itemLayout, layoutItemGroup(parent, fullItemsByParent[parentId], grandparent, parentRadius));
    });
  }

  // Posición de cada subpendiente cuando su ítem padre está en detalle
  // "full" (tarjeta de lectura, reubicada por layoutItemGroup lejos de su
  // ancla física) — se conserva el ÁNGULO que ya trae de la física (de dónde
  // "orbita" a su padre, repartido por el propio forceManyBody entre varios
  // hermanos) pero la distancia se recalcula para que el chip quede pegado
  // AFUERA de esa tarjeta en vez de adentro/encima (su física orbita a 20px
  // del ANCLA del ítem, que puede estar lejos de donde la tarjeta se dibuja
  // de verdad). En vista compacta no hace falta esto: ahí el ítem es un
  // punto chico y su posición física ya alcanza (ver el render más abajo).
  const subChipPos = {};
  Object.keys(itemLayout).forEach((itemId) => {
    const subs = subNodesByItemId[itemId];
    const itemNode = simById[itemId];
    const layout = itemLayout[itemId];
    if (!subs || !itemNode || !layout) return;
    const push = Math.max(layout.w, layout.h) / 2 + SUB_CHIP_GAP;
    subs.forEach((sub) => {
      const dx = sub.x - itemNode.x;
      const dy = sub.y - itemNode.y;
      const dist = Math.hypot(dx, dy) || 1;
      subChipPos[sub.id] = { x: layout.cx + (dx / dist) * push, y: layout.cy + (dy / dist) * push };
    });
  });

  const sunNode = simById.sun;
  const sunColor = sunLoadStyle(sunNode && sunNode.meta && sunNode.meta.weekCount).color;
  const bindDrag = (n) => (el) => {
    // Se reasigna en cada tick — barato, porque la simulación se duerme
    // sola (alpha decay) y d3 reemplaza el mismo listener con nombre en vez
    // de acumularlo.
    if (el && dragBehaviorRef.current) select(el).datum(n).call(dragBehaviorRef.current);
  };

  return (
    <div ref={wrapRef} className="graph-wrap">
    <svg
      ref={svgRef} width={width} height={height} className="graph-svg"
      onClick={(e) => { if (e.target === svgRef.current || e.target.dataset.bg) setFocusedNodeIds(new Set()); }}
    >
      <defs>
        {/* Fondo: un claro tenue en el centro que se apaga hacia los bordes. */}
        <radialGradient id="bg-space" cx="50%" cy="46%" r="75%">
          <stop offset="0%" stopColor="#16203A" />
          <stop offset="55%" stopColor="#0A0F1C" />
          <stop offset="100%" stopColor="#04060B" />
        </radialGradient>
        {/* Brillo de cristal sobre la "mesa" de una gema. */}
        <linearGradient id="gem-gloss" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.55" />
          <stop offset="48%" stopColor="#FFFFFF" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        {/* Sombreado de esfera, reutilizado por todas las cuentas: brillo
            arriba a la izquierda, penumbra hacia el borde opuesto. Se pinta
            encima del color plano de cada pendiente. */}
        <radialGradient id="bead-shade" cx="34%" cy="28%" r="78%">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.9" />
          <stop offset="22%" stopColor="#FFFFFF" stopOpacity="0.28" />
          <stop offset="55%" stopColor="#000000" stopOpacity="0" />
          <stop offset="100%" stopColor="#000000" stopOpacity="0.55" />
        </radialGradient>
        <radialGradient id="sun-body" cx="36%" cy="30%" r="78%">
          <stop offset="0%" stopColor="#FFFFFF" />
          <stop offset="22%" stopColor={mixHex(sunColor, "#FFFFFF", 0.55)} />
          <stop offset="62%" stopColor={sunColor} />
          <stop offset="100%" stopColor={mixHex(sunColor, "#2A0E00", 0.6)} />
        </radialGradient>
        <radialGradient id="sun-corona" cx="50%" cy="50%" r="50%">
          <stop offset="38%" stopColor={sunColor} stopOpacity="0.42" />
          <stop offset="65%" stopColor={sunColor} stopOpacity="0.12" />
          <stop offset="100%" stopColor={sunColor} stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect data-bg="1" x={0} y={0} width={width} height={height} fill="url(#bg-space)" />
      <g pointerEvents="none" transform={`translate(${tf.x * 0.12},${tf.y * 0.12})`}>
        {STARS_FAR.map((st, i) => <circle key={i} cx={st.x} cy={st.y} r={st.r * 0.8} fill="#C9DAFF" opacity={st.o * 0.7} />)}
      </g>
      <g pointerEvents="none" transform={`translate(${tf.x * 0.32},${tf.y * 0.32})`}>
        {STARS_NEAR.map((st, i) => <circle key={i} cx={st.x} cy={st.y} r={st.r * 1.25} fill="#FFFFFF" opacity={st.o} />)}
      </g>
      <g transform={`translate(${tf.x},${tf.y}) scale(${tf.k})`}>
      <g pointerEvents="none">
        {simLinks.map((l) => {
          const s = l.source, t = l.target;
          if (!s || !t || s.x == null || t.x == null) return null;
          const inFocus = isVisible(s.id) && isVisible(t.id);
          const tierName = linkTier(t.type);
          const tier = LINK_TIER_STYLE[tierName];
          // Si el origen es un ítem reubicado por el layout de lectura
          // (detalle "full" — único caso: el hilo hacia uno de sus propios
          // subpendientes), el hilo debe salir del centro de esa tarjeta, no
          // del ancla física que la física ya abandonó.
          const sourceLayout = s.type === "item" ? itemLayout[s.id] : null;
          const x1 = sourceLayout ? sourceLayout.cx : s.x;
          const y1 = sourceLayout ? sourceLayout.cy : s.y;
          // Si el destino es un ítem reubicado, el hilo entra por el borde
          // real de su tarjeta; si es un subpendiente con su padre en "full",
          // entra por su chip reproyectado (ver subChipPos más arriba).
          const targetLayout = itemLayout[t.id];
          const subPos = t.type === "subpendiente" ? subChipPos[t.id] : null;
          const x2 = targetLayout ? targetLayout.anchorX : subPos ? subPos.x : t.x;
          const y2 = targetLayout ? targetLayout.anchorY : subPos ? subPos.y : t.y;
          const d = linkPath(x1, y1, x2, y2, tier.curve, t.id);
          const isTrunk = tierName === "trunk";
          const stroke = isTrunk ? `url(#${trunkGradientId(t.id)})` : t.color;
          return (
            <g key={t.id} style={{ opacity: inFocus ? 1 : 0.1, transition: "opacity 220ms ease" }}>
              {isTrunk && (
                <linearGradient id={trunkGradientId(t.id)} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
                  <stop offset="0%" stopColor={sunColor} />
                  <stop offset="100%" stopColor={t.color} />
                </linearGradient>
              )}
              {tier.glow > 0 && <path d={d} fill="none" stroke={stroke} strokeWidth={tier.glow} strokeLinecap="round" opacity={0.13} />}
              <path d={d} fill="none" stroke={stroke} strokeWidth={tier.core} strokeLinecap="round" opacity={tierName === "leaf" ? 0.5 : 0.8} />
              {tier.flowClass && (
                <path d={d} fill="none" className={tier.flowClass} stroke="#FFFFFF" strokeWidth={tier.core * 0.9} strokeLinecap="round" strokeDasharray={tier.dash} />
              )}
            </g>
          );
        })}
      </g>
      <g>
        {gemNodes.map((n) => {
          const inFocus = isVisible(n.id);
          const isTouched = focusedNodeIds.has(n.id);
          const isHovered = n.id === hoveredNodeId;
          const isSun = n.type === "sun";
          const sunStyle = isSun ? sunLoadStyle(n.meta && n.meta.weekCount) : null;
          const geo = isSun ? null : gemGeometry(n.type, n.radius, n.color);
          const scale = isTouched ? FOCUS_GROWTH : isHovered ? 1.08 : 1;
          const count = !isSun && n.type === "category" && n.meta ? n.meta.activeCount : 0;
          const press = isSun ? null : nodeLongPress(n);
          // El <g> de afuera solo traslada (atributo transform, lo mueve la
          // física); el de adentro escala con una transición CSS alrededor
          // de 0,0, que ahí adentro es el centro del nodo. Van separados
          // porque un transform de CSS anula el atributo transform del SVG.
          return (
            <g key={n.id} transform={`translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`} ref={bindDrag(n)} style={{ cursor: "grab" }}>
              <g
                className={isSun ? sunStyle.pulseClass || undefined : undefined}
                style={{
                  opacity: inFocus ? 1 : 0.16,
                  transform: `scale(${scale})`,
                  transformOrigin: "0px 0px",
                  transition: "opacity 220ms ease, transform 320ms cubic-bezier(.34,1.56,.64,1)",
                  filter: isSun ? sunGlowFilter(sunStyle.color) : geo.glow,
                }}
                onClick={() => handleNodeClick(n)}
                onDoubleClick={() => handleNodeDoubleClick(n)}
                onContextMenu={(e) => handleNodeContextMenu(e, n)}
                onMouseEnter={() => setHoveredNodeId(n.id)}
                onMouseLeave={() => setHoveredNodeId((h) => (h === n.id ? null : h))}
                {...(press || {})}
              >
                {isSun ? (
                  <>
                    <circle r={n.radius * 2.15} fill="url(#sun-corona)" pointerEvents="none" />
                    <circle r={n.radius} fill="url(#sun-body)" />
                    <circle r={n.radius} fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth={1} />
                    <ellipse cx={-n.radius * 0.3} cy={-n.radius * 0.42} rx={n.radius * 0.34} ry={n.radius * 0.17} fill="#FFFFFF" opacity={0.42} transform={`rotate(-28 ${-n.radius * 0.3} ${-n.radius * 0.42})`} pointerEvents="none" />
                  </>
                ) : (
                  <>
                    {geo.facets.map((f, fi) => <polygon key={fi} points={f.points} fill={f.fill} />)}
                    <polygon points={geo.tablePoints} fill={geo.tableFill} />
                    <polygon points={geo.tablePoints} fill="url(#gem-gloss)" stroke="rgba(255,255,255,0.28)" strokeWidth={0.7} strokeLinejoin="round" />
                    <polygon points={geo.outerPoints} fill="none" stroke="rgba(255,255,255,0.5)" strokeWidth={1} strokeLinejoin="round" />
                    <path d={sparklePath(-n.radius * 0.42, -n.radius * 0.5, n.radius * 0.17)} fill="#FFFFFF" opacity={0.9} pointerEvents="none" />
                  </>
                )}
                {count > 0 && (
                  <g pointerEvents="none" transform={`translate(${(n.radius * 0.78).toFixed(1)},${(-n.radius * 0.78).toFixed(1)})`}>
                    <circle r={8.5} fill="#0B0F1A" stroke="rgba(255,255,255,0.35)" strokeWidth={0.8} />
                    <text textAnchor="middle" y={3.2} fontSize={9} fontWeight={700} fill="#FFFFFF">{count > 99 ? "99+" : count}</text>
                  </g>
                )}
              </g>
            </g>
          );
        })}
      </g>
      <g pointerEvents="none">
        {gemNodes.map((n) => {
          const style = LABEL_STYLE_BY_TYPE[n.type] || LABEL_STYLE_BY_TYPE.category;
          const inFocus = isVisible(n.id);
          const effectiveRadius = focusedNodeIds.has(n.id) ? n.radius * FOCUS_GROWTH : n.radius;
          const below = n.type === "project" ? effectiveRadius * 1.15 : effectiveRadius;
          return (
            <text
              key={n.id}
              x={n.x}
              y={n.y + below + 7 + style.fontSize}
              textAnchor="middle"
              fontSize={style.fontSize}
              fontWeight={style.fontWeight}
              fill="#F5F7FA"
              stroke="#05070C"
              strokeWidth={3.2}
              strokeLinejoin="round"
              paintOrder="stroke"
              style={{ opacity: inFocus ? 1 : 0.16, transition: "opacity 220ms ease", letterSpacing: "-0.01em" }}
            >
              {truncateLabel(n.label, style.maxChars)}
            </text>
          );
        })}
      </g>
      <g>
        {simNodes.filter((n) => n.type === "item" && n.x != null).map((n) => {
          const inFocus = isVisible(n.id);
          const glow = itemGlowStyle(n.meta);
          const detail = itemDetailLevel(n, focusedNodeIds, focusSet, filterSet, tf.k);

          // Vista general: una cuenta pequeña del color de su categoría, con
          // el mismo sombreado de esfera para todas (bead-shade). Sigue
          // siendo arrastrable y clicable igual que la tarjeta completa.
          if (detail === "compact") {
            const dotRadius = 6;
            return (
              <g key={n.id} transform={`translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`} ref={bindDrag(n)} style={{ cursor: "grab" }} onClick={() => handleNodeClick(n)}>
                <g
                  className={`item-dot-compact ${glow ? `${glow.pulseClass || ""} ${glow.growClass || ""}` : ""}`}
                  style={{ opacity: inFocus ? 1 : 0.16, filter: glow && glow.filter ? glow.filter : undefined }}
                >
                  {/* Zona de toque más grande que la cuenta — invisible, para atinarle con el dedo. */}
                  <circle r={13} fill="transparent" />
                  <circle r={dotRadius} fill={n.color} stroke={glow ? glow.stroke : "rgba(255,255,255,0.35)"} strokeWidth={glow ? Math.min(glow.strokeWidth, 2) : 0.6} />
                  <circle r={dotRadius} fill="url(#bead-shade)" pointerEvents="none" />
                  <title>{n.label}</title>
                </g>
              </g>
            );
          }

          // Rama enfocada o zoom manual: tarjeta completa con el texto
          // entero, pedida explícitamente para "entrar" a un nodo y leer sus
          // pendientes sin que se corte el label. La posición viene del
          // layout explícito por padre (itemLayout), no de la física — así
          // nunca queda una tarjeta sobre otra.
          const layout = itemLayout[n.id];
          const cardW = layout ? layout.w : ITEM_CARD_WIDTH;
          const cardH = layout ? layout.h : estimateItemCardHeight(n.label);
          const cx = layout ? layout.cx : n.x;
          const cy = layout ? layout.cy : n.y;
          const accent = glow ? glow.stroke : n.color;
          return (
            <foreignObject
              key={n.id}
              x={cx - cardW / 2} y={cy - cardH / 2}
              width={cardW} height={cardH}
              style={{ opacity: inFocus ? 1 : 0.14, transition: "opacity 220ms ease", overflow: "visible" }}
            >
              <div
                xmlns="http://www.w3.org/1999/xhtml"
                ref={bindDrag(n)}
                className={`graph-card ${glow ? glow.pulseClass || "" : ""}`}
                onClick={() => handleNodeClick(n)}
                style={{
                  borderColor: glow ? glow.stroke : "rgba(255,255,255,0.14)",
                  borderWidth: glow ? Math.min(glow.strokeWidth, 2) : 1,
                  boxShadow: `inset 3px 0 0 ${accent}, 0 6px 16px rgba(0,0,0,0.45)`,
                  filter: glow && glow.filter ? glow.filter : undefined,
                }}
              >
                <div>{n.label}</div>
              </div>
            </foreignObject>
          );
        })}
      </g>
      <g>
        {simNodes.filter((n) => n.type === "subpendiente" && n.x != null).map((n) => {
          const inFocus = isVisible(n.id);
          // Vista compacta del item padre: cuentita satélite — su posición
          // física (forceLink, linkDistance 20) ya la mantiene pegada a la
          // cuenta del item.
          // Hereda el color de temporalidad de su pendiente padre (n.meta.nivel),
          // solo como anillo fino: sin titilar ni brillo, para que la red no
          // se llene de animaciones (puede haber muchos subpendientes).
          const subGlow = itemGlowStyle(n.meta);
          if (!itemLayout[n.parentId]) {
            return (
              <g key={n.id} transform={`translate(${n.x.toFixed(1)},${n.y.toFixed(1)})`} ref={bindDrag(n)} style={{ cursor: "grab", opacity: inFocus ? 1 : 0.16, transition: "opacity 220ms ease" }} onClick={() => handleNodeClick(n)}>
                <circle r={3.2} fill={n.color} stroke={subGlow ? subGlow.stroke : "rgba(255,255,255,0.4)"} strokeWidth={subGlow ? 1 : 0.5} />
                <circle r={3.2} fill="url(#bead-shade)" pointerEvents="none" />
                <title>{n.label}</title>
              </g>
            );
          }
          // Item padre en detalle "full": en vez de listar su nombre adentro
          // de la tarjeta del padre, el subpendiente tiene su propio
          // chip chico (sin resplandor, fuente más chica) pegado afuera del
          // borde de esa tarjeta — ver subChipPos más arriba. Menos
          // protagonismo que el item a propósito: ese es el que "manda" acá.
          const pos = subChipPos[n.id];
          if (!pos) return null;
          const chipW = SUB_CHIP_WIDTH;
          const chipH = estimateSubChipHeight(n.label);
          return (
            <foreignObject
              key={n.id}
              x={pos.x - chipW / 2} y={pos.y - chipH / 2}
              width={chipW} height={chipH}
              style={{ opacity: inFocus ? 1 : 0.14, transition: "opacity 220ms ease" }}
            >
              <div
                xmlns="http://www.w3.org/1999/xhtml"
                ref={bindDrag(n)}
                className="graph-chip"
                onClick={() => handleNodeClick(n)}
                style={subGlow ? { borderColor: subGlow.stroke } : undefined}
              >
                {n.label}
              </div>
            </foreignObject>
          );
        })}
      </g>
      </g>
    </svg>
    <div className="tree-zoom-controls">
      <button type="button" onClick={() => zoomBy(1.3)} title="Acercar" aria-label="Acercar"><Icon name="plus" size={16} /></button>
      <button type="button" onClick={() => zoomBy(1 / 1.3)} title="Alejar" aria-label="Alejar"><Icon name="minus" size={16} /></button>
      <button type="button" onClick={resetView} title="Recentrar" aria-label="Recentrar"><Icon name="refresh" size={15} /></button>
    </div>
    </div>
  );
}
