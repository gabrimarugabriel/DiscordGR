# NiteGR 4.0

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

## Pix

O QR Code e o "copia e cola" são gerados no próprio servidor, com valor e código do pedido.
Um QR com chave Pix **não avisa o app** quando alguém paga. O caminho é:

1. a pessoa paga e toca em "Já paguei";
2. você confere no app do banco se o valor caiu, pelo código do pedido;
3. em Painel ADM, você aprova e o plano é liberado.

Liberação automática exige contrato com um provedor de pagamentos (PSP) que envie avisos (webhook).
Nome do recebedor, cidade e preços ficam no Painel ADM (só a conta #1).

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
