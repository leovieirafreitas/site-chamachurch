-- =========================================================
-- Chama Church: Eventos e ingressos, pagamento com cartão de crédito (31/12/2026)
--
-- Arquivo curto: só o que mudou em supabase/eventos.sql. Serve para o banco que JÁ tem os eventos
-- instalados com o Mercado Pago. Só cria e atualiza: não apaga nenhuma tabela, nenhum pedido e
-- nenhum ingresso. Pode rodar de novo sem problema.
--
-- Depois de rodar, o cartão continua DESLIGADO. Para ligar: Admin, Eventos e ingressos, Pagamento,
-- "Aceitar cartão de crédito" (e o número máximo de parcelas). Na mesma tela o admin escolhe quem paga
-- a taxa do cartão (a igreja ou quem compra) e vê quem está pagando os juros das parcelas.
--
-- Como usar: Supabase do site, SQL Editor, colar tudo e clicar em Run.
-- =========================================================

-- instalação feita antes do cartão de crédito: ganha as colunas do cartão
alter table public.ticket_settings add column if not exists card_enabled boolean not null default false;
alter table public.ticket_settings add column if not exists card_installments int not null default 12 check (card_installments between 1 and 12);
alter table public.ticket_settings add column if not exists card_public_key text not null default '' check (char_length(card_public_key) <= 120);
alter table public.ticket_orders add column if not exists pay_method text not null default '' check (pay_method in ('', 'pix', 'cartao'));
alter table public.ticket_orders add column if not exists installments int not null default 0;
alter table public.ticket_orders add column if not exists card_brand text not null default '';
alter table public.ticket_orders add column if not exists card_state text not null default '' check (card_state in ('', 'analise', 'recusado', 'incerto'));
alter table public.ticket_orders add column if not exists card_error text not null default '';
alter table public.ticket_orders add column if not exists card_tries int not null default 0;
alter table public.ticket_orders add column if not exists card_tried_at timestamptz;
-- taxa do cartão por conta da igreja ou de quem compra, e os juros das parcelas que o Mercado Pago informa
alter table public.ticket_orders add column if not exists card_fee_cents int not null default 0 check (card_fee_cents >= 0);
alter table public.ticket_settings add column if not exists card_fee_buyer boolean not null default false;
alter table public.ticket_settings add column if not exists card_fee_bp int not null default 498 check (card_fee_bp between 0 and 2000);
alter table public.ticket_settings add column if not exists card_rates jsonb not null default '[]'::jsonb;
alter table public.ticket_settings add column if not exists card_rates_at timestamptz;
-- os pedidos de antes do cartão que têm Pix gerado ficam marcados como Pix
update public.ticket_orders set pay_method = 'pix' where pay_method = '' and pix_text <> '';

create or replace function public.ticket_card_fee(p_cents int)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case when s.card_fee_buyer and s.card_fee_bp > 0 and p_cents > 0
                then (round(p_cents::numeric * 10000 / (10000 - s.card_fee_bp)))::int - p_cents
                else 0 end
    from public.ticket_settings s where s.id = 1), 0);
$$;

create or replace function public.ticket_card_rates(p jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object('n', (x ->> 'n')::int, 'taxa', (x ->> 'taxa')::numeric) order by (x ->> 'n')::int), '[]'::jsonb)
  from jsonb_array_elements(case when jsonb_typeof(p) = 'array' then p else '[]'::jsonb end) x
  where case when (x ->> 'n') ~ '^[0-9]{1,2}$' then (x ->> 'n')::int else 0 end between 1 and 12
    and (x ->> 'taxa') ~ '^[0-9]{1,3}(\.[0-9]{1,4})?$';
$$;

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
    'event', (select json_build_object(
                'slug', e.slug, 'title', e.title, 'cover_url', e.cover_url,
                'starts_at', e.starts_at, 'ends_at', e.ends_at, 'when_text', e.when_text,
                'venue', e.venue, 'address', e.address, 'maps_url', e.maps_url)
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

create or replace function public.ticket_order_paid(p_order uuid, p_gateway text, p_charge text, p_cents int, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o      public.ticket_orders;
  i      public.ticket_order_items;
  v_code text;
  v_seq  int := 0;
begin
  select * into o from public.ticket_orders where id = p_order for update;
  if o.id is null or o.status = 'pago' then
    return;
  end if;
  update public.ticket_orders
    set status = 'pago', paid_at = coalesce(p_at, now()), paid_cents = p_cents, final_at = now(),
        gateway = coalesce(nullif(p_gateway, ''), gateway),
        gateway_charge = coalesce(nullif(p_charge, ''), gateway_charge),
        gateway_error = '', card_state = '', card_error = '',
        card_fee_cents = case when pay_method = 'cartao' and coalesce(p_gateway, '') <> 'manual' then card_fee_cents else 0 end
    where id = o.id;
  -- um ingresso por pessoa (se o pedido já tinha ingressos, de uma confirmação desfeita, eles voltam a valer)
  if exists (select 1 from public.tickets t where t.order_id = o.id) then
    update public.tickets set status = 'valido' where order_id = o.id;
  else
    for i in select * from public.ticket_order_items x where x.order_id = o.id order by x.position loop
      for n in 1 .. i.quantity loop
        loop
          v_code := public.ticket_rand_code(12);
          exit when not exists (select 1 from public.tickets t where t.code = v_code);
        end loop;
        v_seq := v_seq + 1;
        insert into public.tickets (code, order_id, event_id, type_id, type_name, seq)
        values (v_code, o.id, o.event_id, i.type_id, i.type_name, v_seq);
      end loop;
    end loop;
  end if;
  perform public.ticket_order_email(o.id);
end;
$$;

create or replace function public.ticket_order_sync(p_order uuid, p_min_seconds int default 4)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o       public.ticket_orders;
  g       record;
  r       record;
  v       jsonb;
  v_paid  int;
  v_http  int := 0;   -- o que o serviço respondeu (0 = não respondeu ou nem foi chamado)
begin
  -- se outro pedido igual já está conferindo este, não espera nem repete
  select * into o from public.ticket_orders where id = p_order for update skip locked;
  if o.id is null or o.status = 'pago' or o.final_at is not null then
    return;
  end if;
  -- sem cobrança no Mercado Pago: só o prazo decide
  if o.gateway_order = '' then
    if o.expires_at <= now() then
      update public.ticket_orders
        set status = case when status = 'aguardando' then 'expirado' else status end, final_at = now()
        where id = o.id;
    end if;
    return;
  end if;
  if o.checked_at is not null and o.checked_at > now() - make_interval(secs => greatest(p_min_seconds, 0)) then
    return;
  end if;

  select * into g from public.ticket_gateway_service();
  if g.url is not null and g.chave is not null and o.gateway_order ~ '^[A-Za-z0-9_-]{6,64}$' then
    select * into r from public.ticket_http('GET', g.url || '/pedido/' || o.gateway_order, g.chave, null, 8000);
    v_http := r.status;
    update public.ticket_orders set checked_at = now() where id = o.id;
    if v_http = 200 then
      v := public.ticket_jsonb(r.content);
      -- pago: pedido "processed" no Mercado Pago, com o código deste pedido e o valor inteiro pago
      if v ->> 'ok' = 'true' and v ->> 'status' = 'processed' and upper(coalesce(v ->> 'ref', '')) = o.code then
        v_paid := case when (v ->> 'paid_cents') ~ '^[0-9]{1,9}$' then (v ->> 'paid_cents')::int else 0 end;
        if v_paid >= o.total_cents then
          perform public.ticket_order_paid(o.id, '', coalesce(v ->> 'payment_id', ''), v_paid,
            case when (v ->> 'paid_at') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then (v ->> 'paid_at')::timestamptz else now() end);
          return;
        end if;
      end if;
      -- cartão que estava em análise e o Mercado Pago acabou recusando: a pessoa pode pagar de outro jeito.
      -- Os ingressos ficam reservados para ela por mais 30 minutos, no máximo.
      if v ->> 'ok' = 'true' and o.pay_method = 'cartao' and o.card_state = 'analise'
         and v ->> 'status' in ('failed', 'canceled', 'expired', 'refunded', 'charged_back') then
        update public.ticket_orders
          set card_state = 'recusado',
              card_error = left(coalesce(nullif(v ->> 'pay_detail', ''), v ->> 'status_detail', ''), 60),
              gateway_order = '', gateway_charge = '',
              expires_at = least(expires_at, now() + interval '30 minutes')
          where id = o.id;
        return;
      end if;
    end if;
  end if;

  -- não foi pago. Passou do prazo: os ingressos voltam a ficar à venda na hora.
  -- O pedido só é encerrado 2 minutos depois do prazo, com o Mercado Pago respondendo (um Pix pago no último
  -- segundo ainda é reconhecido), ou 1 dia depois, de qualquer jeito.
  if o.expires_at <= now() then
    update public.ticket_orders
      set status = case when status = 'aguardando' then 'expirado' else status end,
          final_at = case when (o.expires_at + interval '2 minutes' <= now() and v_http = 200)
                            or o.expires_at + interval '1 day' <= now() then now() else final_at end
      where id = o.id;
  end if;
end;
$$;

create or replace function public.ticket_order_adopt(p_order uuid, p_gid text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o      public.ticket_orders;
  g      record;
  r      record;
  v      jsonb;
  v_paid int;
  v_card boolean;
begin
  -- se outro pedido igual já está mexendo neste, não espera nem repete
  select * into o from public.ticket_orders where id = p_order for update skip locked;
  if o.id is null or o.gateway_order = p_gid or p_gid !~ '^ORD[0-9A-Z]{8,60}$' then
    return;
  end if;
  -- no máximo uma pergunta dessas a cada 3 segundos por pedido
  if o.checked_at is not null and o.checked_at > now() - interval '3 seconds' then
    return;
  end if;
  select * into g from public.ticket_gateway_service();
  if g.url is null or g.chave is null then
    return;
  end if;
  select * into r from public.ticket_http('GET', g.url || '/pedido/' || p_gid, g.chave, null, 8000);
  update public.ticket_orders set checked_at = now() where id = o.id;
  if r.status <> 200 then
    return;
  end if;
  v := coalesce(public.ticket_jsonb(r.content), '{}'::jsonb);
  -- a cobrança tem de ser deste pedido (o Mercado Pago guarda o código do pedido junto com ela)
  if v ->> 'ok' is distinct from 'true' or upper(coalesce(v ->> 'ref', '')) <> o.code then
    return;
  end if;
  v_card := (v ->> 'type' = 'credit_card');
  if v ->> 'status' = 'processed' then
    v_paid := case when (v ->> 'paid_cents') ~ '^[0-9]{1,9}$' then (v ->> 'paid_cents')::int else 0 end;
    if v_paid < o.total_cents then
      return;
    end if;
    if o.status = 'pago' then
      -- o pedido já estava pago por outro caminho: este é um segundo pagamento, e o admin precisa devolver
      update public.ticket_orders
        set note = left(btrim(note || ' ATENÇÃO: chegou um segundo pagamento deste pedido (' || p_gid || '). Devolva o valor no painel do Mercado Pago.'), 300)
        where id = o.id and position(p_gid in note) = 0;
      return;
    end if;
    update public.ticket_orders
      set gateway_order = p_gid, gateway_env = coalesce(nullif(v ->> 'env', ''), 'producao'), pix_text = '', final_at = null,
          pay_method = case when v_card then 'cartao' when v ->> 'type' = 'bank_transfer' then 'pix' else pay_method end,
          installments = case when v_card and (v ->> 'installments') ~ '^[0-9]{1,2}$' then (v ->> 'installments')::int else installments end,
          card_brand = case when v_card then left(coalesce(v ->> 'method', ''), 32) else card_brand end,
          -- a taxa do cartão por conta de quem compra: o que foi cobrado além do valor do pedido (sem os juros das parcelas)
          card_fee_cents = case when v_card and (v ->> 'total_cents') ~ '^[0-9]{1,9}$' then greatest((v ->> 'total_cents')::int - o.total_cents, 0) else 0 end
      where id = o.id;
    perform public.ticket_order_paid(o.id, 'mercadopago', coalesce(v ->> 'payment_id', ''), v_paid,
      case when (v ->> 'paid_at') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' then (v ->> 'paid_at')::timestamptz else now() end);
  elsif v_card and o.status = 'aguardando' and o.gateway_order = ''
        and v ->> 'status' in ('processing', 'in_review', 'action_required') then
    -- cobrança no cartão que ainda está em análise: o pedido passa a acompanhar essa cobrança
    update public.ticket_orders
      set gateway = 'mercadopago', gateway_order = p_gid, gateway_charge = coalesce(v ->> 'payment_id', ''),
          gateway_env = coalesce(nullif(v ->> 'env', ''), 'producao'), gateway_error = '',
          pay_method = 'cartao', card_state = 'analise', card_error = '', pix_text = '',
          installments = case when (v ->> 'installments') ~ '^[0-9]{1,2}$' then (v ->> 'installments')::int else installments end,
          card_brand = left(coalesce(v ->> 'method', ''), 32),
          card_fee_cents = case when (v ->> 'total_cents') ~ '^[0-9]{1,9}$' then greatest((v ->> 'total_cents')::int - o.total_cents, 0) else card_fee_cents end,
          expires_at = greatest(expires_at, now() + interval '48 hours')
      where id = o.id;
  end if;
end;
$$;

create or replace function public.ticket_order_pix(p_token text, p_code text)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '25s'
as $$
declare
  v_acc   uuid := public.ticket_account_from_token(p_token);
  o       public.ticket_orders;
  g       record;
  r       record;
  v       jsonb;
  v_text  text;
  v_exp   timestamptz;
  v_min   int;
begin
  if v_acc is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select * into o from public.ticket_orders x
    where x.code = upper(btrim(coalesce(p_code, ''))) and x.account_id = v_acc
    for update;
  if o.id is null then
    return json_build_object('ok', false, 'error', 'pedido');
  end if;
  if o.status <> 'aguardando' or o.pix_text <> '' then
    return json_build_object('ok', true, 'order', public.ticket_order_json(o.id));
  end if;
  -- cartão em análise no Mercado Pago, ou tentativa no cartão que ficou sem resposta agora há pouco:
  -- não gera um Pix por cima (a pessoa poderia pagar duas vezes)
  if o.card_state = 'analise'
     or (o.card_state = 'incerto' and o.card_tried_at is not null and o.card_tried_at > now() - interval '45 seconds') then
    return json_build_object('ok', false, 'error', 'aguarde', 'order', public.ticket_order_json(o.id));
  end if;
  -- menos de 1 minuto de prazo: não dá tempo de pagar
  if o.expires_at <= now() + interval '60 seconds' then
    update public.ticket_orders set status = 'expirado', final_at = now() where id = o.id;
    return json_build_object('ok', true, 'order', public.ticket_order_json(o.id));
  end if;
  if o.gateway_tries >= 6 or (o.gateway_tried_at is not null and o.gateway_tried_at > now() - interval '3 seconds') then
    return json_build_object('ok', false, 'error', 'pix', 'order', public.ticket_order_json(o.id));
  end if;

  select * into g from public.ticket_gateway_service();
  if g.url is null or g.chave is null then
    update public.ticket_orders set gateway_error = 'O pagamento ainda não foi ligado ao Mercado Pago (Admin, Eventos e ingressos, Pagamento).' where id = o.id;
    return json_build_object('ok', false, 'error', 'pagamento_indisponivel', 'order', public.ticket_order_json(o.id));
  end if;

  -- O Mercado Pago só aceita Pix com prazo de 30 minutos ou mais. Se sobrar menos que isso (o normal, porque
  -- o prazo começou a contar na criação do pedido), a reserva é esticada até o Pix vencer: assim o Pix e a
  -- reserva vencem juntos e ninguém paga um pedido que o site já deu como vencido.
  v_exp := greatest(o.expires_at, now() + interval '30 minutes');
  v_min := ceil(extract(epoch from (v_exp - now())) / 60.0)::int;

  select * into r from public.ticket_http('POST', g.url || '/pix', g.chave, public.ticket_gateway_body(o.id, v_min)::text, 12000);
  v := public.ticket_jsonb(r.content);
  v_text := case when r.status = 200 and v ->> 'ok' = 'true' and coalesce(v ->> 'id', '') <> '' then coalesce(v ->> 'pix', '') else '' end;

  if v_text = '' then
    update public.ticket_orders
      set gateway_tries = gateway_tries + 1, gateway_tried_at = now(),
          gateway_error = left(case
            when r.status = 0 then 'O serviço de pagamento não respondeu (' || r.content || ').'
            when r.status in (401, 403) then 'O serviço de pagamento recusou a chave do banco. No admin, abra Pagamento e clique em Ligar de novo.'
            when coalesce(v ->> 'erro', '') <> '' then v ->> 'erro'
            else 'HTTP ' || r.status || ': ' || regexp_replace(r.content, '\s+', ' ', 'g') end, 600)
      where id = o.id;
    return json_build_object('ok', false, 'error', 'pix', 'order', public.ticket_order_json(o.id));
  end if;
  update public.ticket_orders
    set pix_text = v_text, gateway = 'mercadopago', gateway_env = coalesce(nullif(v ->> 'env', ''), 'producao'),
        gateway_order = v ->> 'id',
        gateway_charge = coalesce(v ->> 'payment_id', ''),
        expires_at = v_exp,
        gateway_tries = gateway_tries + 1, gateway_tried_at = now(), gateway_error = '',
        pay_method = 'pix', card_state = '', card_error = '', card_fee_cents = 0
    where id = o.id;
  return json_build_object('ok', true, 'order', public.ticket_order_json(o.id));
end;
$$;

create or replace function public.ticket_order_card(p_token text, p_code text, p_card json)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '55s'
as $$
declare
  v_acc  uuid := public.ticket_account_from_token(p_token);
  c      jsonb := coalesce(p_card::jsonb, '{}'::jsonb);
  o      public.ticket_orders;
  s      public.ticket_settings;
  g      record;
  r      record;
  v      jsonb;
  v_tok  text := btrim(coalesce(c ->> 'token', ''));
  v_met  text := lower(btrim(coalesce(c ->> 'method', '')));
  v_par  text := btrim(coalesce(c ->> 'installments', ''));
  v_doc  text := regexp_replace(coalesce(c ->> 'doc', ''), '[^0-9]', '', 'g');
  v_dev  text := btrim(coalesce(c ->> 'device', ''));
  v_show text := btrim(coalesce(c ->> 'cents', ''));
  v_fee  int;
  v_st   text;
  v_det  text;
  v_paid int;
  v_unk  boolean;
begin
  if v_acc is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select * into o from public.ticket_orders x
    where x.code = upper(btrim(coalesce(p_code, ''))) and x.account_id = v_acc
    for update;
  if o.id is null then
    return json_build_object('ok', false, 'error', 'pedido');
  end if;
  -- já pago, cancelado ou vencido; ou já tem uma cobrança no cartão em análise: devolve como está
  if o.status <> 'aguardando' or o.total_cents <= 0 or o.card_state = 'analise' then
    return json_build_object('ok', true, 'pending', (o.status = 'aguardando' and o.card_state = 'analise'),
                             'order', public.ticket_order_json(o.id));
  end if;
  select * into s from public.ticket_settings x where x.id = 1;
  if not s.card_enabled or s.card_public_key = '' then
    return json_build_object('ok', false, 'error', 'cartao_desligado', 'order', public.ticket_order_json(o.id));
  end if;
  -- menos de 1 minuto de prazo: não dá tempo de cobrar
  if o.expires_at <= now() + interval '60 seconds' then
    update public.ticket_orders set status = 'expirado', final_at = case when gateway_order = '' then now() else final_at end where id = o.id;
    return json_build_object('ok', true, 'order', public.ticket_order_json(o.id));
  end if;
  if v_tok !~ '^[A-Za-z0-9_-]{16,128}$' or v_met !~ '^[a-z0-9_]{2,32}$' or v_par !~ '^[0-9]{1,2}$' then
    return json_build_object('ok', false, 'error', 'cartao_dados', 'order', public.ticket_order_json(o.id));
  end if;
  if v_par::int not between 1 and s.card_installments then
    return json_build_object('ok', false, 'error', 'parcelas', 'max', s.card_installments, 'order', public.ticket_order_json(o.id));
  end if;
  -- a pessoa só é cobrada pelo valor que viu na tela
  v_fee := public.ticket_card_fee(o.total_cents);
  if (v_show = '' and v_fee > 0) or (v_show <> '' and v_show <> (o.total_cents + v_fee)::text) then
    return json_build_object('ok', false, 'error', 'valor_mudou', 'order', public.ticket_order_json(o.id));
  end if;
  if length(v_doc) not in (11, 14) then
    v_doc := '';
  end if;
  if v_dev !~ '^[A-Za-z0-9:._-]{8,200}$' then
    v_dev := '';
  end if;
  if o.card_tries >= 8 then
    return json_build_object('ok', false, 'error', 'cartao_tentativas', 'order', public.ticket_order_json(o.id));
  end if;
  -- uma tentativa de cada vez; depois de uma tentativa sem resposta, espera o banco conferir (45 segundos)
  if o.card_tried_at is not null and o.card_tried_at > now() - (case when o.card_state = 'incerto' then interval '45 seconds' else interval '3 seconds' end) then
    return json_build_object('ok', false, 'error', 'aguarde', 'order', public.ticket_order_json(o.id));
  end if;
  select * into g from public.ticket_gateway_service();
  if g.url is null or g.chave is null then
    return json_build_object('ok', false, 'error', 'pagamento_indisponivel', 'order', public.ticket_order_json(o.id));
  end if;

  -- o pedido tem um Pix gerado: confere antes se ele não acabou de ser pago
  if o.gateway_order <> '' then
    perform public.ticket_order_sync(o.id, 0);
    select * into o from public.ticket_orders x where x.id = o.id;
    if o.status <> 'aguardando' then
      return json_build_object('ok', true, 'order', public.ticket_order_json(o.id));
    end if;
  end if;

  -- "cancel": o Pix aberto deste pedido. O serviço encerra esse Pix no Mercado Pago antes de cobrar o
  -- cartão, para ninguém pagar duas vezes.
  select * into r from public.ticket_http('POST', g.url || '/cartao', g.chave,
    (public.ticket_gateway_body(o.id, 0) - 'minutes'
     || jsonb_build_object('cents', o.total_cents + v_fee,
                           'try', o.card_tries, 'token', v_tok, 'method', v_met, 'installments', v_par::int,
                           'doc', v_doc, 'device', v_dev,
                           'cancel', case when o.gateway_order ~ '^ORD[0-9A-Z]{8,60}$' then o.gateway_order else '' end))::text,
    45000);
  v := coalesce(public.ticket_jsonb(r.content), '{}'::jsonb);
  v_st := coalesce(v ->> 'status', '');
  v_det := left(coalesce(v ->> 'status_detail', ''), 60);

  -- o serviço não deu uma resposta que decide
  if r.status <> 200 or v ->> 'ok' is distinct from 'true' or v_st = '' then
    -- sem resposta (ou resposta "não sei"): pode ser que o cartão tenha sido cobrado. O banco confere sozinho
    -- (o serviço manda conferir em seguida) e a pessoa espera antes de tentar de novo.
    v_unk := (r.status = 0 or r.status >= 500 or v ->> 'incerto' = 'true');
    update public.ticket_orders
      set card_tries = card_tries + 1, card_tried_at = now(),
          card_state = case when v_unk then 'incerto' else card_state end,
          gateway_error = left(case
            when r.status = 0 then 'Cartão: o serviço de pagamento não respondeu (' || r.content || ').'
            when r.status in (401, 403) then 'Cartão: o serviço de pagamento recusou a chave do banco. No admin, abra Pagamento e clique em Ligar de novo.'
            when coalesce(v ->> 'erro', '') <> '' then 'Cartão: ' || (v ->> 'erro')
            else 'Cartão: HTTP ' || r.status || ': ' || regexp_replace(r.content, '\s+', ' ', 'g') end, 600)
      where id = o.id;
    return json_build_object('ok', false, 'error', case when v_unk then 'incerto' else 'cartao_indisponivel' end,
                             'order', public.ticket_order_json(o.id));
  end if;

  -- o Pix deste pedido já tinha sido pago (o serviço viu isso ao tentar encerrar o Pix): nada foi cobrado no cartão
  if v_st = 'ja_pago' then
    perform public.ticket_order_sync(o.id, 0);
    return json_build_object('ok', true, 'order', public.ticket_order_json(o.id));
  end if;

  -- recusado: nada foi cobrado. O Pix antigo (se havia) foi encerrado, então a pessoa escolhe de novo como pagar.
  if v_st in ('failed', 'canceled', 'expired', 'refunded', 'charged_back') or coalesce(v ->> 'id', '') = '' then
    update public.ticket_orders
      set card_tries = card_tries + 1, card_tried_at = now(), card_state = 'recusado', card_error = v_det,
          pay_method = 'cartao', installments = v_par::int, card_brand = left(v_met, 32), card_fee_cents = 0,
          pix_text = '', gateway_order = '', gateway_charge = '', gateway_error = ''
      where id = o.id;
    return json_build_object('ok', false, 'error', 'recusado', 'detail', v_det, 'order', public.ticket_order_json(o.id));
  end if;

  -- a cobrança existe no Mercado Pago: o pedido passa a acompanhar essa cobrança
  update public.ticket_orders
    set card_tries = card_tries + 1, card_tried_at = now(), card_state = 'analise', card_error = '',
        pay_method = 'cartao', installments = v_par::int, card_brand = left(coalesce(nullif(v ->> 'method', ''), v_met), 32),
        card_fee_cents = v_fee,
        pix_text = '', gateway = 'mercadopago', gateway_env = coalesce(nullif(v ->> 'env', ''), 'producao'),
        gateway_order = v ->> 'id', gateway_charge = coalesce(v ->> 'payment_id', ''), gateway_error = ''
    where id = o.id;
  -- aprovado: cobrança "processed", deste pedido, com o valor inteiro pago (a taxa do cartão e os juros das parcelas vêm a mais)
  v_paid := case when (v ->> 'paid_cents') ~ '^[0-9]{1,9}$' then (v ->> 'paid_cents')::int else 0 end;
  if v_st = 'processed' and upper(coalesce(v ->> 'ref', '')) = o.code and v_paid >= o.total_cents + v_fee then
    perform public.ticket_order_paid(o.id, 'mercadopago', coalesce(v ->> 'payment_id', ''), v_paid, now());
    return json_build_object('ok', true, 'order', public.ticket_order_json(o.id));
  end if;
  -- em análise no Mercado Pago (pode levar de minutos a 2 dias úteis): os ingressos ficam reservados enquanto isso,
  -- e a conferência de minuto em minuto fecha o pedido quando o Mercado Pago decidir
  update public.ticket_orders
    set expires_at = greatest(expires_at, now() + interval '48 hours'), checked_at = now()
    where id = o.id;
  return json_build_object('ok', true, 'pending', true, 'order', public.ticket_order_json(o.id));
end;
$$;

create or replace function public.ticket_gateway_webhook(jsonb)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '20s'
as $$
declare
  v_gid text := upper(left(coalesce($1 ->> 'id', ''), 80));
  v_ref text := upper(left(coalesce($1 ->> 'ref', ''), 40));
  o     public.ticket_orders;
begin
  select x.* into o from public.ticket_orders x
    where (v_gid <> '' and x.gateway_order = v_gid) or (v_ref <> '' and x.code = v_ref)
    order by (x.gateway_order = v_gid) desc
    limit 1;
  if o.id is null then
    return json_build_object('ok', true);
  end if;
  if o.gateway_order = v_gid or v_gid !~ '^ORD[0-9A-Z]{8,60}$' then
    perform public.ticket_order_sync(o.id, 2);
  else
    -- aviso de uma cobrança que o banco não tinha registrado neste pedido (o pedido foi achado pelo código dele)
    perform public.ticket_order_adopt(o.id, v_gid);
  end if;
  return json_build_object('ok', true);
end;
$$;

create or replace function public.admin_ticket_orders(p_event uuid)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  return json_build_object(
    'ok', true,
    'orders', (
      select coalesce(json_agg(x.j order by x.created_at desc), '[]'::json)
      from (
        select o.created_at, json_build_object(
          'id', o.id, 'code', o.code,
          'status', case when o.status = 'aguardando' and o.expires_at <= now() then 'expirado' else o.status end,
          'total_cents', o.total_cents, 'created_at', o.created_at, 'expires_at', o.expires_at, 'paid_at', o.paid_at,
          'buyer_name', o.buyer_name, 'buyer_email', o.buyer_email, 'buyer_phone', o.buyer_phone,
          'buyer_cpf', case when o.buyer_cpf ~ '^[0-9]{11}$' then '***.' || substr(o.buyer_cpf, 4, 3) || '.' || substr(o.buyer_cpf, 7, 3) || '-**' else '' end,
          'gateway', o.gateway, 'gateway_env', o.gateway_env, 'gateway_order', o.gateway_order,
          'gateway_error', o.gateway_error, 'email_sent', o.email_sent_at is not null, 'note', o.note,
          'pay_method', o.pay_method, 'installments', o.installments, 'card_brand', o.card_brand,
          'card_state', o.card_state, 'card_error', o.card_error,
          'card_fee_cents', case when o.pay_method = 'cartao' and (o.status = 'pago' or o.card_state = 'analise') then o.card_fee_cents else 0 end,
          'items', (select coalesce(json_agg(json_build_object(
                      'name', i.type_name, 'quantity', i.quantity, 'unit_cents', i.unit_cents) order by i.position), '[]'::json)
                    from public.ticket_order_items i where i.order_id = o.id),
          'tickets', (select coalesce(json_agg(json_build_object(
                      'code', t.code, 'name', t.type_name, 'status', t.status, 'checked_in_at', t.checked_in_at)
                      order by t.seq, t.code), '[]'::json)
                    from public.tickets t where t.order_id = o.id)
        ) as j
        from public.ticket_orders o
        where o.event_id = p_event
        order by o.created_at desc
        limit 5000
      ) x)
  );
end;
$$;

create or replace function public.admin_ticket_gateway_get()
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.ticket_settings;
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  select * into s from public.ticket_settings x where x.id = 1;
  return json_build_object(
    'ok', true, 'pix_minutes', greatest(s.pix_minutes, 30), 'service_url', s.service_url,
    'card_enabled', s.card_enabled, 'card_installments', s.card_installments, 'card_ready', (s.card_public_key <> ''),
    -- quem paga a taxa do cartão (true = quem compra) e de quanto é a taxa, em centésimos de 1%
    'card_fee_buyer', s.card_fee_buyer, 'card_fee_bp', s.card_fee_bp,
    -- os juros das parcelas, como o Mercado Pago informou na última conferência (taxa 0 = sem juros para quem compra)
    'card_rates', s.card_rates, 'card_rates_at', s.card_rates_at,
    'linked', (s.service_url <> '' and exists (select 1 from vault.decrypted_secrets d
                 where d.name = 'pagamento_chave' and btrim(coalesce(d.decrypted_secret, '')) <> '')),
    'cron', exists (select 1 from pg_extension x where x.extname = 'pg_cron'));
end;
$$;

create or replace function public.admin_ticket_gateway_save(p json)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '30s'
as $$
declare
  v      jsonb := coalesce(p::jsonb, '{}'::jsonb);
  v_min  text := btrim(coalesce(v ->> 'pix_minutes', ''));
  v_url  text := regexp_replace(btrim(coalesce(v ->> 'service_url', '')), '/+$', '');
  v_key  text := btrim(coalesce(v ->> 'service_key', ''));
  v_card text := lower(btrim(coalesce(v ->> 'card_enabled', '')));
  v_inst text := btrim(coalesce(v ->> 'card_installments', ''));
  v_fbuy text := lower(btrim(coalesce(v ->> 'card_fee_buyer', '')));
  v_fbp  text := btrim(coalesce(v ->> 'card_fee_bp', ''));
  v_pub  text;
  v_sid  uuid;
  g      record;
  r      record;
  c      jsonb;
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if v ? 'pix_minutes' and (v_min !~ '^[0-9]{2,4}$' or v_min::int not between 30 and 1440) then
    return json_build_object('ok', false, 'error', 'prazo');
  end if;
  if v ? 'card_installments' and (v_inst !~ '^[0-9]{1,2}$' or v_inst::int not between 1 and 12) then
    return json_build_object('ok', false, 'error', 'parcelas');
  end if;
  if v ? 'card_enabled' and v_card not in ('true', 'false') then
    return json_build_object('ok', false, 'error', 'cartao');
  end if;
  -- taxa do cartão: de 0 a 20%; para ficar com quem compra, tem de ser maior que zero
  if (v ? 'card_fee_buyer' and v_fbuy not in ('true', 'false'))
     or (v ? 'card_fee_bp' and (v_fbp !~ '^[0-9]{1,4}$' or v_fbp::int not between 0 and 2000)) then
    return json_build_object('ok', false, 'error', 'taxa');
  end if;
  if v_fbuy = 'true' and (case when v ? 'card_fee_bp' then v_fbp::int
                               else (select s.card_fee_bp from public.ticket_settings s where s.id = 1) end) < 1 then
    return json_build_object('ok', false, 'error', 'taxa');
  end if;
  -- ligar o cartão: o formulário do cartão precisa da Public Key do Mercado Pago, que fica no serviço de
  -- pagamento. O banco pega de lá agora; se o serviço não tem, o cartão não liga.
  if v_card = 'true' then
    select * into g from public.ticket_gateway_service();
    if g.url is null or g.chave is null then
      return json_build_object('ok', false, 'error', 'desligado');
    end if;
    select * into r from public.ticket_http('GET', g.url || '/conta', g.chave, null, 20000);
    c := coalesce(public.ticket_jsonb(r.content), '{}'::jsonb);
    if r.status <> 200 or c ->> 'ok' is distinct from 'true' then
      return json_build_object('ok', false, 'error', case when c ->> 'erro' = 'token' then 'token' else 'servico' end);
    end if;
    v_pub := coalesce(c ->> 'public_key', '');
    if v_pub !~ '^[A-Za-z0-9_-]{20,120}$' then
      return json_build_object('ok', false, 'error', 'cartao_chave');
    end if;
  end if;
  if v ? 'service_url' or v ? 'service_key' then
    if v_url !~ '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?$' or length(v_url) > 300 then
      return json_build_object('ok', false, 'error', 'endereco');
    end if;
    if length(v_key) < 32 or length(v_key) > 300 or v_key ~ '\s' then
      return json_build_object('ok', false, 'error', 'chave');
    end if;
    select s.id into v_sid from vault.secrets s where s.name = 'pagamento_chave';
    if v_sid is null then
      perform vault.create_secret(v_key, 'pagamento_chave', 'Chave do serviço de pagamento (ingressos de eventos)');
    else
      perform vault.update_secret(v_sid, v_key);
    end if;
    update public.ticket_settings set service_url = v_url where id = 1;
  end if;
  if v ? 'pix_minutes' then
    update public.ticket_settings set pix_minutes = v_min::int where id = 1;
  end if;
  if v ? 'card_installments' then
    update public.ticket_settings set card_installments = v_inst::int where id = 1;
  end if;
  if v ? 'card_fee_bp' then
    update public.ticket_settings set card_fee_bp = v_fbp::int where id = 1;
  end if;
  if v ? 'card_fee_buyer' then
    update public.ticket_settings set card_fee_buyer = (v_fbuy = 'true') where id = 1;
  end if;
  if v_card = 'true' then
    update public.ticket_settings set card_enabled = true, card_public_key = v_pub where id = 1;
    -- o serviço trouxe também os juros das parcelas, como estão hoje na conta do Mercado Pago
    if jsonb_typeof(c -> 'juros') = 'array' and jsonb_array_length(public.ticket_card_rates(c -> 'juros')) > 0 then
      update public.ticket_settings set card_rates = public.ticket_card_rates(c -> 'juros'), card_rates_at = now() where id = 1;
    end if;
  elsif v_card = 'false' then
    update public.ticket_settings set card_enabled = false where id = 1;
  end if;
  return json_build_object('ok', true);
end;
$$;

create or replace function public.admin_ticket_gateway_test()
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '25s'
as $$
declare
  g record;
  r record;
  v jsonb;
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  select * into g from public.ticket_gateway_service();
  if g.url is null or g.chave is null then
    return json_build_object('ok', false, 'error', 'desligado');
  end if;
  select * into r from public.ticket_http('GET', g.url || '/conta', g.chave, null, 20000);
  v := coalesce(public.ticket_jsonb(r.content), '{}'::jsonb);
  if r.status = 200 and v ->> 'ok' = 'true' then
    -- a Public Key guardada aqui acompanha a do serviço (se a credencial for trocada lá, o teste atualiza aqui)
    if coalesce(v ->> 'public_key', '') ~ '^[A-Za-z0-9_-]{20,120}$' then
      update public.ticket_settings set card_public_key = v ->> 'public_key'
        where id = 1 and card_public_key is distinct from (v ->> 'public_key');
    end if;
    if jsonb_typeof(v -> 'juros') = 'array' and jsonb_array_length(public.ticket_card_rates(v -> 'juros')) > 0 then
      update public.ticket_settings set card_rates = public.ticket_card_rates(v -> 'juros'), card_rates_at = now() where id = 1;
    end if;
    return json_build_object('ok', true, 'env', coalesce(v ->> 'env', ''), 'account', coalesce(v ->> 'conta', ''),
                             'pix', case v ->> 'pix' when 'true' then true when 'false' then false end,
                             'card', (v ->> 'cartao' = 'true'),
                             'rates', (select s.card_rates from public.ticket_settings s where s.id = 1),
                             'rates_at', (select s.card_rates_at from public.ticket_settings s where s.id = 1));
  end if;
  -- "detail": o motivo que o serviço deu (ex.: o Mercado Pago não respondeu), para o admin entender
  return json_build_object('ok', false, 'http', r.status,
    'error', case when r.status = 0 then 'servico'
                  when r.status in (401, 403) then 'chave'
                  when v ->> 'erro' = 'token' then 'token'
                  else 'resposta' end,
    'detail', case when r.status not in (0, 401, 403) and coalesce(v ->> 'erro', '') not in ('', 'token')
                   then left(regexp_replace(v ->> 'erro', '\s+', ' ', 'g'), 300) else '' end);
end;
$$;

-- quem pode chamar o quê (só das funções acima)
revoke execute on function public.ticket_card_fee(int) from public, anon, authenticated;
revoke execute on function public.ticket_card_rates(jsonb) from public, anon, authenticated;
revoke execute on function public.ticket_order_json(uuid) from public, anon, authenticated;
revoke execute on function public.ticket_order_email(uuid) from public, anon, authenticated;
revoke execute on function public.ticket_order_paid(uuid, text, text, int, timestamptz) from public, anon, authenticated;
revoke execute on function public.ticket_order_sync(uuid, int) from public, anon, authenticated;
revoke execute on function public.ticket_order_adopt(uuid, text) from public, anon, authenticated;
revoke execute on function public.ticket_order_pix(text, text) from public;
revoke execute on function public.ticket_order_card(text, text, json) from public;
revoke execute on function public.ticket_gateway_webhook(jsonb) from public;
grant execute on function public.ticket_order_pix(text, text) to anon, authenticated;
grant execute on function public.ticket_order_card(text, text, json) to anon, authenticated;
grant execute on function public.ticket_gateway_webhook(jsonb) to anon, authenticated;
revoke execute on function public.admin_ticket_orders(uuid) from public, anon;
revoke execute on function public.admin_ticket_gateway_get() from public, anon;
revoke execute on function public.admin_ticket_gateway_save(json) from public, anon;
revoke execute on function public.admin_ticket_gateway_test() from public, anon;
grant execute on function public.admin_ticket_orders(uuid) to authenticated;
grant execute on function public.admin_ticket_gateway_get() to authenticated;
grant execute on function public.admin_ticket_gateway_save(json) to authenticated;
grant execute on function public.admin_ticket_gateway_test() to authenticated;
