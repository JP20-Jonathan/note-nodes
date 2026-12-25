// Un solo punto por donde la app llega a sus datos: la base real (db.js) o
// los datos de ejemplo en memoria del modo demo (dbDemo.js). Ambos exponen
// exactamente las mismas funciones.
import * as real from "./db.js";
import * as demo from "./dbDemo.js";
import { DEMO_MODE } from "./supabaseClient.js";

export const db = DEMO_MODE ? demo : real;
