-- =========================================================
-- Chama Church: conteúdo inicial (o mesmo que está hoje no site)
-- Rode uma vez, depois do schema.sql.
-- =========================================================

insert into public.settings (id, data) values (1, $json${
  "notice_text": "Cultos aos domingos nas unidades Cidade Nova e Ponta Negra.",
  "cultos": [
    { "dia": 0, "hora": 10, "minuto": 0 },
    { "dia": 0, "hora": 17, "minuto": 0 },
    { "dia": 0, "hora": 19, "minuto": 0 }
  ],
  "whatsapp": "5592984045474",
  "instagram_url": "https://www.instagram.com/chamachurch/",
  "youtube_url": "https://www.youtube.com/@chamachurch",
  "facebook_url": "https://www.facebook.com/ChamaChurch/",
  "footer_text": "A igreja da floresta: uma casa para os sem igreja e para os feridos pela religiosidade.",
  "pix_type": "CNPJ",
  "pix_key": "00.000.000/0001-00",
  "bank_name": "000 · Banco",
  "bank_agency": "0000",
  "bank_account": "00000-0",
  "bank_holder": "Chama Church",
  "about_subtitle": "Uma casa para os sem igreja e para os feridos pela religiosidade.",
  "about_lead": "A Chama Church nasceu em 13 de julho de 2003, no bairro Cidade Nova, em Manaus, com cinco pessoas. Hoje somos conhecidos como a igreja da floresta.",
  "about_text": "Além de Manaus, também servimos em Moçambique, na África. E sonhamos com mais: até 2030, estar em cada zona de Manaus e nos principais municípios do Amazonas.",
  "founders_names": "Ap. Richard Mattos e Ap. Giseli Mattos",
  "founders_photo": "",
  "stats": [
    { "value": "2003", "label": "ano de fundação" },
    { "value": "2", "label": "unidades em Manaus" },
    { "value": "África", "label": "missões em Moçambique" },
    { "value": "2030", "label": "em cada zona de Manaus" }
  ]
}$json$::jsonb)
on conflict (id) do nothing;

insert into public.slides (position, title, subtitle, btn1_label, btn1_url, btn2_label, btn2_url) values
  (0, 'Bem-vindo à Chama Church', 'Uma casa para os sem igreja e para os feridos pela religiosidade.',
      'Planeje sua visita', '#visite', 'Saiba mais', '#sobre'),
  (1, 'Chama Ponta Negra', 'Um cômodo novo, a mesma casa. Nossa unidade na zona Oeste de Manaus.',
      'Como chegar', 'https://www.google.com/maps/search/?api=1&query=Av.+Liberalina+Loureiro+457+Ponta+Negra+Manaus', 'Ver unidades', '#visite'),
  (2, 'Há Esperança', 'Assista à última mensagem do Culto da Família.',
      'Assistir mensagem', 'https://www.youtube.com/@chamachurch', 'Culto completo', 'https://www.youtube.com/@chamachurch/streams');

insert into public.events (position, title, subtitle, link_url) values
  (0, 'Há Esperança', 'Série do Culto da Família, aos domingos', 'https://www.youtube.com/@chamachurch'),
  (1, 'Ele Virá', 'Saiba tudo no nosso Instagram', 'https://www.instagram.com/chamachurch/'),
  (2, 'Love Day', 'Atendimentos gratuitos de saúde, jurídico e beleza para a comunidade', 'https://www.instagram.com/chamachurch/'),
  (3, 'Missões em Moçambique', 'Levando Jesus de Manaus até a África', 'https://www.instagram.com/chamachurch/'),
  (4, 'Batismo', 'Dê o próximo passo da sua fé', 'https://wa.me/5592984045474?text=Ol%C3%A1!%20Quero%20me%20batizar');

insert into public.ministries (position, label, title, link_url, size) values
  (0, 'GR · Grupo de Relacionamento', 'Ninguém caminha sozinho.', 'https://wa.me/5592984045474?text=Ol%C3%A1!%20Quero%20participar%20de%20um%20GR', 'half'),
  (1, 'Skyhouse', 'A igreja dentro da sua casa.', 'https://wa.me/5592984045474?text=Ol%C3%A1!%20Quero%20receber%20um%20Skyhouse%20na%20minha%20casa', 'half'),
  (2, 'Kids', 'Ensinando o caminho desde cedo.', null, 'third'),
  (3, 'Jovens', 'Uma geração firmada em Cristo.', null, 'third'),
  (4, 'AME · A Mulher Especial', 'Mulheres cuidadas e fortalecidas em Deus.', null, 'third'),
  (5, 'Louvor', 'Levando pessoas à presença de Deus.', null, 'third'),
  (6, 'Instituto Chama do Bem', 'Amar a Deus e servir o próximo.', 'https://www.instagram.com/chamachurch/', 'third'),
  (7, 'Missões', 'De Manaus até Moçambique.', 'https://www.instagram.com/chamachurch/', 'third');

insert into public.units (position, label, name, times, note, address1, address2, maps_url) values
  (0, 'Sede · Zona Norte', 'Chama Cidade Nova', array['10h', '17h', '19h'], 'Todo domingo · Culto da Família',
      'Av. Bispo Pedro Massa, Núcleo 5', 'Cidade Nova II · Manaus/AM',
      'https://www.google.com/maps/search/?api=1&query=Chama+Church+Av.+Bispo+Pedro+Massa+Cidade+Nova+Manaus'),
  (1, 'Zona Oeste', 'Chama Ponta Negra', array['10h'], 'Domingo · espaço kids, estacionamento e café antes do culto',
      'Av. Liberalina Loureiro, 457 · Ponta Negra', 'Alphaville (Altos da Live Premium) · Manaus/AM',
      'https://www.google.com/maps/search/?api=1&query=Av.+Liberalina+Loureiro+457+Ponta+Negra+Manaus');
