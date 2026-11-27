-- =========================================================
-- Chama Church: Área do Membro, entrada e cadastro pelo e-mail (Resend)
--
-- Como funciona:
--   1. A pessoa digita o e-mail e aperta "Entrar". O banco gera um código de 6 números,
--      guarda só o "hash" dele e manda o código por e-mail pelo Resend.
--      O código vale por 10 minutos e só serve uma vez.
--   2. Membro aprovado: entra na Área do Membro.
--      E-mail novo: preenche nome, WhatsApp e unidade. O cadastro fica "pendente"
--      (bloqueado) e os admins recebem um e-mail avisando.
--   3. O admin clica em "Aprovar". A pessoa recebe um e-mail dizendo que o acesso foi liberado.
--   O admin não gera mais código (a função admin_member_code foi removida).
--
-- Rode depois de membros.sql.
-- A chave do Resend fica no cofre do Supabase (nunca no código do site). Para guardar:
--   select vault.create_secret('re_SUA-CHAVE', 'resend_api_key', 'Chave da API Resend (Área do Membro)');
-- Para trocar a chave depois:
--   select vault.update_secret((select id from vault.secrets where name = 'resend_api_key'), 're_NOVA-CHAVE');
-- =========================================================

-- ---------- situação do cadastro ----------
-- aprovado: pode entrar. pendente: se cadastrou sozinho e espera um admin aprovar.
-- (cadastros feitos pelo admin já nascem aprovados)
alter table public.members add column if not exists status text not null default 'aprovado';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'members_status_check') then
    alter table public.members add constraint members_status_check check (status in ('pendente', 'aprovado'));
  end if;
end $$;

-- ---------- códigos por e-mail (servem para membros e para quem vai se cadastrar) ----------
create table if not exists public.member_email_codes (
  email             text primary key check (email = lower(email)),
  code_hash         text,
  code_expires_at   timestamptz,
  failed_attempts   int not null default 0,
  locked_until      timestamptz,
  signup_hash       text,          -- depois de confirmar o código, um e-mail novo pode completar o cadastro
  signup_expires_at timestamptz,
  updated_at        timestamptz not null default now()
);

-- pedidos de código (para limitar abusos)
create table if not exists public.member_code_requests (
  id         bigint generated always as identity primary key,
  ip_hash    text not null,
  email      text not null,
  sent       boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists member_code_requests_email_idx on public.member_code_requests (email, created_at);
create index if not exists member_code_requests_ip_idx on public.member_code_requests (ip_hash, created_at);
create index if not exists member_code_requests_time_idx on public.member_code_requests (created_at);

-- só as funções mexem nessas tabelas
revoke all on public.member_email_codes, public.member_code_requests from anon, authenticated;
alter table public.member_email_codes   enable row level security;
alter table public.member_code_requests enable row level security;

-- o código gerado pelo admin deixa de existir
drop function if exists public.admin_member_code(uuid);

-- ---------- funções internas de e-mail ----------
create or replace function public.html_esc(p text)
returns text
language sql
immutable
set search_path = ''
as $$
  select replace(replace(replace(replace(replace(coalesce(p, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;'), '''', '&#39;');
$$;

-- moldura dos e-mails (fundo claro, logo, rodapé); p_body já vem em HTML
create or replace function public.email_layout(p_body text)
returns text
language sql
immutable
set search_path = ''
as $$
  select format($html$<!doctype html>
<html lang="pt-BR"><body style="margin:0;padding:0;background:#f4f4f5;">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;">
<tr><td align="center">
<table role="presentation" width="100%%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#ffffff;border-radius:16px;">
<tr><td align="center" style="padding:36px 32px 8px;"><img src="https://chamachurch.com.br/assets/img/logo-preto.png" alt="Chama Church" height="44" style="display:block;height:44px;width:auto;border:0;"></td></tr>
<tr><td style="padding:16px 32px 36px;font-size:16px;line-height:24px;color:#111111;">%s</td></tr>
</table>
<p style="margin:16px 0 0;font-size:12px;line-height:18px;color:#888888;">Chama Church · Manaus/AM</p>
</td></tr></table>
</body></html>$html$, p_body);
$$;

-- botão de link dentro do e-mail
create or replace function public.email_button(p_url text, p_label text)
returns text
language sql
immutable
set search_path = ''
as $$
  select format('<p style="margin:28px 0 4px;text-align:center;"><a href="%s" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;font-weight:700;font-size:15px;padding:14px 26px;border-radius:999px;">%s</a></p>',
                public.html_esc(p_url), public.html_esc(p_label));
$$;

-- manda um e-mail pelo Resend; devolve true se o Resend aceitou.
-- p_timeout_ms: pedidos sem login são cortados pelo banco em 3 s, então o envio precisa responder antes.
create or replace function public.send_email(p_to text[], p_subject text, p_html text, p_text text, p_timeout_ms int default 2400)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key    text;
  v_status int;
begin
  if p_to is null or cardinality(p_to) = 0 then
    return false;
  end if;
  select s.decrypted_secret into v_key from vault.decrypted_secrets s where s.name = 'resend_api_key' limit 1;
  if v_key is null then
    return false;
  end if;
  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', p_timeout_ms::text);
    select r.status into v_status from extensions.http((
      'POST', 'https://api.resend.com/emails',
      array[extensions.http_header('Authorization', 'Bearer ' || v_key)],
      'application/json',
      json_build_object(
        'from', 'Chama Church <nao-responda@chamachurch.com.br>',
        'to', to_json(p_to),
        'subject', p_subject,
        'html', p_html,
        'text', p_text
      )::text
    )::extensions.http_request) r;
  exception when others then
    v_status := 0;
  end;
  return v_status between 200 and 299;
end;
$$;

-- ---------- 1. pedir o código (botão "Entrar") ----------
-- Manda código para qualquer e-mail (membro ou não), então a resposta é igual para todos.
-- Limites: 1 pedido por minuto e 5 por hora por e-mail; 40 por hora por rede (igreja no mesmo Wi-Fi);
-- 100 por hora no total (protege a cota do Resend).
create or replace function public.member_request_code(p_email text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email   text := lower(trim(coalesce(p_email, '')));
  v_headers json := nullif(current_setting('request.headers', true), '')::json;
  v_ip_hash text;
  v_last    timestamptz;
  v_req     bigint;
  v_locked  timestamptz;
  v_name    text;
  v_first   text;
  v_code    text;
  v_body    text;
  v_text    text;
begin
  if v_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$' or length(v_email) > 254 then
    return json_build_object('ok', false, 'error', 'email');
  end if;

  v_ip_hash := public.member_hash('ip:' || coalesce(split_part(v_headers ->> 'x-forwarded-for', ',', 1), ''));
  delete from public.member_code_requests where created_at < now() - interval '1 day';

  if (select count(*) from public.member_code_requests where sent and created_at > now() - interval '1 hour') >= 100
     or (select count(*) from public.member_code_requests
         where ip_hash = v_ip_hash and created_at > now() - interval '1 hour') >= 40 then
    return json_build_object('ok', false, 'error', 'muitos_pedidos');
  end if;
  select max(created_at) into v_last from public.member_code_requests
    where email = v_email and created_at > now() - interval '60 seconds';
  if v_last is not null then
    return json_build_object('ok', false, 'error', 'aguarde',
      'wait', greatest(1, ceil(60 - extract(epoch from now() - v_last)))::int);
  end if;
  if (select count(*) from public.member_code_requests
      where email = v_email and created_at > now() - interval '1 hour') >= 5 then
    return json_build_object('ok', false, 'error', 'muitos_pedidos');
  end if;

  select c.locked_until into v_locked from public.member_email_codes c where c.email = v_email;
  if v_locked is not null and v_locked > now() then
    return json_build_object('ok', false, 'error', 'bloqueado');
  end if;

  insert into public.member_code_requests (ip_hash, email) values (v_ip_hash, v_email) returning id into v_req;

  v_code := lpad(((('x' || encode(extensions.gen_random_bytes(4), 'hex'))::bit(32)::bigint) % 1000000)::text, 6, '0');
  insert into public.member_email_codes (email, code_hash, code_expires_at, failed_attempts, locked_until, signup_hash, signup_expires_at, updated_at)
  values (v_email, extensions.crypt(v_code, extensions.gen_salt('bf', 8)), now() + interval '10 minutes', 0, null, null, null, now())
  on conflict (email) do update
    set code_hash = excluded.code_hash, code_expires_at = excluded.code_expires_at,
        failed_attempts = 0, locked_until = null, signup_hash = null, signup_expires_at = null, updated_at = now();

  select m.name into v_name from public.members m where m.email = v_email;
  v_first := split_part(trim(coalesce(v_name, '')), ' ', 1);
  v_body := (case when v_first = '' then 'Olá!' else 'Olá, ' || public.html_esc(v_first) || '!' end)
    || '<br><br>Use este código para entrar na Área do Membro da Chama Church:'
    || '<div style="margin:24px 0;text-align:center;"><span style="display:inline-block;font-family:''Courier New'',Courier,monospace;font-size:36px;line-height:44px;font-weight:700;letter-spacing:10px;color:#111111;background:#f4f4f5;border-radius:12px;padding:14px 18px 14px 28px;">'
    || v_code || '</span></div>'
    || '<span style="font-size:14px;line-height:22px;color:#555555;">O código vale por 10 minutos e só pode ser usado uma vez.<br>Se não foi você que pediu, é só ignorar este e-mail.</span>';
  v_text := (case when v_first = '' then 'Olá!' else 'Olá, ' || v_first || '!' end)
    || E'\n\nUse este código para entrar na Área do Membro da Chama Church:\n\n' || v_code
    || E'\n\nO código vale por 10 minutos e só pode ser usado uma vez.\nSe não foi você que pediu, é só ignorar este e-mail.\n\nChama Church · Manaus/AM';

  if public.send_email(array[v_email], 'Seu código de acesso: ' || v_code, public.email_layout(v_body), v_text, 2400) then
    update public.member_code_requests set sent = true where id = v_req;
    return json_build_object('ok', true);
  end if;
  -- o e-mail não saiu: o pedido não conta para os limites e o código gerado deixa de valer
  delete from public.member_code_requests where id = v_req;
  update public.member_email_codes set code_hash = null, code_expires_at = null where email = v_email;
  return json_build_object('ok', false, 'error', 'envio');
end;
$$;

-- ---------- 2. conferir o código ----------
-- Respostas: ok (entrou), cadastro (e-mail novo: completar o cadastro), pendente (esperando aprovação),
-- inativo (acesso desligado pelo admin), invalido, expirado, bloqueado, muitas_tentativas.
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
  v_found   boolean;
  v_hash    text;
  v_expires timestamptz;
  v_locked  timestamptz;
  v_id      uuid;
  v_name    text;
  v_active  boolean;
  v_status  text;
  v_token   text;
begin
  v_ip_hash := public.member_hash('ip:' || coalesce(split_part(v_headers ->> 'x-forwarded-for', ',', 1), ''));

  -- limpa tentativas antigas e limita por aparelho/rede: 20 erros em 15 min
  delete from public.member_login_attempts where created_at < now() - interval '1 day';
  if (select count(*) from public.member_login_attempts
      where ip_hash = v_ip_hash and not ok and created_at > now() - interval '15 minutes') >= 20 then
    return json_build_object('ok', false, 'error', 'muitas_tentativas');
  end if;

  -- "for update": tentativas ao mesmo tempo para o mesmo e-mail esperam uma pela outra,
  -- assim ninguém passa do limite de 5 erros mandando vários códigos de uma vez
  select true, c.code_hash, c.code_expires_at, c.locked_until into v_found, v_hash, v_expires, v_locked
  from public.member_email_codes c where c.email = v_email
  for update;
  if v_found then
    -- bloqueio terminou: zera o contador
    if v_locked is not null and v_locked <= now() then
      update public.member_email_codes set failed_attempts = 0, locked_until = null where email = v_email;
      v_locked := null;
    end if;
    if v_locked is not null then
      return json_build_object('ok', false, 'error', 'bloqueado');
    end if;
  end if;

  if v_hash is null or length(v_code) <> 6 or extensions.crypt(v_code, v_hash) <> v_hash then
    insert into public.member_login_attempts (ip_hash, email, ok) values (v_ip_hash, v_email, false);
    if v_found then
      -- 5 erros seguidos: bloqueia 15 minutos e o código deixa de valer
      update public.member_email_codes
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
    update public.member_email_codes set code_hash = null, code_expires_at = null, updated_at = now() where email = v_email;
    return json_build_object('ok', false, 'error', 'expirado');
  end if;

  -- código certo: não serve mais
  update public.member_email_codes
    set code_hash = null, code_expires_at = null, failed_attempts = 0, locked_until = null, updated_at = now()
    where email = v_email;
  insert into public.member_login_attempts (ip_hash, email, ok) values (v_ip_hash, v_email, true);

  select m.id, m.name, m.active, m.status into v_id, v_name, v_active, v_status
  from public.members m where m.email = v_email;

  -- e-mail novo: pode completar o cadastro nos próximos 30 minutos
  if v_id is null then
    v_token := encode(extensions.gen_random_bytes(32), 'hex');
    update public.member_email_codes
      set signup_hash = public.member_hash(v_token), signup_expires_at = now() + interval '30 minutes'
      where email = v_email;
    return json_build_object('ok', false, 'error', 'cadastro', 'signup_token', v_token);
  end if;
  if v_status <> 'aprovado' then
    return json_build_object('ok', false, 'error', 'pendente');
  end if;
  if not v_active then
    return json_build_object('ok', false, 'error', 'inativo');
  end if;

  update public.members set last_login_at = now() where id = v_id;
  delete from public.member_sessions where expires_at < now();
  v_token := encode(extensions.gen_random_bytes(32), 'hex');
  insert into public.member_sessions (token_hash, member_id, expires_at)
  values (public.member_hash(v_token), v_id, now() + interval '30 days');

  return json_build_object('ok', true, 'token', v_token, 'name', v_name);
end;
$$;

-- ---------- 3. completar o cadastro (e-mail novo, depois de confirmar o código) ----------
create or replace function public.member_signup(p_email text, p_token text, p_name text, p_phone text, p_unit text)
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email  text := lower(trim(coalesce(p_email, '')));
  v_name   text := regexp_replace(trim(coalesce(p_name, '')), '\s+', ' ', 'g');
  v_phone  text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
  v_unit   text := trim(coalesce(p_unit, ''));
  v_status text;
  v_admins text[];
  v_body   text;
  v_text   text;
begin
  if coalesce(p_token, '') = '' or not exists (
    select 1 from public.member_email_codes c
    where c.email = v_email and c.signup_hash = public.member_hash(p_token) and c.signup_expires_at > now()
  ) then
    return json_build_object('ok', false, 'error', 'sessao');
  end if;

  select m.status into v_status from public.members m where m.email = v_email;
  if v_status is not null then
    return json_build_object('ok', false, 'error', case when v_status = 'pendente' then 'pendente' else 'ja_cadastrado' end);
  end if;

  if length(v_name) < 3 or length(v_name) > 120 or v_name !~ '[[:alpha:]]' then
    return json_build_object('ok', false, 'error', 'nome');
  end if;
  if length(v_phone) < 10 or length(v_phone) > 13 then
    return json_build_object('ok', false, 'error', 'telefone');
  end if;
  if v_unit <> '' and v_unit <> 'Online'
     and not exists (select 1 from public.units u where u.name = v_unit and u.active) then
    return json_build_object('ok', false, 'error', 'unidade');
  end if;

  insert into public.members (name, email, phone, unit, active, status)
  values (v_name, v_email, v_phone, v_unit, true, 'pendente');
  update public.member_email_codes set signup_hash = null, signup_expires_at = null, updated_at = now() where email = v_email;

  -- avisa os admins (se o e-mail falhar, o cadastro continua valendo)
  select array_agg(a.email) into v_admins from public.admins a;
  v_body := 'Uma pessoa se cadastrou na Área do Membro e está esperando a aprovação:<br><br>'
    || '<strong>' || public.html_esc(v_name) || '</strong><br>'
    || public.html_esc(v_email) || '<br>'
    || 'WhatsApp: ' || public.html_esc(v_phone) || '<br>'
    || 'Unidade: ' || public.html_esc(coalesce(nullif(v_unit, ''), 'não informada'))
    || public.email_button('https://chamachurch.com.br/admin/#members', 'Abrir o admin para aprovar');
  v_text := E'Uma pessoa se cadastrou na Área do Membro e está esperando a aprovação:\n\n'
    || v_name || E'\n' || v_email || E'\nWhatsApp: ' || v_phone
    || E'\nUnidade: ' || coalesce(nullif(v_unit, ''), 'não informada')
    || E'\n\nAprove em: https://chamachurch.com.br/admin/#members';
  perform public.send_email(v_admins, 'Novo cadastro na Área do Membro: ' || v_name, public.email_layout(v_body), v_text, 1800);

  return json_build_object('ok', true);
end;
$$;

-- ---------- 4. aprovado pelo admin: avisa a pessoa por e-mail ----------
create or replace function public.members_notify_approved()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_first text := split_part(trim(coalesce(new.name, '')), ' ', 1);
  v_body  text;
  v_text  text;
begin
  -- se o e-mail falhar, a aprovação continua valendo (send_email nunca dá erro)
  v_body := (case when v_first = '' then 'Olá!' else 'Olá, ' || public.html_esc(v_first) || '!' end)
    || '<br><br>O seu cadastro na Área do Membro da Chama Church foi aprovado. Seja bem-vindo(a)!'
    || '<br><br>Para entrar, abra a Área do Membro, digite este e-mail e use o código que vamos te enviar.'
    || public.email_button('https://chamachurch.com.br/membro/', 'Entrar na Área do Membro');
  v_text := (case when v_first = '' then 'Olá!' else 'Olá, ' || v_first || '!' end)
    || E'\n\nO seu cadastro na Área do Membro da Chama Church foi aprovado. Seja bem-vindo(a)!'
    || E'\n\nPara entrar, abra https://chamachurch.com.br/membro/ , digite este e-mail e use o código que vamos te enviar.'
    || E'\n\nChama Church · Manaus/AM';
  perform public.send_email(array[new.email], 'Seu acesso à Área do Membro foi liberado', public.email_layout(v_body), v_text, 4000);
  return null;
end;
$$;

drop trigger if exists notify_approved on public.members;
create trigger notify_approved
  after update of status on public.members
  for each row
  when (old.status = 'pendente' and new.status = 'aprovado')
  execute function public.members_notify_approved();

-- ---------- sessão: só membro aprovado e com acesso liberado ----------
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
    and m.active
    and m.status = 'aprovado';
$$;

-- ---------- quem pode chamar o quê ----------
revoke execute on function public.html_esc(text) from public, anon, authenticated;
revoke execute on function public.email_layout(text) from public, anon, authenticated;
revoke execute on function public.email_button(text, text) from public, anon, authenticated;
revoke execute on function public.send_email(text[], text, text, text, int) from public, anon, authenticated;
revoke execute on function public.members_notify_approved() from public, anon, authenticated;
revoke execute on function public.member_from_token(text) from public, anon, authenticated;
revoke execute on function public.member_request_code(text) from public;
revoke execute on function public.member_login(text, text) from public;
revoke execute on function public.member_signup(text, text, text, text, text) from public;
grant execute on function public.member_request_code(text) to anon, authenticated;
grant execute on function public.member_login(text, text) to anon, authenticated;
grant execute on function public.member_signup(text, text, text, text, text) to anon, authenticated;
