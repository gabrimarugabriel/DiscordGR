# NiteGR: detalhes técnicos

Conversas, chamadas, transmissão de tela, comunidades, loja e planos com Pix.

## Abrir

Abra `dist/NiteGR/NiteGR.exe`. Ele liga o servidor local sozinho e desliga ao fechar.
Precisa do Windows 10/11 e do [Node.js](https://nodejs.org) 22.13 ou mais novo.

Mantenha a pasta `servidor` ao lado do `.exe`. Sem ela, o `.exe` funciona como app de amigo:
conecta no endereço da internet definido em `package.json` (`nitegr.serverUrl`).

A primeira conta criada (#1) é a dona da plataforma: vê o Painel ADM e o cartão de configuração do Pix.

## Onde ficam os dados

`%APPDATA%\NiteGR-Servidor` (banco `nitegr.db` e pasta `backups`). Fica fora do projeto: apagar ou trocar
os arquivos do app não apaga contas. Se existir a pasta antiga `DiscordGR-Servidor`, os dados são **copiados**
na primeira vez e a antiga fica intacta. As variáveis antigas `DISCORDGR_*` continuam aceitas; as novas são `NITEGR_*`.

### Backup e restauração

Em Painel ADM > Plataforma, **Baixar backup** guarda contas, mensagens, fotos e anexos num arquivo só, e
**Restaurar backup** põe tudo de volta (só a conta #1, com a senha). Num servidor sem nenhuma conta, o mesmo botão
aparece na tela de entrada. No plano grátis do Render, siga [ATUALIZAR-SEM-PERDER.md](ATUALIZAR-SEM-PERDER.md)
**antes** de cada atualização.

| Variável | Para que serve | Padrão |
|---|---|---|
| `NITEGR_BACKUP_COMPLETO_MB` | tamanho máximo do backup com anexos, ao baixar e ao restaurar | 1024 |
| `NITEGR_RESTAURAR_MB` | tamanho máximo do banco dentro do backup | 256 |
| `NITEGR_LIMPEZA_DIAS` | sem ajuste, só sai do disco, depois de 7 dias, o anexo que alguém apagou de propósito; com um número, sai todo anexo sem uso depois desses dias; `0` nunca apaga | vazio |
| `NITEGR_DISCO` | `volatil` ou `fixo`: liga ou desliga o aviso de disco que some | detectado sozinho |
| `NITEGR_COMECAR_VAZIO` | com `1`, começa com um banco vazio quando o banco está danificado e nenhum backup serve; o arquivo danificado fica guardado ao lado | desligado |

## Pix

O QR Code e o "copia e cola" são gerados no próprio servidor, com valor e código do pedido.
Um QR com chave Pix **não avisa o app** quando alguém paga. O caminho é:

1. a pessoa paga e toca em "Já paguei";
2. você confere no app do banco se o valor caiu, pelo código do pedido;
3. em Painel ADM, você aprova e o plano é liberado.

Liberação automática exige contrato com um provedor de pagamentos (PSP) que envie avisos (webhook).
Nome do recebedor, cidade e preços ficam no Painel ADM (só a conta #1). A chave fica na variável `NITEGR_PIX_CHAVE`.

## Moderação automática de imagens

É opcional, porque usa mais de 1 GB de bibliotecas. Sem ela, o painel mostra "não instalada" e as imagens
**não** são analisadas. Para ligar, dentro do projeto: `npm run moderacao:instalar` e `npm start`.

## Bots

Cada servidor liga os seus em **Configurações do servidor › Bots** (`server/bots.js`). Os comandos começam com `!`,
e dá para trocar o símbolo. Escreva `!ajuda` no canal para ver a lista. Os bots só falam em canais de texto abertos.

| Bot | O que faz |
|---|---|
| Recepção | boas-vindas, despedida e cargo automático |
| Xerife | barra convites, links, gritaria, repetição e palavras proibidas antes de a mensagem aparecer |
| Diversão | `!dado`, `!moeda`, `!escolher`, `!8ball`, `!ppt`, `!piada`, `!amor`, `!numero` |
| Lembretes | `!lembrar 10m texto`, `!lembretes`, `!cancelar 1` |
| Níveis | `!nivel`, `!ranking` |
| Sorteio | `!sortear 10m prêmio`, `!encerrar` |
| Meu bot | até 5 por servidor, com 25 comandos cada |

Para programar um bot, crie a chave na mesma tela e use o [`bot-example.js`](../bot-example.js). Ela só vale naquele
servidor e o banco guarda só um resumo dela (hash).

## Temas

As cores ficam em `public/temas.css` e `public/style.css`, e os estilos prontos em `public/js/temas.js`. Um tema
publicado na comunidade leva só quatro cores e opções conhecidas (`server/temas.js`), nunca CSS nem código.

## Para quem mexe no código

| Pasta | O que é |
|---|---|
| `public/` | interface |
| `server.js`, `server/` | servidor (Express, Socket.IO, SQLite do Node) |
| `desktop/` | janela do Windows em Rust + WebView2 |
| `mobile/` | projetos Android e iPhone |
| `deploy/` | instalação em servidor próprio |

`npm install`, `npm run dev` (desenvolver), `npm test` (testes), `npm run build` (gera `dist/NiteGR`; precisa do Rust).
Atrás de proxy, use HTTPS: fora do `localhost`, microfone e tela só funcionam em endereço seguro.

## Assistente (IA)

Cada pessoa tem uma conversa particular com ele (**Conversas › Assistente**), em que toda mensagem é respondida. Ele também responde em **dúvidas** e **ajuda-com-erros**, no servidor de suporte. Nesses canais, fica quieto quando duas pessoas estão conversando, a menos que façam uma pergunta ou chamem `@Assistente`.

São três IAs. Cada uma cobre a falta da anterior:

| IA | Quando | O que faz |
|---|---|---|
| Claude | Com `NITEGR_IA_CHAVE` | Conversa sobre tudo, em qualquer idioma. Tem custo por pergunta. |
| Ollama | Com a chave ligada em **ADM › Plataforma** | Um modelo no seu computador responde. É grátis. |
| Própria | Sempre | Papo, contas, medidas, datas, sorteios, Wikipédia e dúvidas do NiteGR. Só em português. Não entende tudo como um modelo grande. |

**Ollama no seu computador.** Instale o [Ollama](https://ollama.com/download) e baixe um modelo, como o `qwen3:8b`. Abra o `NiteGR.exe` com a conta da equipe, entre em **ADM › Plataforma** e ligue **Usar a IA deste computador**. Funciona enquanto o NiteGR estiver aberto nesse computador. Com ele desligado, a IA própria responde. O programa só fala com o Ollama do próprio computador (`127.0.0.1:11434`), e nada precisa ser aberto no roteador.

O modelo escolhido é o maior de até 9,5 GB entre os instalados. Os de tradução, de código e os "sem censura" não são usados.

| Variável | Padrão | Para quê |
|---|---|---|
| `NITEGR_IA_CHAVE` | vazia | Chave criada em [platform.claude.com](https://platform.claude.com) |
| `NITEGR_IA_MODELO` | `claude-opus-5-6` | `claude-haiku-5-5` custa bem menos |
| `NITEGR_IA_POR_DIA` | `100` | Máximo de perguntas por dia ao Claude |
| `NITEGR_IA_PESQUISA` | ligada | `0` desliga a pesquisa na Wikipédia |

**O que sai do servidor.** O nome e o número da conta nunca vão junto. Para a Wikipédia vai só o assunto de um pedido claro ("o que é buraco negro") ou de uma palavra solta. Para o Claude ou o Ollama vai a conversa da pessoa com o Assistente. O Claude Opus 5.6 guarda os dados por 30 dias.

O código fica em `server/ia.js` (quem responde), `server/papo.js` (IA própria) e `public/js/ia-pc.js` (Ollama).
