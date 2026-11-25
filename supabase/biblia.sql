-- =========================================================
-- Chama Church: marcações da Bíblia (Área do Membro)
-- Cada membro marca versículos com cores; fica no histórico dele.
-- Marcações são pessoais: nem o admin lê pelo painel.
-- Rode depois do membros.sql.
-- =========================================================

create table if not exists public.bible_marks (
  member_id  uuid not null references public.members (id) on delete cascade,
  usfm       text not null check (usfm ~ '^[1-4A-Z]{3}\.[0-9]{1,3}\.[0-9]{1,3}$'),
  color      text not null check (color in ('amarelo', 'verde', 'azul', 'rosa', 'laranja', 'vermelho', 'roxo', 'turquesa', 'marrom', 'cinza')),
  bible_id   int,
  created_at timestamptz not null default now(),
  primary key (member_id, usfm)
);
create index if not exists bible_marks_recent_idx on public.bible_marks (member_id, created_at desc);

revoke all on public.bible_marks from anon, authenticated;
alter table public.bible_marks enable row level security;

-- marcações de um capítulo (ex.: 'JHN.1')
create or replace function public.member_marks(p_token text, p_chapter text)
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
  if coalesce(p_chapter, '') !~ '^[1-4A-Z]{3}\.[0-9]{1,3}$' then
    return json_build_object('ok', false, 'error', 'referencia');
  end if;
  return json_build_object('ok', true, 'marks', coalesce((
    select json_agg(json_build_object('usfm', b.usfm, 'color', b.color))
    from public.bible_marks b
    where b.member_id = v_id and b.usfm like p_chapter || '.%'), '[]'::json));
end;
$$;

-- marcar (cor) ou desmarcar (cor vazia) versículos
create or replace function public.member_set_marks(p_token text, p_usfms text[], p_color text, p_bible int default null)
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
  if p_usfms is null or cardinality(p_usfms) = 0 or cardinality(p_usfms) > 200 then
    return json_build_object('ok', false, 'error', 'referencia');
  end if;
  if coalesce(p_color, '') = '' then
    delete from public.bible_marks where member_id = v_id and usfm = any (p_usfms);
  else
    insert into public.bible_marks (member_id, usfm, color, bible_id)
    select v_id, u, p_color, p_bible from unnest(p_usfms) as u
    on conflict (member_id, usfm) do update
      set color = excluded.color, bible_id = excluded.bible_id, created_at = now();
  end if;
  return json_build_object('ok', true);
exception
  when check_violation then
    return json_build_object('ok', false, 'error', 'referencia');
end;
$$;

-- painel do membro: agora com as marcações mais recentes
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
      left join public.reading_progress p on p.item_id = r.id and p.member_id = v_id), '[]'::json),
    'marks', coalesce((
      select json_agg(x) from (
        select b.usfm, b.color, b.created_at from public.bible_marks b
        where b.member_id = v_id order by b.created_at desc limit 12) x), '[]'::json),
    'marks_total', (select count(*) from public.bible_marks b where b.member_id = v_id)
  );
end;
$$;

revoke execute on function public.member_marks(text, text) from public;
revoke execute on function public.member_set_marks(text, text[], text, int) from public;
grant execute on function public.member_marks(text, text) to anon, authenticated;
grant execute on function public.member_set_marks(text, text[], text, int) to anon, authenticated;
