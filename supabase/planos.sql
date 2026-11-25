-- =========================================================
-- Chama Church: planos de leitura (como no app da Bíblia / YouVersion)
-- Um plano (ex.: "7 dias de jejum") tem dias. Cada dia tem um estudo escrito
-- pelo pastor e as leituras da Bíblia. O membro escolhe começar o plano e vai
-- concluindo dia por dia. Quem não entrou na Área do Membro pode ler, mas não
-- salva o progresso.
-- Rode depois do membros.sql. Pode rodar mais de uma vez.
-- =========================================================

create table if not exists public.reading_plans (
  id          uuid primary key default gen_random_uuid(),
  title       text not null check (char_length(title) between 1 and 120),
  description text not null default '' check (char_length(description) <= 4000),
  image_url   text,
  active      boolean not null default true,       -- publicado (aparece para os membros)
  position    int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.reading_plan_days (
  id         uuid primary key default gen_random_uuid(),
  plan_id    uuid not null references public.reading_plans (id) on delete cascade,
  day        int not null check (day between 1 and 400),
  title      text not null default '' check (char_length(title) <= 160),
  study      text not null default '' check (char_length(study) <= 30000),   -- estudo do dia
  readings   text[] not null default '{}' check (cardinality(readings) <= 20), -- ex.: {"Isaías 58", "Mateus 6:16-18"}
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- conferido só no fim da gravação: permite reordenar os dias de uma vez
  constraint reading_plan_days_plan_id_day_key unique (plan_id, day) deferrable initially deferred
);

-- planos que cada membro começou
create table if not exists public.member_plans (
  member_id   uuid not null references public.members (id) on delete cascade,
  plan_id     uuid not null references public.reading_plans (id) on delete cascade,
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  primary key (member_id, plan_id)
);
create index if not exists member_plans_plan_idx on public.member_plans (plan_id);

-- o que o membro já fez em cada dia (partes: 0 = estudo, 1, 2… = leituras)
create table if not exists public.member_plan_days (
  member_id    uuid not null references public.members (id) on delete cascade,
  day_id       uuid not null references public.reading_plan_days (id) on delete cascade,
  parts        int[] not null default '{}',
  completed_at timestamptz,
  updated_at   timestamptz not null default now(),
  primary key (member_id, day_id)
);
create index if not exists member_plan_days_day_idx on public.member_plan_days (day_id);

do $$
declare t text;
begin
  foreach t in array array['reading_plans', 'reading_plan_days'] loop
    execute format('drop trigger if exists touch_updated_at on public.%I', t);
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------- quem pode ler e alterar ----------
revoke all on public.reading_plans, public.reading_plan_days, public.member_plans, public.member_plan_days from anon, authenticated;
grant select on public.reading_plans, public.reading_plan_days to anon, authenticated;
grant insert, update, delete on public.reading_plans, public.reading_plan_days to authenticated;
grant select on public.member_plans, public.member_plan_days to authenticated;

alter table public.reading_plans     enable row level security;
alter table public.reading_plan_days enable row level security;
alter table public.member_plans      enable row level security;
alter table public.member_plan_days  enable row level security;

drop policy if exists "leitura publica" on public.reading_plans;
drop policy if exists "leitura logada" on public.reading_plans;
drop policy if exists "admin insere" on public.reading_plans;
drop policy if exists "admin altera" on public.reading_plans;
drop policy if exists "admin apaga" on public.reading_plans;
create policy "leitura publica" on public.reading_plans for select to anon using (active);
create policy "leitura logada" on public.reading_plans for select to authenticated using (active or (select public.is_admin()));
create policy "admin insere" on public.reading_plans for insert to authenticated with check ((select public.is_admin()));
create policy "admin altera" on public.reading_plans for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin apaga" on public.reading_plans for delete to authenticated using ((select public.is_admin()));

drop policy if exists "leitura publica" on public.reading_plan_days;
drop policy if exists "leitura logada" on public.reading_plan_days;
drop policy if exists "admin insere" on public.reading_plan_days;
drop policy if exists "admin altera" on public.reading_plan_days;
drop policy if exists "admin apaga" on public.reading_plan_days;
create policy "leitura publica" on public.reading_plan_days for select to anon
  using (exists (select 1 from public.reading_plans p where p.id = plan_id and p.active));
create policy "leitura logada" on public.reading_plan_days for select to authenticated
  using (exists (select 1 from public.reading_plans p where p.id = plan_id and p.active) or (select public.is_admin()));
create policy "admin insere" on public.reading_plan_days for insert to authenticated with check ((select public.is_admin()));
create policy "admin altera" on public.reading_plan_days for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin apaga" on public.reading_plan_days for delete to authenticated using ((select public.is_admin()));

drop policy if exists "admin ve" on public.member_plans;
drop policy if exists "admin ve" on public.member_plan_days;
create policy "admin ve" on public.member_plans for select to authenticated using ((select public.is_admin()));
create policy "admin ve" on public.member_plan_days for select to authenticated using ((select public.is_admin()));

-- ---------- funções usadas pelo site ----------
-- membro (ou null) a partir do token, sem erro quando não há token
create or replace function public.plan_member(p_token text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case when coalesce(p_token, '') = '' then null else public.member_from_token(p_token) end;
$$;

-- partes de um dia: 0 = estudo (se houver), 1..n = leituras
create or replace function public.plan_day_parts(p_study text, p_readings text[])
returns int[]
language sql
immutable
set search_path = ''
as $$
  select (case when coalesce(btrim(p_study), '') <> '' then array[0] else '{}'::int[] end)
      || coalesce((select array_agg(g order by g) from generate_series(1, coalesce(cardinality(p_readings), 0)) g), '{}'::int[]);
$$;

-- lista dos planos publicados (com o progresso de quem entrou)
create or replace function public.plans_list(p_token text default null)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.plan_member(p_token);
begin
  return json_build_object(
    'ok', true,
    'member', v_id is not null,
    'plans', coalesce((
      select json_agg(json_build_object(
        'id', p.id, 'title', p.title, 'description', p.description, 'image_url', p.image_url,
        'days', (select count(*) from public.reading_plan_days d where d.plan_id = p.id),
        'started_at', mp.started_at,
        'finished_at', mp.finished_at,
        'done', (select count(*) from public.member_plan_days md join public.reading_plan_days d on d.id = md.day_id
                 where md.member_id = v_id and d.plan_id = p.id and md.completed_at is not null),
        'next_day', (select min(d.day) from public.reading_plan_days d
                     where d.plan_id = p.id and not exists (select 1 from public.member_plan_days md
                       where md.day_id = d.id and md.member_id = v_id and md.completed_at is not null))
      ) order by (mp.started_at is null), p.position, p.created_at)
      from public.reading_plans p
      left join public.member_plans mp on mp.plan_id = p.id and mp.member_id = v_id
      where p.active), '[]'::json)
  );
end;
$$;

-- um plano com todos os dias (estudo + leituras) e o que o membro já fez
create or replace function public.plan_get(p_plan uuid, p_token text default null)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.plan_member(p_token);
  v_plan public.reading_plans;
  v_mp public.member_plans;
begin
  select * into v_plan from public.reading_plans where id = p_plan and active;
  if v_plan.id is null then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  if v_id is not null then
    select * into v_mp from public.member_plans where member_id = v_id and plan_id = p_plan;
  end if;
  return json_build_object(
    'ok', true,
    'member', v_id is not null,
    'plan', json_build_object('id', v_plan.id, 'title', v_plan.title, 'description', v_plan.description, 'image_url', v_plan.image_url),
    'started_at', v_mp.started_at,
    'finished_at', v_mp.finished_at,
    'days', coalesce((
      select json_agg(json_build_object(
        'id', d.id, 'day', d.day, 'title', d.title, 'study', d.study, 'readings', d.readings,
        'parts', coalesce(md.parts, '{}'::int[]), 'completed_at', md.completed_at
      ) order by d.day)
      from public.reading_plan_days d
      left join public.member_plan_days md on md.day_id = d.id and md.member_id = v_id
      where d.plan_id = p_plan), '[]'::json)
  );
end;
$$;

-- começar (p_join = true) ou sair (false) de um plano. Sair apaga o progresso daquele plano.
create or replace function public.member_plan_join(p_token text, p_plan uuid, p_join boolean)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.member_from_token(p_token);
begin
  if v_id is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  if not exists (select 1 from public.reading_plans where id = p_plan and active) then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  if p_join then
    insert into public.member_plans (member_id, plan_id) values (v_id, p_plan)
    on conflict (member_id, plan_id) do nothing;
  else
    delete from public.member_plan_days md using public.reading_plan_days d
     where md.day_id = d.id and d.plan_id = p_plan and md.member_id = v_id;
    delete from public.member_plans where member_id = v_id and plan_id = p_plan;
  end if;
  return json_build_object('ok', true);
end;
$$;

-- marca (ou desmarca) uma parte do dia; p_part = null marca o dia inteiro
create or replace function public.member_plan_mark(p_token text, p_day uuid, p_part int, p_done boolean)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.member_from_token(p_token);
  v_day public.reading_plan_days;
  v_all int[];
  v_parts int[];
  v_completed timestamptz;
  v_total int;
  v_done int;
  v_finished timestamptz;
begin
  if v_id is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select d.* into v_day from public.reading_plan_days d
    join public.reading_plans p on p.id = d.plan_id and p.active
   where d.id = p_day;
  if v_day.id is null then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  v_all := public.plan_day_parts(v_day.study, v_day.readings);
  if p_part is not null and not (p_part = any (v_all)) then
    return json_build_object('ok', false, 'error', 'parte');
  end if;

  -- marcar algo já conta como ter começado o plano
  insert into public.member_plans (member_id, plan_id) values (v_id, v_day.plan_id)
  on conflict (member_id, plan_id) do nothing;

  select coalesce(md.parts, '{}'::int[]), md.completed_at into v_parts, v_completed
    from public.member_plan_days md where md.member_id = v_id and md.day_id = p_day;
  v_parts := coalesce(v_parts, '{}'::int[]);
  if p_part is null then
    v_parts := case when p_done then v_all else '{}'::int[] end;
  elsif p_done then
    v_parts := (select coalesce(array_agg(distinct x order by x), '{}'::int[]) from unnest(v_parts || p_part) x);
  else
    v_parts := array_remove(v_parts, p_part);
  end if;
  if (p_part is null and p_done) or (cardinality(v_all) > 0 and v_all <@ v_parts) then
    v_completed := coalesce(v_completed, now());
  else
    v_completed := null;
  end if;

  insert into public.member_plan_days (member_id, day_id, parts, completed_at, updated_at)
  values (v_id, p_day, v_parts, v_completed, now())
  on conflict (member_id, day_id) do update
    set parts = excluded.parts, completed_at = excluded.completed_at, updated_at = now();

  select count(*) into v_total from public.reading_plan_days where plan_id = v_day.plan_id;
  select count(*) into v_done from public.member_plan_days md join public.reading_plan_days d on d.id = md.day_id
   where md.member_id = v_id and d.plan_id = v_day.plan_id and md.completed_at is not null;
  update public.member_plans
     set finished_at = case when v_done >= v_total and v_total > 0 then coalesce(finished_at, now()) else null end
   where member_id = v_id and plan_id = v_day.plan_id
  returning finished_at into v_finished;

  return json_build_object('ok', true, 'parts', v_parts, 'completed_at', v_completed,
                           'done', v_done, 'days', v_total, 'finished_at', v_finished);
end;
$$;

-- admin: grava o plano inteiro (dados + dias) de uma vez. Dias que sumiram da lista são apagados;
-- os que ficaram mantêm o progresso dos membros, mesmo mudando de posição.
create or replace function public.admin_plan_save(p jsonb)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_keep uuid[];
  d jsonb;
  n int := 0;
begin
  if not public.is_admin() then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if coalesce(btrim(p ->> 'title'), '') = '' then
    return json_build_object('ok', false, 'error', 'titulo');
  end if;
  if v_id is null then
    insert into public.reading_plans (title, description, image_url, active)
    values (btrim(p ->> 'title'), coalesce(p ->> 'description', ''), nullif(p ->> 'image_url', ''), coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
  else
    update public.reading_plans
       set title = btrim(p ->> 'title'), description = coalesce(p ->> 'description', ''),
           image_url = nullif(p ->> 'image_url', ''), active = coalesce((p ->> 'active')::boolean, true)
     where id = v_id;
    if not found then
      return json_build_object('ok', false, 'error', 'nao_encontrado');
    end if;
  end if;

  select coalesce(array_agg((x ->> 'id')::uuid), '{}') into v_keep
    from jsonb_array_elements(coalesce(p -> 'days', '[]'::jsonb)) x
   where coalesce(x ->> 'id', '') <> '';
  delete from public.reading_plan_days where plan_id = v_id and not (id = any (v_keep));

  for d in select * from jsonb_array_elements(coalesce(p -> 'days', '[]'::jsonb)) loop
    n := n + 1;
    if coalesce(d ->> 'id', '') <> '' then
      update public.reading_plan_days
         set day = n, title = coalesce(d ->> 'title', ''), study = coalesce(d ->> 'study', ''),
             readings = coalesce(array(select jsonb_array_elements_text(d -> 'readings')), '{}')
       where id = (d ->> 'id')::uuid and plan_id = v_id;
    else
      insert into public.reading_plan_days (plan_id, day, title, study, readings)
      values (v_id, n, coalesce(d ->> 'title', ''), coalesce(d ->> 'study', ''),
              coalesce(array(select jsonb_array_elements_text(d -> 'readings')), '{}'));
    end if;
  end loop;
  return json_build_object('ok', true, 'id', v_id, 'days', n);
end;
$$;

revoke execute on function public.admin_plan_save(jsonb) from public, anon;
grant execute on function public.admin_plan_save(jsonb) to authenticated;
revoke execute on function public.plan_member(text) from public, anon, authenticated;
revoke execute on function public.plan_day_parts(text, text[]) from public;
revoke execute on function public.plans_list(text) from public;
revoke execute on function public.plan_get(uuid, text) from public;
revoke execute on function public.member_plan_join(text, uuid, boolean) from public;
revoke execute on function public.member_plan_mark(text, uuid, int, boolean) from public;
grant execute on function public.plan_day_parts(text, text[]) to anon, authenticated;
grant execute on function public.plans_list(text) to anon, authenticated;
grant execute on function public.plan_get(uuid, text) to anon, authenticated;
grant execute on function public.member_plan_join(text, uuid, boolean) to anon, authenticated;
grant execute on function public.member_plan_mark(text, uuid, int, boolean) to anon, authenticated;

-- ---------- o plano antigo (lista de leituras por data) vira um plano com dias ----------
-- Só na primeira vez: cada "Nome do plano" vira um plano; cada data, um dia; o que os membros já
-- marcaram como lido vem junto. As tabelas antigas (reading_items / reading_progress) ficam como estão.
do $$
declare
  g record;
  v_plan uuid;
begin
  if exists (select 1 from public.reading_plans) or not exists (select 1 from public.reading_items) then
    return;
  end if;
  for g in select coalesce(nullif(btrim(note), ''), 'Plano de leitura') as name, min(date) as first_date
             from public.reading_items group by 1 order by 2 loop
    insert into public.reading_plans (title, description, active)
    values (g.name, '', true) returning id into v_plan;

    insert into public.reading_plan_days (plan_id, day, readings)
    select v_plan, row_number() over (order by r.date, r.created_at), array[r.reference]
      from public.reading_items r
     where coalesce(nullif(btrim(r.note), ''), 'Plano de leitura') = g.name;

    insert into public.member_plan_days (member_id, day_id, parts, completed_at)
    select rp.member_id, d.id, array[1], rp.done_at
      from public.reading_progress rp
      join (select r.id, row_number() over (order by r.date, r.created_at) as n
              from public.reading_items r
             where coalesce(nullif(btrim(r.note), ''), 'Plano de leitura') = g.name) ri on ri.id = rp.item_id
      join public.reading_plan_days d on d.plan_id = v_plan and d.day = ri.n
    on conflict do nothing;

    insert into public.member_plans (member_id, plan_id, started_at)
    select md.member_id, v_plan, min(md.completed_at)
      from public.member_plan_days md join public.reading_plan_days d on d.id = md.day_id
     where d.plan_id = v_plan
     group by md.member_id
    on conflict do nothing;
  end loop;
end $$;
