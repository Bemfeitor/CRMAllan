"""Testa a conexão com o IXC, somente listagem. Mostra contagens, nunca dados de assinantes."""
import base64
import http.client
import json
import os
import re
import socket
import ssl
import sys

from reader import ROTAS


def sondar(host, recurso, token, abrir=http.client.HTTPSConnection):
    """Pede um registro da tabela e devolve (passou, mensagem sem dados)."""
    corpo = json.dumps(dict(qtype=recurso + ".id", query="0", oper=">", page="1", rp="1")).encode()
    conn = abrir(host, timeout=8, context=ssl.create_default_context())
    try:
        conn.request("GET", "/webservice/v1/" + recurso, body=corpo, headers={
            "Authorization": "Basic " + base64.b64encode(token.encode()).decode(),
            "ixcsoft": "listar", "Content-Type": "application/json", "Cache-Control": "no-store"})
        res = conn.getresponse()
        bruto = res.read(2_000_001)
        if res.status in (401, 403):
            return False, "acesso negado: confira o token e a permissão de listagem"
        if res.status != 200:
            return False, "resposta HTTP %d" % res.status
        total = int(json.loads(bruto)["total"])
        return True, "leitura liberada, %d registros" % total
    except ssl.SSLError:
        return False, "certificado HTTPS recusado"
    except socket.gaierror:
        return False, "endereço não encontrado"
    except (TimeoutError, OSError):
        return False, "sem resposta: confira se o IXC libera o IP deste servidor"
    except (ValueError, KeyError, TypeError, http.client.HTTPException):
        return False, "resposta fora do formato: confira o token e a permissão de listagem"
    finally:
        conn.close()


def main():
    host = os.environ.get("IXC_HOST", "")
    token = os.environ.get("IXC_READ_TOKEN", "")
    if not re.fullmatch(r"[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+", host) or not token:
        print("Preencha IXC_HOST (sem https://) e IXC_READ_TOKEN.")
        return 1
    falhas = 0
    for recurso in ROTAS:
        passou, mensagem = sondar(host, recurso, token)
        falhas += not passou
        print("%s %s: %s" % ("OK   " if passou else "FALHA", recurso, mensagem))
    return 1 if falhas else 0


if __name__ == "__main__":
    sys.exit(main())
