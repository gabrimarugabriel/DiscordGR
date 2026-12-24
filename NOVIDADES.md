# Zênite GR 3.2 — o que mudou

## Nome novo, dados intocados
- O app agora se chama **Zênite GR** no título, no PWA, no instalador, nos avisos e no painel.
- Continuam iguais, de propósito: a pasta do banco (`DiscordGR-Servidor`), as variáveis `DISCORDGR_*`,
  o identificador do instalador, o "serial" do aparelho usado em banimentos e o **nome do 2FA**
  (`DiscordGR` no app de códigos). Trocar esses valores desconfiguraria contas, sessões e códigos.
- O endereço do servidor salvo no app instalado também continua no mesmo lugar.

## Versão Beta 1.0.0
- O instalador sai como **Zênite GR Beta Setup 1.0.0.exe** e o app mostra o selo **Beta**.
- O app instalado já vem apontando para `https://discordgr.onrender.com`. Se precisar trocar,
  use a tela de conexão do próprio app ou o campo `discordgr.serverUrl` do `package.json`.
- O número **3.2.0** continua existindo internamente como "versão da casca". Ele é o que o servidor
  usa para saber se o app precisa de atualização — se o instalador também fosse 1.0.0, todo mundo
  veria "versão nova disponível" para sempre. Nada muda para quem já usa o app.
- Corrigido o boot do motor de áudio: `core.js` agora carrega antes de `audio-engine.js`, e o
  arquivo tem uma reserva local de `safeGet`. Se `js/audio-engine.js` faltar no servidor, o aviso
  fica claro em vez de virar um `audioEngine is not defined` misterioso.
- Corrigido o medidor do microfone e a aura de quem fala: o analisador do próprio áudio agora faz
  parte do grafo que chega ao destino, através de um ganho zero. Antes ele ficava "desligado" do
  grafo e recebia só zeros — a barra do teste não mexia e o indicador de voz não acendia. O ganho
  zero continua sem devolver o som para o fone, então não há eco.
- O teste do microfone agora mostra um diagnóstico ao vivo: dispositivo, faixa ativa/silenciada,
  estado do áudio, nível e pico. Se não houver captura após 3 segundos, ele avisa para conferir o
  volume no Windows e outros apps usando o microfone. Isso permite saber se o problema é do app
  ou do dispositivo.
- Os scripts do cliente agora usam uma versão na URL (`?v=1004`). Isso obriga o app desktop a
  baixar o JavaScript novo após cada deploy, em vez de reaproveitar uma cópia antiga em cache.
- A aura de quem está falando agora é **lilás** (a cor do Zênite) com brilho, no lugar do verde.

## Banco de dados (as contas não somem mais)
- As contas, cristais, GR, mensagens, servidores, sessões e banimentos agora ficam num **banco de dados SQLite**,
  numa pasta fixa do PC que roda o servidor, **fora da pasta do projeto**:
  - Windows: `%APPDATA%\DiscordGR-Servidor\discordgr.db` (ex.: `C:\Users\andy\AppData\Roaming\DiscordGR-Servidor`)
  - Dá para trocar com a variável `DISCORDGR_DADOS`.
- Pode desligar o PC, fechar a janela do servidor, apagar e trocar os arquivos do Zênite GR: as contas continuam.
- Cada mudança é gravada na hora, em modo seguro (WAL). Se o PC desligar de repente, o banco continua inteiro.
- Backup automático ao ligar o servidor e a cada 6 horas (guarda os 20 últimos, na pasta `backups`).
  No painel ADM → Plataforma tem "Fazer backup agora".
- Na primeira vez, o servidor **importa sozinho** o `db.json` antigo (e renomeia ele para `db.json.importado`).
- A tabela `usuarios` tem colunas fáceis de ler, com 1 = sim e 0 = não:
  `id, nome, admin, gr, gr_plano, gr_vitalicio, gr_expira_em, cristais, banido, silenciado, criador, criado_em, ultimo_acesso...`
- Ver as contas no terminal: `npm run banco` (ou `npm run banco -- 5` para só o ID 5).
- Editar direto: abra o `discordgr.db` no programa gratuito **DB Browser for SQLite**, mude `nome`, `cristais`,
  `admin`, `gr`, `gr_plano`, `gr_vitalicio` ou `gr_expira_em` e clique em "Write Changes".
  O servidor aplica em poucos segundos, mesmo ligado (e também ao ligar, se estava desligado).
- Precisa do **Node.js 22 ou mais novo** (já vem com SQLite). Em Node mais antigo, o `npm install` instala o
  `better-sqlite3`; se nem isso der, o servidor usa um arquivo JSON seguro na mesma pasta e avisa no terminal.
- O app também guarda o login fora do navegador e lembra o último ID usado.

## Equipe ADM
- A aba ADM aparece para os IDs **1, 2 e 3** (fixos) e para quem for promovido.
- Painel ADM → **Equipe ADM**: "Coloque o ID do usuário" → **Promover para Admin do Zênite GR**.
  A pessoa ganha a aba na hora, com um aviso. Também dá para promover pelo cartão "Cargo de ADM" ao inspecionar alguém.
- Promover: os ADMs fixos (#1, #2, #3). Remover um ADM promovido: só o #1. Os fixos nunca perdem o cargo.
- **Por que só o #1 via a aba antes:** quem ainda usa o app instalado da versão 3.0 (antes da atualização
  automática) tem a tela antiga guardada no PC, sem painel ADM. Agora, se existir um instalador novo na pasta `dist`
  do servidor (`npm run build`), o app antigo mostra "Seu app está desatualizado" com o link de download.

## Loja
- 77 itens novos (109 no total) e 6 pacotes novos.
- Categoria nova: **Plaquinhas** (como no Discord): um fundo atrás do nome na lista de membros e nas DMs.
- Molduras novas: Neon Rosa, Cristal de Gelo, Auréola, Pixel Arcade, Chamas, Sakura, Arco-íris, Orelhinhas de Gato,
  Chifres, Moldura de Ouro e Galáxia (GR).
- Temas, efeitos (corações, confete, pétalas, chuva digital, tempestade, aurora...), estilos de nome (neon, glitch,
  cromado, arco-íris...), 15 insígnias, 6 realces de mensagem e 8 sons novos para a soundboard.
- ADMs também podem criar plaquinhas no painel (com cores ou imagem).

# Zênite GR 3.1

## Atualização automática
- O app instalado agora carrega a interface **direto do servidor**. Mudou algum arquivo em `public/`, todo mundo recebe o aviso "Nova versão" e o app recarrega sozinho em 15 s (quem está em call atualiza ao sair).
- Rode o servidor com `npm run dev` para ele também **reiniciar sozinho** quando o `server.js` mudar.
- O app só precisa ser reinstalado quando o arquivo `electron-main.js`/`preload.js` mudar. Nesse caso aparece "Baixar instalador", que baixa o `.exe` mais novo da pasta `dist` do servidor (gere com `npm run build`).
- **Uma última vez**: quem usa o instalador antigo precisa instalar o novo (3.1). Daí pra frente é automático.
- Para os amigos fora da sua rede, o endereço do servidor pode ser trocado na tela de entrada (campo "Servidor") ou na tela de "Não foi possível conectar".

## Painel ADM (IDs 1, 2 e 3)
Aba "ADM" com o losango, abaixo do GR.
- **Usuários**: coloque o ID, veja o perfil completo à direita (criação, último acesso, IPs, seriais, sessões, denúncias, bans) e use as ações no meio: cristais, GR, banir (conta, IP e/ou serial do PC, por tempo ou permanente), silenciar, renomear, limpar avatar/banner, gerar senha temporária, desconectar, dar/tirar itens, aviso direto, apagar mensagens.
- **Banimentos**: lista com filtro (ativos, automáticos, todos), prova da moderação automática (borrada até clicar) e "Remover ban". Também dá para banir só um IP ou serial.
- **Loja**: criar itens com imagem própria (molduras, temas, efeitos, insígnias), cores (nomes, realces) ou som; editar, esconder e apagar.
- **Plataforma**: números gerais, moderação automática, comunicado geral, aviso para todos online e "Atualizar todo mundo agora".
- **Registro**: tudo que a equipe e a moderação automática fizeram.
- Ninguém mexe no #1. Só o #1 mexe em outros ADMs. IPs e seriais de ADMs não podem ser banidos.

## Moderação automática de imagens
- Analisa anexos, avatares, banners e ícones de servidor antes de aparecerem.
- Conteúdo sexual: modelo NSFWJS (vem junto, funciona offline).
- Gore: modelo CLIP, baixado sozinho na primeira vez que o servidor liga (~90 MB, precisa de internet). É menos preciso que o de conteúdo sexual.
- Padrão: banimento permanente (conta + serial). Dá para mudar para "só bloquear" e ajustar a sensibilidade no painel. A imagem fica guardada em `uploads/quarentena` como prova.
- Vídeos e links de imagens externas não são analisados.

## Transmissão de tela
- Eco corrigido: o som do PC é capturado **sem o som do próprio Zênite GR** (precisa do Windows 10 22H2 ou do Windows 11). Em Windows mais antigo a transmissão vai sem som, em vez de devolver a voz da call.
- Botões na transmissão: mutar, volume (0 a 150%), tela cheia (ou duplo clique) e janela flutuante.

## Anexos
500 MB por arquivo no plano grátis; 5 GB com GR e para os ADMs. Os arquivos são gravados direto no disco.
