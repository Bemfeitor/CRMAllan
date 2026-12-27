#!/usr/bin/env bash
# Recebe o endereço e o token do IXC no próprio servidor e testa a leitura.
# O token não aparece na tela, não vai para a linha de comando nem para o histórico.
set -euo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
RAIZ="$(cd "$AQUI/../.." && pwd -P)"
export ISP_DIR="$RAIZ/.runtime/isp"
PROJETO="$(sed -n 's/^COMPOSE_PROJECT_NAME="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' "$RAIZ/.env" | tail -1)"
export ISP_APP_CONTAINER="${PROJETO:?COMPOSE_PROJECT_NAME ausente no .env}-app-1"
umask 077
mkdir -p "$ISP_DIR"
chown 10001:10001 "$ISP_DIR"

if [ "${1:-}" != "--testar" ]; then
  read -r -p "Endereço do IXC [ixc.pratatelecom.com.br]: " host
  host="${host:-ixc.pratatelecom.com.br}"; host="${host#https://}"; host="${host%%/*}"
  read -r -s -p "Token do IXC, somente listagem (não aparece na tela): " token; echo
  [ -n "$token" ] || { echo "Token vazio. Nada foi gravado."; exit 1; }
  segredo="$(sed -n 's/^ISP_BRIDGE_SECRET=//p' "$ISP_DIR/leitor.env" 2>/dev/null || true)"
  [ -n "$segredo" ] || segredo="$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n')"
  printf 'IXC_HOST=%s\nIXC_READ_TOKEN=%s\nISP_BRIDGE_SECRET=%s\n' "$host" "$token" "$segredo" > "$ISP_DIR/leitor.env"
  unset token segredo
fi
[ -f "$ISP_DIR/leitor.env" ] || { echo "Rode primeiro sem --testar."; exit 1; }

echo "Testando a leitura no IXC (nenhum dado de assinante é mostrado)..."
docker compose -p "$PROJETO-isp" -f "$AQUI/docker-compose.yml" run --rm --no-deps leitor python -B conexao.py
