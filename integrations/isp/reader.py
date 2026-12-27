"""Leitor IXC para uso local. Somente biblioteca padrão do Python 3.11+."""
import base64
import datetime as dt
import hmac
import http.client
import json
import os
import re
import ssl
import sys
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

ROTAS = {
    "cliente_contrato": "id_cliente",
    "radusuarios": "id_contrato",
    "radpop_radio_cliente_fibra": "id_login",
}


def numero(valor):
    if not re.fullmatch(r"[1-9]\d{0,14}", str(valor), re.ASCII):
        raise ValueError("id")
    return str(valor)


def horario(valor, zona):
    try:
        data = dt.datetime.strptime(str(valor), "%Y-%m-%d %H:%M:%S")
        return data.replace(tzinfo=zona).astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    except (TypeError, ValueError, OverflowError):
        return None


def listar(cfg, recurso, valor):
    campo = ROTAS[recurso]
    if not re.fullmatch(r"[a-zA-Z0-9.-]+", cfg["host"]):
        raise ValueError("host")
    payload = json.dumps(dict(qtype=recurso+"."+campo, query=numero(valor),
                              oper="=", page="1", rp="100")).encode()
    token = base64.b64encode(os.environ["IXC_READ_TOKEN"].encode()).decode()
    conn = http.client.HTTPSConnection(cfg["host"], timeout=3, context=ssl.create_default_context())
    try:
        conn.request("GET", "/webservice/v1/"+recurso, body=payload, headers={
            "Authorization": "Basic "+token, "ixcsoft": "listar",
            "Content-Type": "application/json", "Cache-Control": "no-store"})
        res = conn.getresponse()
        if res.status != 200:
            raise ValueError("ixc")
        data = json.loads(res.read(2_000_001))
        rows = data.get("registros", [])
        if not isinstance(rows, list) or int(data["total"]) != len(rows) or len(rows) > 100:
            raise ValueError("parcial")
        if any(numero(r[campo]) != numero(valor) for r in rows):
            raise ValueError("vinculo")
        return rows
    finally:
        conn.close()


def consultar(cfg, org, contato, escolha, ler=listar):
    if org != cfg["organization_id"]:
        raise PermissionError()
    vinculo = cfg["contacts"].get(contato)
    if not vinculo:
        raise PermissionError()
    cliente = numero(vinculo["customer_id"])
    contratos = []
    for c in ler(cfg, "cliente_contrato", cliente):
        contrato = numero(c["id"])
        if numero(c["id_cliente"]) != cliente:
            raise PermissionError()
        if contrato not in vinculo["contracts"]:
            continue
        # Rótulos aprovados localmente. Não repassar endereço, dados livres ou credenciais do ERP.
        alias = vinculo["contracts"][contrato]
        contratos.append(dict(id=contrato, local=alias["label"], plano=alias.get("plan", ""),
            status={"A": "ativo", "I": "inativo"}.get(c.get("status"), "outro"),
            internet={"A": "ativa", "CA": "bloqueada", "CM": "bloqueada"}.get(c.get("status_internet"), "indefinida")))
    ids = {c["id"] for c in contratos}
    if len(ids) != len(contratos) or (escolha and escolha not in ids):
        raise PermissionError()
    leitura = None
    if escolha:
        leitura = dict(contrato=escolha, sessao="indefinida", atualizacao=None,
                       rx=None, sinal_em=None, vinculo="indisponivel")
        try:
            rede(cfg, cliente, escolha, leitura, ler)
        except (ValueError, KeyError, OSError, http.client.HTTPException):
            # Falha parcial nunca vira uma sessão offline.
            pass
    return dict(contratos=contratos, leitura=leitura,
                coletivo=coletivo(cfg, vinculo["contracts"][escolha]) if escolha else None,
                consulta=dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))


def coletivo(cfg, alias):
    """Situação da porta óptica cadastrada no vínculo. Sem fonte confiável, None."""
    if not cfg.get("collective") or not alias.get("port"):
        return None
    try:
        dados = json.loads(Path(cfg["collective"]).read_text(encoding="utf-8"))
        porta = dados["portas"][alias["port"]]
        return dict(estado=porta["estado"], inicio=porta["inicio"], afetados=porta["afetados"],
                    portas=porta["portas"], consulta=dados["consulta"])
    except (OSError, ValueError, KeyError, TypeError):
        return None


def rede(cfg, cliente, escolha, leitura, ler):
    zona = ZoneInfo(cfg["timezone"])
    logins = ler(cfg, "radusuarios", escolha)
    if len(logins) != 1:
        if logins:
            leitura["vinculo"] = "ambiguo"
        return
    login = logins[0]
    if (numero(login["id_cliente"]) != cliente or numero(login["id_contrato"]) != escolha
            or login.get("ativo") != "S"):
        return
    leitura.update(sessao={"S": "online", "N": "offline"}.get(login.get("online"), "indefinida"),
                   atualizacao=horario(login.get("ultima_atualizacao"), zona))
    onus = ler(cfg, "radpop_radio_cliente_fibra", numero(login["id"]))
    if len(onus) != 1:
        if onus:
            leitura["vinculo"] = "ambiguo"
        return
    onu = onus[0]
    if (numero(onu["id_contrato"]) != escolha or numero(onu["id_login"]) != numero(login["id"])
            or not (onu.get("serial") or onu.get("mac"))):
        return
    leitura["vinculo"] = "unico"
    rx = float(str(onu.get("sinal_rx")).replace(",", "."))
    if -60 <= rx < 0:
        leitura.update(rx=rx, sinal_em=horario(onu.get("data_sinal"), zona))


class Leitor(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass

    def do_GET(self):
        try:
            if self.path != "/v1/instalacao" or not hmac.compare_digest(
                    self.headers.get("Authorization", ""), "Bearer "+os.environ["ISP_BRIDGE_SECRET"]):
                raise PermissionError()
            cfg = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
            result = consultar(cfg, self.headers["X-Organization"], self.headers["X-Contact"],
                               self.headers.get("X-Contract") or None)
            body = json.dumps(result, allow_nan=False).encode()
        except PermissionError:
            self.send_error(404)
            return
        except Exception:
            self.send_error(503)
            return
        self.send_response(200)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    if not re.fullmatch(r"[A-Za-z0-9_-]{43,128}", os.environ["ISP_BRIDGE_SECRET"]):
        sys.exit("Segredo inválido")
    if not os.environ.get("IXC_READ_TOKEN"):
        sys.exit("Token ausente")
    with HTTPServer(("127.0.0.1", int(sys.argv[2])), Leitor) as server:
        server.serve_forever()
