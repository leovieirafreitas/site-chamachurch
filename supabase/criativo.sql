-- =========================================================
-- Chama Church: Área do Criativo (chamachurch.com.br/criativo)
--
-- O que é: o painel de materiais do time criativo (artes, vídeos, pautas), organizado por
-- ano, mês e semana, com a equipe que tem acesso (como os membros de um quadro do Trello).
--
-- Como funciona:
--   1. Só entra quem está na equipe (tabela criativo_equipe). Quem é admin da equipe convida os
--      outros pela própria página, só com o e-mail. A pessoa convidada digita o e-mail, recebe um
--      código de 6 números (Resend), entra e ACEITA o convite: só depois disso ela vê os materiais.
--      O código vale 10 minutos e só serve uma vez. A sessão vale 30 dias.
--      Papéis: admin (tudo), editor (cria, altera e move materiais), leitor (só vê os materiais).
--   2. Cartões, campanhas e avisos ficam em criativo_itens (um documento JSON por item).
--   3. Ninguém de fora lê essas tabelas direto: tudo passa pelas funções criativo_*, que conferem a sessão.
--   4. Duas pessoas no mesmo cartão: cada item tem um número de versão. Quem grava em cima de uma
--      versão antiga recebe "conflito" e a página recarrega (ninguém sobrescreve o outro sem ver).
--
-- Rode depois de membros.sql e membros-email.sql: este arquivo usa member_hash, send_email,
-- email_layout, email_button e html_esc, que já existem no banco.
-- Depois rode criativo-dados.sql uma vez, para carregar os cartões, campanhas e avisos iniciais.
-- Pode rodar este arquivo de novo sem perder nada.
-- =========================================================

-- ---------- tabelas ----------
-- quem tem acesso ao Criativo.
-- admin: convida, remove e cuida das campanhas e dos avisos. editor: cria, altera e move materiais.
-- leitor: abre e vê tudo, mas não altera nada (o cartão fica fechado para ele).
create table if not exists public.criativo_equipe (
  id            uuid primary key default gen_random_uuid(),
  nome          text not null default '',
  email         text not null unique check (email = lower(email)),
  papel         text not null default 'leitor' constraint criativo_equipe_papel_check check (papel in ('admin', 'editor', 'leitor')),
  ultimo_acesso timestamptz,
  created_at    timestamptz not null default now(),
  aceito_em     timestamptz,
  convidado_por uuid references public.criativo_equipe (id) on delete set null
);
-- convite: quem é convidado só passa a ver o Criativo depois de aceitar (aceito_em preenchido).
-- Quem já estava na equipe antes de existir o convite continua dentro.
do $$
begin
  if not exists (select 1 from information_schema.columns
                 where table_schema = 'public' and table_name = 'criativo_equipe' and column_name = 'aceito_em') then
    alter table public.criativo_equipe add column aceito_em timestamptz;
    update public.criativo_equipe set aceito_em = created_at where aceito_em is null;
  end if;
end $$;
alter table public.criativo_equipe add column if not exists convidado_por uuid references public.criativo_equipe (id) on delete set null;
-- quem instalou a primeira versão (papéis admin e membro) passa para os três papéis de agora
alter table public.criativo_equipe drop constraint if exists criativo_equipe_papel_check;
update public.criativo_equipe set papel = 'editor' where papel = 'membro';
alter table public.criativo_equipe add constraint criativo_equipe_papel_check check (papel in ('admin', 'editor', 'leitor'));
alter table public.criativo_equipe alter column papel set default 'leitor';
-- Google Drive: o que esta pessoa vê (quem define é o admin, em "Meu time").
--   nulo                      ninguém escolheu ainda: vale o padrão do serviço do Drive (DRIVE_PADRAO, que
--                             começa em "tudo": vê tudo o que a conta do Google ligada ao Criativo enxerga)
--   {"t":"tudo"}              vê tudo
--   {"t":"nada"}              não vê o Drive
--   {"t":"sel","m":[..],"c":[..]}  só as pastas do Meu Drive listadas em "m" (pelo nome) e os drives
--                             compartilhados listados em "c" (pelo código)
-- Admin sempre vê tudo. Quem aplica a regra é o serviço do Drive (pasta drive/ do site).
alter table public.criativo_equipe add column if not exists drive jsonb;

-- código de entrada enviado por e-mail (só o "hash" fica guardado)
create table if not exists public.criativo_codigos (
  email           text primary key check (email = lower(email)),
  code_hash       text,
  code_expires_at timestamptz,
  failed_attempts int not null default 0,
  locked_until    timestamptz,
  updated_at      timestamptz not null default now()
);

-- pedidos de código, tentativas de entrada e convites (para limitar abusos)
create table if not exists public.criativo_acessos (
  id         bigint generated always as identity primary key,
  tipo       text not null check (tipo in ('pedido', 'tentativa', 'convite')),
  ip_hash    text not null default '',
  email      text not null default '',
  ok         boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists criativo_acessos_email_idx on public.criativo_acessos (tipo, email, created_at);
create index if not exists criativo_acessos_ip_idx on public.criativo_acessos (tipo, ip_hash, created_at);
create index if not exists criativo_acessos_time_idx on public.criativo_acessos (created_at);

create table if not exists public.criativo_sessoes (
  token_hash text primary key,
  pessoa_id  uuid not null references public.criativo_equipe (id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists criativo_sessoes_pessoa_idx on public.criativo_sessoes (pessoa_id);

-- cartões, campanhas e avisos: um documento por item, com a versão e quem mexeu por último
create table if not exists public.criativo_itens (
  tipo       text not null check (tipo in ('cartao', 'campanha', 'aviso')),
  id         text not null check (id ~ '^[A-Za-z0-9_-]{1,40}$'),
  dados      jsonb not null check (jsonb_typeof(dados) = 'object'),
  versao     int not null default 1,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.criativo_equipe (id) on delete set null,
  primary key (tipo, id)
);

-- contador de mudanças: a página pergunta "mudou algo desde o número N?" a cada 15 segundos
-- e só recebe os dados de novo quando mudou
create table if not exists public.criativo_rev (
  id int primary key check (id = 1),
  n  bigint not null default 0
);
insert into public.criativo_rev (id, n) values (1, 0) on conflict (id) do nothing;

-- ---------- permissões ----------
-- ninguém acessa as tabelas direto, nem logado no admin: só as funções abaixo
revoke all on public.criativo_equipe, public.criativo_codigos, public.criativo_acessos,
              public.criativo_sessoes, public.criativo_itens, public.criativo_rev from anon, authenticated;
alter table public.criativo_equipe   enable row level security;
alter table public.criativo_codigos  enable row level security;
alter table public.criativo_acessos  enable row level security;
alter table public.criativo_sessoes  enable row level security;
alter table public.criativo_itens    enable row level security;
alter table public.criativo_rev      enable row level security;

-- ---------- funções internas ----------
-- de quem é a sessão, mesmo que a pessoa ainda não tenha aceitado o convite (nulo se não existe ou venceu)
create or replace function public.criativo_sessao(p_token text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select s.pessoa_id
  from public.criativo_sessoes s
  where coalesce(p_token, '') <> ''
    and s.token_hash = public.member_hash(p_token)
    and s.expires_at > now();
$$;

-- quem está no time de verdade: sessão válida e convite aceito.
-- Todas as funções que leem ou gravam materiais usam esta: quem não aceitou o convite não passa.
create or replace function public.criativo_pessoa(p_token text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select e.id
  from public.criativo_equipe e
  where e.id = public.criativo_sessao(p_token)
    and e.aceito_em is not null;
$$;

-- marca que algo mudou. Como todos passam por esta linha, as gravações acontecem uma por vez
-- e o número sempre acompanha a ordem em que as mudanças ficaram valendo.
create or replace function public.criativo_tocar()
returns bigint
language sql
security definer
set search_path = ''
as $$
  update public.criativo_rev set n = n + 1 where id = 1 returning n;
$$;

-- ---------- 1. pedir o código ----------
-- Só manda código para quem está na equipe.
-- Limites: 1 pedido por minuto e 5 por hora por e-mail; 40 por hora por rede; 60 e-mails por hora no total.
create or replace function public.criativo_pedir_codigo(p_email text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email   text := lower(trim(coalesce(p_email, '')));
  v_headers json := nullif(current_setting('request.headers', true), '')::json;
  v_ip_hash text;
  v_id      uuid;
  v_nome    text;
  v_first   text;
  v_last    timestamptz;
  v_req     bigint;
  v_locked  timestamptz;
  v_code    text;
  v_body    text;
  v_text    text;
begin
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(v_email) > 254 then
    return json_build_object('ok', false, 'error', 'email');
  end if;

  v_ip_hash := public.member_hash('ip:' || coalesce(split_part(v_headers ->> 'x-forwarded-for', ',', 1), ''));
  delete from public.criativo_acessos where created_at < now() - interval '1 day';

  if (select count(*) from public.criativo_acessos
      where tipo = 'pedido' and ip_hash = v_ip_hash and created_at > now() - interval '1 hour') >= 40
     or (select count(*) from public.criativo_acessos
         where tipo = 'pedido' and ok and created_at > now() - interval '1 hour') >= 60 then
    return json_build_object('ok', false, 'error', 'muitos_pedidos');
  end if;

  select e.id, e.nome into v_id, v_nome from public.criativo_equipe e where e.email = v_email;
  if v_id is null then
    -- conta o pedido (limite por rede), mas não manda e-mail para quem é de fora
    insert into public.criativo_acessos (tipo, ip_hash, email) values ('pedido', v_ip_hash, v_email);
    return json_build_object('ok', false, 'error', 'fora_da_equipe');
  end if;

  select max(created_at) into v_last from public.criativo_acessos
    where tipo = 'pedido' and email = v_email and created_at > now() - interval '60 seconds';
  if v_last is not null then
    return json_build_object('ok', false, 'error', 'aguarde',
      'wait', greatest(1, ceil(60 - extract(epoch from now() - v_last)))::int);
  end if;
  if (select count(*) from public.criativo_acessos
      where tipo = 'pedido' and email = v_email and created_at > now() - interval '1 hour') >= 5 then
    return json_build_object('ok', false, 'error', 'muitos_pedidos');
  end if;

  select c.locked_until into v_locked from public.criativo_codigos c where c.email = v_email;
  if v_locked is not null and v_locked > now() then
    return json_build_object('ok', false, 'error', 'bloqueado');
  end if;

  insert into public.criativo_acessos (tipo, ip_hash, email) values ('pedido', v_ip_hash, v_email) returning id into v_req;

  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into public.criativo_codigos (email, code_hash, code_expires_at, failed_attempts, locked_until, updated_at)
  values (v_email, extensions.crypt(v_code, extensions.gen_salt('bf', 8)), now() + interval '10 minutes', 0, null, now())
  on conflict (email) do update
    set code_hash = excluded.code_hash, code_expires_at = excluded.code_expires_at,
        failed_attempts = 0, locked_until = null, updated_at = now();

  v_first := split_part(trim(coalesce(v_nome, '')), ' ', 1);
  v_body := (case when v_first = '' then 'Olá!' else 'Olá, ' || public.html_esc(v_first) || '!' end)
    || '<br><br>Use este código para entrar no Criativo da Chama Church:'
    || '<div style="margin:24px 0;text-align:center;"><span style="display:inline-block;font-family:''Courier New'',Courier,monospace;font-size:36px;line-height:44px;font-weight:700;letter-spacing:10px;color:#111111;background:#f4f4f5;border-radius:12px;padding:14px 18px 14px 28px;">'
    || v_code || '</span></div>'
    || '<span style="font-size:14px;line-height:22px;color:#555555;">O código vale por 10 minutos e só pode ser usado uma vez.<br>Se não foi você que pediu, é só ignorar este e-mail.</span>';
  v_text := (case when v_first = '' then 'Olá!' else 'Olá, ' || v_first || '!' end)
    || E'\n\nUse este código para entrar no Criativo da Chama Church:\n\n' || v_code
    || E'\n\nO código vale por 10 minutos e só pode ser usado uma vez.\nSe não foi você que pediu, é só ignorar este e-mail.\n\nChama Church · Manaus/AM';

  if public.send_email(array[v_email], 'Seu código do Criativo: ' || v_code, public.email_layout(v_body), v_text, 2400) then
    update public.criativo_acessos set ok = true where id = v_req;
    return json_build_object('ok', true);
  end if;
  -- o e-mail não saiu: o pedido não conta para os limites e o código gerado deixa de valer
  delete from public.criativo_acessos where id = v_req;
  update public.criativo_codigos set code_hash = null, code_expires_at = null where email = v_email;
  return json_build_object('ok', false, 'error', 'envio');
end;
$$;

-- ---------- 2. conferir o código e entrar ----------
-- Respostas: ok (com o token da sessão), invalido, expirado, bloqueado, muitas_tentativas, fora_da_equipe.
create or replace function public.criativo_entrar(p_email text, p_code text)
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
  v_found   boolean;
  v_hash    text;
  v_expires timestamptz;
  v_locked  timestamptz;
  v_id      uuid;
  v_token   text;
begin
  v_ip_hash := public.member_hash('ip:' || coalesce(split_part(v_headers ->> 'x-forwarded-for', ',', 1), ''));

  -- por aparelho/rede: 20 erros em 15 minutos
  if (select count(*) from public.criativo_acessos
      where tipo = 'tentativa' and ip_hash = v_ip_hash and not ok and created_at > now() - interval '15 minutes') >= 20 then
    return json_build_object('ok', false, 'error', 'muitas_tentativas');
  end if;

  -- "for update": tentativas ao mesmo tempo para o mesmo e-mail esperam uma pela outra,
  -- assim ninguém passa do limite de 5 erros mandando vários códigos de uma vez
  select true, c.code_hash, c.code_expires_at, c.locked_until into v_found, v_hash, v_expires, v_locked
  from public.criativo_codigos c where c.email = v_email
  for update;
  if v_found then
    if v_locked is not null and v_locked <= now() then
      update public.criativo_codigos set failed_attempts = 0, locked_until = null where email = v_email;
      v_locked := null;
    end if;
    if v_locked is not null then
      return json_build_object('ok', false, 'error', 'bloqueado');
    end if;
  end if;

  if v_hash is null or length(v_code) <> 6 or extensions.crypt(v_code, v_hash) <> v_hash then
    insert into public.criativo_acessos (tipo, ip_hash, email, ok) values ('tentativa', v_ip_hash, v_email, false);
    if v_found then
      -- 5 erros seguidos: bloqueia 15 minutos e o código deixa de valer
      update public.criativo_codigos
        set failed_attempts = failed_attempts + 1,
            locked_until = case when failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end,
            code_hash = case when failed_attempts + 1 >= 5 then null else code_hash end,
            updated_at = now()
        where email = v_email;
    end if;
    return json_build_object('ok', false, 'error', 'invalido');
  end if;

  -- código certo, mas vencido
  if v_expires is null or v_expires <= now() then
    update public.criativo_codigos set code_hash = null, code_expires_at = null, updated_at = now() where email = v_email;
    return json_build_object('ok', false, 'error', 'expirado');
  end if;

  -- código certo: não serve mais
  update public.criativo_codigos
    set code_hash = null, code_expires_at = null, failed_attempts = 0, locked_until = null, updated_at = now()
    where email = v_email;
  insert into public.criativo_acessos (tipo, ip_hash, email, ok) values ('tentativa', v_ip_hash, v_email, true);

  -- a pessoa pode ter sido removida da equipe entre pedir o código e digitar
  select e.id into v_id from public.criativo_equipe e where e.email = v_email;
  if v_id is null then
    return json_build_object('ok', false, 'error', 'fora_da_equipe');
  end if;

  update public.criativo_equipe set ultimo_acesso = now() where id = v_id;
  delete from public.criativo_sessoes where expires_at < now();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.criativo_sessoes (token_hash, pessoa_id, expires_at)
  values (public.member_hash(v_token), v_id, now() + interval '30 days');

  return json_build_object('ok', true, 'token', v_token);
end;
$$;

-- ---------- 3. sair ----------
create or replace function public.criativo_sair(p_token text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.criativo_sessoes where token_hash = public.member_hash(coalesce(p_token, ''));
  return json_build_object('ok', true);
end;
$$;

-- ---------- 4. ler tudo (cartões, campanhas, avisos e equipe) ----------
-- p_rev: o número que a página já tem. Se nada mudou, responde só "igual" (resposta pequena).
-- E-mail, último acesso e convites ainda não aceitos só vão para quem é admin.
-- Quem ainda não aceitou o convite não recebe material nenhum: só fica sabendo quem convidou.
create or replace function public.criativo_dados(p_token text, p_rev bigint default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid := public.criativo_sessao(p_token);
  v_nome   text;
  v_email  text;
  v_papel  text;
  v_aceito timestamptz;
  v_por    uuid;
  v_rev    bigint;
begin
  if v_id is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select e.nome, e.email, e.papel, e.aceito_em, e.convidado_por into v_nome, v_email, v_papel, v_aceito, v_por
  from public.criativo_equipe e where e.id = v_id;

  if v_aceito is null then
    return json_build_object('ok', true, 'convite', json_build_object(
      'de', (select nullif(trim(c.nome), '') from public.criativo_equipe c where c.id = v_por),
      'email', v_email, 'papel', v_papel));
  end if;

  -- o número é lido antes dos dados: se alguém gravar no meio, a página só busca de novo na próxima
  select r.n into v_rev from public.criativo_rev r where r.id = 1;
  if p_rev is not null and p_rev = v_rev then
    return json_build_object('ok', true, 'igual', true, 'rev', v_rev);
  end if;

  return json_build_object(
    'ok', true,
    'rev', v_rev,
    'eu', json_build_object('id', v_id, 'nome', v_nome, 'email', v_email, 'papel', v_papel),
    'equipe', (
      select coalesce(json_agg(json_build_object(
        'id', e.id, 'nome', e.nome, 'papel', e.papel,
        'pend', e.aceito_em is null,
        'email', case when v_papel = 'admin' then e.email end,
        'acesso', case when v_papel = 'admin' then e.ultimo_acesso end,
        'drive', case when v_papel = 'admin' then e.drive end
      ) order by e.created_at, e.id), '[]'::json)
      from public.criativo_equipe e
      where e.aceito_em is not null or v_papel = 'admin'
    ),
    'itens', (
      select coalesce(json_agg(json_build_object(
        'tipo', i.tipo, 'id', i.id, 'v', i.versao, 'em', i.updated_at, 'por', i.updated_by, 'd', i.dados
      ) order by i.tipo, i.id), '[]'::json)
      from public.criativo_itens i
    )
  );
end;
$$;

-- ---------- 5. gravar um item (cartão, campanha ou aviso) ----------
-- p_versao: a versão que a página tinha (nulo para item novo).
-- Respostas: ok (com a versão nova), sessao, dados (formato errado ou maior que 10 KB), permissao
-- (leitor não grava nada; aviso é só para admin), conflito (outra pessoa gravou antes),
-- apagado (o item não existe mais), limite.
create or replace function public.criativo_salvar(p_token text, p_tipo text, p_id text, p_dados jsonb, p_versao int default null)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id     uuid := public.criativo_pessoa(p_token);
  v_papel  text;
  v_versao int;
  v_n      int;
begin
  if v_id is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select e.papel into v_papel from public.criativo_equipe e where e.id = v_id;

  if p_tipo is null or p_tipo not in ('cartao', 'campanha', 'aviso')
     or p_id is null or p_id !~ '^[A-Za-z0-9_-]{1,40}$'
     or p_dados is null or jsonb_typeof(p_dados) <> 'object'
     or coalesce(p_dados ->> 'id', '') <> p_id
     or octet_length(p_dados::text) > 10000 then
    return json_build_object('ok', false, 'error', 'dados');
  end if;
  if v_papel not in ('admin', 'editor') or (p_tipo = 'aviso' and v_papel <> 'admin') then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;

  select i.versao into v_versao from public.criativo_itens i where i.tipo = p_tipo and i.id = p_id for update;
  if found then
    if p_versao is distinct from v_versao then
      return json_build_object('ok', false, 'error', 'conflito');
    end if;
    update public.criativo_itens
      set dados = p_dados, versao = versao + 1, updated_at = now(), updated_by = v_id
      where tipo = p_tipo and id = p_id;
    v_versao := v_versao + 1;
  else
    if p_versao is not null then
      return json_build_object('ok', false, 'error', 'apagado');
    end if;
    if (select count(*) from public.criativo_itens) >= 20000 then
      return json_build_object('ok', false, 'error', 'limite');
    end if;
    insert into public.criativo_itens (tipo, id, dados, updated_by) values (p_tipo, p_id, p_dados, v_id)
    on conflict (tipo, id) do nothing;
    get diagnostics v_n = row_count;
    if v_n = 0 then
      -- duas pessoas criaram o mesmo id ao mesmo tempo
      return json_build_object('ok', false, 'error', 'conflito');
    end if;
    v_versao := 1;
  end if;

  return json_build_object('ok', true, 'versao', v_versao, 'rev', public.criativo_tocar());
end;
$$;

-- ---------- 6. apagar um item ----------
-- Cartão: admin e editor. Campanha e aviso: só admin. Leitor não apaga nada. Campanha com cartões não é apagada (em_uso).
create or replace function public.criativo_apagar(p_token text, p_tipo text, p_id text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id    uuid := public.criativo_pessoa(p_token);
  v_papel text;
  v_n     int;
  v_rev   bigint;
begin
  if v_id is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select e.papel into v_papel from public.criativo_equipe e where e.id = v_id;

  if p_tipo is null or p_tipo not in ('cartao', 'campanha', 'aviso') or p_id is null then
    return json_build_object('ok', false, 'error', 'dados');
  end if;
  if v_papel not in ('admin', 'editor') or (p_tipo <> 'cartao' and v_papel <> 'admin') then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if p_tipo = 'campanha' and exists (
    select 1 from public.criativo_itens i where i.tipo = 'cartao' and i.dados ->> 'c' = p_id
  ) then
    return json_build_object('ok', false, 'error', 'em_uso');
  end if;

  delete from public.criativo_itens where tipo = p_tipo and id = p_id;
  get diagnostics v_n = row_count;
  if v_n > 0 then
    v_rev := public.criativo_tocar();
  end if;
  return json_build_object('ok', true, 'rev', v_rev);
end;
$$;

-- ---------- 7. equipe: convidar ou editar (só admin) ----------
-- p_id nulo: convida. Basta o e-mail: o nome é opcional (quem já tem cadastro na Área do Membro entra com
--   o nome de lá; os outros escrevem o próprio nome quando entram). A pessoa recebe um e-mail e só passa a
--   fazer parte do time quando aceita. Convidar de novo um e-mail que ainda não aceitou reenvia o convite.
-- p_id preenchido: muda o papel (e o nome, se vier um). A equipe sempre fica com pelo menos um admin.
create or replace function public.criativo_equipe_salvar(p_token text, p_id uuid, p_nome text, p_email text, p_papel text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu       uuid := public.criativo_pessoa(p_token);
  v_eu_nome  text;
  v_eu_papel text;
  v_nome     text := regexp_replace(trim(coalesce(p_nome, '')), '\s+', ' ', 'g');
  v_email    text := lower(trim(coalesce(p_email, '')));
  v_papel    text := coalesce(p_papel, 'leitor');
  v_antes    text;
  v_aceito   timestamptz;
  v_novo     uuid;
  v_reenvio  boolean;
  v_first    text;
  v_quem     text;
  v_body     text;
  v_text     text;
  v_enviado  boolean;
begin
  if v_eu is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select e.nome, e.papel into v_eu_nome, v_eu_papel from public.criativo_equipe e where e.id = v_eu;
  if v_eu_papel <> 'admin' then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if v_nome <> '' and (length(v_nome) < 2 or length(v_nome) > 80) then
    return json_build_object('ok', false, 'error', 'nome');
  end if;
  if v_papel not in ('admin', 'editor', 'leitor') then
    return json_build_object('ok', false, 'error', 'dados');
  end if;

  if p_id is null then
    if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(v_email) > 254 then
      return json_build_object('ok', false, 'error', 'email');
    end if;
    select e.id, e.aceito_em into v_novo, v_aceito from public.criativo_equipe e where e.email = v_email;
    if v_novo is not null and v_aceito is not null then
      return json_build_object('ok', false, 'error', 'ja_na_equipe');
    end if;
    v_reenvio := v_novo is not null;
    if not v_reenvio and (select count(*) from public.criativo_equipe) >= 50 then
      return json_build_object('ok', false, 'error', 'limite');
    end if;
    if (select count(*) from public.criativo_acessos
        where tipo = 'convite' and created_at > now() - interval '1 day') >= 30 then
      return json_build_object('ok', false, 'error', 'muitos_pedidos');
    end if;

    if v_reenvio then
      -- convite que ainda não foi aceito: vale o papel escolhido agora
      update public.criativo_equipe
        set papel = v_papel, convidado_por = v_eu, nome = case when v_nome <> '' then v_nome else nome end
        where id = v_novo
        returning nome into v_nome;
    else
      if v_nome = '' then
        select left(regexp_replace(trim(m.name), '\s+', ' ', 'g'), 80) into v_nome
        from public.members m where lower(m.email) = v_email limit 1;
        v_nome := coalesce(v_nome, '');
      end if;
      insert into public.criativo_equipe (nome, email, papel, convidado_por)
      values (v_nome, v_email, v_papel, v_eu) returning id into v_novo;
    end if;
    insert into public.criativo_acessos (tipo, email, ok) values ('convite', v_email, true);

    -- se o e-mail falhar, o convite continua valendo (a página avisa quem convidou)
    v_first := split_part(v_nome, ' ', 1);
    v_quem := coalesce(nullif(trim(v_eu_nome), ''), 'A equipe');
    v_body := (case when v_first = '' then 'Olá!' else 'Olá, ' || public.html_esc(v_first) || '!' end)
      || '<br><br>' || public.html_esc(v_quem) || ' te convidou para o time do Criativo da Chama Church, o painel onde o time acompanha as artes, os vídeos e as pautas.'
      || '<br><br>Para aceitar, abra o Criativo, digite este e-mail, use o código que vamos te enviar e toque em <b>Aceitar convite</b>.'
      || public.email_button('https://chamachurch.com.br/criativo/', 'Ver o convite');
    v_text := (case when v_first = '' then 'Olá!' else 'Olá, ' || v_first || '!' end)
      || E'\n\n' || v_quem || ' te convidou para o time do Criativo da Chama Church, o painel onde o time acompanha as artes, os vídeos e as pautas.'
      || E'\n\nPara aceitar, abra https://chamachurch.com.br/criativo/ , digite este e-mail, use o código que vamos te enviar e toque em Aceitar convite.'
      || E'\n\nChama Church · Manaus/AM';
    v_enviado := public.send_email(array[v_email], 'Convite para o time do Criativo da Chama Church', public.email_layout(v_body), v_text, 2400);

    perform public.criativo_tocar();
    return json_build_object('ok', true, 'id', v_novo, 'enviado', v_enviado, 'reenviado', v_reenvio);
  end if;

  select e.papel, e.aceito_em into v_antes, v_aceito from public.criativo_equipe e where e.id = p_id for update;
  if not found then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  if v_antes = 'admin' and v_aceito is not null and v_papel <> 'admin'
     and (select count(*) from public.criativo_equipe e where e.papel = 'admin' and e.aceito_em is not null) <= 1 then
    return json_build_object('ok', false, 'error', 'ultimo_admin');
  end if;
  update public.criativo_equipe
    set nome = case when v_nome <> '' then v_nome else nome end, papel = v_papel
    where id = p_id;
  perform public.criativo_tocar();
  return json_build_object('ok', true, 'id', p_id);
end;
$$;

-- ---------- 8. equipe: remover (só admin; ninguém remove a si mesmo) ----------
-- A pessoa sai na hora (as sessões dela são apagadas). Os cartões continuam como estão.
-- Serve também para cancelar um convite que ainda não foi aceito.
create or replace function public.criativo_equipe_remover(p_token text, p_id uuid)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu    uuid := public.criativo_pessoa(p_token);
  v_papel text;
  v_email text;
begin
  if v_eu is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select e.papel into v_papel from public.criativo_equipe e where e.id = v_eu;
  if v_papel <> 'admin' then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if p_id is null or p_id = v_eu then
    return json_build_object('ok', false, 'error', 'voce');
  end if;

  select e.email into v_email from public.criativo_equipe e where e.id = p_id;
  if found then
    delete from public.criativo_codigos where email = v_email;
    delete from public.criativo_equipe where id = p_id;
    perform public.criativo_tocar();
  end if;
  return json_build_object('ok', true);
end;
$$;

-- ---------- 9. meu nome (cada pessoa muda o próprio) ----------
create or replace function public.criativo_meu_nome(p_token text, p_nome text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu   uuid := public.criativo_pessoa(p_token);
  v_nome text := regexp_replace(trim(coalesce(p_nome, '')), '\s+', ' ', 'g');
begin
  if v_eu is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  if length(v_nome) < 2 or length(v_nome) > 80 then
    return json_build_object('ok', false, 'error', 'nome');
  end if;
  update public.criativo_equipe set nome = v_nome where id = v_eu;
  perform public.criativo_tocar();
  return json_build_object('ok', true);
end;
$$;

-- ---------- 10. aceitar o convite ----------
-- Quem foi convidado entra com o próprio e-mail e o código, vê quem convidou e aceita.
-- Só depois disso passa a ver os materiais e aparece no time.
create or replace function public.criativo_convite_aceitar(p_token text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid := public.criativo_sessao(p_token);
begin
  if v_id is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  update public.criativo_equipe set aceito_em = now() where id = v_id and aceito_em is null;
  if found then
    perform public.criativo_tocar();
  end if;
  return json_build_object('ok', true);
end;
$$;

-- ---------- 11. equipe: procurar um e-mail antes de convidar (só admin) ----------
-- A página chama enquanto o admin digita o e-mail em "Meu time": quem já tem cadastro no banco
-- (Área do Membro ou admin do site) aparece pronto para convidar.
-- Só responde para o e-mail inteiro (não lista ninguém por pedaço de e-mail) e só devolve o nome.
create or replace function public.criativo_equipe_buscar(p_token text, p_email text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu     uuid := public.criativo_pessoa(p_token);
  v_email  text := lower(trim(coalesce(p_email, '')));
  v_id     uuid;
  v_aceito timestamptz;
  v_nome   text;
  v_membro text;
  v_admin  boolean;
begin
  if v_eu is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  if (select e.papel from public.criativo_equipe e where e.id = v_eu) <> 'admin' then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(v_email) > 254 then
    return json_build_object('ok', false, 'error', 'email');
  end if;

  select e.id, e.aceito_em, e.nome into v_id, v_aceito, v_nome from public.criativo_equipe e where e.email = v_email;
  select regexp_replace(trim(m.name), '\s+', ' ', 'g') into v_membro from public.members m where lower(m.email) = v_email limit 1;
  v_admin := exists (select 1 from public.admins a where lower(a.email) = v_email);

  return json_build_object(
    'ok', true,
    'email', v_email,
    'nome', coalesce(nullif(v_nome, ''), nullif(v_membro, '')),
    'cadastro', case when v_admin then 'admin' when v_membro is not null then 'membro' end,
    'time', case when v_id is null then null when v_aceito is null then 'convidado' else 'ativo' end
  );
end;
$$;

-- ---------- 12. quem é o dono da sessão (serviço do Google Drive) ----------
-- O serviço que mostra as pastas do Google Drive (pasta drive/ do site) chama esta função antes de
-- responder: só quem está no time (convite aceito) recebe as pastas, e ele fica sabendo o papel e
-- o que o admin liberou para a pessoa (coluna drive).
-- Não devolve nome nem e-mail.
create or replace function public.criativo_quem(p_token text)
returns json
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select json_build_object('ok', true, 'id', e.id, 'papel', e.papel, 'drive', e.drive)
       from public.criativo_equipe e
      where e.id = public.criativo_pessoa(p_token)),
    json_build_object('ok', false, 'error', 'sessao'));
$$;

-- ---------- 13. Google Drive: o que cada pessoa vê (só admin define) ----------
-- p_drive: nulo = volta ao padrão do serviço; {"t":"tudo"} = vê tudo; {"t":"nada"} = não vê;
-- {"t":"sel","m":[nomes de pastas do Meu Drive],"c":[códigos de drives compartilhados]} = só o que está nas listas.
-- Respostas: ok, sessao, permissao, dados (formato errado), nao_encontrado.
create or replace function public.criativo_drive_definir(p_token text, p_id uuid, p_drive jsonb)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_eu    uuid := public.criativo_pessoa(p_token);
  v_papel text;
  v_m     jsonb;
  v_c     jsonb;
  v_ok    jsonb;
begin
  if v_eu is null then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;
  select e.papel into v_papel from public.criativo_equipe e where e.id = v_eu;
  if v_papel <> 'admin' then
    return json_build_object('ok', false, 'error', 'permissao');
  end if;

  if p_drive is null or jsonb_typeof(p_drive) = 'null' then
    v_ok := null;
  elsif jsonb_typeof(p_drive) <> 'object' then
    return json_build_object('ok', false, 'error', 'dados');
  elsif p_drive ->> 't' in ('tudo', 'nada') then
    v_ok := jsonb_build_object('t', p_drive ->> 't');
  elsif p_drive ->> 't' = 'sel' then
    v_m := coalesce(p_drive -> 'm', '[]'::jsonb);
    v_c := coalesce(p_drive -> 'c', '[]'::jsonb);
    if jsonb_typeof(v_m) <> 'array' or jsonb_typeof(v_c) <> 'array'
       or jsonb_array_length(v_m) > 200 or jsonb_array_length(v_c) > 200 then
      return json_build_object('ok', false, 'error', 'dados');
    end if;
    -- pasta: um nome (sem barra); drive compartilhado: o código que o Google dá
    if exists (select 1 from jsonb_array_elements(v_m) x
               where jsonb_typeof(x) <> 'string' or length(x #>> '{}') not between 1 and 255 or (x #>> '{}') like '%/%')
       or exists (select 1 from jsonb_array_elements(v_c) x
                  where jsonb_typeof(x) <> 'string' or (x #>> '{}') !~ '^[A-Za-z0-9_-]{5,200}$') then
      return json_build_object('ok', false, 'error', 'dados');
    end if;
    v_ok := jsonb_build_object(
      't', 'sel',
      'm', (select coalesce(jsonb_agg(n order by n), '[]'::jsonb) from (select distinct x #>> '{}' as n from jsonb_array_elements(v_m) x) a),
      'c', (select coalesce(jsonb_agg(n order by n), '[]'::jsonb) from (select distinct x #>> '{}' as n from jsonb_array_elements(v_c) x) a));
  else
    return json_build_object('ok', false, 'error', 'dados');
  end if;

  update public.criativo_equipe set drive = v_ok where id = p_id;
  if not found then
    return json_build_object('ok', false, 'error', 'nao_encontrado');
  end if;
  perform public.criativo_tocar();
  return json_build_object('ok', true, 'id', p_id);
end;
$$;

-- ---------- quem pode chamar o quê ----------
revoke execute on function public.criativo_sessao(text) from public, anon, authenticated;
revoke execute on function public.criativo_pessoa(text) from public, anon, authenticated;
revoke execute on function public.criativo_tocar() from public, anon, authenticated;
revoke execute on function public.criativo_pedir_codigo(text) from public;
revoke execute on function public.criativo_entrar(text, text) from public;
revoke execute on function public.criativo_sair(text) from public;
revoke execute on function public.criativo_dados(text, bigint) from public;
revoke execute on function public.criativo_salvar(text, text, text, jsonb, int) from public;
revoke execute on function public.criativo_apagar(text, text, text) from public;
revoke execute on function public.criativo_equipe_salvar(text, uuid, text, text, text) from public;
revoke execute on function public.criativo_equipe_remover(text, uuid) from public;
revoke execute on function public.criativo_meu_nome(text, text) from public;
revoke execute on function public.criativo_convite_aceitar(text) from public;
revoke execute on function public.criativo_equipe_buscar(text, text) from public;
revoke execute on function public.criativo_drive_definir(text, uuid, jsonb) from public;
revoke execute on function public.criativo_quem(text) from public;
grant execute on function public.criativo_pedir_codigo(text) to anon, authenticated;
grant execute on function public.criativo_entrar(text, text) to anon, authenticated;
grant execute on function public.criativo_sair(text) to anon, authenticated;
grant execute on function public.criativo_dados(text, bigint) to anon, authenticated;
grant execute on function public.criativo_salvar(text, text, text, jsonb, int) to anon, authenticated;
grant execute on function public.criativo_apagar(text, text, text) to anon, authenticated;
grant execute on function public.criativo_equipe_salvar(text, uuid, text, text, text) to anon, authenticated;
grant execute on function public.criativo_equipe_remover(text, uuid) to anon, authenticated;
grant execute on function public.criativo_meu_nome(text, text) to anon, authenticated;
grant execute on function public.criativo_convite_aceitar(text) to anon, authenticated;
grant execute on function public.criativo_equipe_buscar(text, text) to anon, authenticated;
grant execute on function public.criativo_quem(text) to anon, authenticated;
grant execute on function public.criativo_drive_definir(text, uuid, jsonb) to anon, authenticated;

-- ---------- primeiros administradores da equipe ----------
-- Só quando a equipe ainda está vazia: quem já é admin do site começa como admin do Criativo
-- (sem nome: a página pede no primeiro acesso). Depois disso todo mundo entra por convite, em "Meu time",
-- e rodar este arquivo de novo não traz de volta quem foi removido.
insert into public.criativo_equipe (email, papel, aceito_em)
select lower(a.email), 'admin', now() from public.admins a
where not exists (select 1 from public.criativo_equipe)
on conflict (email) do nothing;
