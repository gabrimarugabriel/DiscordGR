#!/usr/bin/env bash
# Instala o Zênite GR numa VM Ubuntu ARM da Oracle Always Free.
# Uso: sudo bash instalar.sh /caminho/onde/esta/o/projeto
set -euo pipefail

ORIGEM="${1:-/home/ubuntu/discordgr}"
DESTINO="/opt/discordgr"
DADOS="/var/lib/discordgr"
ESPELHO="/var/backups-discordgr"
NODE_MAJOR="24"

echo "==> Dependências do sistema"
apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq \
  ca-certificates curl gnupg git build-essential python3 rsync ufw >/dev/null

if ! command -v node >/dev/null 2>&1 || [ "$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -lt "$NODE_MAJOR" ]; then
  echo "==> Node.js $NODE_MAJOR LTS"
  curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
echo "    Node $(node -v)"

echo "==> Usuário e pastas"
if ! id -u discordgr >/dev/null 2>&1; then
  useradd --system --create-home --home-dir /home/discordgr --shell /usr/bin/bash discordgr
fi
mkdir -p "$DESTINO" "$DADOS" "$ESPELHO"

if [ "$(realpath "$ORIGEM" 2>/dev/null || true)" != "$DESTINO" ]; then
  echo "==> Copiando $ORIGEM -> $DESTINO"
  rsync -a --delete \
    --exclude '.git/' --exclude 'node_modules/' --exclude '.modelos/' \
    --exclude '.env' --exclude 'discordgr.db*' --exclude 'db.json*' \
    "$ORIGEM/" "$DESTINO/"
fi
chown -R discordgr:discordgr "$DESTINO" "$DADOS" "$ESPELHO"

echo "==> Dependências Node (produção; modelos de IA ficam de fora)"
sudo -u discordgr bash -lc "cd '$DESTINO' && npm ci --omit=dev --omit=optional --no-audit --no-fund"

IP_PUBLICO="$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || echo '')"
[ -n "$IP_PUBLICO" ] || IP_PUBLICO="IP_DA_VM"
cat > "$DESTINO/.env" <<EOF
# Porta do app (use esta no Electron)
PORT=3000

# HTTPS para o navegador (microfone/câmera fora de localhost)
DISCORDGR_HTTPS=1
DISCORDGR_HTTPS_PORTA=3443

# Origens extras. A própria origem e localhost já são aceitas automaticamente.
DISCORDGR_ORIGENS=https://${IP_PUBLICO}:3443,http://${IP_PUBLICO}:3000

# Onde ficam banco, sessões e uploads
DISCORDGR_DADOS=${DADOS}

# Backups: a cada 2 h, 48 cópias, com espelho em outro caminho
DISCORDGR_BACKUP_HORAS=2
DISCORDGR_BACKUPS=48
DISCORDGR_BACKUP_ESPELHO=${ESPELHO}

# Admins da plataforma (mude se quiser)
ADMIN_IDS=1,2,3

# Voz (preencha com o script coturn.sh, se usar)
# DISCORDGR_TURN_URLS=turn:${IP_PUBLICO}:3478?transport=udp,turn:${IP_PUBLICO}:3478?transport=tcp
# DISCORDGR_TURN_SECRET=troque-este-segredo
EOF
chown discordgr:discordgr "$DESTINO/.env"
chmod 600 "$DESTINO/.env"

echo "==> Serviço systemd"
cat > /etc/systemd/system/discordgr.service <<EOF
[Unit]
Description=Zênite GR
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=discordgr
Group=discordgr
WorkingDirectory=${DESTINO}
EnvironmentFile=${DESTINO}/.env
ExecStart=$(command -v node) ${DESTINO}/server.js
Restart=always
RestartSec=3
NoNewPrivileges=yes
LimitNOFILE=65535

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable discordgr >/dev/null
systemctl restart discordgr

echo "==> Firewall local"
ufw allow 22/tcp >/dev/null
ufw allow 3000/tcp >/dev/null
ufw allow 3443/tcp >/dev/null
ufw --force enable >/dev/null

echo
echo "PRONTO."
echo "  App Electron: http://${IP_PUBLICO}:3000"
echo "  Navegador:    https://${IP_PUBLICO}:3443 (aceite o certificado uma vez)"
echo "  Status:       sudo systemctl status discordgr"
echo "  Logs:         sudo journalctl -u discordgr -f"
echo
echo "IMPORTANTE: libere as mesmas portas também no Security List da VCN no Oracle."
