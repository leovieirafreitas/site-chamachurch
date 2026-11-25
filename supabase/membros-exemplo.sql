-- =========================================================
-- Área do Membro: conteúdo de exemplo
-- Plano de leitura inicial + um membro de demonstração.
-- O membro de demonstração pode ser apagado no admin (Membros).
-- =========================================================

-- plano de leitura: Evangelho de João em 21 dias (a partir de 24/11/2026)
insert into public.reading_items (date, reference, note)
select date '2026-11-24' + (n - 1), 'João ' || n, 'Evangelho de João em 21 dias'
from generate_series(1, 21) as n
where not exists (select 1 from public.reading_items);

-- membro de demonstração
insert into public.members (name, email, phone, unit)
values ('Membro Demonstração', 'demo@chamachurch.com.br', '', 'Chama Cidade Nova')
on conflict (email) do nothing;

insert into public.contributions (member_id, date, amount_cents, kind, method)
select m.id, v.date, v.cents, v.kind, v.method
from public.members m,
     (values (date '2026-09-07', 15000, 'dizimo', 'pix'),
             (date '2026-10-05', 15000, 'dizimo', 'pix'),
             (date '2026-10-19',  5000, 'missoes', 'cartao'),
             (date '2026-11-02', 15000, 'dizimo', 'pix'),
             (date '2026-11-16',  3000, 'oferta', 'dinheiro')) as v(date, cents, kind, method)
where m.email = 'demo@chamachurch.com.br'
  and not exists (select 1 from public.contributions c where c.member_id = m.id);

insert into public.serving (member_id, team, role, unit, schedule)
select m.id, v.team, v.role, v.unit, v.schedule
from public.members m,
     (values ('Louvor', 'Vocal', 'Chama Cidade Nova', '1º e 3º domingo, culto das 10h'),
             ('Recepção', 'Boas-vindas', 'Chama Cidade Nova', 'Último domingo do mês')) as v(team, role, unit, schedule)
where m.email = 'demo@chamachurch.com.br'
  and not exists (select 1 from public.serving s where s.member_id = m.id);
