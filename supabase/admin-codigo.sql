-- =========================================================
-- Chama Church: admin do site entra só com código por e-mail
-- O painel pede o e-mail, o Supabase manda um código de 6 números (pelo Resend)
-- e a pessoa digita o código. Só e-mails da lista de administradores (tabela admins)
-- conseguem criar o acesso: o "gancho" abaixo recusa qualquer outro e-mail.
--
-- Depois de rodar este arquivo, no Supabase (Authentication > Hooks) o gancho
-- "Before User Created" deve apontar para public.hook_admin_only_signup.
-- =========================================================

create or replace function public.hook_admin_only_signup(event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.admins a where a.email = lower(coalesce(event -> 'user' ->> 'email', ''))) then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Este e-mail não é administrador.'));
end;
$$;
revoke execute on function public.hook_admin_only_signup(jsonb) from public, anon, authenticated;
grant execute on function public.hook_admin_only_signup(jsonb) to supabase_auth_admin;

-- A confirmação automática de admins (do tempo em que o admin criava senha) sai:
-- quem soubesse o e-mail de um admin que ainda não tinha senha conseguia criar a senha no lugar dele.
-- Com o código por e-mail, só quem abre a caixa de entrada consegue entrar.
drop trigger if exists auto_confirm_admin on auth.users;
drop function if exists public.auto_confirm_admin();
