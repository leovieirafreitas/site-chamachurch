-- =========================================================
-- Chama Church: eventos com venda de ingresso (/eventos)
--
-- ticket_events      : cada evento (capa, descrição, data, local, publicado ou rascunho).
-- ticket_types       : os ingressos de cada evento (nome, descrição, preço, quantidade).
-- ticket_accounts    : a conta de quem compra. NÃO é a Área do Membro: é qualquer pessoa,
--                      de qualquer igreja. Entra com e-mail e senha; o e-mail é confirmado
--                      por um código de 6 números.
-- ticket_orders      : os pedidos (aguardando, pago, expirado, cancelado) e a cobrança no Mercado Pago
--                      (Pix ou cartão de crédito).
-- ticket_order_items : o que tem em cada pedido.
-- tickets            : cada ingresso emitido (um por pessoa), criado quando o pedido é pago.
--                      Cada um tem um código de 12 letras e números, que vai no QR code.
-- ticket_settings    : endereço do serviço de pagamento, prazo do Pix e as regras do cartão (aceita ou não,
--                      até quantas parcelas).
--
-- Quem vê o quê:
--   visitante (página /eventos) -> só tickets_events() e tickets_event(): o que está publicado.
--   comprador (com a conta)     -> só a própria conta, os próprios pedidos e ingressos (ticket_*).
--   admin (painel /admin)       -> tudo, pelas funções admin_ticket_*.
--   Ninguém lê contas, pedidos ou ingressos direto nas tabelas.
--
-- Pagamento: Pix ou cartão de crédito, pelo Mercado Pago. O banco NÃO guarda as credenciais do Mercado Pago e não fala direto
--   com ele: quem fala é o serviço de pagamento (pasta pagamento/ do site, no Easypanel), e é lá, nas
--   variáveis do serviço, que as credenciais ficam. Aqui ficam só o endereço do serviço e a chave que
--   ele exige de quem o chama (no cofre do Supabase, com o nome pagamento_chave). Os dois são gravados
--   pelo admin (Eventos e ingressos -> Pagamento -> Ligar). O site nunca vê nada disso.
--   O pedido só vira "pago" depois que o banco pergunta (pelo serviço) e o Mercado Pago responde que
--   o valor certo foi pago: o aviso que chega de fora (webhook) só serve de gatilho para essa pergunta.
--   Cartão: o número do cartão nunca passa por aqui nem pelo site. A pessoa digita no formulário do próprio
--   Mercado Pago, que devolve um código descartável (token); é esse código que chega ao banco e vai para o
--   serviço cobrar. O admin escolhe até quantas parcelas; os juros das parcelas são de quem compra (regra
--   da conta do Mercado Pago), então o valor cobrado aqui é sempre o preço do ingresso.
--
-- Ingresso: tem uma página própria (/eventos/ingresso/?c=CODIGO) e um PDF com QR code, montado aqui
--   mesmo no banco (ticket_pdf_*). O PDF vai anexado no e-mail de confirmação e dá para baixar no site.
--   Na portaria, o admin lê o QR code (admin_ticket_checkin) e a entrada fica marcada.
--
-- Rode depois de schema.sql, membros.sql e membros-email.sql (usa is_admin, touch_updated_at,
-- member_hash, send_email, email_layout, email_button e html_esc). Pode rodar mais de uma vez.
-- Só cria e atualiza: não apaga nada. (A única troca é a regra da coluna gateway de ticket_orders,
-- que passou a aceitar o Mercado Pago.)
-- =========================================================

-- ---------- tabelas ----------
create table if not exists public.ticket_events (
  id          uuid primary key default gen_random_uuid(),
  position    int not null default 0,
  slug        text not null unique check (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and char_length(slug) between 2 and 80),
  title       text not null check (char_length(btrim(title)) between 1 and 120),
  summary     text not null default '' check (char_length(summary) <= 200),       -- frase curta embaixo do título
  description text not null default '' check (char_length(description) <= 8000),
  cover_url   text not null default '' check (char_length(cover_url) <= 600),
  starts_at   timestamptz,                                                        -- quando começa
  ends_at     timestamptz,                                                        -- quando termina (opcional)
  when_text   text not null default '' check (char_length(when_text) <= 120),     -- data escrita à mão (opcional)
  venue       text not null default '' check (char_length(venue) <= 120),         -- nome do local
  address     text not null default '' check (char_length(address) <= 200),
  maps_url    text not null default '' check (char_length(maps_url) <= 600),
  group_url   text not null default '' check (char_length(group_url) <= 300),      -- link do grupo do WhatsApp do evento: só quem pagou recebe
  sales_start timestamptz,                                                        -- vendas a partir de (vazio = já)
  sales_end   timestamptz,                                                        -- vendas até (vazio = fim do evento)
  active      boolean not null default false,                                     -- publicado
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint ticket_events_datas check (ends_at is null or starts_at is null or ends_at >= starts_at)
);

create table if not exists public.ticket_types (
  id            uuid primary key default gen_random_uuid(),
  event_id      uuid not null references public.ticket_events (id) on delete cascade,
  position      int not null default 0,
  name          text not null check (char_length(btrim(name)) between 1 and 80),
  description   text not null default '' check (char_length(description) <= 300),
  price_cents   int not null check (price_cents between 0 and 10000000),
  quantity      int check (quantity is null or quantity between 0 and 1000000),   -- quantos existem (vazio = sem limite)
  max_per_order int not null default 10 check (max_per_order between 1 and 50),
  active        boolean not null default true,                                    -- à venda
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists ticket_types_event_idx on public.ticket_types (event_id);

create table if not exists public.ticket_accounts (
  id              uuid primary key default gen_random_uuid(),
  name            text not null check (char_length(btrim(name)) between 3 and 120),
  email           text not null unique check (email = lower(email)),
  cpf             text not null default '' check (cpf = '' or cpf ~ '^[0-9]{11}$'),
  phone           text not null default '' check (phone = '' or phone ~ '^[0-9]{10,13}$'),
  pass_hash       text not null,
  confirmed_at    timestamptz,             -- e-mail confirmado pelo código
  active          boolean not null default true,
  failed_attempts int not null default 0,
  locked_until    timestamptz,
  last_login_at   timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create table if not exists public.ticket_sessions (
  token_hash   text primary key,
  account_id   uuid not null references public.ticket_accounts (id) on delete cascade,
  created_at   timestamptz not null default now(),
  expires_at   timestamptz not null,
  last_seen_at timestamptz
);
create index if not exists ticket_sessions_account_idx on public.ticket_sessions (account_id);

-- códigos de 6 números por e-mail: 'confirmar' (conta nova) e 'senha' (esqueci a senha)
create table if not exists public.ticket_email_codes (
  email           text not null check (email = lower(email)),
  purpose         text not null check (purpose in ('confirmar', 'senha')),
  code_hash       text,
  code_expires_at timestamptz,
  failed_attempts int not null default 0,
  locked_until    timestamptz,
  updated_at      timestamptz not null default now(),
  primary key (email, purpose)
);

-- pedidos de código e tentativas erradas (para limitar abuso)
create table if not exists public.ticket_requests (
  id         bigint generated always as identity primary key,
  kind       text not null check (kind in ('codigo', 'tentativa')),
  ip_hash    text not null,
  email      text not null default '',
  ok         boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ticket_requests_email_idx on public.ticket_requests (kind, email, created_at);
create index if not exists ticket_requests_ip_idx on public.ticket_requests (kind, ip_hash, created_at);

create table if not exists public.ticket_orders (
  id               uuid primary key default gen_random_uuid(),
  code             text not null unique,            -- código curto do pedido (ex.: K7M3Q9XA)
  account_id       uuid not null references public.ticket_accounts (id) on delete restrict,
  event_id         uuid not null references public.ticket_events (id) on delete restrict,
  status           text not null default 'aguardando' check (status in ('aguardando', 'pago', 'expirado', 'cancelado')),
  total_cents      int not null check (total_cents >= 0),
  buyer_name       text not null,
  buyer_email      text not null,
  buyer_cpf        text not null default '',
  buyer_phone      text not null default '',
  expires_at       timestamptz not null,            -- até quando os ingressos ficam reservados (prazo do Pix)
  gateway          text not null default 'mercadopago' check (gateway in ('mercadopago', 'pagbank', 'gratis', 'manual')),
  gateway_env      text not null default '',        -- sandbox ou producao: onde a cobrança foi criada
  gateway_order    text not null default '',        -- ORD... : o pedido no Mercado Pago
  gateway_charge   text not null default '',        -- PAY... : o pagamento (Pix) dentro do pedido
  gateway_error    text not null default '',        -- último erro ao gerar o Pix (para o admin entender)
  gateway_tries    int not null default 0,
  gateway_tried_at timestamptz,
  pix_text         text not null default '',        -- Pix copia e cola
  pay_method       text not null default '' check (pay_method in ('', 'pix', 'cartao')),   -- como foi (ou está sendo) pago
  installments     int not null default 0,          -- cartão: em quantas parcelas
  card_brand       text not null default '',        -- cartão: a bandeira (visa, master, elo...)
  card_state       text not null default '' check (card_state in ('', 'analise', 'recusado', 'incerto')),   -- cartão: como ficou a última tentativa
  card_error       text not null default '',        -- cartão: o motivo da última recusa, como o Mercado Pago chama
  card_tries       int not null default 0,
  card_tried_at    timestamptz,
  card_fee_cents   int not null default 0 check (card_fee_cents >= 0),   -- cartão: a taxa do cartão somada ao valor (quando ela fica com quem compra)
  paid_at          timestamptz,
  paid_cents       int,
  checked_at       timestamptz,                     -- última consulta ao Mercado Pago
  final_at         timestamptz,                     -- pedido encerrado: não precisa mais consultar o Mercado Pago
  email_sent_at    timestamptz,                     -- e-mail de confirmação enviado
  email_tries      int not null default 0,
  note             text not null default '' check (char_length(note) <= 300),   -- anotação do admin
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index if not exists ticket_orders_account_idx on public.ticket_orders (account_id, created_at desc);
create index if not exists ticket_orders_event_idx on public.ticket_orders (event_id, created_at desc);
create index if not exists ticket_orders_abertos_idx on public.ticket_orders (checked_at) where final_at is null;
create index if not exists ticket_orders_gateway_idx on public.ticket_orders (gateway_order) where gateway_order <> '';

create table if not exists public.ticket_order_items (
  id         uuid primary key default gen_random_uuid(),
  order_id   uuid not null references public.ticket_orders (id) on delete cascade,
  type_id    uuid not null references public.ticket_types (id) on delete restrict,
  position   int not null default 0,
  type_name  text not null,
  unit_cents int not null check (unit_cents >= 0),
  quantity   int not null check (quantity between 1 and 50)
);
create index if not exists ticket_order_items_order_idx on public.ticket_order_items (order_id);
create index if not exists ticket_order_items_type_idx on public.ticket_order_items (type_id);

create table if not exists public.tickets (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,               -- código do ingresso (vai no QR code)
  order_id      uuid not null references public.ticket_orders (id) on delete cascade,
  event_id      uuid not null references public.ticket_events (id) on delete restrict,
  type_id       uuid not null references public.ticket_types (id) on delete restrict,
  type_name     text not null,
  seq           int not null default 1,             -- 1º, 2º, 3º ingresso do pedido
  status        text not null default 'valido' check (status in ('valido', 'cancelado')),
  checked_in_at timestamptz,                        -- entrou no evento
  checked_in_by text not null default '',
  created_at    timestamptz not null default now()
);
create index if not exists tickets_order_idx on public.tickets (order_id);
create index if not exists tickets_event_idx on public.tickets (event_id);

create table if not exists public.ticket_settings (
  id          smallint primary key default 1 check (id = 1),
  gateway_env text not null default 'sandbox' check (gateway_env in ('sandbox', 'producao')),     -- sem uso (era do PagBank)
  pix_minutes int not null default 30 check (pix_minutes between 10 and 1440),                    -- o admin só aceita de 30 em diante
  pix_shape   text not null default 'charges' check (pix_shape in ('charges', 'qr_codes')),       -- sem uso (era do PagBank)
  notify_url  text not null default '' check (char_length(notify_url) <= 600),                    -- sem uso (era do PagBank)
  service_url text not null default '' check (char_length(service_url) <= 300),                   -- endereço do serviço de pagamento
  card_enabled      boolean not null default false,                                               -- aceita cartão de crédito
  card_installments int not null default 12 check (card_installments between 1 and 12),           -- até quantas parcelas
  card_public_key   text not null default '' check (char_length(card_public_key) <= 120),         -- Public Key do Mercado Pago (o formulário do cartão usa no navegador)
  card_fee_buyer    boolean not null default false,                                               -- a taxa do cartão fica com quem compra (o site soma ao valor)
  card_fee_bp       int not null default 498 check (card_fee_bp between 0 and 2000),              -- a taxa do Mercado Pago no cartão, em centésimos de 1% (498 = 4,98%)
  card_rates        jsonb not null default '[]'::jsonb,                                           -- juros que o Mercado Pago soma para quem compra, por número de parcelas (última conferência)
  card_rates_at     timestamptz,                                                                  -- quando foi essa conferência
  updated_at  timestamptz not null default now()
);
insert into public.ticket_settings (id) values (1) on conflict (id) do nothing;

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

-- instalação feita antes do grupo do WhatsApp do evento: ganha a coluna do link
alter table public.ticket_events add column if not exists group_url text not null default '' check (char_length(group_url) <= 300);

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

create or replace trigger touch_updated_at before update on public.ticket_events
  for each row execute function public.touch_updated_at();
create or replace trigger touch_updated_at before update on public.ticket_types
  for each row execute function public.touch_updated_at();
create or replace trigger touch_updated_at before update on public.ticket_accounts
  for each row execute function public.touch_updated_at();
create or replace trigger touch_updated_at before update on public.ticket_orders
  for each row execute function public.touch_updated_at();
create or replace trigger touch_updated_at before update on public.ticket_settings
  for each row execute function public.touch_updated_at();

-- ---------- segurança ----------
-- O público não toca em nenhuma tabela. O admin mexe direto só em eventos e ingressos (para excluir);
-- contas, sessões, pedidos e ingressos emitidos só passam pelas funções.
revoke all on public.ticket_events, public.ticket_types, public.ticket_accounts, public.ticket_sessions,
              public.ticket_email_codes, public.ticket_requests, public.ticket_orders,
              public.ticket_order_items, public.tickets, public.ticket_settings from anon, authenticated;
grant select, insert, update, delete on public.ticket_events, public.ticket_types to authenticated;

alter table public.ticket_events      enable row level security;
alter table public.ticket_types       enable row level security;
alter table public.ticket_accounts    enable row level security;
alter table public.ticket_sessions    enable row level security;
alter table public.ticket_email_codes enable row level security;
alter table public.ticket_requests    enable row level security;
alter table public.ticket_orders      enable row level security;
alter table public.ticket_order_items enable row level security;
alter table public.tickets            enable row level security;
alter table public.ticket_settings    enable row level security;

do $$
declare t text;
begin
  foreach t in array array['ticket_events', 'ticket_types'] loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = 'admin gerencia') then
      execute format('create policy "admin gerencia" on public.%I for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()))', t);
    end if;
  end loop;
end $$;

-- =========================================================
-- FUNÇÕES INTERNAS
-- =========================================================

-- de que rede veio o pedido (guardado embaralhado, só para contar tentativas)
create or replace function public.ticket_ip_hash()
returns text
language sql
stable
set search_path = ''
as $$
  select public.member_hash('ip:' || coalesce(split_part(nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for', ',', 1), ''));
$$;

-- código sorteado, sem letras e números que se confundem (I, O, 0, 1)
create or replace function public.ticket_rand_code(p_len int)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_abc   constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(p_len);
  v_out   text := '';
begin
  for i in 0 .. p_len - 1 loop
    v_out := v_out || substr(v_abc, (get_byte(v_bytes, i) % 32) + 1, 1);
  end loop;
  return v_out;
end;
$$;

-- CPF com os dois dígitos de conferência certos
create or replace function public.ticket_cpf_ok(p text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  v  text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
  s  int;
  d1 int;
  d2 int;
begin
  if v !~ '^[0-9]{11}$' or v = repeat(left(v, 1), 11) then
    return false;
  end if;
  s := 0;
  for i in 1 .. 9 loop s := s + substr(v, i, 1)::int * (11 - i); end loop;
  d1 := (s * 10) % 11;
  if d1 = 10 then d1 := 0; end if;
  s := 0;
  for i in 1 .. 10 loop s := s + substr(v, i, 1)::int * (12 - i); end loop;
  d2 := (s * 10) % 11;
  if d2 = 10 then d2 := 0; end if;
  return d1 = substr(v, 10, 1)::int and d2 = substr(v, 11, 1)::int;
end;
$$;

-- "Conferência Despertar Profético" -> "conferencia-despertar-profetico" (o fim do endereço da página)
create or replace function public.ticket_slug(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select trim(both '-' from left(trim(both '-' from regexp_replace(
    lower(translate(coalesce(p, ''),
      'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
      'aaaaaeeeeiiiiooooouuuucnaaaaaeeeeiiiiooooouuuucn')),
    '[^a-z0-9]+', '-', 'g')), 80));
$$;

-- R$ 1.234,56
create or replace function public.ticket_money(p_cents bigint)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'R$ ' || replace(replace(replace(to_char(coalesce(p_cents, 0) / 100.0, 'FM999G999G990D00'), ',', '#'), '.', ','), '#', '.');
$$;

-- quando é o evento, por extenso (hora de Manaus), para os e-mails
create or replace function public.ticket_when(e public.ticket_events)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when e.when_text <> '' then e.when_text
    when e.starts_at is null then ''
    else to_char(e.starts_at at time zone 'America/Manaus', 'DD/MM/YYYY') || ', às '
      || to_char(e.starts_at at time zone 'America/Manaus', 'HH24"h"MI')
  end;
$$;

-- as vendas estão abertas agora?
create or replace function public.ticket_sales_state(e public.ticket_events)
returns text
language sql
stable
set search_path = ''
as $$
  select case
    when not e.active then 'fechado'
    when e.sales_start is not null and now() < e.sales_start then 'em_breve'
    when now() > coalesce(e.sales_end, e.ends_at, e.starts_at, 'infinity'::timestamptz) then 'encerrado'
    else 'aberto'
  end;
$$;

-- quantos ingressos de um tipo ainda dá para vender (null = sem limite).
-- Conta os pagos e os reservados por pedidos que ainda estão no prazo do Pix.
create or replace function public.ticket_left(p_type uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select case when t.quantity is null then null else greatest(0, t.quantity - coalesce((
    select sum(i.quantity)
    from public.ticket_order_items i
    join public.ticket_orders o on o.id = i.order_id
    where i.type_id = t.id
      and (o.status = 'pago' or (o.status = 'aguardando' and o.expires_at > now()))
  ), 0))::int end
  from public.ticket_types t
  where t.id = p_type;
$$;

-- a conta de quem está com a sessão (só conta confirmada e ativa)
create or replace function public.ticket_account_from_token(p_token text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.account_id
  from public.ticket_sessions s
  join public.ticket_accounts a on a.id = s.account_id
  where s.token_hash = public.member_hash(p_token)
    and s.expires_at > now()
    and a.active
    and a.confirmed_at is not null;
$$;

-- abre uma sessão de 30 dias e devolve o token (o banco guarda só o "hash" dele)
create or replace function public.ticket_session_new(p_account uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  insert into public.ticket_sessions (token_hash, account_id, expires_at)
  values (public.member_hash(v_token), p_account, now() + interval '30 days');
  update public.ticket_accounts
    set last_login_at = now(), failed_attempts = 0, locked_until = null
    where id = p_account;
  return v_token;
end;
$$;

-- manda um código de 6 números por e-mail. p_purpose: 'confirmar' ou 'senha'.
-- Limites: 1 por minuto e 6 por hora por e-mail; 40 por hora por rede; 300 por hora no total.
create or replace function public.ticket_send_code(p_email text, p_purpose text, p_name text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ip     text := public.ticket_ip_hash();
  v_last   timestamptz;
  v_req    bigint;
  v_locked timestamptz;
  v_code   text;
  v_first  text := split_part(btrim(coalesce(p_name, '')), ' ', 1);
  v_hello  text;
  v_what   text;
  v_body   text;
  v_text   text;
begin
  if (select count(*) from public.ticket_requests r
      where r.kind = 'codigo' and r.ok and r.created_at > now() - interval '1 hour') >= 300
     or (select count(*) from public.ticket_requests r
         where r.kind = 'codigo' and r.ip_hash = v_ip and r.created_at > now() - interval '1 hour') >= 40 then
    return json_build_object('ok', false, 'error', 'muitos_pedidos');
  end if;
  -- um envio que falhou há mais de 10 segundos não segura o próximo pedido
  select max(r.created_at) into v_last from public.ticket_requests r
    where r.kind = 'codigo' and r.email = p_email
      and r.created_at > now() - interval '60 seconds'
      and (r.ok or r.created_at > now() - interval '10 seconds');
  if v_last is not null then
    return json_build_object('ok', false, 'error', 'aguarde',
      'wait', greatest(1, ceil(60 - extract(epoch from now() - v_last)))::int);
  end if;
  if (select count(*) from public.ticket_requests r
      where r.kind = 'codigo' and r.email = p_email and r.created_at > now() - interval '1 hour') >= 6 then
    return json_build_object('ok', false, 'error', 'muitos_pedidos');
  end if;
  select c.locked_until into v_locked from public.ticket_email_codes c
    where c.email = p_email and c.purpose = p_purpose;
  if v_locked is not null and v_locked > now() then
    return json_build_object('ok', false, 'error', 'bloqueado');
  end if;

  insert into public.ticket_requests (kind, ip_hash, email) values ('codigo', v_ip, p_email) returning id into v_req;

  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into public.ticket_email_codes (email, purpose, code_hash, code_expires_at, failed_attempts, locked_until, updated_at)
  values (p_email, p_purpose, extensions.crypt(v_code, extensions.gen_salt('bf', 8)), now() + interval '15 minutes', 0, null, now())
  on conflict (email, purpose) do update
    set code_hash = excluded.code_hash, code_expires_at = excluded.code_expires_at,
        failed_attempts = 0, locked_until = null, updated_at = now();

  v_hello := case when v_first = '' then 'Olá!' else 'Olá, ' || v_first || '!' end;
  v_what := case when p_purpose = 'senha'
    then 'Use este código para criar uma nova senha na sua conta de ingressos da Chama Church:'
    else 'Use este código para confirmar o seu e-mail e terminar o cadastro na Chama Church:' end;
  v_body := public.html_esc(v_hello) || '<br><br>' || v_what
    || '<div style="margin:24px 0;text-align:center;"><span style="display:inline-block;font-family:''Courier New'',Courier,monospace;font-size:36px;line-height:44px;font-weight:700;letter-spacing:10px;color:#111111;background:#f4f4f5;border-radius:12px;padding:14px 18px 14px 28px;">'
    || v_code || '</span></div>'
    || '<span style="font-size:14px;line-height:22px;color:#555555;">O código vale por 15 minutos e só pode ser usado uma vez.<br>Se não foi você que pediu, é só ignorar este e-mail.</span>';
  v_text := v_hello || E'\n\n' || v_what || E'\n\n' || v_code
    || E'\n\nO código vale por 15 minutos e só pode ser usado uma vez.\nSe não foi você que pediu, é só ignorar este e-mail.\n\nChama Church · Manaus/AM';

  if public.send_email(array[p_email],
       case when p_purpose = 'senha' then 'Código para criar uma nova senha: ' else 'Seu código de confirmação: ' end || v_code,
       public.email_layout(v_body), v_text, 6000) then
    update public.ticket_requests set ok = true where id = v_req;
    return json_build_object('ok', true);
  end if;
  -- o e-mail não saiu: o código gerado deixa de valer
  update public.ticket_email_codes set code_hash = null, code_expires_at = null
    where email = p_email and purpose = p_purpose;
  return json_build_object('ok', false, 'error', 'envio');
end;
$$;

-- confere um código. Devolve: ok, invalido, expirado, bloqueado ou muitas_tentativas.
-- 5 erros seguidos travam o e-mail por 15 minutos; 20 erros em 15 minutos travam a rede.
create or replace function public.ticket_check_code(p_email text, p_purpose text, p_code text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_code    text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
  v_ip      text := public.ticket_ip_hash();
  v_found   boolean;
  v_hash    text;
  v_expires timestamptz;
  v_locked  timestamptz;
begin
  if (select count(*) from public.ticket_requests r
      where r.kind = 'tentativa' and r.ip_hash = v_ip and not r.ok and r.created_at > now() - interval '15 minutes') >= 20 then
    return 'muitas_tentativas';
  end if;
  -- "for update": tentativas ao mesmo tempo esperam uma pela outra
  select true, c.code_hash, c.code_expires_at, c.locked_until into v_found, v_hash, v_expires, v_locked
  from public.ticket_email_codes c where c.email = p_email and c.purpose = p_purpose
  for update;
  if v_found and v_locked is not null then
    if v_locked > now() then
      return 'bloqueado';
    end if;
    update public.ticket_email_codes set failed_attempts = 0, locked_until = null
      where email = p_email and purpose = p_purpose;
  end if;

  if v_hash is null or length(v_code) <> 6 or extensions.crypt(v_code, v_hash) <> v_hash then
    insert into public.ticket_requests (kind, ip_hash, email, ok) values ('tentativa', v_ip, p_email, false);
    if v_found then
      update public.ticket_email_codes
        set failed_attempts = failed_attempts + 1,
            locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end,
            code_hash = case when failed_attempts + 1 >= 5 then null else code_hash end,
            updated_at = now()
        where email = p_email and purpose = p_purpose;
    end if;
    return 'invalido';
  end if;
  if v_expires is null or v_expires <= now() then
    update public.ticket_email_codes set code_hash = null, code_expires_at = null, updated_at = now()
      where email = p_email and purpose = p_purpose;
    return 'expirado';
  end if;
  update public.ticket_email_codes
    set code_hash = null, code_expires_at = null, failed_attempts = 0, locked_until = null, updated_at = now()
    where email = p_email and purpose = p_purpose;
  return 'ok';
end;
$$;

-- senha aceitável: de 8 a 72 caracteres (72 é o limite do algoritmo que embaralha a senha)
create or replace function public.ticket_pass_ok(p text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select char_length(coalesce(p, '')) >= 8 and octet_length(coalesce(p, '')) <= 72;
$$;

-- ---------- Mercado Pago (pelo serviço de pagamento) ----------
-- endereço do serviço de pagamento e a chave que ele exige (guardada no cofre). Sem os dois, o pagamento está desligado.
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

-- uma chamada ao serviço de pagamento. Nunca dá erro: sem resposta, status = 0.
create or replace function public.ticket_http(p_method text, p_url text, p_bearer text, p_body text, p_timeout_ms int,
                                              out status int, out content text)
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', p_timeout_ms::text);
    select r.status, r.content into status, content from extensions.http((
      p_method, p_url,
      array[extensions.http_header('Authorization', 'Bearer ' || p_bearer), extensions.http_header('Accept', 'application/json')],
      case when p_body is null then null else 'application/json' end,
      p_body
    )::extensions.http_request) r;
  exception when others then
    status := 0;
    content := left(sqlerrm, 300);
  end;
  status := coalesce(status, 0);
  content := coalesce(content, '');
end;
$$;

-- texto solto vira JSON; o que não for JSON vira null
create or replace function public.ticket_jsonb(p text)
returns jsonb
language plpgsql
immutable
set search_path = ''
as $$
begin
  return p::jsonb;
exception when others then
  return null;
end;
$$;

-- o que o banco manda ao serviço para gerar o Pix de um pedido. p_minutes: prazo do Pix, em minutos.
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

-- =========================================================
-- INGRESSO: endereço, QR code e PDF
-- O PDF é montado aqui no banco, só com texto e desenho (sem foto), para ir anexado no e-mail
-- de confirmação sem depender de nenhum outro serviço. Cada ingresso é uma página.
-- =========================================================

-- endereço da página de um ingresso (é o que vai escrito dentro do QR code)
create or replace function public.ticket_url(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'https://chamachurch.com.br/eventos/ingresso/?c=' || p_code;
$$;

-- o código do jeito que aparece para as pessoas: ABCD-EFGH-JKLM
create or replace function public.ticket_code_fmt(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select btrim(regexp_replace(coalesce(p_code, ''), '(.{4})', '\1-', 'g'), '-');
$$;

-- QR code de um texto (modo "byte", correção de erro média, versões 1 a 6: até 106 letras).
-- Devolve o lado (quantos quadradinhos) e os quadradinhos, linha por linha: '1' = escuro.
create or replace function public.ticket_qr(p_text text, out side int, out bits text)
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- por versão: palavras de dados, palavras de correção por bloco, blocos (nível M)
  v_caps  constant int[] := array[[16, 10, 1], [28, 16, 1], [44, 26, 1], [64, 18, 2], [86, 24, 2], [108, 16, 4]];
  v_raw   bytea := convert_to(coalesce(p_text, ''), 'UTF8');
  v_len   int := octet_length(v_raw);
  v_ver   int := 0;
  v_nd    int;        -- palavras de dados
  v_ne    int;        -- palavras de correção por bloco
  v_nb    int;        -- blocos
  v_k     int;        -- palavras de dados por bloco
  v_cw    int[];      -- palavras de dados
  v_ec    int[];      -- correção de todos os blocos, um depois do outro
  v_all   int[];      -- dados e correção, intercalados por bloco
  v_exp   int[];      -- GF(256): potências de 2
  v_log   int[];
  v_gen   int[];      -- polinômio gerador da correção
  v_rem   int[];
  v_m     int[];      -- quadradinhos (1 = escuro)
  v_f     int[];      -- 1 = quadradinho de desenho fixo (não recebe dado)
  v_cs    int[];
  v_x     int;
  v_y     int;
  v_d     int;
  v_n     int;
  v_idx   int;
  v_fmt   int;
  v_bit   int;
  v_total int;
  v_up    boolean;
begin
  for i in 1 .. 6 loop
    if v_len <= v_caps[i][1] - 2 then
      v_ver := i;
      exit;
    end if;
  end loop;
  if v_ver = 0 then
    raise exception 'texto grande demais para o QR code';
  end if;
  v_nd := v_caps[v_ver][1];
  v_ne := v_caps[v_ver][2];
  v_nb := v_caps[v_ver][3];
  v_k  := v_nd / v_nb;

  -- 1. os dados: modo byte (0100), o tamanho (8 bits), as letras, o fim (0000) e o enchimento
  v_cw := array_fill(0, array[v_nd]);
  v_cw[1] := 64 | (v_len >> 4);
  v_d := v_len & 15;
  for i in 0 .. v_len - 1 loop
    v_x := get_byte(v_raw, i);
    v_cw[i + 2] := (v_d << 4) | (v_x >> 4);
    v_d := v_x & 15;
  end loop;
  v_cw[v_len + 2] := v_d << 4;
  for i in v_len + 3 .. v_nd loop
    v_cw[i] := case when (i - v_len - 3) % 2 = 0 then 236 else 17 end;
  end loop;

  -- 2. a correção de erro (Reed-Solomon sobre GF(256), polinômio 285)
  v_exp := array_fill(0, array[512]);
  v_log := array_fill(0, array[256]);
  v_x := 1;
  for i in 0 .. 254 loop
    v_exp[i + 1] := v_x;
    v_log[v_x + 1] := i;
    v_x := v_x << 1;
    if v_x > 255 then
      v_x := v_x # 285;
    end if;
  end loop;
  for i in 255 .. 511 loop
    v_exp[i + 1] := v_exp[i - 254];
  end loop;

  v_gen := array_fill(0, array[v_ne]);
  v_gen[v_ne] := 1;
  v_x := 1;
  for i in 1 .. v_ne loop
    for j in 1 .. v_ne loop
      if v_gen[j] <> 0 then
        v_gen[j] := v_exp[v_log[v_gen[j] + 1] + v_log[v_x + 1] + 1];
      end if;
      if j < v_ne then
        v_gen[j] := v_gen[j] # v_gen[j + 1];
      end if;
    end loop;
    v_x := v_exp[v_log[v_x + 1] + 2];
  end loop;

  v_ec := array_fill(0, array[v_nb * v_ne]);
  for blk in 0 .. v_nb - 1 loop
    v_rem := array_fill(0, array[v_ne]);
    for i in 1 .. v_k loop
      v_d := v_cw[blk * v_k + i] # v_rem[1];
      v_rem := v_rem[2:v_ne] || 0;
      if v_d <> 0 then
        for j in 1 .. v_ne loop
          if v_gen[j] <> 0 then
            v_rem[j] := v_rem[j] # v_exp[v_log[v_gen[j] + 1] + v_log[v_d + 1] + 1];
          end if;
        end loop;
      end if;
    end loop;
    for j in 1 .. v_ne loop
      v_ec[blk * v_ne + j] := v_rem[j];
    end loop;
  end loop;

  v_all := array_fill(0, array[v_nd + v_nb * v_ne]);
  v_n := 0;
  for i in 1 .. v_k loop
    for blk in 0 .. v_nb - 1 loop
      v_n := v_n + 1;
      v_all[v_n] := v_cw[blk * v_k + i];
    end loop;
  end loop;
  for i in 1 .. v_ne loop
    for blk in 0 .. v_nb - 1 loop
      v_n := v_n + 1;
      v_all[v_n] := v_ec[blk * v_ne + i];
    end loop;
  end loop;

  -- 3. o desenho fixo: linhas de tempo, os três cantos, o quadrado de alinhamento e o formato
  side := 17 + 4 * v_ver;
  v_m := array_fill(0, array[side * side]);
  v_f := array_fill(0, array[side * side]);
  for i in 0 .. side - 1 loop
    v_m[6 * side + i + 1] := 1 - i % 2;
    v_f[6 * side + i + 1] := 1;
    v_m[i * side + 7] := 1 - i % 2;
    v_f[i * side + 7] := 1;
  end loop;
  v_cs := array[3, 3, side - 4, 3, 3, side - 4];
  for c in 0 .. 2 loop
    for dy in -4 .. 4 loop
      for dx in -4 .. 4 loop
        v_x := v_cs[c * 2 + 1] + dx;
        v_y := v_cs[c * 2 + 2] + dy;
        if v_x between 0 and side - 1 and v_y between 0 and side - 1 then
          v_d := greatest(abs(dx), abs(dy));
          v_m[v_y * side + v_x + 1] := case when v_d <> 2 and v_d <> 4 then 1 else 0 end;
          v_f[v_y * side + v_x + 1] := 1;
        end if;
      end loop;
    end loop;
  end loop;
  if v_ver >= 2 then
    for dy in -2 .. 2 loop
      for dx in -2 .. 2 loop
        v_idx := (side - 7 + dy) * side + (side - 7 + dx) + 1;
        v_m[v_idx] := case when greatest(abs(dx), abs(dy)) <> 1 then 1 else 0 end;
        v_f[v_idx] := 1;
      end loop;
    end loop;
  end if;
  -- formato: nível M (00) + máscara 0 (000), protegido por um código BCH e embaralhado com 21522
  v_x := 0;
  for i in 1 .. 10 loop
    v_x := (v_x << 1) # ((v_x >> 9) * 1335);
  end loop;
  v_fmt := v_x # 21522;
  for i in 0 .. 14 loop
    v_bit := (v_fmt >> i) & 1;
    -- primeira cópia, em volta do canto de cima à esquerda
    if i <= 5 then
      v_x := 8; v_y := i;
    elsif i = 6 then
      v_x := 8; v_y := 7;
    elsif i = 7 then
      v_x := 8; v_y := 8;
    elsif i = 8 then
      v_x := 7; v_y := 8;
    else
      v_x := 14 - i; v_y := 8;
    end if;
    v_m[v_y * side + v_x + 1] := v_bit;
    v_f[v_y * side + v_x + 1] := 1;
    -- segunda cópia, dividida entre os outros dois cantos
    if i <= 7 then
      v_x := side - 1 - i; v_y := 8;
    else
      v_x := 8; v_y := side - 15 + i;
    end if;
    v_m[v_y * side + v_x + 1] := v_bit;
    v_f[v_y * side + v_x + 1] := 1;
  end loop;
  v_m[(side - 8) * side + 9] := 1;
  v_f[(side - 8) * side + 9] := 1;

  -- 4. os dados, em zigue-zague de baixo para cima a partir do canto de baixo à direita,
  --    já com a máscara 0 (inverte onde linha + coluna é par)
  v_total := (v_nd + v_nb * v_ne) * 8;
  v_n := 0;
  v_x := side - 1;
  while v_x >= 1 loop
    if v_x = 6 then
      v_x := 5;
    end if;
    v_up := ((v_x + 1) & 2) = 0;
    for vert in 0 .. side - 1 loop
      v_y := case when v_up then side - 1 - vert else vert end;
      for j in 0 .. 1 loop
        v_idx := v_y * side + (v_x - j) + 1;
        if v_f[v_idx] = 0 then
          if v_n < v_total then
            v_bit := (v_all[v_n / 8 + 1] >> (7 - v_n % 8)) & 1;
            v_n := v_n + 1;
          else
            v_bit := 0;
          end if;
          if (v_y + v_x - j) % 2 = 0 then
            v_bit := 1 - v_bit;
          end if;
          v_m[v_idx] := v_bit;
        end if;
      end loop;
    end loop;
    v_x := v_x - 2;
  end loop;

  bits := array_to_string(v_m, '');
end;
$$;

-- ---------- PDF ----------
-- só as letras que as fontes padrão do PDF sabem escrever (as outras, como emoji, saem)
create or replace function public.ticket_pdf_clean(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select regexp_replace(coalesce(p, ''), '[^ -~\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022\u2026]', '', 'g');
$$;

-- texto no formato do PDF: <hexadecimal>, na tabela de letras WinAnsi
create or replace function public.ticket_pdf_hex(p text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v     text := public.ticket_pdf_clean(p);
  v_out text := '';
  c     int;
begin
  for i in 1 .. char_length(v) loop
    c := ascii(substr(v, i, 1));
    c := case c when 8211 then 150 when 8212 then 151 when 8216 then 145 when 8217 then 146
                when 8220 then 147 when 8221 then 148 when 8226 then 149 when 8230 then 133 else c end;
    if c between 32 and 255 then
      v_out := v_out || lpad(to_hex(c), 2, '0');
    end if;
  end loop;
  return '<' || v_out || '>';
end;
$$;

-- número no formato do PDF
create or replace function public.ticket_pdf_n(p numeric)
returns text
language sql
immutable
set search_path = ''
as $$
  select round(p, 2)::text;
$$;

-- largura de um texto, em pontos. Fontes: F1 = Helvetica, F2 = Helvetica em negrito, F3 = Courier em negrito.
create or replace function public.ticket_pdf_width(p_text text, p_font text, p_size numeric, p_spacing numeric default 0)
returns numeric
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- largura de cada letra (do espaço ao til), em milésimos do tamanho da fonte
  v_reg  constant int[] := array[
    278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,
    556,556,556,556,556,556,556,556,556,556,
    278,278,584,584,584,556,1015,
    667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,
    278,278,278,469,556,333,
    556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,
    334,260,334,584];
  v_bold constant int[] := array[
    278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,
    556,556,556,556,556,556,556,556,556,556,
    333,333,584,584,584,611,975,
    722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,
    333,278,333,584,556,333,
    556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,
    389,280,389,584];
  v     text := translate(public.ticket_pdf_clean(p_text),
                  'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
                  'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN');
  v_sum numeric := 0;
  c     int;
begin
  if p_font = 'F3' then
    return char_length(v) * (0.6 * p_size + p_spacing);
  end if;
  for i in 1 .. char_length(v) loop
    c := ascii(substr(v, i, 1));
    v_sum := v_sum + case when c between 32 and 126
      then case when p_font = 'F2' then v_bold[c - 31] else v_reg[c - 31] end
      else 556 end;
  end loop;
  return v_sum * p_size / 1000 + char_length(v) * p_spacing;
end;
$$;

-- quebra um texto em linhas que cabem na largura. Passou de p_lines linhas: corta e põe reticências.
create or replace function public.ticket_pdf_wrap(p_text text, p_font text, p_size numeric, p_max numeric, p_lines int)
returns text[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_words text[] := regexp_split_to_array(btrim(regexp_replace(public.ticket_pdf_clean(p_text), '\s+', ' ', 'g')), ' ');
  v_out   text[] := '{}'::text[];
  v_line  text := '';
  v_try   text;
  w       text;
begin
  foreach w in array v_words loop
    continue when w = '';
    v_try := case when v_line = '' then w else v_line || ' ' || w end;
    if v_line = '' or public.ticket_pdf_width(v_try, p_font, p_size) <= p_max then
      v_line := v_try;
    else
      v_out := array_append(v_out, v_line);
      v_line := w;
    end if;
  end loop;
  if v_line <> '' then
    v_out := array_append(v_out, v_line);
  end if;
  if coalesce(array_length(v_out, 1), 0) > p_lines then
    v_out := v_out[1:p_lines];
    v_out[p_lines] := v_out[p_lines] || '…';
  end if;
  -- linha que ainda não cabe (palavra comprida demais ou as reticências): corta letra por letra
  for i in 1 .. coalesce(array_length(v_out, 1), 0) loop
    if public.ticket_pdf_width(v_out[i], p_font, p_size) > p_max then
      v_line := rtrim(v_out[i], '…');
      while char_length(v_line) > 1 and public.ticket_pdf_width(v_line || '…', p_font, p_size) > p_max loop
        v_line := left(v_line, char_length(v_line) - 1);
      end loop;
      v_out[i] := rtrim(v_line) || '…';
    end if;
  end loop;
  return v_out;
end;
$$;

-- uma linha de texto. p_fill: a cor, no formato do PDF (ex.: '1 g' = branco, '0.4 g' = cinza).
-- A página é desenhada de cima para baixo (ver ticket_pdf_page), por isso o texto é "desvirado" aqui.
create or replace function public.ticket_pdf_text(p_font text, p_size numeric, p_x numeric, p_y numeric, p_text text,
                                                  p_fill text, p_spacing numeric default 0)
returns text
language sql
immutable
set search_path = ''
as $$
  select 'BT ' || p_fill || ' /' || p_font || ' ' || public.ticket_pdf_n(p_size) || ' Tf '
    || public.ticket_pdf_n(p_spacing) || ' Tc 1 0 0 -1 ' || public.ticket_pdf_n(p_x) || ' ' || public.ticket_pdf_n(p_y)
    || ' Tm ' || public.ticket_pdf_hex(p_text) || E' Tj ET\n';
$$;

-- o mesmo, centralizado na página (360 pontos de largura)
create or replace function public.ticket_pdf_center(p_font text, p_size numeric, p_y numeric, p_text text,
                                                    p_fill text, p_spacing numeric default 0)
returns text
language sql
immutable
set search_path = ''
as $$
  select public.ticket_pdf_text(p_font, p_size,
    (360 - (public.ticket_pdf_width(p_text, p_font, p_size, p_spacing) - p_spacing)) / 2, p_y, p_text, p_fill, p_spacing);
$$;

-- o contorno de um retângulo de cantos redondos (com largura = altura = 2 x raio, é um círculo)
create or replace function public.ticket_pdf_rr(x numeric, y numeric, w numeric, h numeric, r numeric)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  c   numeric := r * 0.4477;
  v   numeric[] := array[
        x + r, y,
        x + w - r, y,
        x + w - c, y, x + w, y + c, x + w, y + r,
        x + w, y + h - r,
        x + w, y + h - c, x + w - c, y + h, x + w - r, y + h,
        x + r, y + h,
        x + c, y + h, x, y + h - c, x, y + h - r,
        x, y + r,
        x, y + c, x + c, y, x + r, y];
  -- quantos números cada trecho usa, e o comando que vem depois deles
  n   constant int[]  := array[2, 2, 6, 2, 6, 2, 6, 2, 6];
  op  constant text[] := array['m', 'l', 'c', 'l', 'c', 'l', 'c', 'l', 'c'];
  v_s text := '';
  k   int := 0;
begin
  for i in 1 .. 9 loop
    for j in 1 .. n[i] loop
      k := k + 1;
      v_s := v_s || public.ticket_pdf_n(v[k]) || ' ';
    end loop;
    v_s := v_s || op[i] || ' ';
  end loop;
  return v_s || E'h\n';
end;
$$;

-- a página de um ingresso: devolve a altura da página e o desenho.
-- O desenho é escrito de cima para baixo (o PDF conta de baixo para cima; a primeira linha vira a página).
create or replace function public.ticket_pdf_page(p_ticket uuid, out height numeric, out content text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t       public.tickets;
  o       public.ticket_orders;
  e       public.ticket_events;
  q       record;
  v_total int;
  v_c     text := '';       -- o que vai dentro do cartão
  v_lines text[];
  v_line  text;
  v_size  numeric;
  v_lead  numeric;
  v_when  text;
  v_tag   text;
  v_hb    numeric;          -- onde acaba o cabeçalho escuro
  v_perf  numeric;          -- onde fica o picote
  v_s     numeric;          -- tamanho de cada quadradinho do QR
  v_x0    numeric;
  v_row   text;
  v_col   int;
  v_run   int;
  y       numeric;
begin
  select * into t from public.tickets x where x.id = p_ticket;
  select * into o from public.ticket_orders x where x.id = t.order_id;
  select * into e from public.ticket_events x where x.id = t.event_id;
  select count(*) into v_total from public.tickets x where x.order_id = t.order_id;

  -- cabeçalho escuro: marca, "ingresso 1/3", nome do evento e data
  v_c := v_c || public.ticket_pdf_text('F2', 8, 40, 52, 'CHAMA CHURCH', '0.62 g', 2);
  v_tag := 'INGRESSO' || case when v_total > 1 then ' ' || t.seq || '/' || v_total else '' end;
  v_c := v_c || public.ticket_pdf_text('F2', 8, 320 - (public.ticket_pdf_width(v_tag, 'F2', 8, 2) - 2), 52, v_tag, '0.62 g', 2);
  v_size := 21;
  v_lead := 25;
  v_lines := public.ticket_pdf_wrap(e.title, 'F2', v_size, 280, 4);
  if coalesce(array_length(v_lines, 1), 0) > 3 then
    v_size := 17;
    v_lead := 21;
    v_lines := public.ticket_pdf_wrap(e.title, 'F2', v_size, 280, 3);
  end if;
  y := 90 - v_lead;
  foreach v_line in array v_lines loop
    y := y + v_lead;
    v_c := v_c || public.ticket_pdf_text('F2', v_size, 40, y, v_line, '1 g');
  end loop;
  v_when := public.ticket_when(e);
  if v_when <> '' then
    y := y + 22;
    v_c := v_c || public.ticket_pdf_text('F1', 11, 40, y, (public.ticket_pdf_wrap(v_when, 'F1', 11, 280, 1))[1], '0.75 g');
  end if;
  v_hb := y + 26;

  -- o tipo do ingresso, o nome de quem comprou e o local
  y := v_hb + 32;
  v_c := v_c || public.ticket_pdf_text('F2', 7.5, 40, y, 'INGRESSO', '0.55 g', 1.6);
  y := y - 2;
  foreach v_line in array public.ticket_pdf_wrap(t.type_name, 'F2', 17, 280, 2) loop
    y := y + 21;
    v_c := v_c || public.ticket_pdf_text('F2', 17, 40, y, v_line, '0.04 g');
  end loop;
  y := y + 28;
  v_c := v_c || public.ticket_pdf_text('F2', 7.5, 40, y, 'NOME', '0.55 g', 1.6);
  y := y + 17;
  v_c := v_c || public.ticket_pdf_text('F1', 13, 40, y, (public.ticket_pdf_wrap(o.buyer_name, 'F1', 13, 280, 1))[1], '0.1 g');
  if e.venue <> '' or e.address <> '' then
    y := y + 28;
    v_c := v_c || public.ticket_pdf_text('F2', 7.5, 40, y, 'LOCAL', '0.55 g', 1.6);
    if e.venue <> '' then
      y := y + 17;
      v_c := v_c || public.ticket_pdf_text('F1', 13, 40, y, (public.ticket_pdf_wrap(e.venue, 'F1', 13, 280, 1))[1], '0.1 g');
    else
      y := y + 3;
    end if;
    if e.address <> '' then
      foreach v_line in array public.ticket_pdf_wrap(e.address, 'F1', 10, 280, 2) loop
        y := y + 14;
        v_c := v_c || public.ticket_pdf_text('F1', 10, 40, y, v_line, '0.42 g');
      end loop;
    end if;
  end if;

  -- picote
  v_perf := y + 30;
  v_c := v_c || 'q 0.8 G 1 w [3 4] 0 d 36 ' || public.ticket_pdf_n(v_perf) || ' m 324 ' || public.ticket_pdf_n(v_perf) || E' l S Q\n';

  -- QR code (cada linha vira retângulos; quadradinhos escuros vizinhos viram um só)
  select * into q from public.ticket_qr(public.ticket_url(t.code));
  v_s := round(170.0 / q.side, 1);
  v_x0 := (360 - q.side * v_s) / 2;
  y := v_perf + 30;
  v_c := v_c || E'0 g\n';
  for r in 0 .. q.side - 1 loop
    v_row := substr(q.bits, r * q.side + 1, q.side);
    v_col := 1;
    while v_col <= q.side loop
      if substr(v_row, v_col, 1) = '1' then
        v_run := length(substring(substr(v_row, v_col) from '^1+'));
        v_c := v_c || public.ticket_pdf_n(v_x0 + (v_col - 1) * v_s) || ' ' || public.ticket_pdf_n(y + r * v_s) || ' '
          || public.ticket_pdf_n(v_run * v_s) || ' ' || public.ticket_pdf_n(v_s + 0.04) || E' re\n';
        v_col := v_col + v_run;
      else
        v_col := v_col + 1;
      end if;
    end loop;
  end loop;
  v_c := v_c || E'f\n';
  y := y + q.side * v_s;

  -- o código escrito, o aviso e o pedido
  y := y + 34;
  v_c := v_c || public.ticket_pdf_center('F3', 15, y, public.ticket_code_fmt(t.code), '0.04 g', 1.2);
  y := y + 24;
  v_c := v_c || public.ticket_pdf_center('F1', 9.5, y, 'Apresente este QR code na entrada, no celular ou impresso.', '0.38 g');
  y := y + 13;
  v_c := v_c || public.ticket_pdf_center('F1', 9.5, y, 'Vale para 1 pessoa, uma única vez.', '0.38 g');
  y := y + 18;
  v_c := v_c || public.ticket_pdf_center('F1', 8, y,
    'Pedido ' || o.code || case when v_total > 1 then ' · ingresso ' || t.seq || ' de ' || v_total else '' end, '0.55 g');

  height := y + 24 + 16;
  content := '1 0 0 -1 0 ' || public.ticket_pdf_n(height) || E' cm\n'
    -- fundo da página, cartão branco, cabeçalho escuro (com os cantos de cima redondos e a base reta)
    || '0.93 g 0 0 360 ' || public.ticket_pdf_n(height) || E' re f\n'
    || '1 g ' || public.ticket_pdf_rr(16, 16, 328, height - 32, 18) || E'f\n'
    || '0.04 g ' || public.ticket_pdf_rr(16, 16, 328, v_hb - 16 + 18, 18) || E'f\n'
    || '1 g 16 ' || public.ticket_pdf_n(v_hb) || E' 328 18 re f\n'
    || v_c
    -- os dois recortes do picote, nas laterais
    || '0.93 g ' || public.ticket_pdf_rr(6, v_perf - 10, 20, 20, 10) || E'f\n'
    || public.ticket_pdf_rr(334, v_perf - 10, 20, 20, 10) || E'f\n';
end;
$$;

-- o arquivo PDF com um ingresso por página. Só usa letras simples (ASCII), então o texto é o próprio arquivo.
create or replace function public.ticket_pdf_doc(p_tickets uuid[], p_title text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_n     int := coalesce(array_length(p_tickets, 1), 0);
  v_objs  text[];
  v_kids  text := '';
  v_offs  int[] := '{}'::int[];
  v_pdf   text;
  v_xref  int;
  v_count int;
  pg      record;
begin
  if v_n = 0 then
    return null;
  end if;
  -- objetos: 1 catálogo, 2 lista de páginas, 3 a 5 fontes, 6 dados do arquivo; depois 2 por página (a página e o desenho)
  v_objs := array[
    '<< /Type /Catalog /Pages 2 0 R >>',
    '',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold /Encoding /WinAnsiEncoding >>',
    '<< /Title ' || public.ticket_pdf_hex(p_title) || ' /Producer (Chama Church) >>'];
  for i in 1 .. v_n loop
    select * into pg from public.ticket_pdf_page(p_tickets[i]);
    v_kids := v_kids || (5 + 2 * i) || ' 0 R ';
    v_objs := array_append(v_objs, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 360 ' || public.ticket_pdf_n(pg.height)
      || '] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ' || (6 + 2 * i) || ' 0 R >>');
    v_objs := array_append(v_objs, '<< /Length ' || length(pg.content) || E' >>\nstream\n' || pg.content || 'endstream');
  end loop;
  v_objs[2] := '<< /Type /Pages /Kids [ ' || v_kids || '] /Count ' || v_n || ' >>';

  v_count := array_length(v_objs, 1);
  v_pdf := E'%PDF-1.4\n';
  for i in 1 .. v_count loop
    v_offs := array_append(v_offs, length(v_pdf));
    v_pdf := v_pdf || i || E' 0 obj\n' || v_objs[i] || E'\nendobj\n';
  end loop;
  v_xref := length(v_pdf);
  v_pdf := v_pdf || E'xref\n0 ' || (v_count + 1) || E'\n0000000000 65535 f \n';
  for i in 1 .. v_count loop
    v_pdf := v_pdf || lpad(v_offs[i]::text, 10, '0') || E' 00000 n \n';
  end loop;
  return v_pdf || E'trailer\n<< /Size ' || (v_count + 1) || E' /Root 1 0 R /Info 6 0 R >>\nstartxref\n' || v_xref || E'\n%%EOF\n';
end;
$$;

-- o PDF pronto para viajar (base64), dos ingressos válidos de um pedido ou de um ingresso só
create or replace function public.ticket_pdf_b64(p_order uuid, p_ticket uuid default null)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select translate(encode(convert_to(public.ticket_pdf_doc(
    array(select t.id from public.tickets t
          where t.order_id = p_order and t.status = 'valido' and (p_ticket is null or t.id = p_ticket)
          order by t.seq, t.code),
    'Ingresso: ' || (select e.title from public.ticket_events e join public.ticket_orders o on o.event_id = e.id where o.id = p_order)
  ), 'UTF8'), 'base64'), E'\n', '');
$$;

-- e-mail pelo Resend, com um arquivo anexado (se vier). Mesmo remetente dos outros e-mails do site.
create or replace function public.ticket_send_email(p_to text, p_subject text, p_html text, p_text text,
                                                    p_file_name text, p_file_b64 text, p_timeout_ms int default 8000)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key    text;
  v_status int;
  v_body   jsonb;
begin
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'resend_api_key' limit 1;
  if v_key is null or coalesce(p_to, '') = '' then
    return false;
  end if;
  v_body := jsonb_build_object(
    'from', 'Chama Church <nao-responda@chamachurch.com.br>',
    'to', jsonb_build_array(p_to), 'subject', p_subject, 'html', p_html, 'text', p_text);
  if coalesce(p_file_b64, '') <> '' then
    v_body := v_body || jsonb_build_object('attachments', jsonb_build_array(
      jsonb_build_object('filename', p_file_name, 'content', p_file_b64)));
  end if;
  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', p_timeout_ms::text);
    select r.status into v_status from extensions.http((
      'POST', 'https://api.resend.com/emails',
      array[extensions.http_header('Authorization', 'Bearer ' || v_key)],
      'application/json', v_body::text
    )::extensions.http_request) r;
  exception when others then
    v_status := 0;
  end;
  return coalesce(v_status, 0) between 200 and 299;
end;
$$;

-- ---------- taxa do cartão por conta de quem compra ----------
-- Quando o admin escolhe que a taxa do cartão fica com quem compra, o pagamento no cartão sai mais caro.
-- O valor é aumentado de um jeito que, depois de o Mercado Pago descontar a taxa dele (card_fee_bp, em
-- centésimos de 1%: 498 = 4,98%), a igreja recebe o valor inteiro do ingresso. Devolve quanto é somado,
-- em centavos (0 quando a taxa fica com a igreja). No Pix nada muda.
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

-- a tabela de juros que o serviço de pagamento trouxe do Mercado Pago, só com o que interessa:
-- [{"n": 1, "taxa": 0}, {"n": 2, "taxa": 9.64}, ...] (n = número de parcelas, taxa = % somado para quem compra)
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

-- ---------- pedido em JSON, para quem comprou ----------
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

-- ---------- e-mail "seus ingressos estão confirmados", com os ingressos em PDF ----------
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

-- ---------- pedido pago: emite os ingressos e avisa por e-mail ----------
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

-- ---------- confere um pedido no Mercado Pago ----------
-- Só aqui um pedido vira "pago": quando o Mercado Pago responde (pelo serviço de pagamento) que o pedido
-- foi processado e o valor pago cobre o valor do pedido.
-- p_min_seconds: não pergunta de novo se a última consulta foi há menos tempo que isso.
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

-- ---------- uma cobrança do Mercado Pago que o banco não tinha registrado no pedido ----------
-- Acontece quando a resposta de uma cobrança no cartão se perde no caminho: o cartão foi cobrado e o banco
-- não ficou sabendo. O serviço de pagamento (e o aviso do Mercado Pago) trazem o código da cobrança e o
-- código do pedido; aqui o banco pergunta ao Mercado Pago por aquela cobrança e, se ela é mesmo deste
-- pedido e o valor inteiro foi pago, o pedido vira pago. Vale a mesma regra de sempre: só a resposta do
-- Mercado Pago confirma um pagamento.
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

-- =========================================================
-- PÁGINA PÚBLICA
-- =========================================================

-- lista dos eventos publicados que ainda não acabaram
create or replace function public.tickets_events()
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(json_agg(json_build_object(
    'slug', e.slug, 'title', e.title, 'summary', e.summary, 'cover_url', e.cover_url,
    'starts_at', e.starts_at, 'ends_at', e.ends_at, 'when_text', e.when_text, 'venue', e.venue,
    'sales', public.ticket_sales_state(e),
    'from_cents', (select min(t.price_cents) from public.ticket_types t where t.event_id = e.id and t.active)
  ) order by e.starts_at nulls last, e.position, e.created_at), '[]'::json)
  from public.ticket_events e
  where e.active
    and coalesce(e.ends_at, e.starts_at + interval '12 hours', 'infinity'::timestamptz) > now();
$$;

-- um evento com os ingressos. Rascunho só aparece para o admin logado (prévia).
create or replace function public.tickets_event(p_slug text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  e public.ticket_events;
begin
  select * into e from public.ticket_events x where x.slug = lower(btrim(coalesce(p_slug, '')));
  if e.id is null or (not e.active and not coalesce(public.is_admin(), false)) then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  return json_build_object(
    'ok', true,
    'event', json_build_object(
      'id', e.id, 'slug', e.slug, 'title', e.title, 'summary', e.summary, 'description', e.description,
      'cover_url', e.cover_url, 'starts_at', e.starts_at, 'ends_at', e.ends_at, 'when_text', e.when_text,
      'venue', e.venue, 'address', e.address, 'maps_url', e.maps_url,
      'sales', case when e.active then public.ticket_sales_state(e) else 'rascunho' end,
      'sales_start', e.sales_start, 'sales_end', e.sales_end),
    'types', (
      select coalesce(json_agg(json_build_object(
        'id', t.id, 'name', t.name, 'description', t.description, 'price_cents', t.price_cents,
        'max', least(t.max_per_order, coalesce(l.n, t.max_per_order)),
        'sold_out', (l.n is not null and l.n = 0),
        'few', (l.n is not null and l.n between 1 and 10)
      ) order by t.position, t.created_at), '[]'::json)
      from public.ticket_types t
      cross join lateral (select public.ticket_left(t.id) as n) l
      where t.event_id = e.id and t.active)
  );
end;
$$;

-- =========================================================
-- CONTA DE QUEM COMPRA (e-mail + senha + código de confirmação por e-mail)
-- =========================================================

-- 1. criar a conta: guarda os dados e manda o código de confirmação.
-- Conta que ainda não confirmou o e-mail pode ser refeita (quem confirma é o dono do e-mail).
create or replace function public.ticket_signup(p json)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '15s'
as $$
declare
  v_email text := lower(btrim(coalesce(p ->> 'email', '')));
  v_name  text := regexp_replace(btrim(coalesce(p ->> 'name', '')), '\s+', ' ', 'g');
  v_cpf   text := regexp_replace(coalesce(p ->> 'cpf', ''), '\D', '', 'g');
  v_phone text := regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g');
  v_pass  text := coalesce(p ->> 'password', '');
  a       public.ticket_accounts;
begin
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(v_email) > 254 then
    return json_build_object('ok', false, 'error', 'email');
  end if;
  if length(v_name) < 3 or length(v_name) > 120 or v_name !~ '[[:alpha:]]' or position(' ' in v_name) = 0 then
    return json_build_object('ok', false, 'error', 'nome');
  end if;
  if not public.ticket_cpf_ok(v_cpf) then
    return json_build_object('ok', false, 'error', 'cpf');
  end if;
  if v_phone ~ '^[0-9]{10,11}$' then v_phone := '55' || v_phone; end if;
  if v_phone !~ '^55[0-9]{10,11}$' then
    return json_build_object('ok', false, 'error', 'telefone');
  end if;
  if not public.ticket_pass_ok(v_pass) then
    return json_build_object('ok', false, 'error', 'senha');
  end if;

  select * into a from public.ticket_accounts x where x.email = v_email for update;
  if a.id is not null and a.confirmed_at is not null then
    return json_build_object('ok', false, 'error', 'ja_existe');
  end if;
  if a.id is null then
    insert into public.ticket_accounts (name, email, cpf, phone, pass_hash)
    values (v_name, v_email, v_cpf, v_phone, extensions.crypt(v_pass, extensions.gen_salt('bf', 10)));
  else
    update public.ticket_accounts
      set name = v_name, cpf = v_cpf, phone = v_phone,
          pass_hash = extensions.crypt(v_pass, extensions.gen_salt('bf', 10)),
          failed_attempts = 0, locked_until = null
      where id = a.id;
  end if;
  return public.ticket_send_code(v_email, 'confirmar', v_name);
end;
$$;

-- 2. confirmar o e-mail com o código: a conta passa a valer e a pessoa já entra
create or replace function public.ticket_confirm(p_email text, p_code text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_res   text;
  a       public.ticket_accounts;
begin
  v_res := public.ticket_check_code(v_email, 'confirmar', p_code);
  if v_res <> 'ok' then
    return json_build_object('ok', false, 'error', v_res);
  end if;
  select * into a from public.ticket_accounts x where x.email = v_email;
  if a.id is null or not a.active then
    return json_build_object('ok', false, 'error', 'invalido');
  end if;
  update public.ticket_accounts set confirmed_at = coalesce(confirmed_at, now()) where id = a.id;
  return json_build_object('ok', true, 'token', public.ticket_session_new(a.id), 'name', a.name, 'email', a.email);
end;
$$;

-- reenviar o código de confirmação (a resposta é a mesma, exista a conta ou não)
create or replace function public.ticket_resend(p_email text)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '15s'
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  a       public.ticket_accounts;
begin
  select * into a from public.ticket_accounts x where x.email = v_email;
  if a.id is null or a.confirmed_at is not null or not a.active then
    return json_build_object('ok', true);
  end if;
  return public.ticket_send_code(v_email, 'confirmar', a.name);
end;
$$;

-- 3. entrar com e-mail e senha.
-- Respostas: ok, invalido (e-mail ou senha), confirmar (falta confirmar o e-mail: um código novo é enviado),
-- inativo, bloqueado (5 senhas erradas: 15 minutos), muitas_tentativas (20 erros na mesma rede).
create or replace function public.ticket_login(p_email text, p_password text)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '15s'
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_pass  text := coalesce(p_password, '');
  v_ip    text := public.ticket_ip_hash();
  a       public.ticket_accounts;
  v_ok    boolean;
begin
  if (select count(*) from public.ticket_requests r
      where r.kind = 'tentativa' and r.ip_hash = v_ip and not r.ok and r.created_at > now() - interval '15 minutes') >= 20 then
    return json_build_object('ok', false, 'error', 'muitas_tentativas');
  end if;
  select * into a from public.ticket_accounts x where x.email = v_email for update;
  if a.id is not null and a.locked_until is not null then
    if a.locked_until > now() then
      return json_build_object('ok', false, 'error', 'bloqueado');
    end if;
    update public.ticket_accounts set failed_attempts = 0, locked_until = null where id = a.id;
  end if;

  if a.id is null then
    -- gasta o mesmo tempo de uma conferência de senha, para não revelar se o e-mail tem conta
    perform extensions.crypt(left(v_pass, 60), extensions.gen_salt('bf', 10));
    v_ok := false;
  else
    v_ok := octet_length(v_pass) between 1 and 72 and extensions.crypt(v_pass, a.pass_hash) = a.pass_hash;
  end if;
  if not v_ok then
    insert into public.ticket_requests (kind, ip_hash, email, ok) values ('tentativa', v_ip, v_email, false);
    if a.id is not null then
      update public.ticket_accounts
        set failed_attempts = failed_attempts + 1,
            locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
        where id = a.id;
    end if;
    return json_build_object('ok', false, 'error', 'invalido');
  end if;
  if not a.active then
    return json_build_object('ok', false, 'error', 'inativo');
  end if;
  if a.confirmed_at is null then
    return json_build_object('ok', false, 'error', 'confirmar',
      'envio', public.ticket_send_code(v_email, 'confirmar', a.name));
  end if;
  return json_build_object('ok', true, 'token', public.ticket_session_new(a.id), 'name', a.name, 'email', a.email);
end;
$$;

-- 4. esqueci a senha: manda um código (a resposta não diz se o e-mail tem conta)
create or replace function public.ticket_password_request(p_email text)
returns json
language plpgsql
security definer
set search_path = ''
set statement_timeout = '15s'
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  a       public.ticket_accounts;
  v_r     json;
begin
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(v_email) > 254 then
    return json_build_object('ok', false, 'error', 'email');
  end if;
  select * into a from public.ticket_accounts x where x.email = v_email;
  if a.id is null or not a.active then
    return json_build_object('ok', true);
  end if;
  v_r := public.ticket_send_code(v_email, 'senha', a.name);
  if (v_r ->> 'ok')::boolean or v_r ->> 'error' in ('aguarde', 'muitos_pedidos', 'envio') then
    return v_r;
  end if;
  return json_build_object('ok', true);
end;
$$;

-- 5. nova senha com o código. Quem chegou até aqui provou que o e-mail é dele: a conta fica confirmada,
-- as outras sessões caem e a pessoa já entra.
create or replace function public.ticket_password_reset(p_email text, p_code text, p_password text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := lower(btrim(coalesce(p_email, '')));
  v_res   text;
  a       public.ticket_accounts;
begin
  if not public.ticket_pass_ok(p_password) then
    return json_build_object('ok', false, 'error', 'senha');
  end if;
  v_res := public.ticket_check_code(v_email, 'senha', p_code);
  if v_res <> 'ok' then
    return json_build_object('ok', false, 'error', v_res);
  end if;
  select * into a from public.ticket_accounts x where x.email = v_email for update;
  if a.id is null or not a.active then
    return json_build_object('ok', false, 'error', 'invalido');
  end if;
  update public.ticket_accounts
    set pass_hash = extensions.crypt(p_password, extensions.gen_salt('bf', 10)),
        confirmed_at = coalesce(confirmed_at, now()), failed_attempts = 0, locked_until = null
    where id = a.id;
  update public.ticket_sessions set expires_at = now() where account_id = a.id and expires_at > now();
  return json_build_object('ok', true, 'token', public.ticket_session_new(a.id), 'name', a.name, 'email', a.email);
end;
$$;

-- minha conta e meus pedidos
create or replace function public.ticket_me(p_token text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc uuid := public.ticket_account_from_token(p_token);
begin
  if v_acc is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  update public.ticket_sessions set last_seen_at = now() where token_hash = public.member_hash(p_token);
  return json_build_object(
    'ok', true,
    'account', (select json_build_object('name', a.name, 'email', a.email, 'cpf', a.cpf, 'phone', a.phone)
                from public.ticket_accounts a where a.id = v_acc),
    'orders', (select coalesce(json_agg(public.ticket_order_json(o.id) order by o.created_at desc), '[]'::json)
               from public.ticket_orders o where o.account_id = v_acc)
  );
end;
$$;

-- mudar nome, WhatsApp e CPF
create or replace function public.ticket_account_save(p_token text, p json)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc   uuid := public.ticket_account_from_token(p_token);
  v_name  text := regexp_replace(btrim(coalesce(p ->> 'name', '')), '\s+', ' ', 'g');
  v_cpf   text := regexp_replace(coalesce(p ->> 'cpf', ''), '\D', '', 'g');
  v_phone text := regexp_replace(coalesce(p ->> 'phone', ''), '\D', '', 'g');
begin
  if v_acc is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  if length(v_name) < 3 or length(v_name) > 120 or v_name !~ '[[:alpha:]]' or position(' ' in v_name) = 0 then
    return json_build_object('ok', false, 'error', 'nome');
  end if;
  if not public.ticket_cpf_ok(v_cpf) then
    return json_build_object('ok', false, 'error', 'cpf');
  end if;
  if v_phone ~ '^[0-9]{10,11}$' then v_phone := '55' || v_phone; end if;
  if v_phone !~ '^55[0-9]{10,11}$' then
    return json_build_object('ok', false, 'error', 'telefone');
  end if;
  update public.ticket_accounts set name = v_name, cpf = v_cpf, phone = v_phone where id = v_acc;
  return json_build_object('ok', true);
end;
$$;

-- trocar a senha (pede a senha atual). As outras sessões caem.
create or replace function public.ticket_password_change(p_token text, p_current text, p_new text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_acc uuid := public.ticket_account_from_token(p_token);
  a     public.ticket_accounts;
begin
  if v_acc is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  if not public.ticket_pass_ok(p_new) then
    return json_build_object('ok', false, 'error', 'senha');
  end if;
  select * into a from public.ticket_accounts x where x.id = v_acc for update;
  if a.locked_until is not null and a.locked_until > now() then
    return json_build_object('ok', false, 'error', 'bloqueado');
  end if;
  if octet_length(coalesce(p_current, '')) not between 1 and 72 or extensions.crypt(p_current, a.pass_hash) <> a.pass_hash then
    update public.ticket_accounts
      set failed_attempts = failed_attempts + 1,
          locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
      where id = a.id;
    return json_build_object('ok', false, 'error', 'atual');
  end if;
  update public.ticket_accounts
    set pass_hash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), failed_attempts = 0, locked_until = null
    where id = a.id;
  update public.ticket_sessions set expires_at = now()
    where account_id = a.id and expires_at > now() and token_hash <> public.member_hash(p_token);
  return json_build_object('ok', true);
end;
$$;

-- sair (a sessão deixa de valer na hora)
create or replace function public.ticket_logout(p_token text)
returns json
language sql
security definer
set search_path = ''
as $$
  update public.ticket_sessions set expires_at = now() where token_hash = public.member_hash(p_token) and expires_at > now();
  select json_build_object('ok', true);
$$;

-- =========================================================
-- PEDIDO E PAGAMENTO
-- =========================================================

-- cria o pedido e reserva os ingressos até o prazo do Pix.
-- p_items: [{"type": "<id do ingresso>", "qty": 2}, ...]
-- O valor é sempre calculado aqui, com os preços do banco. Pedido de valor zero já sai confirmado.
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

-- gera o Pix do pedido no Mercado Pago (se ainda não gerou) e devolve o pedido.
-- Separado da criação do pedido para a reserva dos ingressos não depender de o Mercado Pago responder rápido.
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

-- paga o pedido no cartão de crédito.
-- p_card: { token, method, installments, doc, device }
--   token        o código descartável que o formulário do Mercado Pago devolve (o número do cartão nunca chega aqui)
--   method       a bandeira, como o Mercado Pago chama (visa, master, elo...)
--   installments em quantas parcelas (de 1 até o máximo que o admin escolheu)
--   doc          CPF ou CNPJ do titular do cartão (o formulário pede); sem ele, vai o CPF de quem compra
--   device       identificação do aparelho que o formulário gera (ajuda o Mercado Pago a aprovar)
-- Devolve:
--   ok true                     pago (order.status = pago), ou em análise no Mercado Pago (pending = true)
--   error recusado + detail     o cartão foi recusado e nada foi cobrado; detail é o motivo
--   error incerto               não houve resposta: o banco confere sozinho e a pessoa espera um pouco
--   error aguarde               tentativa em cima da outra
--   outros erros                cartao_desligado, cartao_dados, parcelas, valor_mudou, cartao_tentativas,
--                               cartao_indisponivel, pagamento_indisponivel, sessao, pedido
-- O valor cobrado é o do pedido, mais a taxa do cartão quando o admin escolheu que ela fica com quem compra.
-- p_card.cents é o valor que a página mostrou para a pessoa: se não bate com o valor de agora (o admin mudou
-- a taxa nesse meio tempo), nada é cobrado (valor_mudou) e a página mostra o valor novo.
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

-- como está o pedido (a página pergunta de tempos em tempos enquanto espera o Pix)
create or replace function public.ticket_order_status(p_token text, p_code text)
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
    where o.code = upper(btrim(coalesce(p_code, ''))) and o.account_id = v_acc;
  if v_id is null then
    return json_build_object('ok', false, 'error', 'pedido');
  end if;
  perform public.ticket_order_sync(v_id, 4);
  return json_build_object('ok', true, 'order', public.ticket_order_json(v_id));
end;
$$;

-- desistir de um pedido que ainda não foi pago (os ingressos voltam para a venda)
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

-- ---------- o ingresso (página /eventos/ingresso/?c=CODIGO) ----------
-- Quem tem o código vê o ingresso: é o que está no QR code. O código tem 12 letras e números sorteados
-- (mais de um quintilhão de combinações), então não dá para adivinhar o de outra pessoa.
create or replace function public.ticket_public(p_code text)
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  t      public.tickets;
  o      public.ticket_orders;
  e      public.ticket_events;
begin
  if length(v_code) between 8 and 20 then
    select * into t from public.tickets x where x.code = v_code;
  end if;
  if t.id is null then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  select * into o from public.ticket_orders x where x.id = t.order_id;
  select * into e from public.ticket_events x where x.id = t.event_id;
  return json_build_object(
    'ok', true,
    'ticket', json_build_object(
      'code', t.code, 'name', t.type_name,
      'status', case when t.status <> 'valido' or o.status <> 'pago' then 'cancelado'
                     when t.checked_in_at is not null then 'usado' else 'valido' end,
      'checked_in_at', t.checked_in_at, 'holder', o.buyer_name, 'order_code', o.code,
      'seq', t.seq, 'total', (select count(*) from public.tickets x where x.order_id = t.order_id),
      'qr', public.ticket_url(t.code)),
    'event', json_build_object(
      'slug', e.slug, 'title', e.title, 'cover_url', e.cover_url, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
      'when_text', e.when_text, 'venue', e.venue, 'address', e.address, 'maps_url', e.maps_url)
  );
end;
$$;

-- o PDF de um ingresso (para o botão "Baixar PDF" da página do ingresso)
create or replace function public.ticket_pdf(p_code text)
returns json
language plpgsql
stable
security definer
set search_path = ''
set statement_timeout = '20s'
as $$
declare
  v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  t      public.tickets;
  v_pdf  text;
begin
  if length(v_code) between 8 and 20 then
    select x.* into t from public.tickets x join public.ticket_orders o on o.id = x.order_id
      where x.code = v_code and x.status = 'valido' and o.status = 'pago';
  end if;
  if t.id is null then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  v_pdf := public.ticket_pdf_b64(t.order_id, t.id);
  if v_pdf is null then
    return json_build_object('ok', false, 'error', 'pdf');
  end if;
  return json_build_object('ok', true, 'filename', 'ingresso-' || t.code || '.pdf', 'pdf', v_pdf);
end;
$$;

-- o PDF com todos os ingressos de um pedido pago (para quem comprou, em "Meus ingressos")
create or replace function public.ticket_order_pdf(p_token text, p_code text)
returns json
language plpgsql
stable
security definer
set search_path = ''
set statement_timeout = '30s'
as $$
declare
  v_acc uuid := public.ticket_account_from_token(p_token);
  o     public.ticket_orders;
  v_pdf text;
begin
  if v_acc is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select * into o from public.ticket_orders x
    where x.code = upper(btrim(coalesce(p_code, ''))) and x.account_id = v_acc and x.status = 'pago';
  if o.id is null then
    return json_build_object('ok', false, 'error', 'pedido');
  end if;
  v_pdf := public.ticket_pdf_b64(o.id);
  if v_pdf is null then
    return json_build_object('ok', false, 'error', 'pdf');
  end if;
  return json_build_object('ok', true, 'filename', 'ingressos-' || o.code || '.pdf', 'pdf', v_pdf);
end;
$$;

-- aviso de pagamento (webhook). O Mercado Pago avisa o serviço de pagamento, que confere a assinatura e
-- repassa para cá só o código do pedido. Não confia no que chega: só descobre de qual pedido é e pergunta
-- ao Mercado Pago (pelo serviço) antes de confirmar qualquer coisa.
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

-- de minuto em minuto (pg_cron): confere os pedidos abertos, mesmo com a página do comprador fechada,
-- e manda de novo os e-mails de confirmação que não saíram.
create or replace function public.ticket_orders_cron()
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_start timestamptz := clock_timestamp();
  v_id    uuid;
  v_n     int := 0;
  v_mail  int := 0;
begin
  for v_id in select o.id from public.ticket_orders o
              where o.final_at is null and o.status <> 'pago'
                and (o.gateway_order <> '' or o.expires_at <= now())
              order by o.checked_at nulls first
              limit 60 loop
    exit when clock_timestamp() - v_start > interval '30 seconds';
    perform public.ticket_order_sync(v_id, 20);
    v_n := v_n + 1;
  end loop;
  for v_id in select o.id from public.ticket_orders o
              where o.status = 'pago' and o.email_sent_at is null and o.email_tries < 5
                and o.paid_at > now() - interval '2 days'
              order by o.paid_at
              limit 10 loop
    exit when clock_timestamp() - v_start > interval '40 seconds';
    perform public.ticket_order_email(v_id);
    v_mail := v_mail + 1;
  end loop;
  return json_build_object('ok', true, 'pedidos', v_n, 'emails', v_mail);
end;
$$;

-- =========================================================
-- ADMIN (painel /admin -> Eventos e ingressos)
-- =========================================================

-- lista dos eventos com os números de venda
create or replace function public.admin_ticket_events()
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
    'events', (
      select coalesce(json_agg(json_build_object(
        'id', e.id, 'slug', e.slug, 'title', e.title, 'cover_url', e.cover_url,
        'starts_at', e.starts_at, 'ends_at', e.ends_at, 'when_text', e.when_text, 'venue', e.venue,
        'active', e.active, 'sales', public.ticket_sales_state(e),
        'types', (select count(*) from public.ticket_types t where t.event_id = e.id),
        'sold', (select count(*) from public.tickets t join public.ticket_orders o on o.id = t.order_id
                 where t.event_id = e.id and o.status = 'pago' and t.status = 'valido'),
        'checked_in', (select count(*) from public.tickets t join public.ticket_orders o on o.id = t.order_id
                       where t.event_id = e.id and o.status = 'pago' and t.status = 'valido' and t.checked_in_at is not null),
        'revenue_cents', (select coalesce(sum(o.total_cents), 0) from public.ticket_orders o
                          where o.event_id = e.id and o.status = 'pago'),
        'pending', (select count(*) from public.ticket_orders o
                    where o.event_id = e.id and o.status = 'aguardando' and o.expires_at > now())
      ) order by e.starts_at desc nulls first, e.created_at desc), '[]'::json)
      from public.ticket_events e)
  );
end;
$$;

-- um evento para editar, com os ingressos e quantos já saíram de cada um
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

-- salva o evento e os ingressos de uma vez. Datas chegam com o fuso (ex.: 2027-01-15T19:00:00-04:00).
-- Ingresso tirado da lista é excluído pelo painel direto na tabela (o banco recusa se já teve venda).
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

-- pedidos de um evento (com quem comprou, os itens e os ingressos emitidos)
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

-- ações do admin num pedido:
--   conferir  -> pergunta ao Mercado Pago agora
--   confirmar -> marca como pago à mão (pago em dinheiro, cortesia...) e emite os ingressos.
--                Num pedido que já tinha sido pago e foi cancelado, desfaz o cancelamento.
--                Erro esgotado: o pedido não segura mais os ingressos (cancelado ou fora do prazo) e não sobrou
--                quantidade. O admin aumenta a quantidade no evento e confirma de novo.
--   cancelar  -> cancela o pedido e os ingressos dele (o estorno do dinheiro é feito no painel do Mercado Pago)
--   reenviar  -> manda de novo o e-mail de confirmação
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

-- portaria: entrada no evento. p_action: ver (só mostra), entrar (marca a entrada) ou desfazer.
-- p_code: o que o leitor de QR code leu (o endereço do ingresso) ou o código digitado.
-- p_event: se vier, o ingresso tem de ser deste evento (a portaria de um evento não aceita ingresso de outro).
-- Erros: nao_encontrado, cancelado, outro_evento, ja_entrou (com a hora em que entrou).
-- A resposta leva também "door": quantos ingressos válidos o evento tem e quantos já entraram.
create or replace function public.admin_ticket_checkin(p_code text, p_action text default 'ver', p_event uuid default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_raw  text := btrim(coalesce(p_code, ''));
  v_code text := upper(regexp_replace(coalesce(substring(v_raw from '[?&]c=([A-Za-z0-9-]{6,30})'), v_raw), '[^A-Za-z0-9]', '', 'g'));
  t      public.tickets;
  o      public.ticket_orders;
  v_err  text := '';
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if length(v_code) between 8 and 20 then
    select * into t from public.tickets x where x.code = v_code for update;
  end if;
  if t.id is null then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  select * into o from public.ticket_orders x where x.id = t.order_id;
  if p_event is not null and t.event_id <> p_event then
    v_err := 'outro_evento';
  elsif p_action = 'entrar' then
    if t.status <> 'valido' or o.status <> 'pago' then
      v_err := 'cancelado';
    elsif t.checked_in_at is not null then
      v_err := 'ja_entrou';
    else
      update public.tickets
        set checked_in_at = now(), checked_in_by = lower(coalesce(auth.jwt() ->> 'email', ''))
        where id = t.id
        returning * into t;
    end if;
  elsif p_action = 'desfazer' then
    update public.tickets set checked_in_at = null, checked_in_by = '' where id = t.id returning * into t;
  end if;
  return json_build_object(
    'ok', v_err = '', 'error', nullif(v_err, ''),
    'ticket', json_build_object(
      'code', t.code, 'name', t.type_name,
      'status', case when t.status <> 'valido' or o.status <> 'pago' then 'cancelado'
                     when t.checked_in_at is not null then 'usado' else 'valido' end,
      'checked_in_at', t.checked_in_at, 'checked_in_by', t.checked_in_by,
      'seq', t.seq, 'total', (select count(*) from public.tickets x where x.order_id = t.order_id),
      'order_code', o.code, 'order_status', o.status, 'buyer_name', o.buyer_name, 'buyer_email', o.buyer_email,
      'event_id', t.event_id, 'event_title', (select e.title from public.ticket_events e where e.id = t.event_id)),
    -- o contador da portaria já vai junto (do evento da portaria, se veio; senão, do evento do ingresso)
    'door', (select json_build_object('total', count(*), 'checked_in', count(x.checked_in_at))
             from public.tickets x
             join public.ticket_orders y on y.id = x.order_id
             where x.event_id = coalesce(p_event, t.event_id) and x.status = 'valido' and y.status = 'pago'),
    'now', now());
end;
$$;

-- texto sem acento e em minúsculas, para a busca por nome ("Joao" acha "João")
create or replace function public.ticket_fold(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select translate(lower(coalesce(p, '')),
    'áàâãäåéèêëíìîïóòôõöúùûüçñ',
    'aaaaaaeeeeiiiiooooouuuucn');
$$;

-- portaria: o contador (quantos já entraram) e a busca de ingresso pelo nome, sem baixar a lista de pedidos.
-- Leve de propósito: a tela da portaria chama a cada poucos segundos, em vários celulares, na rede do evento.
-- p_q: nome, e-mail, código do pedido ou do ingresso (2 letras ou mais). Devolve até 40 ingressos;
-- "more" diz quantos ficaram de fora.
create or replace function public.admin_ticket_door(p_event uuid, p_q text default '')
returns json
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_q      text := public.ticket_fold(btrim(coalesce(p_q, '')));
  v_key    text := upper(regexp_replace(coalesce(p_q, ''), '[^A-Za-z0-9]', '', 'g'));
  v_total  int;
  v_in     int;
  v_found  int := 0;
  v_people json;
begin
  if not coalesce(public.is_admin(), false) then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  select count(*), count(t.checked_in_at) into v_total, v_in
  from public.tickets t
  join public.ticket_orders o on o.id = t.order_id
  where t.event_id = p_event and t.status = 'valido' and o.status = 'pago';

  if char_length(v_q) >= 2 then
    with achados as (
      select t.code, t.type_name, t.seq, t.checked_in_at, o.code as order_code, o.buyer_name, o.buyer_email,
             (select count(*) from public.tickets x where x.order_id = t.order_id) as total
      from public.tickets t
      join public.ticket_orders o on o.id = t.order_id
      where t.event_id = p_event and t.status = 'valido' and o.status = 'pago'
        and (strpos(public.ticket_fold(o.buyer_name || ' ' || o.buyer_email || ' ' || o.code), v_q) > 0
             or (char_length(v_key) >= 4 and strpos(t.code, v_key) > 0))
    )
    select (select count(*) from achados),
           (select json_agg(json_build_object(
                     'code', x.code, 'name', x.type_name, 'seq', x.seq, 'total', x.total,
                     'checked_in_at', x.checked_in_at, 'order_code', x.order_code,
                     'buyer_name', x.buyer_name, 'buyer_email', x.buyer_email)
                   order by x.buyer_name, x.order_code, x.seq)
            from (select * from achados a order by a.buyer_name, a.order_code, a.seq limit 40) x)
      into v_found, v_people;
  end if;

  return json_build_object('ok', true, 'total', v_total, 'checked_in', v_in,
    'people', coalesce(v_people, '[]'::json), 'more', greatest(v_found - 40, 0), 'now', now());
end;
$$;

-- como está o pagamento: se o banco já foi ligado ao serviço de pagamento (a chave em si nunca volta) e o prazo do Pix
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

-- guarda o que vier: o prazo do Pix (pix_minutes), o cartão (card_enabled, card_installments), quem paga a
-- taxa do cartão (card_fee_buyer, com a taxa em card_fee_bp) e/ou a ligação com o serviço de pagamento
-- (service_url + service_key; a chave vai direto para o cofre). Quem manda a ligação é o próprio serviço,
-- em nome do admin que clicou em "Ligar": a chave nunca passa pelo navegador.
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

-- testa o pagamento de ponta a ponta: o banco chama o serviço, e o serviço pergunta ao Mercado Pago
-- se as credenciais valem e se a conta aceita Pix (tem chave Pix cadastrada). Traz também os juros das
-- parcelas, como estão hoje na conta do Mercado Pago ("rates"), e guarda para a tela do admin.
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

-- =========================================================
-- QUEM PODE CHAMAR O QUÊ
-- =========================================================
-- funções internas: ninguém de fora chama
revoke execute on function public.ticket_ip_hash() from public, anon, authenticated;
revoke execute on function public.ticket_rand_code(int) from public, anon, authenticated;
revoke execute on function public.ticket_cpf_ok(text) from public, anon, authenticated;
revoke execute on function public.ticket_slug(text) from public, anon, authenticated;
revoke execute on function public.ticket_money(bigint) from public, anon, authenticated;
revoke execute on function public.ticket_when(public.ticket_events) from public, anon, authenticated;
revoke execute on function public.ticket_sales_state(public.ticket_events) from public, anon, authenticated;
revoke execute on function public.ticket_left(uuid) from public, anon, authenticated;
revoke execute on function public.ticket_fold(text) from public, anon, authenticated;
revoke execute on function public.ticket_account_from_token(text) from public, anon, authenticated;
revoke execute on function public.ticket_session_new(uuid) from public, anon, authenticated;
revoke execute on function public.ticket_send_code(text, text, text) from public, anon, authenticated;
revoke execute on function public.ticket_check_code(text, text, text) from public, anon, authenticated;
revoke execute on function public.ticket_pass_ok(text) from public, anon, authenticated;
revoke execute on function public.ticket_gateway_service() from public, anon, authenticated;
revoke execute on function public.ticket_http(text, text, text, text, int) from public, anon, authenticated;
revoke execute on function public.ticket_jsonb(text) from public, anon, authenticated;
revoke execute on function public.ticket_gateway_body(uuid, int) from public, anon, authenticated;
revoke execute on function public.ticket_card_fee(int) from public, anon, authenticated;
revoke execute on function public.ticket_card_rates(jsonb) from public, anon, authenticated;
revoke execute on function public.ticket_url(text) from public, anon, authenticated;
revoke execute on function public.ticket_code_fmt(text) from public, anon, authenticated;
revoke execute on function public.ticket_qr(text) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_clean(text) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_hex(text) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_n(numeric) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_width(text, text, numeric, numeric) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_wrap(text, text, numeric, numeric, int) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_text(text, numeric, numeric, numeric, text, text, numeric) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_center(text, numeric, numeric, text, text, numeric) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_rr(numeric, numeric, numeric, numeric, numeric) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_page(uuid) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_doc(uuid[], text) from public, anon, authenticated;
revoke execute on function public.ticket_pdf_b64(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.ticket_send_email(text, text, text, text, text, text, int) from public, anon, authenticated;
revoke execute on function public.ticket_order_json(uuid) from public, anon, authenticated;
revoke execute on function public.ticket_order_email(uuid) from public, anon, authenticated;
revoke execute on function public.ticket_order_paid(uuid, text, text, int, timestamptz) from public, anon, authenticated;
revoke execute on function public.ticket_order_sync(uuid, int) from public, anon, authenticated;
revoke execute on function public.ticket_order_adopt(uuid, text) from public, anon, authenticated;
revoke execute on function public.ticket_orders_cron() from public, anon, authenticated;

-- página pública e conta de quem compra
revoke execute on function public.tickets_events() from public;
revoke execute on function public.tickets_event(text) from public;
revoke execute on function public.ticket_signup(json) from public;
revoke execute on function public.ticket_confirm(text, text) from public;
revoke execute on function public.ticket_resend(text) from public;
revoke execute on function public.ticket_login(text, text) from public;
revoke execute on function public.ticket_password_request(text) from public;
revoke execute on function public.ticket_password_reset(text, text, text) from public;
revoke execute on function public.ticket_me(text) from public;
revoke execute on function public.ticket_account_save(text, json) from public;
revoke execute on function public.ticket_password_change(text, text, text) from public;
revoke execute on function public.ticket_logout(text) from public;
revoke execute on function public.ticket_order_create(text, uuid, json) from public;
revoke execute on function public.ticket_order_pix(text, text) from public;
revoke execute on function public.ticket_order_card(text, text, json) from public;
revoke execute on function public.ticket_order_status(text, text) from public;
revoke execute on function public.ticket_order_cancel(text, text) from public;
revoke execute on function public.ticket_gateway_webhook(jsonb) from public;
revoke execute on function public.ticket_public(text) from public;
revoke execute on function public.ticket_pdf(text) from public;
revoke execute on function public.ticket_order_pdf(text, text) from public;
grant execute on function public.tickets_events() to anon, authenticated;
grant execute on function public.tickets_event(text) to anon, authenticated;
grant execute on function public.ticket_signup(json) to anon, authenticated;
grant execute on function public.ticket_confirm(text, text) to anon, authenticated;
grant execute on function public.ticket_resend(text) to anon, authenticated;
grant execute on function public.ticket_login(text, text) to anon, authenticated;
grant execute on function public.ticket_password_request(text) to anon, authenticated;
grant execute on function public.ticket_password_reset(text, text, text) to anon, authenticated;
grant execute on function public.ticket_me(text) to anon, authenticated;
grant execute on function public.ticket_account_save(text, json) to anon, authenticated;
grant execute on function public.ticket_password_change(text, text, text) to anon, authenticated;
grant execute on function public.ticket_logout(text) to anon, authenticated;
grant execute on function public.ticket_order_create(text, uuid, json) to anon, authenticated;
grant execute on function public.ticket_order_pix(text, text) to anon, authenticated;
grant execute on function public.ticket_order_card(text, text, json) to anon, authenticated;
grant execute on function public.ticket_order_status(text, text) to anon, authenticated;
grant execute on function public.ticket_order_cancel(text, text) to anon, authenticated;
grant execute on function public.ticket_gateway_webhook(jsonb) to anon, authenticated;
grant execute on function public.ticket_public(text) to anon, authenticated;
grant execute on function public.ticket_pdf(text) to anon, authenticated;
grant execute on function public.ticket_order_pdf(text, text) to anon, authenticated;

-- admin
revoke execute on function public.admin_ticket_events() from public, anon;
revoke execute on function public.admin_ticket_event_get(uuid) from public, anon;
revoke execute on function public.admin_ticket_event_save(json) from public, anon;
revoke execute on function public.admin_ticket_orders(uuid) from public, anon;
revoke execute on function public.admin_ticket_order_action(uuid, text, text) from public, anon;
revoke execute on function public.admin_ticket_checkin(text, text, uuid) from public, anon;
revoke execute on function public.admin_ticket_door(uuid, text) from public, anon;
revoke execute on function public.admin_ticket_gateway_get() from public, anon;
revoke execute on function public.admin_ticket_gateway_save(json) from public, anon;
revoke execute on function public.admin_ticket_gateway_test() from public, anon;
grant execute on function public.admin_ticket_events() to authenticated;
grant execute on function public.admin_ticket_event_get(uuid) to authenticated;
grant execute on function public.admin_ticket_event_save(json) to authenticated;
grant execute on function public.admin_ticket_orders(uuid) to authenticated;
grant execute on function public.admin_ticket_order_action(uuid, text, text) to authenticated;
grant execute on function public.admin_ticket_checkin(text, text, uuid) to authenticated;
grant execute on function public.admin_ticket_door(uuid, text) to authenticated;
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

-- =========================================================
-- CONFERÊNCIA DE MINUTO EM MINUTO (pg_cron)
-- Confirma o pagamento mesmo se a pessoa fechar a página antes de o Pix cair.
-- Se o pg_cron não puder ser ligado, o resto continua funcionando: a página do comprador e o aviso
-- do Mercado Pago também confirmam o pagamento, e o admin tem o botão "Conferir pagamento".
-- =========================================================
do $$
begin
  if not exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      create extension if not exists pg_cron with schema pg_catalog;
    exception when others then
      raise notice 'pg_cron não foi ligado (%). Ligue em Database -> Extensions e rode este arquivo de novo.', sqlerrm;
    end;
  end if;
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.schedule('ingressos-conferir', '* * * * *', 'select public.ticket_orders_cron()');
  end if;
end $$;
