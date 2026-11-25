-- =========================================================
-- Chama Church: estrutura do banco no Supabase
-- Conteúdo do site + quem pode editar + fotos.
-- Regra geral: qualquer pessoa LÊ, só administradores ESCREVEM.
-- =========================================================

-- ---------- administradores ----------
create table if not exists public.admins (
  email      text primary key check (email = lower(email)),
  created_at timestamptz not null default now()
);

-- true quando quem está logado é administrador
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.admins a
    where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
  );
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- ---------- conteúdo ----------
-- configurações gerais (uma linha só, id = 1)
create table if not exists public.settings (
  id         smallint primary key default 1 check (id = 1),
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- carrossel do topo
create table if not exists public.slides (
  id         uuid primary key default gen_random_uuid(),
  position   int not null default 0,
  title      text not null default '',
  subtitle   text not null default '',
  image_url  text,
  btn1_label text,
  btn1_url   text,
  btn2_label text,
  btn2_url   text,
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);

-- "Mais formas de se conectar" (agenda)
create table if not exists public.events (
  id         uuid primary key default gen_random_uuid(),
  position   int not null default 0,
  title      text not null default '',
  subtitle   text not null default '',
  image_url  text,
  link_url   text,
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);

-- GRs e ministérios
create table if not exists public.ministries (
  id         uuid primary key default gen_random_uuid(),
  position   int not null default 0,
  label      text not null default '',
  title      text not null default '',
  image_url  text,
  link_url   text,
  size       text not null default 'third' check (size in ('half', 'third')),
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);

-- unidades
create table if not exists public.units (
  id         uuid primary key default gen_random_uuid(),
  position   int not null default 0,
  label      text not null default '',
  name       text not null default '',
  times      text[] not null default '{}',
  note       text not null default '',
  address1   text not null default '',
  address2   text not null default '',
  maps_url   text,
  active     boolean not null default true,
  updated_at timestamptz not null default now()
);

-- updated_at automático
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array['settings', 'slides', 'events', 'ministries', 'units'] loop
    execute format('drop trigger if exists touch_updated_at on public.%I', t);
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------- permissões ----------
grant select on public.settings, public.slides, public.events, public.ministries, public.units to anon, authenticated;
grant insert, update, delete on public.settings, public.slides, public.events, public.ministries, public.units to authenticated;
grant select, insert, delete on public.admins to authenticated;

alter table public.admins     enable row level security;
alter table public.settings   enable row level security;
alter table public.slides     enable row level security;
alter table public.events     enable row level security;
alter table public.ministries enable row level security;
alter table public.units      enable row level security;

-- configurações: leitura pública, escrita só admin
drop policy if exists "leitura publica" on public.settings;
create policy "leitura publica" on public.settings for select to anon, authenticated using (true);
drop policy if exists "admin insere" on public.settings;
create policy "admin insere" on public.settings for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "admin altera" on public.settings;
create policy "admin altera" on public.settings for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

-- listas: o público vê só o que está ativo; admin vê tudo e edita
do $$
declare t text;
begin
  foreach t in array array['slides', 'events', 'ministries', 'units'] loop
    execute format('drop policy if exists "leitura publica" on public.%I', t);
    execute format('create policy "leitura publica" on public.%I for select to anon using (active)', t);
    execute format('drop policy if exists "leitura logada" on public.%I', t);
    execute format('create policy "leitura logada" on public.%I for select to authenticated using (active or (select public.is_admin()))', t);
    execute format('drop policy if exists "admin insere" on public.%I', t);
    execute format('create policy "admin insere" on public.%I for insert to authenticated with check ((select public.is_admin()))', t);
    execute format('drop policy if exists "admin altera" on public.%I', t);
    execute format('create policy "admin altera" on public.%I for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
    execute format('drop policy if exists "admin apaga" on public.%I', t);
    execute format('create policy "admin apaga" on public.%I for delete to authenticated using ((select public.is_admin()))', t);
  end loop;
end $$;

-- administradores: só admin vê e gerencia a lista
drop policy if exists "admin ve" on public.admins;
create policy "admin ve" on public.admins for select to authenticated using ((select public.is_admin()));
drop policy if exists "admin adiciona" on public.admins;
create policy "admin adiciona" on public.admins for insert to authenticated with check ((select public.is_admin()));
drop policy if exists "admin remove" on public.admins;
create policy "admin remove" on public.admins for delete to authenticated using ((select public.is_admin()) and email <> lower(coalesce(auth.jwt() ->> 'email', '')));

-- ---------- primeiro acesso ----------
-- quem está na lista de admins tem o e-mail confirmado automaticamente
-- ao criar a senha (sem precisar clicar no link de confirmação)
create or replace function public.auto_confirm_admin()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.admins a where a.email = lower(new.email)) then
    new.email_confirmed_at := coalesce(new.email_confirmed_at, now());
  end if;
  return new;
end;
$$;
revoke execute on function public.auto_confirm_admin() from public, anon, authenticated;

drop trigger if exists auto_confirm_admin on auth.users;
create trigger auto_confirm_admin
  before insert on auth.users
  for each row execute function public.auto_confirm_admin();

-- ---------- fotos ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('site', 'site', true, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "admin envia fotos" on storage.objects;
create policy "admin envia fotos" on storage.objects for insert to authenticated
  with check (bucket_id = 'site' and (select public.is_admin()));
drop policy if exists "admin altera fotos" on storage.objects;
create policy "admin altera fotos" on storage.objects for update to authenticated
  using (bucket_id = 'site' and (select public.is_admin()));
drop policy if exists "admin apaga fotos" on storage.objects;
create policy "admin apaga fotos" on storage.objects for delete to authenticated
  using (bucket_id = 'site' and (select public.is_admin()));
