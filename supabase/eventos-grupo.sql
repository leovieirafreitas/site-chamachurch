-- =========================================================
-- Chama Church: Eventos e ingressos, link do grupo do WhatsApp para quem pagou (31/12/2026)
--
-- Arquivo curto: só o que mudou em supabase/eventos.sql. Serve para o banco que JÁ tem os eventos
-- instalados com o cartão (supabase/eventos-cartao.sql). Só cria e atualiza: não apaga nenhuma tabela,
-- nenhum pedido e nenhum ingresso. Pode rodar de novo sem problema.
--
-- O que muda: o evento ganha o campo "Link do grupo do WhatsApp" (Admin, Eventos e ingressos, editar o
-- evento, "Depois da compra"). Esse link só é entregue para quem tem pedido PAGO: na tela de pagamento
-- confirmado, em "Meus ingressos" e no e-mail do ingresso. A página pública do evento não recebe o link.
--
-- Como usar: Supabase do site, SQL Editor, colar tudo e clicar em Run.
-- =========================================================

-- a coluna do link do grupo do WhatsApp, no evento
alter table public.ticket_events add column if not exists group_url text not null default '' check (char_length(group_url) <= 300);

create or replace function public.ticket_order_json(p_order uuid)
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select json_build_object(
    'code', o.code,
    'status', case when o.status = 'aguardando' and o.expires_at <= now() then 'expirado' else o.status end,
    'total_cents', o.total_cents,
    'created_at', o.created_at,
    'expires_at', o.expires_at,
    'paid_at', o.paid_at,
    'now', now(),
    'pix', case when o.status = 'aguardando' and o.expires_at > now() and o.pix_text <> '' then o.pix_text end,
    'pix_failed', (o.status = 'aguardando' and o.pix_text = '' and o.gateway_tries > 0),
    -- como foi (ou está sendo) pago: pix ou cartao; no cartão, em quantas parcelas
    'method', o.pay_method,
    'installments', o.installments,
    -- cartão: como ficou a última tentativa (analise, recusado, incerto) e o motivo da recusa
    'card_state', case when o.status = 'aguardando' then o.card_state else '' end,
    'card_error', case when o.status = 'aguardando' then o.card_error else '' end,
    -- quantos segundos esperar antes de tentar de novo, quando a última tentativa ficou sem resposta
    'card_wait', case when o.status = 'aguardando' and o.card_state = 'incerto' and o.card_tried_at > now() - interval '45 seconds'
                      then ceil(extract(epoch from (o.card_tried_at + interval '45 seconds' - now())))::int else 0 end,
    -- cartão: a taxa do cartão que entrou no pagamento deste pedido (pago ou em análise), quando ela fica com quem compra
    'fee_cents', case when o.pay_method = 'cartao' and (o.status = 'pago' or (o.status = 'aguardando' and o.card_state = 'analise'))
                      then o.card_fee_cents else 0 end,
    -- o cartão está sendo oferecido neste pedido? Vai a Public Key do Mercado Pago (pública), o máximo de parcelas,
    -- a taxa do cartão por conta de quem compra (fee_cents; 0 quando fica com a igreja) e o valor cobrado no cartão (cents)
    'card', (select case when s.card_enabled and s.card_public_key <> '' and s.service_url <> ''
                              and o.status = 'aguardando' and o.expires_at > now() and o.total_cents > 0
                         then json_build_object('key', s.card_public_key, 'max', s.card_installments,
                                                'fee_cents', public.ticket_card_fee(o.total_cents),
                                                'cents', o.total_cents + public.ticket_card_fee(o.total_cents)) end
             from public.ticket_settings s where s.id = 1),
    -- group_url: o link do grupo do WhatsApp do evento. Só vai para quem já pagou.
    'event', (select json_build_object(
                'slug', e.slug, 'title', e.title, 'cover_url', e.cover_url,
                'starts_at', e.starts_at, 'ends_at', e.ends_at, 'when_text', e.when_text,
                'venue', e.venue, 'address', e.address, 'maps_url', e.maps_url,
                'group_url', case when o.status = 'pago' then e.group_url else '' end)
              from public.ticket_events e where e.id = o.event_id),
    'items', (select coalesce(json_agg(json_build_object(
                'name', i.type_name, 'quantity', i.quantity, 'unit_cents', i.unit_cents) order by i.position), '[]'::json)
              from public.ticket_order_items i where i.order_id = o.id),
    'tickets', (select coalesce(json_agg(json_build_object(
                'code', t.code, 'name', t.type_name, 'status', t.status, 'checked_in_at', t.checked_in_at)
                order by t.seq, t.code), '[]'::json)
              from public.tickets t where t.order_id = o.id)
  )
  from public.ticket_orders o
  where o.id = p_order;
$$;

create or replace function public.ticket_order_email(p_order uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  o        public.ticket_orders;
  e        public.ticket_events;
  v_first  text;
  v_when   text;
  v_list   text;
  v_listt  text;
  v_links  text;
  v_linkst text;
  v_n      int;
  v_pdf    text;
  v_body   text;
  v_text   text;
  v_ok     boolean;
begin
  select * into o from public.ticket_orders where id = p_order;
  if o.id is null or o.status <> 'pago' then
    return false;
  end if;
  select * into e from public.ticket_events where id = o.event_id;
  v_first := split_part(btrim(o.buyer_name), ' ', 1);
  v_when := public.ticket_when(e);
  select string_agg(i.quantity || ' × ' || public.html_esc(i.type_name), '<br>' order by i.position),
         string_agg(i.quantity || ' x ' || i.type_name, E'\n' order by i.position)
    into v_list, v_listt
  from public.ticket_order_items i where i.order_id = o.id;
  select count(*),
         string_agg('<a href="' || public.ticket_url(t.code) || '" style="color:#111111;font-weight:700;">'
           || public.html_esc(t.type_name) || '</a> <span style="color:#555555;">' || public.ticket_code_fmt(t.code) || '</span>',
           '<br>' order by t.seq, t.code),
         string_agg(t.type_name || ' (' || public.ticket_code_fmt(t.code) || '): ' || public.ticket_url(t.code), E'\n' order by t.seq, t.code)
    into v_n, v_links, v_linkst
  from public.tickets t where t.order_id = o.id and t.status = 'valido';

  -- o PDF com um ingresso por página. Se der algum problema para montar, o e-mail vai sem o anexo.
  begin
    v_pdf := public.ticket_pdf_b64(o.id);
  exception when others then
    v_pdf := null;
  end;

  v_body := 'Olá, ' || public.html_esc(v_first) || '!<br><br>'
    || case when o.total_cents > 0 then 'Recebemos o seu pagamento. ' else '' end
    || case when v_n = 1 then 'O seu ingresso para <strong>' else 'Os seus ingressos para <strong>' end
    || public.html_esc(e.title) || case when v_n = 1 then '</strong> está confirmado.' else '</strong> estão confirmados.' end
    || '<div style="margin:20px 0;padding:16px 18px;background:#f4f4f5;border-radius:12px;font-size:15px;line-height:24px;">'
    || coalesce(v_list, '')
    || case when v_when <> '' then '<br><span style="color:#555555;">Quando:</span> ' || public.html_esc(v_when) else '' end
    || case when e.venue <> '' or e.address <> '' then '<br><span style="color:#555555;">Onde:</span> '
         || public.html_esc(concat_ws(' · ', nullif(e.venue, ''), nullif(e.address, ''))) else '' end
    || '<br><span style="color:#555555;">Pedido:</span> ' || o.code
    || case when o.total_cents > 0 then ' · ' || public.ticket_money(o.total_cents) else '' end
    || case when o.total_cents > 0 and o.pay_method = 'cartao' and o.card_fee_cents > 0
            then ' + ' || public.ticket_money(o.card_fee_cents) || ' de taxa do cartão' else '' end
    || '</div>'
    || case when v_pdf is not null
         then case when v_n = 1 then 'O ingresso está em anexo, em PDF, com o QR code.'
                   else 'Os ingressos estão em anexo, em PDF: um por página, cada um com o seu QR code.' end
         else 'Cada ingresso tem o seu QR code. Abra pelos links abaixo ou pela sua conta, em “Meus ingressos”.' end
    || ' Na entrada, é só mostrar o QR code, na tela do celular ou impresso.'
    || case when v_links is not null
         then '<div style="margin:20px 0 4px;font-size:15px;line-height:26px;">' || v_links || '</div>' else '' end
    || case when e.group_url <> ''
         then '<div style="margin:22px 0 0;padding:16px 18px;background:#f4f4f5;border-radius:12px;font-size:15px;line-height:24px;">'
           || '<strong>Grupo do evento no WhatsApp</strong><br>Entre no grupo para receber os avisos do evento: '
           || '<a href="' || public.html_esc(e.group_url) || '" style="color:#111111;font-weight:700;">entrar no grupo</a>.</div>'
         else '' end
    || public.email_button('https://chamachurch.com.br/eventos/#ingressos', 'Ver meus ingressos');
  v_text := 'Olá, ' || v_first || E'!\n\n'
    || case when o.total_cents > 0 then 'Recebemos o seu pagamento. ' else '' end
    || case when v_n = 1 then 'O seu ingresso para ' || e.title || ' está confirmado.'
            else 'Os seus ingressos para ' || e.title || ' estão confirmados.' end || E'\n\n'
    || coalesce(v_listt, '')
    || case when v_when <> '' then E'\nQuando: ' || v_when else '' end
    || case when e.venue <> '' or e.address <> '' then E'\nOnde: ' || concat_ws(' · ', nullif(e.venue, ''), nullif(e.address, '')) else '' end
    || E'\nPedido: ' || o.code
    || case when o.total_cents > 0 then ' · ' || public.ticket_money(o.total_cents) else '' end
    || case when o.total_cents > 0 and o.pay_method = 'cartao' and o.card_fee_cents > 0
            then ' + ' || public.ticket_money(o.card_fee_cents) || ' de taxa do cartão' else '' end
    || E'\n\n' || case when v_pdf is null then ''
                       when v_n = 1 then 'O ingresso está em anexo, em PDF, com o QR code. '
                       else 'Os ingressos estão em anexo, em PDF: um por página, cada um com o seu QR code. ' end
    || 'Na entrada, é só mostrar o QR code, na tela do celular ou impresso.'
    || case when v_linkst is not null then E'\n\n' || v_linkst else '' end
    || case when e.group_url <> '' then E'\n\nGrupo do evento no WhatsApp (entre para receber os avisos): ' || e.group_url else '' end
    || E'\n\nMeus ingressos: https://chamachurch.com.br/eventos/#ingressos\n\nChama Church · Manaus/AM';

  v_ok := public.ticket_send_email(o.buyer_email,
    case when v_n = 1 then 'Ingresso confirmado: ' else 'Ingressos confirmados: ' end || e.title,
    public.email_layout(v_body), v_text,
    case when v_n = 1 then 'ingresso-' else 'ingressos-' end || public.ticket_slug(e.title) || '-' || o.code || '.pdf',
    v_pdf, 8000);
  update public.ticket_orders
    set email_tries = email_tries + 1, email_sent_at = case when v_ok then now() else email_sent_at end
    where id = o.id;
  return v_ok;
end;
$$;

create or replace function public.admin_ticket_event_get(p_id uuid)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  e public.ticket_events;
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  select * into e from public.ticket_events x where x.id = p_id;
  if e.id is null then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  return json_build_object(
    'ok', true,
    'event', json_build_object(
      'id', e.id, 'slug', e.slug, 'title', e.title, 'summary', e.summary, 'description', e.description,
      'cover_url', e.cover_url, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'when_text', e.when_text,
      'venue', e.venue, 'address', e.address, 'maps_url', e.maps_url, 'group_url', e.group_url,
      'sales_start', e.sales_start, 'sales_end', e.sales_end, 'active', e.active),
    'types', (
      select coalesce(json_agg(json_build_object(
        'id', t.id, 'name', t.name, 'description', t.description, 'price_cents', t.price_cents,
        'quantity', t.quantity, 'max_per_order', t.max_per_order, 'active', t.active,
        'sold', (select coalesce(sum(i.quantity), 0) from public.ticket_order_items i
                 join public.ticket_orders o on o.id = i.order_id
                 where i.type_id = t.id and o.status = 'pago'),
        'reserved', (select coalesce(sum(i.quantity), 0) from public.ticket_order_items i
                     join public.ticket_orders o on o.id = i.order_id
                     where i.type_id = t.id and o.status = 'aguardando' and o.expires_at > now()),
        'used', exists (select 1 from public.ticket_order_items i where i.type_id = t.id)
      ) order by t.position, t.created_at), '[]'::json)
      from public.ticket_types t where t.event_id = e.id)
  );
end;
$$;

create or replace function public.admin_ticket_event_save(p json)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid := nullif(btrim(coalesce(p ->> 'id', '')), '')::uuid;
  v_title  text := left(regexp_replace(btrim(coalesce(p ->> 'title', '')), '\s+', ' ', 'g'), 120);
  v_typed  text := btrim(coalesce(p ->> 'slug', ''));
  v_slug   text := public.ticket_slug(case when btrim(coalesce(p ->> 'slug', '')) <> '' then p ->> 'slug' else p ->> 'title' end);
  v_base   text;
  v_n      int := 1;
  v_start  timestamptz;
  v_end    timestamptz;
  v_sstart timestamptz;
  v_send   timestamptz;
  v_hasg   boolean := (p::jsonb ? 'group_url');   -- painel antigo, que não manda o link do grupo, não apaga o que está salvo
  v_group  text := btrim(coalesce(p ->> 'group_url', ''));
  x        json;
  v_tid    uuid;
  v_pos    int := 0;
  v_name   text;
  v_price  text;
  v_qty    text;
  v_max    text;
  v_err    json;
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if v_title = '' then
    return json_build_object('ok', false, 'error', 'titulo');
  end if;
  if length(v_slug) < 2 then
    return json_build_object('ok', false, 'error', 'slug');
  end if;
  if exists (select 1 from public.ticket_events e where e.slug = v_slug and (v_id is null or e.id <> v_id)) then
    if v_typed <> '' then
      return json_build_object('ok', false, 'error', 'slug_usado');
    end if;
    -- endereço feito a partir do título e já usado: ganha um número no fim
    v_base := left(v_slug, 74);
    loop
      v_n := v_n + 1;
      v_slug := v_base || '-' || v_n;
      exit when not exists (select 1 from public.ticket_events e where e.slug = v_slug and (v_id is null or e.id <> v_id));
    end loop;
  end if;
  begin
    v_start  := nullif(btrim(coalesce(p ->> 'starts_at', '')), '')::timestamptz;
    v_end    := nullif(btrim(coalesce(p ->> 'ends_at', '')), '')::timestamptz;
    v_sstart := nullif(btrim(coalesce(p ->> 'sales_start', '')), '')::timestamptz;
    v_send   := nullif(btrim(coalesce(p ->> 'sales_end', '')), '')::timestamptz;
  exception when others then
    return json_build_object('ok', false, 'error', 'datas');
  end;
  if v_start is not null and v_end is not null and v_end < v_start then
    return json_build_object('ok', false, 'error', 'datas');
  end if;
  if v_sstart is not null and v_send is not null and v_send < v_sstart then
    return json_build_object('ok', false, 'error', 'datas_venda');
  end if;
  -- link do grupo do WhatsApp do evento (opcional): tem de ser um link do WhatsApp
  if v_group <> '' and (length(v_group) > 300
       or v_group !~ '^https://(chat\.whatsapp\.com|wa\.me|whatsapp\.com|www\.whatsapp\.com|api\.whatsapp\.com)/[A-Za-z0-9_./?=&%+~:@-]+$') then
    return json_build_object('ok', false, 'error', 'grupo');
  end if;

  begin
    if v_id is null then
      insert into public.ticket_events (position, slug, title, summary, description, cover_url, starts_at, ends_at, when_text,
                                        venue, address, maps_url, group_url, sales_start, sales_end, active)
      values ((select coalesce(max(e.position), -1) + 1 from public.ticket_events e), v_slug, v_title,
              left(btrim(coalesce(p ->> 'summary', '')), 200), left(btrim(coalesce(p ->> 'description', '')), 8000),
              left(btrim(coalesce(p ->> 'cover_url', '')), 600), v_start, v_end, left(btrim(coalesce(p ->> 'when_text', '')), 120),
              left(btrim(coalesce(p ->> 'venue', '')), 120), left(btrim(coalesce(p ->> 'address', '')), 200),
              left(btrim(coalesce(p ->> 'maps_url', '')), 600), v_group, v_sstart, v_send, coalesce(p ->> 'active', '') = 'true')
      returning id into v_id;
    else
      update public.ticket_events
        set slug = v_slug, title = v_title,
            summary = left(btrim(coalesce(p ->> 'summary', '')), 200),
            description = left(btrim(coalesce(p ->> 'description', '')), 8000),
            cover_url = left(btrim(coalesce(p ->> 'cover_url', '')), 600),
            starts_at = v_start, ends_at = v_end, when_text = left(btrim(coalesce(p ->> 'when_text', '')), 120),
            venue = left(btrim(coalesce(p ->> 'venue', '')), 120), address = left(btrim(coalesce(p ->> 'address', '')), 200),
            maps_url = left(btrim(coalesce(p ->> 'maps_url', '')), 600),
            group_url = case when v_hasg then v_group else group_url end,
            sales_start = v_sstart, sales_end = v_send, active = coalesce(p ->> 'active', '') = 'true'
        where id = v_id;
      if not found then
        return json_build_object('ok', false, 'error', 'nao_encontrado');
      end if;
    end if;

    for x in select * from json_array_elements(case when json_typeof(p -> 'types') = 'array' then p -> 'types' else '[]'::json end) loop
      v_name  := left(regexp_replace(btrim(coalesce(x ->> 'name', '')), '\s+', ' ', 'g'), 80);
      v_price := btrim(coalesce(x ->> 'price_cents', ''));
      v_qty   := btrim(coalesce(x ->> 'quantity', ''));
      v_max   := btrim(coalesce(x ->> 'max_per_order', '10'));
      if v_name = '' then
        v_err := json_build_object('ok', false, 'error', 'ingresso_nome', 'index', v_pos);
        raise exception using errcode = 'TK001';
      end if;
      if v_price !~ '^[0-9]{1,8}$' or v_price::int > 10000000 then
        v_err := json_build_object('ok', false, 'error', 'ingresso_preco', 'index', v_pos);
        raise exception using errcode = 'TK001';
      end if;
      if v_qty <> '' and (v_qty !~ '^[0-9]{1,7}$' or v_qty::int > 1000000) then
        v_err := json_build_object('ok', false, 'error', 'ingresso_quantidade', 'index', v_pos);
        raise exception using errcode = 'TK001';
      end if;
      if v_max !~ '^[0-9]{1,2}$' or v_max::int not between 1 and 50 then
        v_err := json_build_object('ok', false, 'error', 'ingresso_limite', 'index', v_pos);
        raise exception using errcode = 'TK001';
      end if;
      v_tid := nullif(btrim(coalesce(x ->> 'id', '')), '')::uuid;
      if v_tid is null then
        insert into public.ticket_types (event_id, position, name, description, price_cents, quantity, max_per_order, active)
        values (v_id, v_pos, v_name, left(btrim(coalesce(x ->> 'description', '')), 300), v_price::int,
                nullif(v_qty, '')::int, v_max::int, coalesce(x ->> 'active', 'true') <> 'false');
      else
        update public.ticket_types
          set position = v_pos, name = v_name, description = left(btrim(coalesce(x ->> 'description', '')), 300),
              price_cents = v_price::int, quantity = nullif(v_qty, '')::int, max_per_order = v_max::int,
              active = coalesce(x ->> 'active', 'true') <> 'false'
          where id = v_tid and event_id = v_id;
      end if;
      v_pos := v_pos + 1;
    end loop;
  exception when sqlstate 'TK001' then
    return v_err;
  end;
  return json_build_object('ok', true, 'id', v_id, 'slug', v_slug);
end;
$$;

-- quem pode chamar o quê (só das funções acima)
revoke execute on function public.ticket_order_json(uuid) from public, anon, authenticated;
revoke execute on function public.ticket_order_email(uuid) from public, anon, authenticated;
revoke execute on function public.admin_ticket_event_get(uuid) from public, anon;
revoke execute on function public.admin_ticket_event_save(json) from public, anon;
grant execute on function public.admin_ticket_event_get(uuid) to authenticated;
grant execute on function public.admin_ticket_event_save(json) to authenticated;
