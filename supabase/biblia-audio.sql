-- =========================================================
-- Chama Church: áudio narrado e versões extras da Bíblia (Bible Brain)
-- A chave do Bible Brain fica no cofre do Supabase (Vault), nunca no site.
-- A licença do Bible Brain proíbe compartilhar a chave.
--
-- Antes de rodar, guarde a chave no cofre (uma vez só, pelo SQL Editor):
--   select vault.create_secret('SUA-CHAVE-DO-BIBLE-BRAIN', 'bible_brain_key', 'Chave da API Bible Brain');
-- =========================================================

create extension if not exists http with schema extensions;

-- busca no Bible Brain: link do texto, link do áudio (+ tempos dos versículos) ou direitos autorais
create or replace function public.bible_brain(p_kind text, p_fileset text, p_book text default null, p_chapter int default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key     text;
  v_base    text := 'https://4.dbt.io/api';
  v_res     extensions.http_response;
  v_body    json;
  v_ts      json := '[]'::json;
  -- só as Bíblias liberadas para o site
  v_text    text[] := array['PORNLHO_ET-json', 'PORNLHN_ET-json', 'PORBBSO_ET-json', 'PORBBSN_ET-json', 'PORTHFO_ET-json', 'PORTHFN_ET-json'];
  v_audio   text[] := array['PO1NLHO1DA', 'PO1NLHN1DA', 'PORBBSO1DA', 'PORBBSN1DA', 'PORTHFO1DA', 'PORTHFN1DA', 'PORNVIO1DA',
                            'PORTLHN2DA', 'PORARCN2DA', 'PORARAN2DA'];
  v_timed   text[] := array['PO1NLHN1DA', 'PORTHFN1DA', 'PORARCN2DA'];
begin
  if p_kind not in ('text', 'audio', 'copyright') then
    return json_build_object('ok', false, 'error', 'tipo');
  end if;
  if not (p_fileset = any (v_text || v_audio)) then
    return json_build_object('ok', false, 'error', 'versao');
  end if;
  if p_kind <> 'copyright' and (coalesce(p_book, '') !~ '^[1-4A-Z]{3}$' or coalesce(p_chapter, 0) not between 1 and 150) then
    return json_build_object('ok', false, 'error', 'referencia');
  end if;

  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'bible_brain_key' limit 1;
  if v_key is null then
    return json_build_object('ok', false, 'error', 'sem_chave');
  end if;

  perform extensions.http_set_curlopt('CURLOPT_TIMEOUT', '10');

  if p_kind = 'copyright' then
    select * into v_res from extensions.http_get(format('%s/bibles/filesets/%s/copyright?v=4&key=%s', v_base, p_fileset, v_key));
    if v_res.status <> 200 then
      return json_build_object('ok', false, 'error', 'api', 'status', v_res.status);
    end if;
    v_body := v_res.content::json;
    return json_build_object('ok', true, 'copyright', coalesce(v_body -> 'copyright' ->> 'copyright', v_body ->> 'copyright'));
  end if;

  if (p_kind = 'text' and not (p_fileset = any (v_text))) or (p_kind = 'audio' and not (p_fileset = any (v_audio))) then
    return json_build_object('ok', false, 'error', 'versao');
  end if;

  select * into v_res from extensions.http_get(format('%s/bibles/filesets/%s/%s/%s?v=4&key=%s', v_base, p_fileset, p_book, p_chapter, v_key));
  if v_res.status = 403 then
    return json_build_object('ok', false, 'error', 'sem_permissao');
  elsif v_res.status <> 200 then
    return json_build_object('ok', false, 'error', 'api', 'status', v_res.status);
  end if;
  v_body := v_res.content::json -> 'data' -> 0;
  if v_body is null then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;

  if p_kind = 'audio' and p_fileset = any (v_timed) then
    select * into v_res from extensions.http_get(format('%s/timestamps/%s/%s/%s?v=4&key=%s', v_base, p_fileset, p_book, p_chapter, v_key));
    if v_res.status = 200 then
      select coalesce(json_agg(json_build_object('v', (t ->> 'verse_start')::int, 't', (t ->> 'timestamp')::numeric)
                               order by (t ->> 'timestamp')::numeric), '[]'::json)
        into v_ts
        from json_array_elements(v_res.content::json -> 'data') t
        where (t ->> 'verse_start') ~ '^[0-9]+$';
    end if;
  end if;

  return json_build_object(
    'ok', true,
    'url', v_body ->> 'path',
    'duration', nullif(v_body ->> 'duration', '')::numeric,
    'timestamps', v_ts
  );
exception
  when others then
    return json_build_object('ok', false, 'error', 'falha');
end;
$$;

revoke execute on function public.bible_brain(text, text, text, int) from public;
grant execute on function public.bible_brain(text, text, text, int) to anon, authenticated;
