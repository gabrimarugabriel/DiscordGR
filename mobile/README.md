# NiteGR — app Android e iOS (Capacitor)

App "casca" nativo que abre o NiteGR do servidor configurado em `capacitor.config.json`
(`https://discordgr.onrender.com` por padrão). Também inclui uma tela local de
"sem conexão" (`www/offline.html`) que permite digitar outro endereço de servidor
(inclusive `http://IP-DO-PC:3000` na mesma rede Wi-Fi).

## Estrutura

```
mobile/
  capacitor.config.json   endereço do servidor, nome e ID do app
  www/                    páginas locais (tela de erro / conexão)
  ../scripts/gerar-icones.js gera ícones e splashes (precisa de sharp)
  android/                projeto Android Studio / Gradle
  ios/                    projeto Xcode (Swift Package Manager, sem CocoaPods)
```

## Android — APK

APK pronto e assinado: `../download/NiteGR-Android.apk`.

No Windows, precisa de:
- Node.js 24+ (`npm install` dentro de `mobile/`)
- JDK 21 (`JAVA_HOME`)
- Android SDK com `platforms;android-37.0`, `build-tools;37.0.0` e `platform-tools`
  (`ANDROID_HOME`, ou o caminho em `android/local.properties`)

```powershell
cd mobile
npm install
npx cap sync android
cd android
.\gradlew.bat assembleRelease
```

O APK sai em `mobile/android/app/build/outputs/apk/release/`. Copie para `../download/NiteGR-Android.apk`.

A assinatura usa uma chave que fica **fora do projeto**: o arquivo `chave.properties` (`storeFile`, `storePassword`,
`keyAlias` e `keyPassword`) no caminho da variável `NITEGR_CHAVE_ANDROID`. O Android só aceita atualizar por cima quando o APK novo
tem a mesma chave: perdeu a chave, todo mundo precisa desinstalar. Sem a chave, use `assembleDebug` para testar.

Ao lançar uma versão, aumente `versionCode` e `versionName` em `android/app/build.gradle`, o número em `appendUserAgent`
(`capacitor.config.json`) e `nitegr.apps` no `package.json` da raiz. É por esse número que o app avisa que saiu versão nova.

Permissões já declaradas: `INTERNET`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS` e `CAMERA`
(o app pede microfone/câmera na primeira call). Para voz/vídeo funcionarem, o site
precisa estar em **HTTPS** (como no Render); em `http://IP:3000` na rede local o WebView
bloqueia microfone/câmera por segurança.

Na nuvem: aba **Actions → Gerar APK (Android)** no GitHub gera o artefato
`NiteGR-android-apk`. Requer Android 8.0+ (API 26).

## iPhone — IPA

**Importante:** a Apple só permite compilar apps para iPhone com o **Xcode, que roda
somente em macOS**. Não é possível gerar um `.ipa` real em Windows/Linux. O projeto
iOS já está pronto em `mobile/ios`; falta apenas compilar num Mac.

### Opção 1 — GitHub Actions (grátis, recomendado)

1. Suba o projeto para um repositório no GitHub.
2. Aba **Actions → Gerar IPA (iOS) → Run workflow**.
3. Baixe o artefato **`NiteGR-ios-unsigned-ipa`** (contém `NiteGR-unsigned.ipa`).

O workflow `.github/workflows/ios-ipa.yml` usa um Mac na nuvem do GitHub e gera um
`.ipa` **sem assinatura** — ele ainda não instala direto no iPhone.

### Opção 2 — Codemagic (também usa Mac na nuvem)

Conecte o repositório em <https://codemagic.io>; o arquivo `codemagic.yaml` na raiz
já define o workflow **ios-unsigned** e entrega o mesmo `.ipa` sem assinatura.

### Opção 3 — Num Mac

```bash
cd mobile
npm ci
npx cap sync ios
cd ios/App
xcodebuild -project App.xcodeproj -scheme App -configuration Release \
  -sdk iphoneos -destination 'generic/platform=iOS' \
  -archivePath build/NiteGR.xcarchive archive \
  CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY=""
mkdir -p build/Payload
cp -R build/NiteGR.xcarchive/Products/Applications/App.app build/Payload/
cd build && zip -qry NiteGR-unsigned.ipa Payload
```

### Instalar no iPhone (assinatura)

Um `.ipa` sem assinatura precisa ser assinado com um Apple ID:

- **Grátis (7 dias, refazer depois):** instale o [Sideloadly](https://sideloadly.io/)
  no Windows, conecte o iPhone por cabo, arraste o `.ipa` e entre com seu Apple ID.
  No iPhone, autorize o perfil em *Ajustes → Geral → VPN e Gerenciamento de
  Dispositivos*. O [AltStore](https://altstore.io/) faz o mesmo via Wi-Fi.
- **Pago (1 ano, sem limite de apps):** conta Apple Developer Program (US$ 99/ano) e
  assinatura com certificado de distribuição/ad-hoc; aí também dá para enviar à TestFlight
  ou à App Store.

### Versão do iOS

O projeto usa **iOS 16.0+** (padrão do Capacitor 9), com SDK atual do Xcode. Ele roda
no iOS 16, 17, 18, 26 e nas versões futuras — inclusive o iOS 27 quando a Apple lançar
(previsto para 2027; ainda não existe SDK do iOS 27). O `Info.plist` já pede permissão
de microfone, câmera, fotos, rede local e áudio em segundo plano para as calls.
Transmitir tela continua sendo recurso do app desktop.

## Alternativa sem IPA (funciona hoje)

No Safari do iPhone, abra `https://discordgr.onrender.com` → **Compartilhar →
Adicionar à Tela de Início**. O site vira um ícone de app em tela cheia (PWA), sem
precisar de assinatura nem Mac.

## Antes de instalar: atualize o servidor

O app do celular é uma "casca": o visual e as funções vêm do servidor. Enquanto o endereço
configurado rodar a versão antiga, o celular mostra a versão antiga. Publique o NiteGR 4 no
servidor primeiro.

## Trocar o endereço do servidor

Edite `server.url` em `mobile/capacitor.config.json` e rode `npx cap sync`.
No app já instalado, se o servidor não responder, a tela local de conexão permite
digitar outro endereço (fica salvo no aparelho).
