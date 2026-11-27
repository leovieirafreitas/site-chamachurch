-- =========================================================
-- Chama Church: Área do Membro
-- Membros ficam numa tabela própria (não usam o login do Supabase).
-- Login: e-mail + código de acesso de 6 dígitos gerado no admin.
-- Toda a parte sensível roda dentro do banco, em funções protegidas.
-- Ninguém de fora lê essas tabelas direto: só pelas funções.
-- Rode depois do schema.sql.
--
-- ATENÇÃO (27/11/2026): este arquivo é a versão original, com o código gerado pelo admin.
-- Depois dele rode SEMPRE supabase/membros-email.sql, que troca member_login e member_from_token
-- pelo código por e-mail e remove admin_member_code. Não rode este arquivo sozinho num banco
-- que já usa o código por e-mail: ele voltaria o login antigo.
-- =========================================================

-- ---------- tabelas ----------
create table if not exists public.members (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  email         text not null unique check (email = lower(email)),
  phone         text not null default '',
  unit          text not null default '',
  active        boolean not null default true,
  last_login_at timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- segredo de acesso separado (nem o admin lê pelo painel)
create table if not exists public.member_secrets (
  member_id       uuid primary key references public.members (id) on delete cascade,
  code_hash       text,
  failed_attempts int not null default 0,
  locked_until    timestamptz,
  updated_at      timestamptz not null default now()
);

create table if not exists public.member_sessions (
  token_hash   text primary key,
  member_id    uuid not null references public.members (id) on delete cascade,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  last_seen_at timestamptz
);
create index if not exists member_sessions_member_idx on public.member_sessions (member_id);

create table if not exists public.member_login_attempts (
  id         bigint generated always as identity primary key,
  ip_hash    text not null,
  email      text not null default '',
  ok         boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists member_login_attempts_ip_idx on public.member_login_attempts (ip_hash, created_at);

create table if not exists public.contributions (
  id           uuid primary key default gen_random_uuid(),
  member_id    uuid not null references public.members (id) on delete cascade,
  date         date not null default current_date,
  amount_cents int not null check (amount_cents > 0),
  kind         text not null default 'dizimo' check (kind in ('dizimo', 'oferta', 'missoes', 'outro')),
  method       text not null default 'pix' check (method in ('pix', 'cartao', 'dinheiro', 'transferencia', 'outro')),
  notes        text not null default '',
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists contributions_member_idx on public.contributions (member_id, date desc);

create table if not exists public.serving (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid not null references public.members (id) on delete cascade,
  team       text not null,
  role       text not null default '',
  unit       text not null default '',
  schedule   text not null default '',
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists serving_member_idx on public.serving (member_id);

create table if not exists public.reading_items (
  id         uuid primary key default gen_random_uuid(),
  date       date not null,
  reference  text not null,
  note       text not null default '',
  link_url   text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists reading_items_date_idx on public.reading_items (date);

create table if not exists public.reading_progress (
  member_id uuid not null references public.members (id) on delete cascade,
  item_id   uuid not null references public.reading_items (id) on delete cascade,
  done_at   timestamptz not null default now(),
  primary key (member_id, item_id)
);

do $$
declare t text;
begin
  foreach t in array array['members', 'contributions', 'serving', 'reading_items'] loop
    execute format('drop trigger if exists touch_updated_at on public.%I', t);
    execute format('create trigger touch_updated_at before update on public.%I for each row execute function public.touch_updated_at()', t);
  end loop;
end $$;

-- ---------- permissões ----------
-- o público não acessa nada direto
revoke all on public.members, public.member_secrets, public.member_sessions, public.member_login_attempts,
              public.contributions, public.serving, public.reading_items, public.reading_progress from anon;
-- segredos, sessões e tentativas: só as funções mexem
revoke all on public.member_secrets, public.member_sessions, public.member_login_attempts from authenticated;
-- o admin (logado e na lista de admins) gerencia pelo painel
grant select, insert, update, delete on public.members, public.contributions, public.serving, public.reading_items to authenticated;
grant select on public.reading_progress to authenticated;

alter table public.members               enable row level security;
alter table public.member_secrets        enable row level security;
alter table public.member_sessions       enable row level security;
alter table public.member_login_attempts enable row level security;
alter table public.contributions         enable row level security;
alter table public.serving               enable row level security;
alter table public.reading_items         enable row level security;
alter table public.reading_progress      enable row level security;

do $$
declare t text;
begin
  foreach t in array array['members', 'contributions', 'serving', 'reading_items'] loop
    execute format('drop policy if exists "admin gerencia" on public.%I', t);
    execute format('create policy "admin gerencia" on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
  end loop;
end $$;
drop policy if exists "admin ve" on public.reading_progress;
create policy "admin ve" on public.reading_progress for select to authenticated using ((select public.is_admin()));

-- ---------- funções internas ----------
create or replace function public.member_hash(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(extensions.digest(coalesce(p, ''), 'sha256'), 'hex');
$$;

create or replace function public.member_from_token(p_token text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.member_id
  from public.member_sessions s
  join public.members m on m.id = s.member_id
  where s.token_hash = public.member_hash(p_token)
    and s.expires_at > now()
    and m.active;
$$;

revoke execute on function public.member_hash(text) from public, anon, authenticated;
revoke execute on function public.member_from_token(text) from public, anon, authenticated;

-- ---------- entrar ----------
create or replace function public.member_login(p_email text, p_code text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email   text := lower(trim(coalesce(p_email, '')));
  v_code    text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
  v_headers json := nullif(current_setting('request.headers', true), '')::json;
  v_ip_hash text;
  v_id      uuid;
  v_name    text;
  v_active  boolean;
  v_hash    text;
  v_fails   int;
  v_locked  timestamptz;
  v_token   text;
begin
  v_ip_hash := public.member_hash('ip:' || coalesce(split_part(v_headers ->> 'x-forwarded-for', ',', 1), ''));

  -- limpa tentativas antigas e limita por aparelho/rede: 20 erros em 15 min
  delete from public.member_login_attempts where created_at < now() - interval '1 day';
  if (select count(*) from public.member_login_attempts
      where ip_hash = v_ip_hash and not ok and created_at > now() - interval '15 minutes') >= 20 then
    return json_build_object('ok', false, 'error', 'muitas_tentativas');
  end if;

  select m.id, m.name, m.active into v_id, v_name, v_active from public.members m where m.email = v_email;
  if v_id is not null then
    select s.code_hash, s.failed_attempts, s.locked_until into v_hash, v_fails, v_locked
    from public.member_secrets s where s.member_id = v_id;
    -- bloqueio terminou: zera o contador
    if v_locked is not null and v_locked <= now() then
      update public.member_secrets set failed_attempts = 0, locked_until = null where member_id = v_id;
      v_fails := 0;
      v_locked := null;
    end if;
    if v_locked is not null then
      return json_build_object('ok', false, 'error', 'bloqueado');
    end if;
  end if;

  if v_id is null or not v_active or v_hash is null or length(v_code) <> 6
     or extensions.crypt(v_code, v_hash) <> v_hash then
    insert into public.member_login_attempts (ip_hash, email, ok) values (v_ip_hash, v_email, false);
    if v_id is not null then
      update public.member_secrets
        set failed_attempts = failed_attempts + 1,
            locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
        where member_id = v_id;
    end if;
    return json_build_object('ok', false, 'error', 'invalido');
  end if;

  update public.member_secrets set failed_attempts = 0, locked_until = null where member_id = v_id;
  update public.members set last_login_at = now() where id = v_id;
  insert into public.member_login_attempts (ip_hash, email, ok) values (v_ip_hash, v_email, true);
  delete from public.member_sessions where expires_at < now();

  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.member_sessions (token_hash, member_id, expires_at)
  values (public.member_hash(v_token), v_id, now() + interval '30 days');

  return json_build_object('ok', true, 'token', v_token, 'name', v_name);
end;
$$;

-- ---------- painel do membro ----------
create or replace function public.member_dashboard(p_token text)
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
  update public.member_sessions set last_seen_at = now() where token_hash = public.member_hash(p_token);

  return json_build_object(
    'ok', true,
    'member', (select json_build_object('name', m.name, 'email', m.email, 'phone', m.phone, 'unit', m.unit)
               from public.members m where m.id = v_id),
    'contributions', coalesce((
      select json_agg(json_build_object('date', c.date, 'amount_cents', c.amount_cents, 'kind', c.kind, 'method', c.method)
                      order by c.date desc, c.created_at desc)
      from public.contributions c where c.member_id = v_id), '[]'::json),
    'serving', coalesce((
      select json_agg(json_build_object('team', s.team, 'role', s.role, 'unit', s.unit, 'schedule', s.schedule) order by s.team)
      from public.serving s where s.member_id = v_id and s.active), '[]'::json),
    'reading', coalesce((
      select json_agg(json_build_object('id', r.id, 'date', r.date, 'reference', r.reference, 'note', r.note,
                                        'link_url', r.link_url, 'done_at', p.done_at) order by r.date)
      from public.reading_items r
      left join public.reading_progress p on p.item_id = r.id and p.member_id = v_id), '[]'::json)
  );
end;
$$;

-- ---------- marcar leitura ----------
create or replace function public.member_set_reading(p_token text, p_item uuid, p_done boolean)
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
  if p_done then
    insert into public.reading_progress (member_id, item_id) values (v_id, p_item)
    on conflict (member_id, item_id) do nothing;
  else
    delete from public.reading_progress where member_id = v_id and item_id = p_item;
  end if;
  return json_build_object('ok', true);
end;
$$;

-- ---------- sair ----------
create or replace function public.member_logout(p_token text)
returns json
language sql
security definer
set search_path = ''
as $$
  delete from public.member_sessions where token_hash = public.member_hash(p_token);
  select json_build_object('ok', true);
$$;

-- ---------- admin: gerar código de acesso ----------
create or replace function public.admin_member_code(p_member uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code text;
begin
  if not public.is_admin() then
    raise exception 'permission denied';
  end if;
  if not exists (select 1 from public.members where id = p_member) then
    raise exception 'membro não encontrado';
  end if;
  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into public.member_secrets (member_id, code_hash, failed_attempts, locked_until, updated_at)
  values (p_member, extensions.crypt(v_code, extensions.gen_salt('bf', 8)), 0, null, now())
  on conflict (member_id) do update
    set code_hash = excluded.code_hash, failed_attempts = 0, locked_until = null, updated_at = now();
  -- código novo derruba as sessões antigas
  delete from public.member_sessions where member_id = p_member;
  return v_code;
end;
$$;

-- quem pode chamar o quê
revoke execute on function public.member_login(text, text) from public;
revoke execute on function public.member_dashboard(text) from public;
revoke execute on function public.member_set_reading(text, uuid, boolean) from public;
revoke execute on function public.member_logout(text) from public;
revoke execute on function public.admin_member_code(uuid) from public, anon;
grant execute on function public.member_login(text, text) to anon, authenticated;
grant execute on function public.member_dashboard(text) to anon, authenticated;
grant execute on function public.member_set_reading(text, uuid, boolean) to anon, authenticated;
grant execute on function public.member_logout(text) to anon, authenticated;
grant execute on function public.admin_member_code(uuid) to authenticated;
