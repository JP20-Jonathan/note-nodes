// Almacenamiento del navegador para preferencias y copias locales. En la app
// normal es localStorage tal cual. En modo demo es una memoria que se borra
// al recargar: la demo vive en el mismo dominio que la app real (/demo), así
// que compartir localStorage mezclaría los borradores y colores de ejemplo
// con los de verdad.
import { DEMO_MODE } from "./supabaseClient.js";

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

// Se delega en vez de exportar localStorage directo: en algunos navegadores
// (cookies bloqueadas) con solo leer window.localStorage salta un error, y
// así queda dentro del try/catch de quien llama.
export const storage = DEMO_MODE ? memoryStorage() : {
  getItem: (key) => window.localStorage.getItem(key),
  setItem: (key, value) => window.localStorage.setItem(key, value),
  removeItem: (key) => window.localStorage.removeItem(key),
};
