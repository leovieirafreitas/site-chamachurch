-- =========================================================
-- Chama Church: Eventos e ingressos, troca do PagBank pelo Mercado Pago (31/12/2026)
--
-- Arquivo curto: só o que mudou em supabase/eventos.sql. Serve para o banco que JÁ tem os eventos
-- instalados. Só cria e atualiza: não apaga nenhuma tabela, nenhum pedido e nenhum ingresso.
-- Pode rodar de novo sem problema.
--
-- Como usar: Supabase do site, SQL Editor, colar tudo e clicar em Run.
-- (O editor pode pedir para confirmar por causa da troca de uma regra da tabela de pedidos:
-- a regra antiga sai e entra a nova, que aceita "mercadopago". Pode confirmar.)
-- =========================================================

-- Este arquivo é da troca para o Mercado Pago, de antes do cartão de crédito. No banco que já tem o cartão
-- (supabase/eventos-cartao.sql), ele não roda: voltaria as funções para a versão sem cartão.
do $$
begin
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'ticket_settings' and column_name = 'card_enabled') then
    raise exception 'Este arquivo é antigo (de antes do cartão de crédito) e não deve ser rodado neste banco. Para atualizar, use supabase/eventos.sql.';
  end if;
end;
$$;

-- instalação feita quando o pagamento era pelo PagBank: ganha o endereço do serviço e passa a aceitar o Mercado Pago
alter table public.ticket_settings add column if not exists service_url text not null default '' check (char_length(service_url) <= 300);
alter table public.ticket_orders alter column gateway set default 'mercadopago';
do $$
begin
  if exists (select 1 from pg_constraint c
             where c.conrelid = 'public.ticket_orders'::regclass and c.conname = 'ticket_orders_gateway_check'
               and pg_get_constraintdef(c.oid) not like '%mercadopago%') then
    alter table public.ticket_orders drop constraint ticket_orders_gateway_check;
    alter table public.ticket_orders add constraint ticket_orders_gateway_check
      check (gateway in ('mercadopago', 'pagbank', 'gratis', 'manual'));
  end if;
end;
$$;

create or replace function public.ticket_gateway_service(out url text, out chave text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  select nullif(btrim(s.service_url), '') into url from public.ticket_settings s where s.id = 1;
  select d.decrypted_secret into chave from vault.decrypted_secrets d where d.name = 'pagamento_chave' limit 1;
  chave := nullif(btrim(coalesce(chave, '')), '');
end;
$$;

create or replace function public.ticket_gateway_body(p_order uuid, p_minutes int)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  o       public.ticket_orders;
  e       public.ticket_events;
  v_name  text;
  v_first text;
begin
  select * into o from public.ticket_orders where id = p_order;
  select * into e from public.ticket_events where id = o.event_id;
  v_name := btrim(regexp_replace(o.buyer_name, '\s+', ' ', 'g'));
  v_first := split_part(v_name, ' ', 1);
  return jsonb_build_object(
    'ref', o.code, 'cents', o.total_cents, 'minutes', p_minutes, 'try', o.gateway_tries,
    'description', left('Ingresso: ' || e.title, 120),
    'email', o.buyer_email, 'cpf', o.buyer_cpf,
    'first_name', left(v_first, 60),
    'last_name', left(btrim(substr(v_name, char_length(v_first) + 1)), 60));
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

create or replace function public.ticket_order_create(p_token text, p_event uuid, p_items json)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '15s'
as $$
declare
  v_acc     uuid := public.ticket_account_from_token(p_token);
  a         public.ticket_accounts;
  e         public.ticket_events;
  t         public.ticket_types;
  v_state   text;
  v_minutes int;
  v_wanted  jsonb;
  v_keys    int;
  v_seen    int := 0;
  v_qty     int;
  v_left    int;
  v_total   bigint := 0;
  v_order   uuid;
  v_code    text;
  v_err     json;
begin
  if v_acc is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select * into a from public.ticket_accounts where id = v_acc;
  if not public.ticket_cpf_ok(a.cpf) then
    return json_build_object('ok', false, 'error', 'cpf');
  end if;
  select * into e from public.ticket_events x where x.id = p_event and x.active;
  if e.id is null then
    return json_build_object('ok', false, 'error', 'evento');
  end if;
  v_state := public.ticket_sales_state(e);
  if v_state <> 'aberto' then
    return json_build_object('ok', false, 'error', v_state);
  end if;
  if p_items is null or json_typeof(p_items) <> 'array' or json_array_length(p_items) not between 1 and 20 then
    return json_build_object('ok', false, 'error', 'itens');
  end if;
  -- soma as quantidades por tipo de ingresso
  select jsonb_object_agg(x.type, x.qty), count(*) into v_wanted, v_keys
  from (
    select lower(i ->> 'type') as type,
           sum(case when (i ->> 'qty') ~ '^[0-9]{1,3}$' then (i ->> 'qty')::int else 0 end)::int as qty
    from json_array_elements(p_items) i
    where lower(coalesce(i ->> 'type', '')) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    group by 1
  ) x
  where x.qty > 0;
  if v_wanted is null then
    return json_build_object('ok', false, 'error', 'itens');
  end if;
  if (select count(*) from public.ticket_orders o where o.account_id = v_acc and o.created_at > now() - interval '1 hour') >= 12 then
    return json_build_object('ok', false, 'error', 'muitos_pedidos');
  end if;
  select s.pix_minutes into v_minutes from public.ticket_settings s where s.id = 1;
  -- o Mercado Pago só aceita Pix com prazo de 30 minutos ou mais
  v_minutes := greatest(coalesce(v_minutes, 30), 30);

  -- daqui para baixo, qualquer problema desfaz tudo (inclusive o cancelamento do pedido anterior)
  begin
    -- pedido anterior deste evento que ainda não foi pago: sai, e os ingressos dele voltam para a venda
    update public.ticket_orders
      set status = 'cancelado', final_at = case when gateway_order = '' then now() else final_at end
      where account_id = v_acc and event_id = e.id and status = 'aguardando';

    -- trava os ingressos pedidos (sempre na mesma ordem), para duas compras ao mesmo tempo não venderem o mesmo lugar
    for t in select * from public.ticket_types x
             where x.event_id = e.id and x.id::text in (select jsonb_object_keys(v_wanted))
             order by x.id for update loop
      v_seen := v_seen + 1;
      v_qty := (v_wanted ->> t.id::text)::int;
      if not t.active then
        v_err := json_build_object('ok', false, 'error', 'indisponivel', 'type', t.id);
        raise exception using errcode = 'TK001';
      end if;
      if v_qty > t.max_per_order then
        v_err := json_build_object('ok', false, 'error', 'limite', 'type', t.id, 'max', t.max_per_order);
        raise exception using errcode = 'TK001';
      end if;
      v_left := public.ticket_left(t.id);
      if v_left is not null and v_left < v_qty then
        v_err := json_build_object('ok', false, 'error', 'esgotado', 'type', t.id, 'left', v_left);
        raise exception using errcode = 'TK001';
      end if;
      v_total := v_total + t.price_cents::bigint * v_qty;
    end loop;
    if v_seen <> v_keys or v_total > 100000000 then
      v_err := json_build_object('ok', false, 'error', 'itens');
      raise exception using errcode = 'TK001';
    end if;
    -- no máximo 50 ingressos num pedido só (cada um vira uma página do PDF)
    if (select sum(x.value::int) from jsonb_each_text(v_wanted) x) > 50 then
      v_err := json_build_object('ok', false, 'error', 'limite_pedido', 'max', 50);
      raise exception using errcode = 'TK001';
    end if;

    loop
      v_code := public.ticket_rand_code(8);
      exit when not exists (select 1 from public.ticket_orders o where o.code = v_code);
    end loop;
    insert into public.ticket_orders (code, account_id, event_id, total_cents, buyer_name, buyer_email, buyer_cpf, buyer_phone,
                                      expires_at, gateway)
    values (v_code, v_acc, e.id, v_total::int, a.name, a.email, a.cpf, a.phone,
            now() + make_interval(mins => v_minutes), case when v_total = 0 then 'gratis' else 'mercadopago' end)
    returning id into v_order;
    insert into public.ticket_order_items (order_id, type_id, position, type_name, unit_cents, quantity)
    select v_order, x.id, row_number() over (order by x.position, x.created_at)::int, x.name, x.price_cents,
           (v_wanted ->> x.id::text)::int
    from public.ticket_types x
    where x.event_id = e.id and x.id::text in (select jsonb_object_keys(v_wanted));
  exception when sqlstate 'TK001' then
    return v_err;
  end;

  if v_total = 0 then
    perform public.ticket_order_paid(v_order, 'gratis', '', 0, now());
  end if;
  return json_build_object('ok', true, 'code', v_code, 'order', public.ticket_order_json(v_order));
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
        gateway_tries = gateway_tries + 1, gateway_tried_at = now(), gateway_error = ''
    where id = o.id;
  return json_build_object('ok', true, 'order', public.ticket_order_json(o.id));
end;
$$;

create or replace function public.ticket_order_cancel(p_token text, p_code text)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '20s'
as $$
declare
  v_acc uuid := public.ticket_account_from_token(p_token);
  v_id  uuid;
begin
  if v_acc is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select o.id into v_id from public.ticket_orders o
    where o.code = upper(btrim(coalesce(p_code, ''))) and o.account_id = v_acc
    for update;
  if v_id is null then
    return json_build_object('ok', false, 'error', 'pedido');
  end if;
  -- antes de cancelar, confere se o Pix não acabou de ser pago
  perform public.ticket_order_sync(v_id, 0);
  -- com cobrança criada no Mercado Pago, o pedido continua sendo conferido até o prazo: se o Pix for pago
  -- mesmo depois de cancelado, o pedido volta a valer
  update public.ticket_orders
    set status = 'cancelado', final_at = case when gateway_order = '' then now() else final_at end
    where id = v_id and status = 'aguardando';
  return json_build_object('ok', true, 'order', public.ticket_order_json(v_id));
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
  v_gid text := left(coalesce($1 ->> 'id', ''), 80);
  v_ref text := upper(left(coalesce($1 ->> 'ref', ''), 40));
  v_id  uuid;
begin
  select o.id into v_id from public.ticket_orders o
    where (v_gid <> '' and o.gateway_order = v_gid) or (v_ref <> '' and o.code = v_ref)
    order by (o.gateway_order = v_gid) desc
    limit 1;
  if v_id is not null then
    perform public.ticket_order_sync(v_id, 2);
  end if;
  return json_build_object('ok', true);
end;
$$;

create or replace function public.admin_ticket_order_action(p_order uuid, p_action text, p_note text default '')
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '20s'
as $$
declare
  o      public.ticket_orders;
  i      public.ticket_order_items;
  v_left int;
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  select * into o from public.ticket_orders x where x.id = p_order for update;
  if o.id is null then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  if p_action = 'conferir' then
    -- pedido já encerrado sem pagamento: abre de novo só para esta consulta.
    -- Pedido que foi pago e o admin cancelou fica como está: o Mercado Pago ainda responde "pago" enquanto o
    -- estorno não é feito, e a consulta traria o pedido de volta sem ninguém pedir.
    if o.status <> 'pago' and o.final_at is not null and o.gateway_order <> '' and o.paid_at is null then
      update public.ticket_orders set final_at = null where id = o.id;
    end if;
    perform public.ticket_order_sync(o.id, 0);
  elsif p_action = 'confirmar' then
    if o.status <> 'pago' then
      -- o pedido não está mais segurando os ingressos: só confirma se ainda sobra quantidade
      if not (o.status = 'aguardando' and o.expires_at > now()) then
        for i in select x.* from public.ticket_order_items x where x.order_id = o.id order by x.type_id loop
          perform 1 from public.ticket_types t where t.id = i.type_id for update;
          v_left := public.ticket_left(i.type_id);
          if v_left is not null and v_left < i.quantity then
            return json_build_object('ok', false, 'error', 'esgotado',
              'type_name', i.type_name, 'left', v_left, 'wanted', i.quantity);
          end if;
        end loop;
      end if;
      if o.paid_at is not null then
        -- já tinha sido pago: volta a valer com os mesmos dados do pagamento (quando, quanto e por onde)
        update public.ticket_orders
          set note = left(btrim(coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Cancelamento desfeito pelo admin')), 300)
          where id = o.id;
        perform public.ticket_order_paid(o.id, '', '', coalesce(o.paid_cents, o.total_cents), o.paid_at);
      else
        update public.ticket_orders
          set note = left(btrim(coalesce(nullif(btrim(coalesce(p_note, '')), ''), 'Confirmado à mão pelo admin')), 300)
          where id = o.id;
        perform public.ticket_order_paid(o.id, 'manual', '', o.total_cents, now());
      end if;
    end if;
  elsif p_action = 'cancelar' then
    update public.ticket_orders
      set status = 'cancelado', note = left(btrim(coalesce(nullif(btrim(coalesce(p_note, '')), ''), note)), 300),
          final_at = case when o.status = 'pago' or gateway_order = '' then coalesce(final_at, now()) else final_at end
      where id = o.id;
    update public.tickets set status = 'cancelado' where order_id = o.id;
  elsif p_action = 'reenviar' then
    if o.status <> 'pago' then
      return json_build_object('ok', false, 'error', 'nao_pago');
    end if;
    if not public.ticket_order_email(o.id) then
      return json_build_object('ok', false, 'error', 'envio');
    end if;
  else
    return json_build_object('ok', false, 'error', 'acao');
  end if;
  return json_build_object('ok', true,
    'status', (select case when x.status = 'aguardando' and x.expires_at <= now() then 'expirado' else x.status end
               from public.ticket_orders x where x.id = o.id));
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
as $$
declare
  v     jsonb := coalesce(p::jsonb, '{}'::jsonb);
  v_min text := btrim(coalesce(v ->> 'pix_minutes', ''));
  v_url text := regexp_replace(btrim(coalesce(v ->> 'service_url', '')), '/+$', '');
  v_key text := btrim(coalesce(v ->> 'service_key', ''));
  v_sid uuid;
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if v ? 'pix_minutes' and (v_min !~ '^[0-9]{2,4}$' or v_min::int not between 30 and 1440) then
    return json_build_object('ok', false, 'error', 'prazo');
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
    return json_build_object('ok', true, 'env', coalesce(v ->> 'env', ''), 'account', coalesce(v ->> 'conta', ''),
                             'pix', case v ->> 'pix' when 'true' then true when 'false' then false end);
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
revoke execute on function public.ticket_gateway_service() from public, anon, authenticated;
revoke execute on function public.ticket_gateway_body(uuid, int) from public, anon, authenticated;
revoke execute on function public.ticket_order_sync(uuid, int) from public, anon, authenticated;
revoke execute on function public.ticket_order_create(text, uuid, json) from public;
revoke execute on function public.ticket_order_pix(text, text) from public;
revoke execute on function public.ticket_order_cancel(text, text) from public;
revoke execute on function public.ticket_gateway_webhook(jsonb) from public;
grant execute on function public.ticket_order_create(text, uuid, json) to anon, authenticated;
grant execute on function public.ticket_order_pix(text, text) to anon, authenticated;
grant execute on function public.ticket_order_cancel(text, text) to anon, authenticated;
grant execute on function public.ticket_gateway_webhook(jsonb) to anon, authenticated;
revoke execute on function public.admin_ticket_order_action(uuid, text, text) from public, anon;
revoke execute on function public.admin_ticket_gateway_get() from public, anon;
revoke execute on function public.admin_ticket_gateway_save(json) from public, anon;
revoke execute on function public.admin_ticket_gateway_test() from public, anon;
grant execute on function public.admin_ticket_order_action(uuid, text, text) to authenticated;
grant execute on function public.admin_ticket_gateway_get() to authenticated;
grant execute on function public.admin_ticket_gateway_save(json) to authenticated;
grant execute on function public.admin_ticket_gateway_test() to authenticated;

-- instalação feita quando o pagamento era pelo PagBank: as funções daquela época não são mais usadas.
-- Elas continuam no banco (este arquivo não apaga nada), mas ninguém de fora consegue chamar.
do $$
declare
  f text;
begin
  foreach f in array array['public.ticket_pagbank_webhook(jsonb)', 'public.ticket_gateway(text)',
                           'public.ticket_pix_text(jsonb)', 'public.ticket_pix_body(uuid, text, text)'] loop
    if to_regprocedure(f) is not null then
      execute 'revoke execute on function ' || f || ' from public, anon, authenticated';
    end if;
  end loop;
end;
$$;
