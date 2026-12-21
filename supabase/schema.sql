-- Esquema completo de Note Nodes para Supabase (PostgreSQL).
--
-- Cómo usarlo: en un proyecto nuevo de Supabase, SQL Editor -> New query ->
-- pegar este archivo -> Run. Se puede volver a correr: solo crea lo que falte
-- y no borra ni modifica datos.
--
-- Cómo se relacionan las tablas:
--
--   auth.users
--     ├── nodos_padre      categorías: los nodos principales del árbol
--     ├── categorias       proyectos o áreas dentro de una categoría
--     ├── pendientes       las tareas; pueden ir dentro de un proyecto
--     │     └── subpendientes
--     ├── notes            notas flotantes y la nota rápida
--     └── borradores       formularios de "nuevo pendiente" sin terminar
--
-- Ojo con los nombres: "categorias" guarda los PROYECTOS y "nodos_padre" las
-- categorías. Se conserva así por compatibilidad con los datos existentes.

-- ---------- Tablas ----------

-- Categorías. "clave" es el texto que guardan pendientes.category y
-- categorias.category; no cambia al renombrar la categoría.
create table if not exists public.nodos_padre (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  clave text not null,
  nombre text not null,
  color text not null default '#6C7A89',
  emoji text not null default '📌',
  -- null = no agrupa en proyectos. Si agrupa:
  -- {"label": "Proyecto", "required": false, "sourceCategory": "<clave>"}
  campo_proyecto jsonb,
  orden integer not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, clave)
);

-- Proyectos o áreas.
create table if not exists public.categorias (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null,
  name text not null,
  seed boolean not null default false,
  created_at timestamptz not null default now()
);

-- Tareas. "tipificado" es su temporalidad (esta_semana, este_mes, urgentes...)
-- y anchor_month / anchor_week, el mes o la semana a la que quedó anclada: con
-- eso se calcula si está atrasada.
create table if not exists public.pendientes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  category text not null,
  project_id uuid references public.categorias(id) on delete set null,
  tipificado text not null,
  anchor_month text,
  anchor_week text,
  deadline date,
  sort_order integer not null default 0,
  done boolean not null default false,
  done_at timestamptz,
  seed boolean not null default false,
  notes text,
  created_at timestamptz not null default now()
);

-- Pasos de una tarea. Heredan de ella categoría, proyecto y fechas, y se
-- borran con ella.
create table if not exists public.subpendientes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pendiente_id uuid not null references public.pendientes(id) on delete cascade,
  name text not null,
  notes text,
  done boolean not null default false,
  done_at timestamptz,
  created_at timestamptz not null default now()
);

-- Notas flotantes. is_draft = true marca el texto de la nota rápida, que no se
-- dibuja en el lienzo. width/height en null = tamaño automático.
create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  text text not null,
  x integer not null default 0,
  y integer not null default 0,
  width integer,
  height integer,
  color text,
  collapsed boolean not null default false,
  is_draft boolean not null default false,
  seed boolean not null default false,
  created_at timestamptz not null default now()
);

-- Formularios a medio llenar. "data" guarda los campos tal como estaban y
-- "node_key" a qué nodo del árbol pertenecen ("categoria:proyecto").
create table if not exists public.borradores (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  node_key text not null,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

-- ---------- Índices ----------

create index if not exists nodos_padre_user_id_idx on public.nodos_padre(user_id);
create index if not exists categorias_user_id_idx on public.categorias(user_id);
create index if not exists pendientes_user_id_idx on public.pendientes(user_id);
create index if not exists subpendientes_user_id_idx on public.subpendientes(user_id);
create index if not exists subpendientes_pendiente_id_idx on public.subpendientes(pendiente_id);
create index if not exists notes_user_id_idx on public.notes(user_id);
create index if not exists borradores_user_id_idx on public.borradores(user_id);

-- ---------- Seguridad: Row Level Security ----------
-- Cada persona solo puede leer, crear, modificar y borrar sus propias filas.
-- La regla la aplica PostgreSQL en cada consulta, no el código del navegador.

do $$
declare
  t text;
  regla_insert text;
begin
  foreach t in array array['nodos_padre', 'categorias', 'pendientes', 'subpendientes', 'notes', 'borradores'] loop
    execute format('alter table public.%I enable row level security', t);

    regla_insert := 'auth.uid() = user_id';
    -- Un subpendiente, además, solo puede colgar de un pendiente propio.
    if t = 'subpendientes' then
      regla_insert := regla_insert || ' and exists (select 1 from public.pendientes p where p.id = pendiente_id and p.user_id = auth.uid())';
    end if;

    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_select_own') then
      execute format('create policy %I on public.%I for select using (auth.uid() = user_id)', t || '_select_own', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_insert_own') then
      execute format('create policy %I on public.%I for insert with check (%s)', t || '_insert_own', t, regla_insert);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_update_own') then
      execute format('create policy %I on public.%I for update using (auth.uid() = user_id) with check (auth.uid() = user_id)', t || '_update_own', t);
    end if;
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_delete_own') then
      execute format('create policy %I on public.%I for delete using (auth.uid() = user_id)', t || '_delete_own', t);
    end if;
  end loop;
end $$;

-- ---------- Función: eliminar una categoría ----------
-- Borra la categoría y todo lo que cuelga de ella en UNA transacción: o se
-- borra todo, o nada. "security invoker" = corre con los permisos de quien la
-- llama, así que Row Level Security sigue aplicando.
create or replace function public.eliminar_nodo_padre(p_clave text)
returns void
language plpgsql
security invoker
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Hace falta iniciar sesión.';
  end if;
  if p_clave = 'sin_categorizar' then
    raise exception 'La categoría "Sin categorizar" no se puede eliminar: es donde caen los pendientes sin clasificar.';
  end if;

  -- Sus pendientes (los subpendientes se van con ellos: on delete cascade).
  delete from public.pendientes where user_id = auth.uid() and category = p_clave;
  -- Sus proyectos/áreas. Si otra categoría los usaba prestados, esos pendientes no se borran: quedan
  -- directos en su categoría (project_id -> null por "on delete set null").
  delete from public.categorias where user_id = auth.uid() and category = p_clave;
  -- Borradores de "nuevo pendiente" guardados en ella ("clave:proyecto").
  delete from public.borradores where user_id = auth.uid() and split_part(node_key, ':', 1) = p_clave;
  -- Quien tomaba prestados sus proyectos pasa a usar los suyos propios.
  update public.nodos_padre
    set campo_proyecto = jsonb_set(campo_proyecto, '{sourceCategory}', to_jsonb(clave))
    where user_id = auth.uid() and campo_proyecto->>'sourceCategory' = p_clave;
  -- Y la categoría misma.
  delete from public.nodos_padre where user_id = auth.uid() and clave = p_clave;
end $$;

revoke execute on function public.eliminar_nodo_padre(text) from public, anon;
grant execute on function public.eliminar_nodo_padre(text) to authenticated;
