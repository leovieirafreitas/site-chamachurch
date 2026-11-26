-- =========================================================
-- Chama Church: textos iniciais da página Servir (aba "Página Servir" do admin)
-- Só preenche o que ainda não existe: o que já foi editado no admin fica como está.
-- =========================================================
update public.settings
set data = jsonb_build_object(
  'servir_title', 'Seja voluntário na Chama',
  'servir_subtitle', 'Encontre o seu propósito.',
  'servir_photo', 'https://rjjfoytdsgyijgmktvum.supabase.co/storage/v1/object/public/site/destaques/1795563436816-953sz6.jpg',
  'servir_intro_title', 'Use seus dons. Sirva na Chama.',
  'servir_intro', 'Servir é um dos melhores jeitos de se conectar na Chama Church. Seja recebendo quem chega, cuidando das crianças, no som e na transmissão ou na ação social, Deus te deu dons únicos para edificar a Igreja dEle. Vamos te ajudar a encontrar o time certo para colocá-los em ação.',
  'servir_foto1', 'https://rjjfoytdsgyijgmktvum.supabase.co/storage/v1/object/public/site/destaques/1795563212632-klcclb.jpg',
  'servir_legenda1', 'Crie laços de verdade',
  'servir_foto2', 'https://rjjfoytdsgyijgmktvum.supabase.co/storage/v1/object/public/site/agenda/1795647052849-7k64e0.jpg',
  'servir_legenda2', 'Faça diferença na vida das pessoas',
  'servir_foto3', 'https://rjjfoytdsgyijgmktvum.supabase.co/storage/v1/object/public/site/agenda/1795646782741-yeztw6.jpg',
  'servir_legenda3', 'Receba bem quem chega',
  'servir_faq', jsonb_build_array(
    jsonb_build_object('q', 'Quais times de voluntários existem na Chama?', 'a', 'Recepção, Chama Kids, mídia e produção, louvor e ação social. Veja como cada um serve em “Encontre o seu time”, aqui nesta página.'),
    jsonb_build_object('q', 'Como eu começo?', 'a', 'Escolha um time e toque em “Quero servir neste time”. Você fala direto com a gente pelo WhatsApp e a gente te explica os próximos passos.'),
    jsonb_build_object('q', 'Preciso ter experiência?', 'a', 'Não. Cada time ensina o que for preciso. O mais importante é a vontade de servir.'),
    jsonb_build_object('q', 'Quanto tempo vou precisar dedicar?', 'a', 'Depende do time e da escala. Fale com a gente para combinar algo que caiba na sua rotina.')
  )
) || data
where id = 1;
