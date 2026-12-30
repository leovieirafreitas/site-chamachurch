-- =========================================================
-- Chama Church: mapa de GRs (/grs)
--
-- gr_types : os tipos de GR (Casais, Solteiros, Jovens…), cada um com a sua cor no mapa.
-- grs      : cada GR (uma casa): tipo, líder, dia e horário, endereço e o ponto no mapa.
-- gr_people: as pessoas de cada GR (membros e visitantes), que o líder coloca na Área do Membro.
--
-- Quem vê o quê:
--   visitante (página /grs)  -> só grs_map(): nome do líder, bairro, zona, dia, horário e o ponto.
--                               O ponto é APROXIMADO (arredondado, uns 100 m), a não ser que o GR
--                               esteja com "ponto exato" ligado (exact_point). Rua, número, CEP,
--                               complemento e as pessoas do GR nunca saem do banco para a página pública.
--   líder (Área do Membro)   -> member_gr_get / member_gr_save / member_gr_person_*: só o GR em que
--                               ele é o líder e as pessoas desse GR.
--   admin (painel /admin)    -> tudo, pelas funções admin_gr_* e pelas tabelas (para excluir).
--
-- Rode depois de schema.sql, membros.sql e membros-email.sql. Pode rodar mais de uma vez.
-- =========================================================

-- ---------- tabelas ----------
create table if not exists public.gr_types (
  id         uuid primary key default gen_random_uuid(),
  position   int not null default 0,
  name       text not null check (char_length(btrim(name)) between 1 and 40),
  color      text not null default '#ffffff' check (color ~ '^#[0-9a-f]{6}$'),
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.grs (
  id              uuid primary key default gen_random_uuid(),
  type_id         uuid not null references public.gr_types (id) on delete restrict,
  member_id       uuid references public.members (id) on delete set null,   -- o líder, na Área do Membro
  leader_name     text not null check (char_length(btrim(leader_name)) between 1 and 80),  -- nome que aparece no mapa
  name            text not null default '' check (char_length(name) <= 80),               -- nome do GR (opcional)
  weekday         smallint check (weekday between 0 and 6),                               -- 0 = domingo
  meet_time       text not null default '' check (meet_time = '' or meet_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  about           text not null default '' check (char_length(about) <= 400),
  cep             text not null default '' check (cep = '' or cep ~ '^[0-9]{8}$'),
  street          text not null default '' check (char_length(street) <= 120),
  number          text not null default '' check (char_length(number) <= 20),
  complement      text not null default '' check (char_length(complement) <= 80),
  neighborhood    text not null default '' check (char_length(neighborhood) <= 80),
  city            text not null default '' check (char_length(city) <= 80),
  zone            text not null default '' check (char_length(zone) <= 40),
  lat             double precision check (lat between -90 and 90),
  lng             double precision check (lng between -180 and 180),
  whatsapp        text not null default '' check (whatsapp = '' or whatsapp ~ '^[0-9]{10,13}$'),
  whatsapp_public boolean not null default false,   -- true: o visitante fala direto com o líder
  exact_point     boolean not null default false,   -- true: o mapa público mostra o ponto exato da casa
  active          boolean not null default true,    -- false: não aparece no mapa
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  constraint grs_ponto_inteiro check ((lat is null) = (lng is null))
);
create index if not exists grs_member_idx on public.grs (member_id);
create index if not exists grs_type_idx on public.grs (type_id);

-- pessoas do GR. Quem sai do GR não é apagado: fica com a data em removed_at e some das listas.
create table if not exists public.gr_people (
  id         uuid primary key default gen_random_uuid(),
  gr_id      uuid not null references public.grs (id) on delete cascade,
  name       text not null check (char_length(btrim(name)) between 1 and 80),
  phone      text not null default '' check (phone = '' or phone ~ '^[0-9]{10,13}$'),
  kind       text not null default 'visitante' check (kind in ('membro', 'visitante')),
  note       text not null default '' check (char_length(note) <= 200),
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists gr_people_gr_idx on public.gr_people (gr_id);

create or replace trigger touch_updated_at before update on public.gr_types
  for each row execute function public.touch_updated_at();
create or replace trigger touch_updated_at before update on public.grs
  for each row execute function public.touch_updated_at();
create or replace trigger touch_updated_at before update on public.gr_people
  for each row execute function public.touch_updated_at();

-- ---------- segurança: só administrador mexe nas tabelas; o resto passa pelas funções ----------
revoke all on public.gr_types, public.grs, public.gr_people from anon;
grant select, insert, update, delete on public.gr_types, public.grs, public.gr_people to authenticated;
alter table public.gr_types enable row level security;
alter table public.grs enable row level security;
alter table public.gr_people enable row level security;

do $$
declare t text;
begin
  foreach t in array array['gr_types', 'grs', 'gr_people'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'admin gerencia') then
      execute format('create policy "admin gerencia" on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
    end if;
  end loop;
end $$;

-- ---------- tipos iniciais (só entram se a lista estiver vazia) ----------
insert into public.gr_types (position, name, color)
select v.position, v.name, v.color
from (values (0, 'Casais', '#f43f5e'), (1, 'Solteiros', '#3b82f6'), (2, 'Jovens', '#f59e0b')) as v (position, name, color)
where not exists (select 1 from public.gr_types);

-- ---------- funções internas ----------
-- um GR inteiro em JSON (para o líder e para o admin; nunca para a página pública)
create or replace function public.gr_json(g public.grs)
returns json
language sql
stable
set search_path = ''
as $$
  select json_build_object(
    'id', g.id, 'type_id', g.type_id, 'leader_name', g.leader_name, 'name', g.name,
    'weekday', g.weekday, 'meet_time', g.meet_time, 'about', g.about,
    'cep', g.cep, 'street', g.street, 'number', g.number, 'complement', g.complement,
    'neighborhood', g.neighborhood, 'city', g.city, 'zone', g.zone,
    'lat', g.lat, 'lng', g.lng,
    'whatsapp', g.whatsapp, 'whatsapp_public', g.whatsapp_public,
    'exact_point', g.exact_point,
    'active', g.active, 'updated_at', g.updated_at
  );
$$;

-- as pessoas de um GR em JSON: membros primeiro, depois visitantes; quem saiu não entra
create or replace function public.gr_people_json(p_gr uuid)
returns json
language sql
stable
set search_path = ''
as $$
  select coalesce(json_agg(json_build_object(
    'id', x.id, 'gr_id', x.gr_id, 'name', x.name, 'phone', x.phone, 'kind', x.kind, 'note', x.note, 'created_at', x.created_at
  ) order by (x.kind = 'visitante'), lower(x.name), x.created_at), '[]'::json)
  from public.gr_people x
  where x.gr_id = p_gr and x.removed_at is null;
$$;

-- confere e arruma o que veio do formulário (o mesmo para líder e admin).
-- Devolve o registro pronto e, em p_error, o campo com problema (vazio = tudo certo).
create or replace function public.gr_clean(p json, inout g public.grs, out p_error text)
language plpgsql
set search_path = ''
as $$
declare
  v_lat text := nullif(btrim(coalesce(p ->> 'lat', '')), '');
  v_lng text := nullif(btrim(coalesce(p ->> 'lng', '')), '');
  v_day text := nullif(btrim(coalesce(p ->> 'weekday', '')), '');
begin
  p_error := '';
  g.leader_name  := left(btrim(regexp_replace(coalesce(p ->> 'leader_name', ''), '\s+', ' ', 'g')), 80);
  g.name         := left(btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')), 80);
  g.meet_time    := btrim(coalesce(p ->> 'meet_time', ''));
  g.about        := left(btrim(coalesce(p ->> 'about', '')), 400);
  g.cep          := regexp_replace(coalesce(p ->> 'cep', ''), '\D', '', 'g');
  g.street       := left(btrim(coalesce(p ->> 'street', '')), 120);
  g.number       := left(btrim(coalesce(p ->> 'number', '')), 20);
  g.complement   := left(btrim(coalesce(p ->> 'complement', '')), 80);
  g.neighborhood := left(btrim(coalesce(p ->> 'neighborhood', '')), 80);
  g.city         := left(btrim(coalesce(p ->> 'city', '')), 80);
  g.zone         := left(btrim(coalesce(p ->> 'zone', '')), 40);
  g.whatsapp     := regexp_replace(coalesce(p ->> 'whatsapp', ''), '\D', '', 'g');
  g.whatsapp_public := coalesce(p ->> 'whatsapp_public', '') = 'true';
  g.exact_point  := coalesce(p ->> 'exact_point', '') = 'true';

  if g.leader_name = '' then p_error := 'nome'; return; end if;
  if v_day is null then
    g.weekday := null;
  elsif v_day ~ '^[0-6]$' then
    g.weekday := v_day::smallint;
  else
    p_error := 'dia'; return;
  end if;
  if g.meet_time <> '' and g.meet_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then p_error := 'horario'; return; end if;
  if g.cep <> '' and g.cep !~ '^[0-9]{8}$' then p_error := 'cep'; return; end if;
  -- WhatsApp com DDD; sem o 55 na frente, o banco coloca
  if g.whatsapp ~ '^[0-9]{10,11}$' then g.whatsapp := '55' || g.whatsapp; end if;
  if g.whatsapp <> '' and g.whatsapp !~ '^[0-9]{12,13}$' then p_error := 'whatsapp'; return; end if;
  if g.whatsapp_public and g.whatsapp = '' then p_error := 'whatsapp'; return; end if;
  if v_lat is null and v_lng is null then
    g.lat := null; g.lng := null;
  elsif v_lat ~ '^-?[0-9]{1,2}(\.[0-9]+)?$' and v_lng ~ '^-?[0-9]{1,3}(\.[0-9]+)?$'
        and v_lat::double precision between -90 and 90 and v_lng::double precision between -180 and 180 then
    g.lat := round(v_lat::numeric, 6); g.lng := round(v_lng::numeric, 6);
  else
    p_error := 'ponto'; return;
  end if;
end;
$$;

-- ---------- página pública: o que o visitante vê no mapa ----------
create or replace function public.grs_map()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select json_build_object(
    'types', coalesce((
      select json_agg(json_build_object('id', t.id, 'name', t.name, 'color', t.color) order by t.position, t.created_at)
      from public.gr_types t where t.active), '[]'::json),
    'grs', coalesce((
      select json_agg(json_build_object(
        'id', g.id, 'type', g.type_id, 'leader', g.leader_name, 'name', g.name,
        'weekday', g.weekday, 'time', g.meet_time, 'about', g.about,
        'neighborhood', g.neighborhood, 'city', g.city, 'zone', g.zone,
        -- ponto aproximado (3 casas = uns 100 m): a casa do líder não fica marcada na internet.
        -- Com "ponto exato" ligado no GR, vai o ponto certo (5 casas = 1 m).
        'lat', round(g.lat::numeric, case when g.exact_point then 5 else 3 end),
        'lng', round(g.lng::numeric, case when g.exact_point then 5 else 3 end),
        'whatsapp', case when g.whatsapp_public and g.whatsapp <> '' then g.whatsapp else null end
      ) order by g.zone, g.neighborhood, g.leader_name)
      from public.grs g
      join public.gr_types t on t.id = g.type_id
      where g.active and t.active and g.lat is not null), '[]'::json),
    'whatsapp', coalesce((select s.data ->> 'whatsapp' from public.settings s where s.id = 1), '')
  );
$$;

-- ---------- líder (Área do Membro → Meu GR) ----------
create or replace function public.member_gr_get(p_token text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_member uuid := public.member_from_token(p_token);
begin
  if v_member is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  return json_build_object(
    'ok', true,
    'types', coalesce((
      select json_agg(json_build_object('id', t.id, 'name', t.name, 'color', t.color) order by t.position, t.created_at)
      from public.gr_types t), '[]'::json),
    'grs', coalesce((
      select json_agg((public.gr_json(g)::jsonb || jsonb_build_object('people', public.gr_people_json(g.id)::jsonb))::json order by g.created_at)
      from public.grs g where g.member_id = v_member), '[]'::json)
  );
end;
$$;

-- o líder salva o GR dele (tipo e "mostrar no mapa" são do admin)
create or replace function public.member_gr_save(p_token text, p json)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := public.member_from_token(p_token);
  v_id     uuid;
  g        public.grs;
  r        record;
begin
  if v_member is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  begin
    v_id := (p ->> 'id')::uuid;
  exception when others then
    return json_build_object('ok', false, 'error', 'permissao');
  end;
  select * into g from public.grs x where x.id = v_id and x.member_id = v_member;
  if not found then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  select * into r from public.gr_clean(p, g);
  if r.p_error <> '' then
    return json_build_object('ok', false, 'error', r.p_error);
  end if;
  g := r.g;
  update public.grs x set
    leader_name = g.leader_name, name = g.name, weekday = g.weekday, meet_time = g.meet_time, about = g.about,
    cep = g.cep, street = g.street, number = g.number, complement = g.complement,
    neighborhood = g.neighborhood, city = g.city, zone = g.zone, lat = g.lat, lng = g.lng,
    whatsapp = g.whatsapp, whatsapp_public = g.whatsapp_public, exact_point = g.exact_point
  where x.id = v_id
  returning * into g;
  return json_build_object('ok', true, 'gr', public.gr_json(g));
end;
$$;

-- o líder coloca uma pessoa no GR dele ou acerta os dados dela (p.id vazio = pessoa nova)
create or replace function public.member_gr_person_save(p_token text, p json)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := public.member_from_token(p_token);
  v_gr     uuid;
  v_id     uuid;
  v_name   text := left(btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')), 80);
  v_phone  text := regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g');
  v_kind   text := coalesce(nullif(btrim(coalesce(p ->> 'kind', '')), ''), 'visitante');
  v_note   text := left(btrim(coalesce(p ->> 'note', '')), 200);
begin
  if v_member is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  begin
    v_gr := (p ->> 'gr_id')::uuid;
    v_id := nullif(p ->> 'id', '')::uuid;
  exception when others then
    return json_build_object('ok', false, 'error', 'permissao');
  end;
  if v_gr is null or not exists (select 1 from public.grs g where g.id = v_gr and g.member_id = v_member) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if v_name = '' then return json_build_object('ok', false, 'error', 'nome'); end if;
  if v_kind not in ('membro', 'visitante') then return json_build_object('ok', false, 'error', 'tipo'); end if;
  -- telefone com DDD; sem o 55 na frente, o banco coloca
  if v_phone ~ '^[0-9]{10,11}$' then v_phone := '55' || v_phone; end if;
  if v_phone <> '' and v_phone !~ '^[0-9]{12,13}$' then return json_build_object('ok', false, 'error', 'telefone'); end if;

  if v_id is null then
    if (select count(*) from public.gr_people x where x.gr_id = v_gr and x.removed_at is null) >= 200 then
      return json_build_object('ok', false, 'error', 'cheio');
    end if;
    insert into public.gr_people (gr_id, name, phone, kind, note)
    values (v_gr, v_name, v_phone, v_kind, v_note)
    returning id into v_id;
  else
    update public.gr_people x set name = v_name, phone = v_phone, kind = v_kind, note = v_note
    where x.id = v_id and x.gr_id = v_gr and x.removed_at is null;
    if not found then
      return json_build_object('ok', false, 'error', 'sumiu');
    end if;
  end if;
  return json_build_object('ok', true, 'id', v_id, 'people', public.gr_people_json(v_gr));
end;
$$;

-- o líder tira uma pessoa do GR dele (não apaga: marca a data de saída)
create or replace function public.member_gr_person_remove(p_token text, p_id uuid)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_member uuid := public.member_from_token(p_token);
  v_gr     uuid;
begin
  if v_member is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  update public.gr_people x set removed_at = now()
  where x.id = p_id and x.removed_at is null
    and exists (select 1 from public.grs g where g.id = x.gr_id and g.member_id = v_member)
  returning x.gr_id into v_gr;
  if v_gr is null then
    return json_build_object('ok', false, 'error', 'sumiu');
  end if;
  return json_build_object('ok', true, 'people', public.gr_people_json(v_gr));
end;
$$;

-- ---------- admin ----------
create or replace function public.admin_grs_list()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  return json_build_object(
    'ok', true,
    'types', coalesce((
      select json_agg(json_build_object(
        'id', t.id, 'name', t.name, 'color', t.color, 'active', t.active, 'position', t.position,
        'total', (select count(*) from public.grs g where g.type_id = t.id)
      ) order by t.position, t.created_at)
      from public.gr_types t), '[]'::json),
    'grs', coalesce((
      select json_agg(
        (public.gr_json(g)::jsonb || jsonb_build_object(
          'leader_email', coalesce(m.email, ''),
          'leader_status', case when m.id is null then '' when not m.active then 'desligado' else m.status end,
          'people', public.gr_people_json(g.id)::jsonb
        ))::json
        order by g.leader_name, g.created_at)
      from public.grs g
      left join public.members m on m.id = g.member_id), '[]'::json)
  );
end;
$$;

-- cria ou altera um GR. O líder é ligado pelo e-mail: se ainda não for membro, o cadastro dele
-- é criado já aprovado (como em Admin → Membros). p_notify = true manda o e-mail com o link de
-- "Meu GR" para o líder cadastrar o endereço.
create or replace function public.admin_gr_save(p json, p_notify boolean default false)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id      uuid;
  g         public.grs;
  r         record;
  v_type    public.gr_types;
  v_email   text := lower(btrim(coalesce(p ->> 'leader_email', '')));
  v_member  public.members;
  v_invite  text := null;
  v_first   text;
  v_body    text;
  v_text    text;
begin
  if not public.is_admin() then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  begin
    v_id := nullif(p ->> 'id', '')::uuid;
    select * into v_type from public.gr_types t where t.id = (p ->> 'type_id')::uuid;
  exception when others then
    return json_build_object('ok', false, 'error', 'tipo');
  end;
  if v_type.id is null then
    return json_build_object('ok', false, 'error', 'tipo');
  end if;
  if v_id is not null then
    select * into g from public.grs x where x.id = v_id;
    if not found then
      return json_build_object('ok', false, 'error', 'sumiu');
    end if;
  end if;
  select * into r from public.gr_clean(p, g);
  if r.p_error <> '' then
    return json_build_object('ok', false, 'error', r.p_error);
  end if;
  g := r.g;
  g.type_id := v_type.id;
  g.active := coalesce(p ->> 'active', 'true') <> 'false';

  -- líder pelo e-mail
  if v_email = '' then
    g.member_id := null;
  else
    if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 254 then
      return json_build_object('ok', false, 'error', 'email');
    end if;
    select * into v_member from public.members m where m.email = v_email;
    if not found then
      insert into public.members (name, email, phone, status)
      values (g.leader_name, v_email, coalesce(nullif(g.whatsapp, ''), ''), 'aprovado')
      returning * into v_member;
    end if;
    g.member_id := v_member.id;
  end if;

  if v_id is null then
    insert into public.grs (type_id, member_id, leader_name, name, weekday, meet_time, about, cep, street, number,
                            complement, neighborhood, city, zone, lat, lng, whatsapp, whatsapp_public, exact_point, active)
    values (g.type_id, g.member_id, g.leader_name, g.name, g.weekday, g.meet_time, g.about, g.cep, g.street, g.number,
            g.complement, g.neighborhood, g.city, g.zone, g.lat, g.lng, g.whatsapp, g.whatsapp_public, g.exact_point, g.active)
    returning * into g;
  else
    update public.grs x set
      type_id = g.type_id, member_id = g.member_id, leader_name = g.leader_name, name = g.name,
      weekday = g.weekday, meet_time = g.meet_time, about = g.about,
      cep = g.cep, street = g.street, number = g.number, complement = g.complement,
      neighborhood = g.neighborhood, city = g.city, zone = g.zone, lat = g.lat, lng = g.lng,
      whatsapp = g.whatsapp, whatsapp_public = g.whatsapp_public, exact_point = g.exact_point, active = g.active
    where x.id = v_id
    returning * into g;
  end if;

  -- aviso para o líder (se o e-mail falhar, o GR continua salvo: send_email nunca dá erro)
  if p_notify and v_member.id is not null then
    v_first := split_part(btrim(coalesce(v_member.name, '')), ' ', 1);
    v_body := (case when v_first = '' then 'Olá!' else 'Olá, ' || public.html_esc(v_first) || '!' end)
      || '<br><br>Você está como líder de um GR de <strong>' || public.html_esc(v_type.name) || '</strong> na Chama Church.'
      || '<br><br>Para o seu GR aparecer no mapa de GRs, entre na Área do Membro com este e-mail e cadastre o endereço, o dia e o horário do encontro. No mesmo lugar você coloca as pessoas do seu GR (membros e visitantes).'
      || public.email_button('https://chamachurch.com.br/membro/#meu-gr', 'Cadastrar o meu GR')
      || '<br>No mapa aparecem o ponto (você escolhe se exato ou aproximado), o bairro e a zona. A rua, o número da casa e as pessoas do GR não aparecem para ninguém.';
    v_text := (case when v_first = '' then 'Olá!' else 'Olá, ' || v_first || '!' end)
      || E'\n\nVocê está como líder de um GR de ' || v_type.name || ' na Chama Church.'
      || E'\n\nPara o seu GR aparecer no mapa de GRs, abra https://chamachurch.com.br/membro/#meu-gr , entre com este e-mail e cadastre o endereço, o dia e o horário do encontro. No mesmo lugar você coloca as pessoas do seu GR (membros e visitantes).'
      || E'\n\nNo mapa aparecem o ponto (você escolhe se exato ou aproximado), o bairro e a zona. A rua, o número da casa e as pessoas do GR não aparecem para ninguém.'
      || E'\n\nChama Church · Manaus/AM';
    v_invite := case when public.send_email(array[v_member.email], 'Cadastre o seu GR no mapa da Chama Church', public.email_layout(v_body), v_text, 4000)
                     then 'enviado' else 'falhou' end;
  end if;

  return json_build_object(
    'ok', true, 'id', g.id, 'invite', v_invite,
    'leader_status', case when v_member.id is null then '' when not v_member.active then 'desligado' else v_member.status end
  );
end;
$$;

-- cria ou altera um tipo de GR (nome, cor, se aparece)
create or replace function public.admin_gr_type_save(p json)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid;
  v_name  text := left(btrim(regexp_replace(coalesce(p ->> 'name', ''), '\s+', ' ', 'g')), 40);
  v_color text := lower(btrim(coalesce(p ->> 'color', '')));
  v_active boolean := coalesce(p ->> 'active', 'true') <> 'false';
begin
  if not public.is_admin() then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if v_name = '' then
    return json_build_object('ok', false, 'error', 'nome');
  end if;
  if v_color !~ '^#[0-9a-f]{6}$' then
    return json_build_object('ok', false, 'error', 'cor');
  end if;
  begin
    v_id := nullif(p ->> 'id', '')::uuid;
  exception when others then
    return json_build_object('ok', false, 'error', 'sumiu');
  end;
  if v_id is null then
    insert into public.gr_types (position, name, color, active)
    values (coalesce((select max(t.position) + 1 from public.gr_types t), 0), v_name, v_color, v_active)
    returning id into v_id;
  else
    update public.gr_types t set name = v_name, color = v_color, active = v_active where t.id = v_id;
    if not found then
      return json_build_object('ok', false, 'error', 'sumiu');
    end if;
  end if;
  return json_build_object('ok', true, 'id', v_id);
end;
$$;

-- ---------- quem pode chamar o quê ----------
revoke execute on function public.gr_json(public.grs) from public, anon, authenticated;
revoke execute on function public.gr_clean(json, public.grs) from public, anon, authenticated;
revoke execute on function public.gr_people_json(uuid) from public, anon, authenticated;
revoke execute on function public.grs_map() from public;
revoke execute on function public.member_gr_get(text) from public;
revoke execute on function public.member_gr_save(text, json) from public;
revoke execute on function public.member_gr_person_save(text, json) from public;
revoke execute on function public.member_gr_person_remove(text, uuid) from public;
revoke execute on function public.admin_grs_list() from public, anon;
revoke execute on function public.admin_gr_save(json, boolean) from public, anon;
revoke execute on function public.admin_gr_type_save(json) from public, anon;
grant execute on function public.grs_map() to anon, authenticated;
grant execute on function public.member_gr_get(text) to anon, authenticated;
grant execute on function public.member_gr_save(text, json) to anon, authenticated;
grant execute on function public.member_gr_person_save(text, json) to anon, authenticated;
grant execute on function public.member_gr_person_remove(text, uuid) to anon, authenticated;
grant execute on function public.admin_grs_list() to authenticated;
grant execute on function public.admin_gr_save(json, boolean) to authenticated;
grant execute on function public.admin_gr_type_save(json) to authenticated;
