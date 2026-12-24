#!/usr/bin/env bash
# Atualiza o app sem apagar banco, uploads, .env ou node_modules antigo.
# Uso: sudo bash atualizar.sh /caminho/onde/esta/o/projeto
set -euo pipefail

ORIGEM="${1:-/home/ubuntu/discordgr}"
DESTINO="/opt/discordgr"
if [ "$(realpath "$ORIGEM" 2>/dev/null || true)" = "$DESTINO" ]; then
  echo "Origem e destino são iguais. Rode npm ci e systemctl restart manualmente." >&2
  exit 1
fi

echo "==> Sincronizando arquivos"
rsync -a --delete \
  --exclude '.git/' --exclude 'node_modules/' --exclude '.modelos/' \
  --exclude '.env' --exclude 'discordgr.db*' --exclude 'db.json*' --exclude 'uploads/' \
  "$ORIGEM/" "$DESTINO/"
chown -R discordgr:discordgr "$DESTINO"

echo "==> Dependências"
sudo -u discordgr bash -lc "cd '$DESTINO' && npm ci --omit=dev --omit=optional --no-audit --no-fund"

echo "==> Reiniciando"
systemctl restart discordgr
sleep 2
echo "Serviço: $(systemctl is-active discordgr)"
