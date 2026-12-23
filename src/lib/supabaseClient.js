import { createClient } from "@supabase/supabase-js";

// Modo demo: datos de ejemplo en memoria, sin sesión y sin tocar Supabase.
// Se entra de dos formas:
//   - abriendo /demo en el sitio publicado (para que cualquiera pruebe la
//     app sin cuenta), o
//   - con "npm run demo" en local, para probar cambios sin arriesgar datos.
// Se decide una sola vez, al cargar la página, y en demo el cliente de
// Supabase ni siquiera se crea: no hay forma de que la demo lea o escriba en
// la base.
const path = typeof window === "undefined" ? "/" : window.location.pathname;
const DEMO_BUILD = import.meta.env.VITE_DEMO === "1";
export const DEMO_MODE = DEMO_BUILD || /^\/demo(\/|$)/.test(path);

// /demo/nuevo: la demo sin datos, para ver el primer uso (elegir categorías).
export const DEMO_EMPTY = DEMO_MODE && /^\/demo\/nuevo\/?$/.test(path);

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

export const CONFIG_MISSING = !DEMO_MODE && (!url || !anonKey);

export const supabase = DEMO_MODE || CONFIG_MISSING ? null : createClient(url, anonKey);
