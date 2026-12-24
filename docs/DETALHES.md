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

Responde nos canais **dúvidas** e **ajuda-com-erros** do servidor de suporte (`server/ia.js`).

| Modo | Quando | O que faz |
|---|---|---|
| Simples | Sem chave | Procura a resposta em uma lista de temas do NiteGR. É grátis, só em português, e nada sai do servidor. |
| Completo | Com `NITEGR_IA_CHAVE` | O Claude lê os mesmos temas e escreve a resposta, em qualquer idioma. Tem custo por pergunta. |

| Variável | Padrão | Para quê |
|---|---|---|
| `NITEGR_IA_CHAVE` | vazia | Chave criada em [platform.claude.com](https://platform.claude.com) |
| `NITEGR_IA_MODELO` | `claude-opus-5-6` | `claude-haiku-5-5` custa bem menos |
| `NITEGR_IA_POR_DIA` | `100` | Máximo de perguntas por dia. Depois disso, o modo simples responde |

No modo completo vai para a Anthropic só a conversa da pessoa com o Assistente, sem nome nem número da conta. O Claude Opus 5.6 guarda os dados por 30 dias. Se a chave falhar, o modo simples responde no lugar.
