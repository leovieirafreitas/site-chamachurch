-- =========================================================
-- Chama Church: anotações na Bíblia (Área do Membro)
-- O membro escreve um texto em cima de um ou mais versículos.
-- Junto com as marcações (bible_marks), forma o histórico dele.
-- Rode depois do biblia.sql.
-- =========================================================

create table if not exists public.bible_notes (
  id         uuid primary key default gen_random_uuid(),
  member_id  uuid not null references public.members (id) on delete cascade,
  chapter    text not null check (chapter ~ '^[1-4A-Z]{3}\.[0-9]{1,3}$'),
  verses     int[] not null check (cardinality(verses) between 1 and 200),
  content    text not null check (char_length(content) between 1 and 5000),
  color      text check (color in ('amarelo', 'verde', 'azul', 'rosa', 'laranja', 'vermelho', 'roxo', 'turquesa', 'marrom', 'cinza')),
  bible_id   int,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists bible_notes_member_chapter_idx on public.bible_notes (member_id, chapter);
create index if not exists bible_notes_member_recent_idx on public.bible_notes (member_id, updated_at desc);

drop trigger if exists touch_updated_at on public.bible_notes;
create trigger touch_updated_at before update on public.bible_notes for each row execute function public.touch_updated_at();

revoke all on public.bible_notes from anon, authenticated;
alter table public.bible_notes enable row level security;

-- tudo do membro num capítulo: marcações + anotações
create or replace function public.member_chapter(p_token text, p_chapter text)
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
  return json_build_object(
    'ok', true,
    'marks', coalesce((
      select json_agg(json_build_object('usfm', b.usfm, 'color', b.color, 'created_at', b.created_at))
      from public.bible_marks b where b.member_id = v_id and b.usfm like p_chapter || '.%'), '[]'::json),
    'notes', coalesce((
      select json_agg(json_build_object('id', n.id, 'verses', n.verses, 'content', n.content, 'color', n.color,
                                        'created_at', n.created_at, 'updated_at', n.updated_at) order by n.verses[1], n.created_at)
      from public.bible_notes n where n.member_id = v_id and n.chapter = p_chapter), '[]'::json)
  );
end;
$$;

-- criar (p_id vazio) ou editar uma anotação
create or replace function public.member_note_save(p_token text, p_id uuid, p_chapter text, p_verses int[], p_content text, p_color text, p_bible int default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id   uuid := public.member_from_token(p_token);
  v_note uuid;
  v_text text := trim(coalesce(p_content, ''));
begin
  if v_id is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  if v_text = '' then
    return json_build_object('ok', false, 'error', 'vazio');
  end if;
  if p_id is null then
    insert into public.bible_notes (member_id, chapter, verses, content, color, bible_id)
    values (v_id, p_chapter, (select array_agg(distinct v order by v) from unnest(p_verses) v), v_text, nullif(p_color, ''), p_bible)
    returning id into v_note;
  else
    update public.bible_notes
      set content = v_text, color = nullif(p_color, '')
      where id = p_id and member_id = v_id
      returning id into v_note;
    if v_note is null then
      return json_build_object('ok', false, 'error', 'nao_encontrada');
    end if;
  end if;
  return json_build_object('ok', true, 'id', v_note);
exception
  when check_violation or not_null_violation then
    return json_build_object('ok', false, 'error', 'referencia');
end;
$$;

create or replace function public.member_note_delete(p_token text, p_id uuid)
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
  delete from public.bible_notes where id = p_id and member_id = v_id;
  return json_build_object('ok', true);
end;
$$;

-- histórico: marcações e anotações, das mais novas para as mais antigas
create or replace function public.member_bible_history(p_token text, p_before timestamptz default null, p_limit int default 30)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid := public.member_from_token(p_token);
  v_limit int := least(greatest(coalesce(p_limit, 30), 1), 100);
begin
  if v_id is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  return json_build_object('ok', true, 'items', coalesce((
    select json_agg(x order by x.at desc) from (
      select * from (
        select 'note' as type, n.id, n.chapter, n.verses, n.content, n.color, n.updated_at as at
        from public.bible_notes n where n.member_id = v_id and (p_before is null or n.updated_at < p_before)
        union all
        select 'mark', null, split_part(b.usfm, '.', 1) || '.' || split_part(b.usfm, '.', 2),
               array[split_part(b.usfm, '.', 3)::int], null, b.color, b.created_at
        from public.bible_marks b where b.member_id = v_id and (p_before is null or b.created_at < p_before)
      ) u order by u.at desc limit v_limit
    ) x), '[]'::json));
end;
$$;

-- painel do membro: agora com anotações também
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
    'marks_total', (select count(*) from public.bible_marks b where b.member_id = v_id),
    'notes', coalesce((
      select json_agg(x) from (
        select n.id, n.chapter, n.verses, left(n.content, 220) as content, n.color, n.updated_at from public.bible_notes n
        where n.member_id = v_id order by n.updated_at desc limit 6) x), '[]'::json),
    'notes_total', (select count(*) from public.bible_notes n where n.member_id = v_id)
  );
end;
$$;

revoke execute on function public.member_chapter(text, text) from public;
revoke execute on function public.member_note_save(text, uuid, text, int[], text, text, int) from public;
revoke execute on function public.member_note_delete(text, uuid) from public;
revoke execute on function public.member_bible_history(text, timestamptz, int) from public;
grant execute on function public.member_chapter(text, text) to anon, authenticated;
grant execute on function public.member_note_save(text, uuid, text, int[], text, text, int) to anon, authenticated;
grant execute on function public.member_note_delete(text, uuid) to anon, authenticated;
grant execute on function public.member_bible_history(text, timestamptz, int) to anon, authenticated;
