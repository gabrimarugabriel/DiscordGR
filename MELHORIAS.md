# Zênite GR — auditoria e plano de evolução

> "1000x melhor" não é engenharia, é marketing. O objetivo aqui é um salto real e
> mensurável, com prioridades claras e mudanças reversíveis (baseline no Git).

## Fase 1 — fundação (feita)

| Mudança | Onde | Por quê |
|---|---|---|
| Cabeçalhos de segurança + CSP | `server.js` (middleware HTTP) | Bloqueia injeção de script, clickjacking, sniffing de MIME e uso indevido de câmera/microfone |
| Limpeza periódica de sessões, tickets e tentativas de login | `server.js` (intervalo de 10 min) | Antes esses mapas cresciam para sempre e vazavam memória |
| Limite global por conta/IP | `server.js` (`globalRateOk`) | O limite antigo era por socket: bastava reconectar para zerar |
| Proteção de disco nos uploads | `server.js` (`/api/upload`) | Recusa o envio quando não há 2 GB de folga, em vez de encher o disco |
| `/api/health` com versão, uptime e online | `server.js` | Base para monitoramento e alertas |
| Baseline Git + `.gitignore` | raiz | Permite reverter qualquer mudança com segurança |

Teste feito: servidor sobe no Node 26, SQLite WAL, cabeçalhos e health respondendo.
Agora existe bateria versionada: `npm test` (persistência, integração HTTP/Socket/2FA e durabilidade).

## Fase 1.5 — durabilidade do banco (feita)

| Mudança | Efeito |
|---|---|
| Gravação **imediata** de operações críticas | Registro, login, troca/recuperação de senha, códigos, compras, GR, recompensa diária e ações de ADM são gravados **antes** de responder ao cliente |
| Registro atômico | Se o disco não aceitar a gravação, a conta é desfeita e o cliente recebe erro — nunca existe conta "fantasma" |
| Backup a cada **2 horas** (configurável) | Antes era a cada 6 h; agora a perda máxima cai para 2 h |
| **48 backups** mantidos (configurável) | Antes eram 20 |
| Todo backup é **verificado** com `quick_check` | Backup corrompido é descartado e o anterior é preservado |
| Restauração em cascata | Se o banco corromper, tenta os backups do mais novo ao mais antigo até achar um válido — inclusive no espelho, se os backups locais sumirem |
| Espelho opcional em outro drive | `DISCORDGR_BACKUP_ESPELHO=D:\backups-discordgr` |
| `quick_check` periódico (12 h) e checkpoint do WAL (30 min) | Detecta problema antes de virar perda de dados |
| CLI de emergência | `npm run banco -- --backup` e `npm run banco -- --verificar` |

Configuração por variável de ambiente:

```bash
DISCORDGR_BACKUP_HORAS=2          # frequência do backup automático
DISCORDGR_BACKUPS=48              # quantos backups manter
DISCORDGR_BACKUP_ESPELHO=D:\backups-discordgr   # cópia em outro disco
```

Testes executados:
1. Registro via socket → conta já visível no SQLite **com o servidor ainda ligado**.
2. Servidor derrubado e subido de novo → login com a mesma conta funcionou.
3. Banco corrompido de propósito (8 KB zerados) → restaurado do backup, conta intacta.
4. `--verificar` retornou `ok`; `--backup` criou cópia verificada e espelhada.

## Fase 2 — performance (feita)

| Mudança | Resultado medido |
|---|---|
| Persistência incremental de mensagens (`markMessage`) | ~29 ms → ~4,5 ms por gravação com 10 mil mensagens (**6,4x mais rápido**); varredura completa a cada 2 min como rede de segurança |
| Ordem de leitura por `rowid` | Poda de canal deixou de reescrever a posição de todo o histórico |
| `compression` (gzip) em JS/CSS/HTML | Respostas >1 KB saem comprimidas (teste verifica `Content-Encoding: gzip`) |
| SHA-256 do instalador em `/api/version` e `/download.sha256` | Quem atualiza consegue conferir o arquivo baixado |
| Busca com FTS5 no SQLite + salto para mensagens antigas | Encontra mensagens fora da janela carregada; aceita busca sem acento (`acao` acha `ação`) |

Edição, reação, fixação, tópico, apagamento, poda e remoção de canal são validados reabrindo o banco do disco; o índice de busca é atualizado junto (teste verifica que mensagem podada sai do índice).

## Fase 3 — contas e segurança (feita)

- **2FA TOTP (RFC 6238)** de ponta a ponta: ativar pelo app autenticador, 8 códigos de recuperação de uso único, desativar só com senha + código, login passa a exigir o 2º fator. O segredo **nunca** é enviado ao cliente (teste verifica).
- Alerta no próprio app quando há acesso de novo IP/dispositivo.
- CORS restrito: origem da própria página, `localhost` e o app Electron continuam funcionando; origens estranhas não recebem `Access-Control-Allow-Origin` e nem conectam no Socket.IO (`allowRequest`).
- CSP `connect-src` apertado: só a própria origem, `localhost`/`127.0.0.1` e o host da requisição — deixou de liberar qualquer `http:`/`https:`/`ws:`.
- Instalador com hash SHA-256 publicado e exibido na barra de atualização.

## Fase 4 — rede e voz (feita)

- **HTTPS opcional embutido**: `DISCORDGR_HTTPS=1` cria certificado autoassinado válido por 2 anos, com SAN para `localhost`, IP da LAN e nome da máquina. O HTTP continua ligado para o Electron.
- **Socket.IO no listener HTTPS** (`io.attach`): mesma lógica, mesma conta, sem duplicar código.
- **STUN/TURN configurável**: `/api/voice` entrega credenciais TURN temporárias (modo `use-auth-secret` do coturn, HMAC-SHA1 com TTL) ou usuário/senha fixos. O cliente usa a lista enviada pelo servidor e só cai no STUN padrão se não receber nada.
- `/api/health` agora informa `https` e `turn`.

Variáveis novas:

```bash
DISCORDGR_ORIGENS="https://chat.exemplo.com"   # origens CORS/Socket além da própria página
DISCORDGR_HTTPS=1                               # sobe HTTPS na porta 3443
DISCORDGR_HTTPS_PORTA=3443
DISCORDGR_TLS_CERT=C:\caminho\cert.pem          # opcional: usa certificado próprio
DISCORDGR_TLS_KEY=C:\caminho\key.pem
DISCORDGR_STUN="stun:stun.l.google.com:19302"   # substitui o padrão
DISCORDGR_TURN_URLS="turn:voz.exemplo.com:3478"
DISCORDGR_TURN_SECRET="segredo-do-coturn"        # recomendado: credencial temporária
DISCORDGR_TURN_TTL=3600
# ou, em vez de SECRET:
DISCORDGR_TURN_USER="usuario"
DISCORDGR_TURN_PASS="senha"
```

## Fase 5 — visual e resiliência (feita)

| Mudança | Efeito |
|---|---|
| Polimento visual: gradientes atmosféricos, profundidade, glow nos botões primários, mensagens/toasts/modais com mais contraste | Visual mais moderno sem trocar nenhum ID/classe usado pelo JS |
| Layout responsivo real (< 600 px) | Rail compacto, sidebar em gaveta com botão ☰, composer e modais cabem no celular; antes a área de chat ficava com ~106 px |
| `100dvh` com fallback `100vh` | Corrige altura em navegadores mobile com barra de endereço |
| Contraste do tema claro reajustado | `--accent`, links e ícones GR deixaram de ser claros demais |
| `@keyframes flash` duplicado renomeado | O salto para mensagem antiga voltou a usar o brilho iris, não o raio |
| `:focus-visible`, `:focus-within` e ações por teclado | Ações que antes só apareciam no hover passaram a ser alcançáveis por Tab |
| `role="log"` + `aria-live` nas mensagens e `aria-label` nos botões de ícone | Leitores de tela passaram a anunciar mensagens e a identificar controles |
| Modal com foco preso, foco restaurado e `try/finally` no botão de ação | Esc/Tab funcionam direito; uma ação que rejeita não deixa o botão travado |
| `boot-guard.js` + `<noscript>` | Qualquer erro global mostra diagnóstico e botão de recarregar em vez de tela morta; contador evita loop de reload |
| `safeGet/safeSet/safeJson` em todo o cliente | Chave corrompida ou localStorage bloqueado não derrubam mais o boot |
| Draft persistido no `input` (`dgr_drafts`) | Reconexão/F5 não apagam mais o que a pessoa estava digitando |
| Fila de envio (`dgr_outbox`) com `clientNonce` | Queda no meio do envio guarda a mensagem; retry usa o mesmo nonce e não duplica |
| Banner de conexão com número de tentativa e **Tentar agora** | `io server disconnect` deixou de prometer reconexão automática falsa |
| `resumeSession` com guarda e backoff | Rate limit/erro interno/timeout **não deslogam mais** o usuário; só erros explícitos de sessão limpam o token |
| Idempotência no servidor (`clientNonce` e `Idempotency-Key`) | Reenvio de mensagem e de upload devolve o mesmo ID (testes cobrem os dois) |
| Retry de upload com o mesmo `File` e watchdog de 90 s | Anexo falhado mantém o card e o botão ↻; não é mais descartado |
| Voz: reentrada após queda e renovação de TURN | A pergunta “Voltar para a call?” aparece depois do `auth:resume`; credenciais temporárias são renovadas a cada conexão |
| `/api/health` com `saving`, `ws` e `db` | Mantém os campos antigos e permite distinguir servidor fora de disco/DB com problema |
| Atualização automática mais cuidadosa | Não recarrega com RPC em voo, fila de envio, draft, call ou socket fora |

Teste: `npm test` passou com **42 verificações** (persistência 12, integração 22, durabilidade 8), incluindo SIGKILL, banco corrompido, restauração do espelho, 2FA, CORS, CSP, HTTPS, FTS5, idempotência de mensagem e de upload. `npm audit --omit=dev --audit-level=moderate`: **0 vulnerabilidades**.

## Fase 6 — dados e diagnóstico (feita)

| Mudança | Efeito |
|---|---|
| `GET /api/admin/backup` (só ADMs fixos, com Bearer) | Baixa um backup verificado do banco pelo navegador — essencial em Render/Fly/Railway, onde o disco é volátil e some no restart |
| Botão **Baixar backup** no painel Plataforma | Substitui a dependência de acesso ao servidor para preservar contas e mensagens antes de qualquer deploy |
| Detecção de hospedagem volátil (`RENDER`, `FLY_APP_NAME`, `RAILWAY`) | Aviso explícito no painel: “baixe um backup e guarde fora daqui” |
| Health com `ephemeral` | Campo novo, sem quebrar os antigos, para o cliente saber que o disco não é persistente |
| Monitor de saúde no painel ADM | A cada 30 s o painel consulta `/api/health` e troca “gravando normal” → “falha ao gravar” na hora, com aviso |
| Notificações do sistema para avisos da equipe | `app:notify` também aparece como notificação quando a janela está em segundo plano |
| Manifesto PWA + ícone + botão “Instalar agora” | App instalável com ícone próprio e tela cheia no celular/desktop; sem service worker, então nunca serve código velho |

Teste: `npm test` passou com **43 verificações** (persistência 12, integração 23, durabilidade 8), incluindo o download de backup autenticado e a recusa para token inválido.

> Atenção para o deploy no Render: como o sistema de arquivos é volátil, **baixe um backup antes de trocar os arquivos**. Se não houver como exportar da versão antiga, considere o kit `deploy/oracle` (VM sempre ligada, disco persistente) antes de migrar dados reais.

## Fase 7 — acessibilidade e retomada (feita)

| Mudança | Efeito |
|---|---|
| Link “Pular para o aplicativo” | Quem navega só com teclado chega ao app sem passar por toda a tela de login |
| Tela de conexão do Electron com backoff | Antes martelava o servidor a cada 5 s para sempre; agora cresce até 30 s, mostra o número da tentativa e reage a `offline`/`online` |
| Botão “Tentar agora” zera o contador | Depois de uma queda longa, a repetição manual não fica presa no backoff máximo |
| Teste do PWA | A suíte confirma que o manifesto e o ícone são servidos com o tipo correto |

Teste: `npm test` passou com **44 verificações** (persistência 12, integração 24, durabilidade 8).

## Fase 10 — checkout Pix, pedidos no ADM e neon lilás (feita)

### Pagamento
- A vitrine GR agora mostra **Pix**, **cartão** e cristais. Cartão aparece com o aviso
  honesto de **"em manutenção"** — nenhum processador de cartão foi contratado, então não
  prometemos cobrança que não existe.
- O Pix usa a chave **bmarinalva234@gmail.com**. O servidor monta o payload EMV
  (`000201...` + CRC16-CCITT) e desenha o QR em SVG **sem API externa e sem nova dependência**.
- Cada pedido tem ID próprio no `pix copia e cola`, valor fixo do plano e **validade de 60 minutos**
  com contador regressivo na tela. O cliente pode copiar o código com um clique.
- O cliente clica em **"Já paguei"**; o pedido vai para **em conferência** e o plano **não é ativado
  automaticamente**. O ADM confere o dinheiro na conta dele e aprova no painel (ou recusa, com motivo).
- Aprovar credita o GR **sem debitar cristais** e aplica as mesmas regras de sempre: validade de 30 dias,
  renovação sobre o prazo restante, bônus único por plano e bloqueio de downgrade/vitalício.
- Não dá para aprovar duas vezes, confirmar duas vezes ou presentear quem já tem plano maior.
  Pedidos ficam em `db.meta.pixOrders` (sem mudar `DB_VERSION`) e sobrevivem a queda do servidor.

### Visual
- Hover **neon lilás** (borda + brilho suave) em botões, cards, abas, itens de lista e ícones da barra.
- Cards em destaque (Ultra, itens featured) ganham pulsação neon e leve elevação ao passar o mouse.
- Modal de checkout com QR iluminado, timer, código copiável, chave Pix e aviso de conferência.
- Nova aba **Pedidos Pix** no painel ADM com filtros, status colorido, payload e botões de aprovar/recusar.

Testes: `npm test` → 75 verificações (17 planos/Pix, 13 persistência, 37 integração, 8 durabilidade).

## Fase 9 — planos em reais, transmissões melhores e volume (feita)

### 4 planos (todos com preço em R$ na vitrine)

| Plano | Preço | Anexo | GR | Transmissão | Extras |
|---|---:|---:|---:|---|---|
| Gratuito | R$ 0,00 | 500 MB | 1× | 1080p · 30 fps | — |
| GR Lite | R$ 4,90 | 700 MB | 5× | 1440p · 60 fps | 10% off, diária reforçada, +1.000 GR |
| GR Pro | R$ 10,90 | 2 GB | 8× | 4K · 60 fps | 20% off, avatar/Temas, +5.000 GR |
| GR Ultra | R$ 24,90 | 7 GB | 15× | 4K · 120 fps, 75 Mbps | Molduras exclusivas, 30% off, diária ×5, +20.000 GR |

- Os IDs antigos `lite` e `plus` foram **preservados**: assinaturas e bancos existentes continuam válidos.
  Quem já tinha GR vitalício `plus` continua com 4K/60 — nada foi alterado retroativamente.
- O bônus é concedido uma única vez por ativação (`gr.bonusTier`), inclusive via painel ADM.
  Renovar o mesmo plano não credita duas vezes.
- Os preços em R$ são exibidos na loja; a compra interna continua usando cristais, sem mexer no fluxo de pagamento atual.
- Limite de arquivo agora é por plano, e o servidor valida qualidade/bitrate informados pelo cliente
  (clientes antigos, que não enviam nada, seguem funcionando).

### Vídeo e áudio

- `QUALITIES` ganhou o perfil **4K/120 com ultra bitrate de 75 Mbps**.
- Qualidade pode ser trocada **durante** a transmissão pelo painel de voz (botão de "sliders"),
  com `applyConstraints` + `RTCRtpSender.setParameters`, sem renegociar SDP.
- Novo monitor `getStats` (a cada 5 s): se houver perda >8% ou RTT >400 ms, derruba um nível;
  se estiver estável por 20 s, sobe de volta — sempre respeitando o limite do plano.
- Quando a rede não aguenta, a trilha é mantida com prioridade de fluidez
  (`degradationPreference` por fps), em vez de travar a imagem.
- **Volume das transmissões no painel de voz**: slider global 0–150%, botão de mute e sincronização
  com o slider de cada tile. O volume da voz continua separado (`dgr_vol_<uid>`).
- O mute global agora também vale para transmissões que começam depois de ele ser ativado.
- `/api/voice` passa a devolver `stream` e `capabilitiesVersion: 2` de forma aditiva
  (`iceServers` intacto); clientes antigos ignoram os campos novos.
- Badge dourado de "GR Ultra" no perfil; painel ADM sabe atribuir o novo plano.

Testes: `npm test` → 61 verificações (11 planos, 12 persistência, 30 integração, 8 durabilidade).

## Fase 8 — endurecimento dos endpoints (feita)

- `/api/admin/backup` agora tem cooldown de 20 s por ADM: `VACUUM INTO` é caro e não pode virar alvo de repetição em loop.
- `/api/admin/evidence/:id` aceita `Authorization: Bearer` (o antigo `?t=` continua funcionando), para o token de sessão não ficar registrado em URL/log.
- Nenhum contrato antigo foi removido; clientes velhos continuam funcionando.

## O que o app já faz bem (não mexer)

- Senhas com `scrypt` + salt e comparação `timingSafeEqual` (`server/store.js`).
- Permissões e regras de servidor validadas **no servidor**, não no cliente.
- Electron com `contextIsolation`, `sandbox` e `nodeIntegration: false`.
- SQLite em WAL, gravação incremental por linha, backup automático e recuperação de banco corrompido.
- Rate limit por evento, limite de upload e moderação automática de imagens.
- Sessões com token aleatório de 32 bytes, guardado só como hash.

## Gargalos reais (por prioridade)

| # | Problema | Impacto | Correção |
|---|---|---|---|
| 1 | ~~`save()` percorre e re-serializa todas as linhas~~ | **Resolvido:** incremental (~6x no teste) | `markMessage` + varredura periódica |
| 2 | ~~Não há HTTPS~~ | **Resolvido:** listener TLS opcional | `DISCORDGR_HTTPS=1` |
| 3 | ~~Sem servidor TURN~~ | **Resolvido no app:** configuração e credenciais entregues ao cliente | Falta subir `coturn` na sua máquina |
| 4 | `server.js` com ~2.800 linhas | Difícil manter, testar e evoluir | Extrair módulos (auth, chat, voz, admin, loja) |
| 5 | ~~Sem testes automatizados~~ | **Resolvido localmente:** `npm test` | Falta CI (GitHub Actions) |
| 6 | Moderação lê até 150 MB em RAM de uma vez | Pico de memória por upload | Limite menor ou análise em streaming/worker |
| 7 | ~~`cors()` liberado para qualquer origem~~ | **Resolvido** | Lista de origens + `allowRequest` |
| 8 | ~~Sem 2FA~~ | **Resolvido** | TOTP + códigos de recuperação |
| 9 | Instalador sem integridade | **Parcial:** SHA-256 publicado e mostrado | Verificar automaticamente no instalador |
| 10 | ~~Busca só no cliente~~ | **Resolvido:** FTS5 no banco + `message:context` para saltar para mensagens antigas | — |

## Roadmap

### Fase 2 — Performance
- [x] Persistência incremental (dirty tracking) no `database.js`.
- [x] Compressão gzip para JS/CSS/HTML.
- [x] Hash do instalador publicado.
- [x] Busca no servidor com FTS5 (paginação/limite de 40 resultados).
- [ ] Debounce de presença e broadcasts.

### Fase 3 — Contas e segurança
- [x] 2FA (TOTP) com códigos de recuperação.
- [x] Alerta de novo login (IP/dispositivo) e histórico de sessões.
- [x] CORS restrito no HTTP e no Socket.IO.
- [ ] Verificação automática do SHA-256 pelo instalador.

### Fase 4 — Rede e chamadas
- [x] HTTPS com certificado local autoassinado (ou certificado próprio).
- [x] Cliente pronto para TURN com credencial temporária (falta o servidor coturn).
- [ ] Métricas de qualidade (RTT, perda, jitter) na call.

### Fase 5 — Produto
- [x] Layout mobile (rail compacto + gaveta de canais + modais responsivos).
- [x] Acessibilidade básica (foco, aria-live, aria-label, contraste do tema claro).
- [x] PWA instalável (manifesto + ícone; sem service worker para não servir código antigo).
- [ ] Notificações push.
- [ ] i18n.
- [ ] Recursos que o Discord não tem: identidade por ID, moderação offline, temas por comunidade.

### Fase 6 — Engenharia
- [ ] Modularizar `server.js`.
- [x] Testes de integração dos fluxos críticos (login, mensagem, 2FA, HTTPS, CORS, banco).
- [ ] Docker + CI + observabilidade.

## Como testar

```bash
npm test                 # bateria completa (usa pastas temporárias, não toca no banco real)
npm run test:persistencia
npm run test:integracao
npm run test:durabilidade
npm run banco -- --verificar
npm run banco -- --backup
```

Os testes sobem o servidor em portas altas com `DISCORDGR_DADOS` temporário, matam o
processo com `SIGKILL`, corrompem o arquivo de propósito e conferem a restauração pelo espelho.

## Nuvem free (sempre ligada)

Kit pronto em `deploy/oracle/`:

- `README.md` — passo a passo para criar a VM Always Free, liberar portas e acessar.
- `instalar.sh` — instala Node 24, cria usuário/serviço systemd, `.env`, ufw e diretórios de banco/backup.
- `coturn.sh` — instala TURN com a mesma credencial temporária que o servidor gera.
- `atualizar.sh` — sincroniza versões novas sem apagar banco, uploads ou `.env`.

Por que Oracle: é a única free tier consultada que mantém uma VM ligada o mês inteiro sem cobrança (2 OCPU / 12 GB / 200 GB em 2026). Render dorme, Fly não tem mais free para contas novas e o e2-micro do Google tem só 1 GB de RAM.

## Como reverter

```bash
git log --oneline
git reset --hard <commit-do-baseline>
```
