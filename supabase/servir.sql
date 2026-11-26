-- =========================================================
-- Chama Church: página "Servir" (voluntários)
-- Times de voluntários que aparecem em /servir/ (editáveis no admin).
-- Os textos, a foto do topo e as perguntas frequentes ficam em settings
-- (chaves servir_*), editáveis na aba "Servir" do admin.
-- Rode depois do schema.sql. Pode rodar mais de uma vez.
-- =========================================================

create table if not exists public.teams (
  id          uuid primary key default gen_random_uuid(),
  position    int not null default 0,
  name        text not null default '' check (char_length(name) <= 80),
  tagline     text not null default '' check (char_length(tagline) <= 160),   -- frase sobre a foto
  description text not null default '' check (char_length(description) <= 2000),
  image_url   text,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

drop trigger if exists touch_updated_at on public.teams;
create trigger touch_updated_at before update on public.teams for each row execute function public.touch_updated_at();

grant select on public.teams to anon, authenticated;
grant insert, update, delete on public.teams to authenticated;
alter table public.teams enable row level security;

drop policy if exists "leitura publica" on public.teams;
drop policy if exists "leitura logada" on public.teams;
drop policy if exists "admin insere" on public.teams;
drop policy if exists "admin altera" on public.teams;
drop policy if exists "admin apaga" on public.teams;
create policy "leitura publica" on public.teams for select to anon using (active);
create policy "leitura logada" on public.teams for select to authenticated using (active or (select public.is_admin()));
create policy "admin insere" on public.teams for insert to authenticated with check ((select public.is_admin()));
create policy "admin altera" on public.teams for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admin apaga" on public.teams for delete to authenticated using ((select public.is_admin()));

-- times iniciais (os que o site já citava); só entram se a lista estiver vazia
insert into public.teams (position, name, tagline, description)
select * from (values
  (0, 'Recepção', 'Receba cada pessoa como família',
   'Seja o primeiro sorriso de quem chega. Do estacionamento à porta, até ajudar quem vem pela primeira vez a encontrar um lugar, você faz cada pessoa se sentir vista, amada e pronta para viver a presença de Deus.'),
  (1, 'Chama Kids', 'Ensine o caminho desde cedo',
   'Ajude as crianças a conhecerem Jesus com aulas bíblicas, louvor e brincadeiras. Seja cuidando direto das crianças ou ajudando nos bastidores, você cria um lugar onde elas crescem na fé e amam vir à igreja.'),
  (2, 'Mídia e produção', 'Prepare o ambiente para o culto',
   'Som, luz, telão, câmeras, transmissão e redes sociais. Você ajuda a criar cultos que levam as pessoas à presença de Deus, aqui e de onde estiverem assistindo. Não precisa ter experiência: a gente ensina.'),
  (3, 'Louvor', 'Leve as pessoas à presença de Deus',
   'Músicos e cantores que servem nos cultos de cada unidade, criando um ambiente de adoração para que as pessoas encontrem Deus.'),
  (4, 'Ação social', 'Ame a Deus servindo o próximo',
   'Com o Instituto Chama do Bem, você serve famílias e comunidades de Manaus com doações, visitas e projetos sociais, e vê de perto o que Deus pode fazer através de você.')
) as v(position, name, tagline, description)
where not exists (select 1 from public.teams);
