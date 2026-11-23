# DiscordGR — auditoria e plano de evolução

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

## Fase 1.5 — durabilidade do banco (feita)

| Mudança | Efeito |
|---|---|
| Gravação **imediata** de operações críticas | Registro, login, troca/recuperação de senha, códigos, compras, GR, recompensa diária e ações de ADM são gravados **antes** de responder ao cliente |
| Registro atômico | Se o disco não aceitar a gravação, a conta é desfeita e o cliente recebe erro — nunca existe conta "fantasma" |
| Backup a cada **2 horas** (configurável) | Antes era a cada 6 h; agora a perda máxima cai para 2 h |
| **48 backups** mantidos (configurável) | Antes eram 20 |
| Todo backup é **verificado** com `quick_check` | Backup corrompido é descartado e o anterior é preservado |
| Restauração em cascata | Se o banco corromper, tenta os backups do mais novo ao mais antigo até achar um válido |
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
| 1 | `save()` percorre e re-serializa **todas** as linhas do banco a cada gravação (`server/database.js`) | CPU cresce com o total de mensagens; cada mensagem enviada custa O(n) | Marcar linhas/canais sujos e gravar só o que mudou |
| 2 | Não há HTTPS | Fora de `localhost`, o navegador bloqueia microfone/câmera (contexto seguro) | TLS embutido ou proxy (Caddy) |
| 3 | Sem servidor TURN | Chamadas falham entre redes/NAT diferentes (só STUN) | `coturn` + configuração no cliente |
| 4 | `server.js` com ~2.500 linhas | Difícil manter, testar e evoluir | Extrair módulos (auth, chat, voz, admin, loja) |
| 5 | Sem testes automatizados | Qualquer mudança é roleta-russa | Smoke tests + CI |
| 6 | Moderação lê até 150 MB em RAM de uma vez | Pico de memória por upload | Limite menor ou análise em streaming/worker |
| 7 | `cors()` liberado para qualquer origem | Superfície desnecessária | Lista de origens permitidas |
| 8 | Sem 2FA | Conta protegida só por senha | TOTP + códigos de recuperação |
| 9 | Instalador baixado por HTTP sem integridade | Atualização pode ser adulterada | Publicar SHA-256 e verificar antes de instalar |
| 10 | Busca só no cliente | Não acha mensagens fora da janela carregada | Índice de busca no servidor (SQLite FTS) |

## Roadmap

### Fase 2 — Performance
- Persistência incremental (dirty tracking) no `database.js`.
- Compressão gzip/brotli para JS/CSS/HTML.
- Busca no servidor com FTS5 e paginação real.
- Debounce de presença e broadcasts.

### Fase 3 — Contas e segurança
- 2FA (TOTP) com códigos de recuperação.
- Alerta de novo login (IP/dispositivo) e histórico de sessões.
- CORS restrito, limite HTTP global, verificação de integridade das atualizações.

### Fase 4 — Rede e chamadas
- HTTPS com certificado local ou proxy.
- TURN próprio para voz funcionar fora da LAN.
- Métricas de qualidade (RTT, perda, jitter) na call.

### Fase 5 — Produto
- PWA instalável + layout mobile.
- Notificações push.
- Acessibilidade e i18n.
- Recursos que o Discord não tem: identidade por ID, moderação offline, temas por comunidade.

### Fase 6 — Engenharia
- Modularizar `server.js`.
- Testes de integração dos fluxos críticos (login, mensagem, permissões, upload).
- Docker + CI + observabilidade.

## Como reverter

```bash
git log --oneline
git reset --hard <commit-do-baseline>
```
