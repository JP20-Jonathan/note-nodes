# Note Nodes

Gestor de tareas personal que muestra los pendientes como un árbol de nodos navegable, con física de D3. Cada área de tu vida es un nodo; de ella cuelgan sus proyectos, y de ellos sus pendientes.

![Vista de árbol](docs/img/arbol.png)

## Demo en vivo

**[Probar la demo](https://note-nodes.netlify.app/demo)**: no pide cuenta. Usa datos de ejemplo que viven solo en la pestaña y nunca llegan a la base de datos; al recargar vuelve a empezar.

- [Con datos de ejemplo](https://note-nodes.netlify.app/demo)
- [Desde cero](https://note-nodes.netlify.app/demo/nuevo), para ver el primer uso: elegir qué organizar.

Funciona también en el celular.

## Por qué lo construí

Ya usaba dos planners, uno para la universidad y otro para proyectos personales. No necesitaba otro: necesitaba un solo lugar donde anotar y clasificar todo, verlo junto y decidir qué es urgente. No es un ejercicio de tutorial: lo uso todos los días con mis pendientes reales.

## Qué hace

- **Árbol navegable:** categorías, proyectos, pendientes y subpendientes como nodos que se arrastran, se acercan y se filtran.
- **Categorías propias:** la primera vez pregunta qué quieres organizar. Después se crean, editan o eliminan con clic derecho (o dedo sostenido en el celular).
- **Tablero:** los mismos pendientes en columnas, por temporalidad o por categoría, con arrastrar y soltar.
- **Temporalidad en vez de calendario:** "esta semana", "en curso", "este mes", "urgentes"... con topes por categoría o proyecto para no sobrecargarse, y aviso de lo atrasado.
- **Notas rápidas y notas flotantes:** si el texto menciona una categoría, un proyecto o un pendiente, la nota rápida se guarda ahí.
- **Respaldos:** descarga y restauración en JSON, con validación previa y copia automática diaria en el navegador.

![Tablero por temporalidad](docs/img/tablero.png)

## Tecnología

| Parte | Con qué |
| --- | --- |
| Interfaz | React 18, Vite, CSS propio |
| Grafo | D3 (force, drag, zoom) sobre SVG |
| Datos y sesión | Supabase: PostgreSQL, Auth y Row Level Security |
| Publicación | Netlify, con cabeceras de seguridad en `netlify.toml` |

## Arquitectura

Aplicación de una sola página (SPA) sin servidor propio: el navegador habla directo con Supabase, que pone la base, la sesión y los permisos.

```mermaid
flowchart TD
  UI["Componentes React<br/>Árbol, Tablero, ventanas"] <--> App["App.jsx<br/>estado y acciones"]
  App --> Reglas["data/<br/>reglas de negocio"]
  App --> VM["useArbolViewModel<br/>datos a nodos y enlaces"]
  VM --> Grafo["ForceGraph<br/>D3 calcula, React dibuja"]
  App --> Fuente{"dataSource"}
  Fuente -->|con sesión| DB["db.js"] --> SB[("Supabase<br/>PostgreSQL + RLS")]
  Fuente -->|/demo| Demo["dbDemo.js<br/>datos en memoria"]
```

- **Los componentes no conocen la base.** Todo pasa por `dataSource`, que elige entre dos módulos con las mismas funciones: el real y el de la demo.
- **Las reglas de negocio son funciones puras,** separadas de la interfaz.
- **D3 calcula y React dibuja.** D3 lleva la física, el zoom y el arrastre; React pinta el SVG con esas posiciones.

## Decisiones técnicas

- **El control de acceso vive en la base, no en el código.** Todas las tablas tienen Row Level Security y comparan `auth.uid()` con el dueño de la fila. La clave que usa el navegador es pública por diseño: sin sesión no abre ninguna fila.
- **La demo no puede tocar datos reales.** En `/demo` el cliente de Supabase ni siquiera se crea, y las preferencias van a memoria en vez de `localStorage`.
- **Restaurar no puede dejar la base a medias.** Primero inserta lo nuevo y solo al final retira lo anterior; si algo falla, se deshace.
- **Eliminar una categoría es una sola transacción** en PostgreSQL: se borra todo lo que cuelga de ella, o nada.
- **Nada de terceros en el navegador:** sin CDN, fuentes externas ni analítica. Una Content-Security-Policy estricta lo hace cumplir.

## Correrlo en local

Para verlo sin configurar nada:

```bash
git clone https://github.com/JP20-Jonathan/note-nodes.git
cd note-nodes
npm install
npm run demo
```

Para usarlo con tu propia base:

1. Crea un proyecto en [supabase.com](https://supabase.com) y ejecuta `supabase/schema.sql` en el SQL Editor.
2. Copia `.env.example` como `.env` y pon la URL y la clave pública de tu proyecto.
3. Agrega `VITE_ALLOW_SIGNUP=true` al `.env` para poder crear tu cuenta.
4. Ejecuta `npm run dev`, regístrate y elige tus categorías.

Cuando tengas tu cuenta, cierra el registro en Supabase (Authentication → Sign In / Providers) si nadie más la va a usar.

Pruebas: `npm test`.

## Estructura

```
src/
├── components/   Árbol, Tablero, ventanas, acceso y primer uso
├── data/         Reglas de negocio, categorías, fechas y respaldos
├── hooks/        Lógica del árbol y del arrastre
└── lib/          Supabase, datos de la demo y almacenamiento local
supabase/         Esquema de la base: tablas, permisos y funciones
tests/            Pruebas de las reglas de categorías
```

## Publicarlo

Conecta el repo en Netlify y define `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` como variables de entorno. `netlify.toml` ya trae el comando de compilación, la redirección de rutas y las cabeceras de seguridad.
