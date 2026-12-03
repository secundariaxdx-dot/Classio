-- =====================================================================
-- Classio · esquema de base de datos para Supabase
-- Ejecuta este archivo COMPLETO en Supabase > SQL Editor > New query > Run.
-- Es seguro ejecutarlo más de una vez.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tablas
-- Todas las filas llevan:
--   id          uuid generado en el dispositivo (permite crear offline)
--   user_id     propietario (auth.users) -> Row Level Security
--   updated_at  lo fija el servidor en cada escritura (cursor de sincronización)
--   deleted_at  borrado lógico, para que los borrados se sincronicen
-- ---------------------------------------------------------------------

create table if not exists public.students (
  id            uuid primary key,
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name          text not null,
  subjects      text[] not null default '{}',
  price         numeric(10,2) not null default 0 check (price >= 0),
  duration_min  integer not null default 60 check (duration_min > 0),
  color         text not null default '#5b7cfa',
  notes         text not null default '',
  archived      boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

-- Clases recurrentes (p. ej. "todos los martes a las 17:00").
-- Las sesiones futuras se calculan a partir de la serie; solo se guarda
-- una fila en "lessons" cuando una sesión concreta se modifica, se marca
-- como realizada, se cancela, etc. Así nunca se duplican clases.
create table if not exists public.series (
  id            uuid primary key,
  user_id       uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id    uuid not null references public.students(id) on delete cascade,
  weekday       smallint not null check (weekday between 1 and 7), -- 1 = lunes ... 7 = domingo
  start_time    text not null check (start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  duration_min  integer not null check (duration_min > 0),
  subject       text not null default '',
  price         numeric(10,2) not null default 0 check (price >= 0),
  start_date    date not null,
  end_date      date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  deleted_at    timestamptz
);

create table if not exists public.lessons (
  id                   uuid primary key,
  user_id              uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id           uuid not null references public.students(id) on delete cascade,
  series_id            uuid references public.series(id) on delete set null,
  series_date          date,          -- fecha de la sesión dentro de la serie
  date                 date not null,
  start_time           text not null check (start_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  duration_min         integer not null check (duration_min > 0),
  subject              text not null default '',
  price                numeric(10,2) not null default 0 check (price >= 0),
  status               text not null default 'scheduled'
                       check (status in ('scheduled','done','cancelled','rescheduled')),
  original_date        date,          -- fecha original si se reprogramó
  original_start_time  text,
  notes                text not null default '',
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  deleted_at           timestamptz
);

create table if not exists public.payments (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  amount      numeric(10,2) not null check (amount > 0),
  paid_on     date not null,
  method      text not null default 'bizum' check (method in ('bizum','cash','transfer','other')),
  notes       text not null default '',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- Qué parte de cada pago cubre cada clase (un pago puede cubrir varias clases).
create table if not exists public.payment_allocations (
  id          uuid primary key,
  user_id     uuid not null default auth.uid() references auth.users(id) on delete cascade,
  payment_id  uuid not null references public.payments(id) on delete cascade,
  lesson_id   uuid not null references public.lessons(id) on delete cascade,
  amount      numeric(10,2) not null check (amount > 0),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  deleted_at  timestamptz
);

-- Índices para la sincronización incremental
create index if not exists students_sync_idx    on public.students (user_id, updated_at);
create index if not exists series_sync_idx      on public.series (user_id, updated_at);
create index if not exists lessons_sync_idx     on public.lessons (user_id, updated_at);
create index if not exists payments_sync_idx    on public.payments (user_id, updated_at);
create index if not exists allocations_sync_idx on public.payment_allocations (user_id, updated_at);

-- ---------------------------------------------------------------------
-- updated_at lo pone siempre el servidor (evita problemas de relojes)
-- y user_id no se puede cambiar.
-- ---------------------------------------------------------------------
create or replace function public.classio_touch() returns trigger
language plpgsql as $$
begin
  new.updated_at := clock_timestamp();
  if tg_op = 'UPDATE' then
    new.user_id := old.user_id;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['students','series','lessons','payments','payment_allocations'] loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format('create trigger %I_touch before insert or update on public.%I
                    for each row execute function public.classio_touch()', t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Row Level Security: cada usuario solo ve y modifica SUS datos.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['students','series','lessons','payments','payment_allocations'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "owner_all" on public.%I', t);
    execute format('create policy "owner_all" on public.%I for all to authenticated
                    using (user_id = auth.uid()) with check (user_id = auth.uid())', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- Realtime: avisa a los demás dispositivos de cada cambio.
-- ---------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['students','series','lessons','payments','payment_allocations'] loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
