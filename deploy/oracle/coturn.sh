#!/usr/bin/env bash
# Instala TURN (coturn) compatível com as credenciais temporárias do Zênite GR.
# Uso: sudo bash coturn.sh "SEGREDO_FORTE" [IP_PUBLICO]
set -euo pipefail

SEGREDO="${1:?Informe um segredo forte: sudo bash coturn.sh MEU_SEGREDO}"
IP_PUBLICO="${2:-$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || echo '')}"
if [ -z "$IP_PUBLICO" ]; then
  echo "Não consegui descobrir o IP. Passe ele como 2º argumento." >&2
  exit 1
fi

echo "==> Instalando coturn"
DEBIAN_FRONTEND=noninteractive apt-get update -qq
DEBIAN_FRONTEND=noninteractive apt-get install -y -qq coturn >/dev/null

cat > /etc/turnserver.conf <<EOF
# Zênite GR — coturn no modo use-auth-secret
listening-port=3478
fingerprint
lt-cred-mech
use-auth-secret
static-auth-secret=${SEGREDO}
realm=${IP_PUBLICO}
relay-port-range=49152-65535
no-multicast-peers
no-cli
EOF
chmod 640 /etc/turnserver.conf
chown root:turnserver /etc/turnserver.conf 2>/dev/null || true

if [ -f /etc/default/coturn ]; then
  sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn
fi
systemctl enable coturn >/dev/null
systemctl restart coturn

ufw allow 3478/tcp >/dev/null
ufw allow 3478/udp >/dev/null
ufw allow 49152:65535/udp >/dev/null

echo
echo "PRONTO. Coloque estas linhas no final de /opt/discordgr/.env:"
echo
echo "DISCORDGR_TURN_URLS=turn:${IP_PUBLICO}:3478?transport=udp,turn:${IP_PUBLICO}:3478?transport=tcp"
echo "DISCORDGR_TURN_SECRET=${SEGREDO}"
echo
echo "Depois rode: sudo systemctl restart discordgr"
echo "E verifique: curl -k https://${IP_PUBLICO}:3443/api/health"
echo
echo "IMPORTANTE: libere 3478 TCP/UDP e 49152-65535 UDP também no Security List da VCN."
