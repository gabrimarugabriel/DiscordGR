<div align="center">

<a href="https://github.com/gabrimarugabriel/DiscordGR/releases/latest"><img src="docs/fotos/faixa.png" width="100%" alt="NiteGR 1.2 beta. Converse, ligue e combine coisas com a sua turma."></a>

# Versão nova: NiteGR 1.2 beta

**27 de dezembro de 2026** · [veja tudo o que mudou](NOVIDADES.md#12-beta)

<a href="https://github.com/gabrimarugabriel/DiscordGR/raw/main/download/NiteGR.exe"><img src="docs/fotos/baixar-windows.png" width="270" alt="Baixar para PC, Windows 10 e 11"></a>
<a href="https://github.com/gabrimarugabriel/DiscordGR/raw/main/download/NiteGR-Android.apk"><img src="docs/fotos/baixar-android.png" width="270" alt="Baixar para Android, direto no celular"></a>
<a href="https://github.com/gabrimarugabriel/DiscordGR/raw/main/download/NiteGR-iPhone.ipa"><img src="docs/fotos/baixar-iphone.png" width="270" alt="Baixar para iPhone, pelo Sideloadly"></a>

[Abrir no navegador](https://discordgr.onrender.com) · [Como instalar](#só-quero-usar) · [Montar o seu servidor](#monte-o-seu-servidor) · [Todas as versões](NOVIDADES.md)

</div>

O NiteGR é um lugar para conversar, ligar e combinar coisas com a sua turma. Não pede e-mail nem @: cada pessoa ganha um número, e é por ele que os amigos te encontram.

### O que chegou na 1.2 beta

- **12 estilos prontos** e 6 lugares para os botões, além do seu próprio tema
- **Vidro líquido** nas barras
- **Músicas em MP3:** arraste os arquivos ou escolha uma pasta
- **Bots** nos servidores, prontos ou feitos por você
- **Som e transmissão de tela melhores**
- **Menos memória** no programa de Windows

## O que dá para fazer

| | |
|---|---|
| **Conversar** | mensagens, fotos, arquivos, áudios, figurinhas e reações |
| **Ligar** | voz e câmera com amigos, salas de voz e transmissão de tela |
| **Juntar a turma** | servidores com canais, cargos e convites por link |
| **Combinar** | marque dia e hora e veja quem vai |
| **Ouvir** | suas músicas em MP3, sozinho ou para a chamada toda |
| **Brincar** | Ligue Quatro na conversa, bots e uma pergunta nova por dia |
| **Deixar do seu jeito** | estilos prontos, temas e o lugar dos botões |
| **Pedir ajuda** | servidor de suporte com regras e mural de ideias para votar |
| **Cuidar** | painel de administração, denúncias, backup e restauração |

<div align="center"><img src="docs/fotos/computador.png" width="68%" alt="Conversa e câmeras no computador"> <img src="docs/fotos/iphone-conversa.png" width="24%" alt="Sala de voz com câmeras no celular"></div>

<div align="center"><img src="docs/fotos/temas.jpg" width="92%" alt="Seis estilos do NiteGR: Cristal, Gelo, Órbita, Arcade, Cafeteria e Estúdio"></div>

<div align="center"><img src="docs/fotos/bots-e-musicas.jpg" width="92%" alt="Bots de um servidor e a lista de músicas em MP3"></div>

<div align="center"><img src="docs/fotos/suporte.png" width="80%" alt="Servidor de suporte do NiteGR"></div>

## Só quero usar

- **Navegador:** abra <https://discordgr.onrender.com>.
- **Windows 10 ou 11:** baixe o [`NiteGR.exe`](https://discordgr.onrender.com/download) e abra. Não precisa instalar. Se o Windows avisar que não conhece o programa, clique em **Mais informações** e em **Executar assim mesmo**.
- **iPhone:** baixe o [`NiteGR-iPhone.ipa`](https://discordgr.onrender.com/download/iphone) em um computador e instale pelo [Sideloadly](https://sideloadly.io) com o seu Apple ID.
- **Android 8 ou mais novo:** baixe o [`NiteGR-Android.apk`](https://discordgr.onrender.com/download/android) no celular e toque no arquivo. O Android pede para permitir a instalação de fora da Play Store: libere e continue.

Para atualizar depois, use o botão que aparece no app ou vá em **Configurações › Sobre › Atualizações**. No iPhone, a versão nova também entra pelo Sideloadly.

O primeiro acesso pode demorar perto de um minuto, se o servidor estiver dormindo.

## Monte o seu servidor

Você precisa do [Git](https://git-scm.com) e do [Node.js](https://nodejs.org) **22.13 ou mais novo**. Não precisa instalar banco de dados.

```bash
git clone https://github.com/gabrimarugabriel/DiscordGR.git
cd DiscordGR
npm install
npm start
```

Abra <http://localhost:3000> e crie a sua conta. **A primeira conta (#1) é a dona do servidor** e vê o painel **ADM**.

> [!IMPORTANT]
> **Vai abrir o seu servidor para outras pessoas? Troque os dados do Pix antes.** Sem isso, os planos vendidos no seu servidor são pagos para quem criou o NiteGR. Defina as três variáveis `NITEGR_PIX_` da tabela abaixo.

### Ajustes

São variáveis de ambiente, e todas são opcionais.

| Variável | Para que serve |
|---|---|
| `PORT` | porta do servidor (padrão: 3000) |
| `NITEGR_CHAVE_DONO` | só quem usa essa chave como senha ao criar a conta vira dono |
| `NITEGR_DADOS` | pasta do banco de dados |
| `NITEGR_ANEXOS` | pasta das fotos e dos arquivos |
| `NITEGR_PIX_CHAVE` | sua chave Pix |
| `NITEGR_PIX_NOME` e `NITEGR_PIX_CIDADE` | nome e cidade de quem recebe |
| `NITEGR_COFRE_ENDERECO`, `NITEGR_COFRE_NOME`, `NITEGR_COFRE_ID` e `NITEGR_COFRE_CHAVE` | cofre fora do servidor, para nada se perder ([como ligar](docs/ATUALIZAR-SEM-PERDER.md)) |
| `NITEGR_TURN_URLS`, `NITEGR_TURN_USER` e `NITEGR_TURN_PASS` | servidor TURN, para ligações entre redes que se bloqueiam |

Exemplo no PowerShell:

```powershell
$env:PORT = "8080"
$env:NITEGR_PIX_CHAVE = "sua-chave"
npm start
```

Fora do `localhost`, o microfone e a transmissão de tela só funcionam com **HTTPS**.

### Colocar na internet

- **Render:** crie um Blueprint apontando para a sua cópia do projeto. O [`render.yaml`](render.yaml) já traz a configuração, mas troque o `name` pelo seu. No plano grátis, **o disco é apagado a cada atualização ou reinício**. Ligue o cofre antes de abrir para outras pessoas: veja [como atualizar sem perder nada](docs/ATUALIZAR-SEM-PERDER.md).
- **Servidor próprio:** siga o [passo a passo para a Oracle Cloud](deploy/oracle/README.md).

### Fazer os aplicativos do seu servidor

Troque o endereço `https://discordgr.onrender.com` pelo seu em `package.json` (Windows) e em `mobile/capacitor.config.json` (celular).

| Aplicativo | Como gerar |
|---|---|
| **Windows** | `npm run build`, com o [Rust](https://rustup.rs) instalado. Sai em `dist/NiteGR` |
| **iPhone** | na sua cópia do GitHub: **Actions › Gerar IPA (iOS) › Run workflow** |
| **Android** | na sua cópia do GitHub: **Actions › Gerar APK (Android) › Run workflow** |

Para só os seus amigos usarem o seu endereço, mande apenas o `NiteGR.exe`. Com a pasta `servidor` ao lado, ele liga um servidor no próprio computador.

## Mexer no código

```bash
npm run dev        # reinicia sozinho quando você salva
npm test           # testes do servidor e das regras
npm run test:telas # percorre as telas (precisa do Microsoft Edge)
```

| Pasta | O que tem |
|---|---|
| `public/` | interface em JavaScript puro, sem framework |
| `public/i18n/` | os 25 idiomas |
| `server.js` e `server/` | servidor: Express, Socket.IO e SQLite do próprio Node |
| `desktop/` | janela do Windows, em Rust com WebView2 |
| `mobile/` | iPhone e Android, com Capacitor |
| `tests/` | testes |

Quer criar um bot? Crie a chave em **Configurações do servidor › Bots** e comece pelo [`bot-example.js`](bot-example.js). O resto está nos [detalhes técnicos](docs/DETALHES.md).

## Como ajudar

- **Achou um erro?** Abra uma [issue](https://github.com/gabrimarugabriel/DiscordGR/issues) contando o que fez, o que esperava e o que aconteceu.
- **Fala outro idioma?** As traduções foram feitas por computador. Corrija o arquivo do seu idioma em `public/i18n/`, sem mudar a ordem das frases, e rode `node tests/idiomas.js`.
- **Quer mandar código?** Faça um fork, rode `npm test` e abra um pull request.

## O que ainda falta

- As ligações só tocam com o app aberto.
- Sem um servidor TURN, algumas ligações entre redes diferentes não conectam.
- O pagamento por Pix é conferido à mão por quem cuida do servidor.
- O `NiteGR.exe` ainda não tem assinatura digital.
- O Android ainda não transmite a tela, só assiste.

## Código-fonte

<a href="https://github.com/gabrimarugabriel/DiscordGR/archive/refs/heads/main.zip"><img src="docs/fotos/baixar-codigo.png" width="300" alt="Baixar o código-fonte da 1.2 beta"></a>

Também em [`.tar.gz`](https://github.com/gabrimarugabriel/DiscordGR/archive/refs/heads/main.tar.gz), ou com `git clone`, como está em [Monte o seu servidor](#monte-o-seu-servidor).

## Licença

[MIT](LICENSE). Você pode usar, copiar, mudar e até vender, desde que mantenha o aviso de autoria. O programa vem sem garantia. Os ícones, as letras e o gerador de QR Code têm [licenças próprias](docs/CREDITOS.md).

<details>
<summary><b>In English</b></summary>

NiteGR is a chat, voice and screen sharing app you can host yourself. It needs Node.js 22.13 or newer and no external database:

```bash
git clone https://github.com/gabrimarugabriel/DiscordGR.git
cd DiscordGR
npm install
npm start
```

Open <http://localhost:3000>. The first account you create owns the server. Before opening it to others, set `NITEGR_PIX_CHAVE`, `NITEGR_PIX_NOME` and `NITEGR_PIX_CIDADE`, or plan payments will go to the original author. The app is available in 25 languages under Settings. Released under the [MIT license](LICENSE).

</details>
