import test from "node:test";
import assert from "node:assert/strict";
import { resolveCategories, newCategoryKey, UNCATEGORIZED_ID } from "../src/data/categories.js";

const item = (category, projectId = null) => ({ id: `${category}-${projectId}`, category, projectId });

test("cuenta nueva: pide elegir categorías y no guarda nada por su cuenta", () => {
  const r = resolveCategories({ categories: [], categoriesInDb: true, items: [], projects: {} });
  assert.equal(r.isNew, true);
  assert.deepEqual(r.missing, []);
  assert.deepEqual(r.list.map((c) => c.id), [UNCATEGORIZED_ID]);
});

test("base anterior a nodos_padre: ningún pendiente queda sin su categoría", () => {
  const items = [item("trabajo"), item("diseno", "p1"), item("estudio", "a1")];
  const projects = { proyectos: [{ id: "p1", name: "Web" }], estudio: [{ id: "a1", name: "Backend" }] };
  for (const categoriesInDb of [true, false]) {
    const r = resolveCategories({ categories: [], categoriesInDb, items, projects });
    assert.equal(r.isNew, false);
    const byId = Object.fromEntries(r.list.map((c) => [c.id, c]));
    assert.deepEqual(Object.keys(byId).sort(), ["diseno", "estudio", "proyectos", UNCATEGORIZED_ID, "trabajo"].sort());
    assert.equal(byId.trabajo.projectField, null);
    assert.equal(byId.estudio.projectField.sourceCategory, "estudio");
    assert.equal(byId.diseno.projectField.sourceCategory, "proyectos"); // proyectos prestados
    assert.equal(byId.trabajo.label, "Trabajo");
  }
});

test("las categorías guardadas se respetan tal cual y solo se agrega lo que falta", () => {
  const mine = { id: "trabajo", label: "Mi trabajo", color: "#123456", emoji: "💼", projectField: null, order: 3 };
  const r = resolveCategories({ categories: [mine], categoriesInDb: true, items: [item("trabajo"), item("otra")], projects: {} });
  assert.deepEqual(r.list.find((c) => c.id === "trabajo"), mine);
  assert.deepEqual(r.missing.map((c) => c.id), [UNCATEGORIZED_ID, "otra"]);
});

test("quien empezó sin categorías no vuelve a ver la pregunta", () => {
  const only = { id: UNCATEGORIZED_ID, label: "Sin categorizar", color: "#6C7A89", emoji: "❔", projectField: null, order: 0 };
  const r = resolveCategories({ categories: [only], categoriesInDb: true, items: [], projects: {} });
  assert.equal(r.isNew, false);
  assert.deepEqual(r.missing, []);
});

test("la clave de una categoría nueva es corta, sin tildes y única", () => {
  assert.match(newCategoryKey("Diseño Gráfico"), /^diseno_grafico_[a-z0-9]+$/);
  assert.notEqual(newCategoryKey("Trabajo"), newCategoryKey("Trabajo"));
});
