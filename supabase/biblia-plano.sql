-- =========================================================
-- Chama Church: plano de leitura dentro da Bíblia do site
-- O plano que a igreja publica (admin > Leitura bíblica) passa a aparecer
-- para qualquer visitante da Bíblia: só data, referência, observação e link.
-- Quem entrou na Área do Membro também recebe o que já marcou como lido.
-- Marcar como lida continua exigindo login (member_set_reading).
-- Rode depois do membros.sql (pode rodar mais de uma vez).
-- =========================================================

create or replace function public.reading_plan(p_token text default null)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_id uuid := case when coalesce(p_token, '') = '' then null else public.member_from_token(p_token) end;
begin
  return json_build_object(
    'ok', true,
    'member', v_id is not null,
    'items', coalesce((
      select json_agg(json_build_object('id', r.id, 'date', r.date, 'reference', r.reference, 'note', r.note,
                                        'link_url', r.link_url, 'done_at', p.done_at) order by r.date, r.created_at)
      from public.reading_items r
      left join public.reading_progress p on p.item_id = r.id and p.member_id = v_id), '[]'::json)
  );
end;
$$;

revoke execute on function public.reading_plan(text) from public;
grant execute on function public.reading_plan(text) to anon, authenticated;
