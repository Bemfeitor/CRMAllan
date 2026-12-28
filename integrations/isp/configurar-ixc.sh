#!/usr/bin/env bash
# Liga o CRM ao IXC, somente leitura. Pede o token no próprio servidor, testa e sobe o leitor.
# O token não aparece na tela, não vai para a linha de comando nem para o histórico.
#
#   configurar-ixc.sh             pede endereço e token, testa e sobe o leitor
#   configurar-ixc.sh --testar    só testa de novo
#   configurar-ixc.sh --religar   sobe o leitor de novo (use depois de recriar o contêiner do app)
#   ISP_ORG_ID=<uuid> configurar-ixc.sh --preparar   deixa o CRM pronto, sem token
set -euo pipefail
AQUI="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
RAIZ="$(cd "$AQUI/../.." && pwd -P)"
export ISP_DIR="$RAIZ/.runtime/isp"
PROJETO="$(sed -n 's/^COMPOSE_PROJECT_NAME="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' "$RAIZ/.env" | tail -1)"
export ISP_APP_CONTAINER="${PROJETO:?COMPOSE_PROJECT_NAME ausente no .env}-app-1"
MODO="${1:-}"
umask 077
mkdir -p "$ISP_DIR"
chown 10001:10001 "$ISP_DIR"

leitor() { docker compose -p "$PROJETO-isp" -f "$AQUI/docker-compose.yml" "$@"; }
valor() { sed -n "s/^$1=//p" "$ISP_DIR/leitor.env" 2>/dev/null || true; }
gravar() { printf 'IXC_HOST=%s\nIXC_READ_TOKEN=%s\nISP_BRIDGE_SECRET=%s\n' "$1" "$2" "$3" > "$ISP_DIR/leitor.env"; }

# O segredo e os dois arquivos que ligam CRM e leitor. Nada que já existe é trocado.
preparar() {
  local host="$1" segredo org
  segredo="$(valor ISP_BRIDGE_SECRET)"
  [ -n "$segredo" ] || segredo="$(openssl rand -base64 48 | tr '+/' '-_' | tr -d '=\n')"
  gravar "$host" "$(valor IXC_READ_TOKEN)" "$segredo"
  if [ ! -f "$ISP_DIR/links.json" ] || ! grep -qE '^ISP_LEITURA_JSON=.+' "$RAIZ/.env"; then
    org="${ISP_ORG_ID:-}"
    [ -n "$org" ] || read -r -p "ID da organização no CRM: " org
    [[ "$org" =~ ^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$ ]] || { echo "ID da organização inválido."; exit 1; }
    [ -f "$ISP_DIR/links.json" ] || printf '{"organization_id":"%s","host":"%s","timezone":"America/Sao_Paulo","contacts":{}}\n' \
      "$org" "$host" > "$ISP_DIR/links.json"
    if ! grep -qE '^ISP_LEITURA_JSON=.+' "$RAIZ/.env"; then
      sed -i '/^ISP_LEITURA_JSON=$/d' "$RAIZ/.env"
      printf "\nISP_LEITURA_JSON='[{\"organization_id\":\"%s\",\"port\":18240,\"secret\":\"%s\"}]'\n" "$org" "$segredo" >> "$RAIZ/.env"
      echo "O CRM foi configurado. Recrie o contêiner do app para ele ler a mudança."
    fi
  fi
  sed -i -E "s/(\"host\": *\")[^\"]*/\1$host/" "$ISP_DIR/links.json"
  chown 10001:10001 "$ISP_DIR/links.json"
}

HOST_ATUAL="$(valor IXC_HOST)"; HOST_ATUAL="${HOST_ATUAL:-ixc.pratatelecom.com.br}"
if [ "$MODO" = "--preparar" ]; then
  preparar "$HOST_ATUAL"
  echo "Pronto. Falta o token: rode este script sem opção."
  exit 0
fi
if [ -z "$MODO" ]; then
  read -r -p "Endereço do IXC [$HOST_ATUAL]: " host
  host="${host:-$HOST_ATUAL}"; host="${host#https://}"; host="${host%%/*}"
  [[ "$host" =~ ^[A-Za-z0-9.-]+$ ]] || { echo "Endereço inválido."; exit 1; }
  read -r -s -p "Token do IXC, somente listagem (não aparece na tela): " token; echo
  [ -n "$token" ] || { echo "Token vazio. Nada foi gravado."; exit 1; }
  preparar "$host"
  gravar "$host" "$token" "$(valor ISP_BRIDGE_SECRET)"
  unset token
fi
[ -n "$(valor IXC_READ_TOKEN)" ] || { echo "O IXC ainda não foi ligado: rode sem opção e informe o token."; exit 1; }

if [ "$MODO" != "--religar" ]; then
  echo "Testando a leitura no IXC (nenhum dado de assinante é mostrado)..."
  leitor run --rm --no-deps leitor python -B conexao.py || echo "Alguma tabela não respondeu. Libere a listagem dela no IXC e rode com --testar."
fi
[ "$MODO" = "--testar" ] || { leitor up -d --force-recreate leitor; echo "Leitor no ar."; }
