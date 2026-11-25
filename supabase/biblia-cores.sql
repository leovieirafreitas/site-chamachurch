-- =========================================================
-- Chama Church: mais cores para marcar versículos
-- Antes: amarelo, verde, azul, rosa.
-- Agora também: laranja, vermelho, roxo, turquesa, marrom, cinza.
-- Rode depois do biblia.sql e do biblia-anotacoes.sql (pode rodar mais de uma vez).
-- =========================================================

alter table public.bible_marks drop constraint if exists bible_marks_color_check;
alter table public.bible_marks add constraint bible_marks_color_check
  check (color in ('amarelo', 'verde', 'azul', 'rosa', 'laranja', 'vermelho', 'roxo', 'turquesa', 'marrom', 'cinza'));

alter table public.bible_notes drop constraint if exists bible_notes_color_check;
alter table public.bible_notes add constraint bible_notes_color_check
  check (color in ('amarelo', 'verde', 'azul', 'rosa', 'laranja', 'vermelho', 'roxo', 'turquesa', 'marrom', 'cinza'));
