# DiscordGR na Oracle Cloud (free, sempre ligado)

Este é o caminho recomendado para rodar o servidor 24/7 **sem pagar**. O app continua sendo o mesmo; só muda onde o `node server.js` roda.

## Por que Oracle e não Render/Fly/Google?

| Nuvem | Problema para o DiscordGR |
|---|---|
| Render free | Dorme após 15 min sem tráfego; Socket.IO e banco local não são confiáveis |
| Fly.io | Não tem mais free tier para contas novas (só trial curto) |
| Railway | Sem plano free utilizável |
| Google e2-micro free | 1 GB de RAM — Node + SQLite + modelos de moderação estouram |
| **Oracle Always Free** | **VM ARM ligada o mês inteiro, 2 OCPU / 12 GB, 200 GB de disco, $0** |

> Em 2026 a Oracle reduziu a cota ARM de 4/24 para **2 OCPU / 12 GB**. Ainda é muito para este app. Contas antigas podem continuar com 4/24. Normalmente pede cartão só para verificação (sem cobrança dentro da cota).

## 1. Criar a VM

1. Crie conta em `https://www.oracle.com/cloud/free/`.
2. Console → **Compute → Instances → Create Instance**.
3. Configuração:
   - **Name:** `discordgr`
   - **Image:** Ubuntu 24.04 **ARM** (a imagem diz `aarch64`)
   - **Shape:** `VM.Standard.A1.Flex`
   - **OCPUs:** `2` (se der erro de capacidade, tente `1`; ainda sobra)
   - **Memory:** `12 GB` (ou `6 GB` se usar 1 OCPU)
   - **Boot volume:** `50 GB` (você tem 200 GB free no total)
   - **SSH keys:** gere uma chave e baixe o `.ppk`/`.pem`
4. Clique em Create.

### Deu “Out of capacity”?

É comum no free tier. Tente:

- outra **Availability Domain**;
- outro **region** (Phoenix, Ashburn e Frankfurt costumam ter mais chance);
- 1 OCPU / 6 GB em vez de 2/12;
- repetir em outro horário (a capacidade libera aos poucos).

## 2. Abrir as portas (duas camadas!)

O Oracle tem firewall **duplo**. Precisa liberar nos dois lugares.

### No Oracle (VCN / Security List)

Console → Networking → Virtual Cloud Networks → sua VCN → Security Lists → **Add Ingress Rules**:

| Porta | Protocolo | Origem | Para quê |
|---|---|---|---|
| 22 | TCP | seu IP | SSH |
| 3000 | TCP | 0.0.0.0/0 | app (Electron) |
| 3443 | TCP | 0.0.0.0/0 | HTTPS no navegador |
| 3478 | TCP + UDP | 0.0.0.0/0 | TURN (voz) |
| 49152-65535 | UDP | 0.0.0.0/0 | relay do TURN |

### No Ubuntu (ufw)

O script abaixo já faz isso por você.

## 3. Subir os arquivos e instalar

No seu PC (PowerShell, na pasta do projeto):

```powershell
scp -r . ubuntu@IP_DA_VM:/home/ubuntu/discordgr
```

Na VM (via SSH):

```bash
sudo bash /home/ubuntu/discordgr/deploy/oracle/instalar.sh /home/ubuntu/discordgr
```

O script:

- instala Node 24 LTS (compatível com `node:sqlite`), rsync e ufw;
- cria o usuário `discordgr` e instala em `/opt/discordgr`;
- instala só dependências de produção (moderação por imagem fica desligada para economizar RAM);
- cria `/var/lib/discordgr` (banco/uploads) e `/var/backups-discordgr` (espelho);
- gera `/opt/discordgr/.env` com HTTPS e backups;
- cria o serviço `discordgr` com `Restart=always`;
- libera as portas no ufw.

Acompanhe:

```bash
sudo systemctl status discordgr
sudo journalctl -u discordgr -f
```

## 4. Acessar

- **Navegador:** `https://IP_DA_VM:3443` → aceite o aviso do certificado autoassinado uma vez.
- **App Electron:** use `http://IP_DA_VM:3000` como endereço do servidor na tela de conexão.

> Use HTTP no Electron de propósito: o certificado autoassinado do navegador faria o Electron recusar a página. O código do Electron já trata `http://IP` como origem segura para microfone/tela.

Se você tiver um domínio, o ideal é apontar o DNS para a VM e colocar um Caddy na frente (certificado Let's Encrypt grátis). Aí o Electron usa `https://seu-dominio` e some o aviso.

## 5. Voz fora da LAN (opcional, mas recomendado)

Na VM:

```bash
sudo bash /opt/discordgr/deploy/oracle/coturn.sh "TROQUE_ESTE_SEGREDO"
```

O script instala o coturn, abre as portas e mostra as duas linhas que precisam ir para `/opt/discordgr/.env`:

```bash
DISCORDGR_TURN_URLS=turn:IP_DA_VM:3478?transport=udp,turn:IP_DA_VM:3478?transport=tcp
DISCORDGR_TURN_SECRET=TROQUE_ESTE_SEGREDO
```

Depois:

```bash
sudo systemctl restart discordgr
curl -k https://IP_DA_VM:3443/api/health
# deve mostrar "https":true e "turn":true
```

Não esqueça de liberar 3478 e 49152-65535 também no Oracle (passo 2).

## 6. Backup e restauração

O servidor já faz backup a cada 2 h, mantém 48 cópias e grava o espelho em `/var/backups-discordgr`.

```bash
sudo -u discordgr env DISCORDGR_DADOS=/var/lib/discordgr \
  node /opt/discordgr/scripts/banco.js --backup

sudo -u discordgr env DISCORDGR_DADOS=/var/lib/discordgr \
  node /opt/discordgr/scripts/banco.js --verificar
```

Se o banco corromper, o servidor restaura sozinho na próxima inicialização — inclusive pelo espelho.

## 7. Atualizar o app depois

No seu PC, copie os arquivos novos e rode na VM:

```bash
sudo bash /opt/discordgr/deploy/oracle/atualizar.sh /home/ubuntu/discordgr
```

Ele sincroniza os arquivos (sem apagar `.env`, banco ou uploads), reinstala dependências e reinicia o serviço.

## Cuidados

- Troque a senha das contas e ative 2FA em Configurações → Segurança.
- Os IDs `1,2,3` são administradores por padrão. Mude com `ADMIN_IDS` no `.env` se quiser.
- Free tier não tem SLA. Os backups são o que protegem seus dados — guarde uma cópia fora da VM se der.
- Nunca abra porta de banco de dados; só 3000/3443/3478.
