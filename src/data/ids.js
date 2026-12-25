// UUID v4 generado en el navegador. crypto.randomUUID solo existe en
// contextos seguros (https o localhost); abrir la app por IP de la red local
// desde el celular (http://192.168...) no lo es, así que hay un respaldo con
// crypto.getRandomValues, que sí está disponible ahí.
export function uuid() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0"));
  return `${h.slice(0, 4).join("")}-${h.slice(4, 6).join("")}-${h.slice(6, 8).join("")}-${h.slice(8, 10).join("")}-${h.slice(10).join("")}`;
}
