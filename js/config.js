/* =========================================================
   Conexão com o Supabase (banco do admin)
   Preencha com os dados do projeto: Supabase → Project Settings → API.
   A chave "publishable"/"anon" é pública e pode ficar aqui.
   Se ficar vazio, o site mostra o conteúdo fixo do index.html.
   ========================================================= */
window.CHAMA_CONFIG = {
  supabaseUrl: 'https://rjjfoytdsgyijgmktvum.supabase.co',
  supabaseKey: 'sb_publishable_t1Mq6VYD9B4ht6NZ03o6HA_WJeDUqK4',

  // Chave da YouVersion: versões só de leitura (NVI etc.) e "versículo do dia".
  // O texto e o áudio da Bíblia vêm do Bible Brain, com a chave guardada no Supabase.
  bibleKey: '8CIUKFa2HDqazT1Vu4P9kpZPZVVtZMpvZiGBzt3GDggWf3q7',
  // Criativo: endereço do serviço do Google Drive (pasta drive/, no Easypanel). Vazio: o Drive não aparece no Criativo.
  driveUrl: 'https://control-chamachurch-criativo-drive.rumjhv.easypanel.host',
  // Eventos: endereço do serviço de pagamento (pasta pagamento/, no Easypanel). É ele que guarda as credenciais do
  // Mercado Pago; o admin usa este endereço para ligar o pagamento (Admin, Eventos e ingressos, Pagamento).
  pagamentoUrl: 'https://control-chamachurch-eventos-pagamento.rumjhv.easypanel.host',

  bibleVersion: 'ntlh', // versão padrão do leitor. Com áudio: 'ntlh', 'naa' ou 'nvt'. Só leitura: número da YouVersion (129 = NVI)
};
