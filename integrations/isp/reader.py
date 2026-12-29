"""Leitor IXC para uso local. Somente biblioteca padrão do Python 3.11+."""
import base64
import binascii
import datetime as dt
import hmac
import http.client
import json
import os
import re
import ssl
import sys
import threading
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

ROTAS = {
    "cliente_contrato": "id_cliente",
    "radusuarios": "id_contrato",
    "radpop_radio_cliente_fibra": "id_login",
    "cliente": "id",
    "fn_areceber": "id_cliente",
    "su_ticket": "id_cliente",
    "su_oss_chamado": "id_cliente",
}
# Recursos que devolvem um documento em vez de linhas. `get_pix` registra a cobrança no banco quando a
# fatura ainda não tem Pix: por isso só é chamado sem `pix_txid` se a configuração trouxer `gerar_pix`.
ACOES = ("get_boleto", "get_pix")
FALHAS = (ValueError, KeyError, TypeError, OSError, http.client.HTTPException)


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


def pedir(cfg, recurso, payload, teto=2_000_000):
    """GET com corpo e cabeçalho de listagem. O leitor não tem outro verbo."""
    if recurso not in ROTAS and recurso not in ACOES:
        raise KeyError(recurso)
    if not re.fullmatch(r"[a-zA-Z0-9.-]+", cfg["host"]):
        raise ValueError("host")
    token = base64.b64encode(os.environ["IXC_READ_TOKEN"].encode()).decode()
    conn = http.client.HTTPSConnection(cfg["host"], timeout=3 if recurso in ROTAS else 8,
                                       context=ssl.create_default_context())
    try:
        conn.request("GET", "/webservice/v1/"+recurso, body=json.dumps(payload).encode(), headers={
            "Authorization": "Basic "+token, "ixcsoft": "listar",
            "Content-Type": "application/json", "Cache-Control": "no-store"})
        res = conn.getresponse()
        if res.status != 200:
            raise ValueError("ixc")
        bruto = res.read(teto+1)
        if len(bruto) > teto:
            raise ValueError("tamanho")
        return bruto
    finally:
        conn.close()


def linhas(bruto, teto, parcial=False):
    data = json.loads(bruto)
    rows = data.get("registros", [])
    if not isinstance(rows, list) or len(rows) > teto:
        raise ValueError("parcial")
    if not parcial and int(data["total"]) != len(rows):
        raise ValueError("parcial")
    return rows


def listar(cfg, recurso, valor, **opcoes):
    """Linhas de um vínculo por id. `recentes=n` pede só as n últimas; `filtro` soma igualdades."""
    campo = opcoes.get("campo", ROTAS[recurso])
    recentes = opcoes.get("recentes")
    payload = dict(qtype=recurso+"."+campo, query=numero(valor), oper="=", page="1", rp=str(recentes or 100))
    if recentes:
        payload.update(sortname=recurso+".id", sortorder="desc")
    if opcoes.get("filtro"):
        payload["grid_param"] = json.dumps([dict(TB=recurso+"."+c, OP="=", P=v)
                                            for c, v in opcoes["filtro"].items()])
    rows = linhas(pedir(cfg, recurso, payload), recentes or 100, bool(recentes))
    if any(numero(r[campo]) != numero(valor) for r in rows):
        raise ValueError("vinculo")
    return rows


def procurar(cfg, campo, oper, texto):
    """Clientes por documento ou telefone. Quem chama confere o valor de cada linha."""
    return linhas(pedir(cfg, "cliente", dict(qtype="cliente."+campo, query=texto, oper=oper,
                                             page="1", rp="20")), 20, True)


def digitos(valor):
    return re.sub(r"\D", "", str(valor or ""))


def limpo(documento):
    """CPF ou CNPJ sem pontuação. O CNPJ novo tem letras."""
    return re.sub(r"[^0-9A-Z]", "", str(documento or "").upper())


def mascarar(documento):
    d = limpo(documento)
    if len(d) == 11:
        return "***."+d[3:6]+"."+d[6:9]+"-**"
    if len(d) == 14:
        return "**."+d[2:5]+"."+d[5:8]+"/"+d[8:12]+"-**"
    return ""


def por_documento(cfg, documento, buscar):
    d = limpo(documento)
    if len(d) == 11:
        formatado = d[:3]+"."+d[3:6]+"."+d[6:9]+"-"+d[9:]
    elif len(d) == 14:
        formatado = d[:2]+"."+d[2:5]+"."+d[5:8]+"/"+d[8:12]+"-"+d[12:]
    else:
        raise PermissionError()
    # O IXC guarda formatado; cadastro importado às vezes só tem os números.
    for texto in (formatado, d):
        achados = [c for c in buscar(cfg, "cnpj_cpf", "=", texto) if limpo(c.get("cnpj_cpf")) == d]
        if achados:
            return achados
    return []


def telefone_br(valor):
    """DDD e os oito últimos dígitos: o mesmo número com ou sem o nono dígito."""
    d = digitos(valor)
    if len(d) in (12, 13) and d.startswith("55"):
        d = d[2:]
    return (d[:2], d[-8:]) if len(d) in (10, 11) else None


def por_telefone(cfg, telefone, buscar):
    alvo = telefone_br(telefone)
    if not alvo:
        return []
    final = alvo[1]
    pedidos = [(campo, texto) for campo in ("telefone_celular", "whatsapp")
               for texto in (final[:4]+"-"+final[4:], final)]
    with ThreadPoolExecutor(4) as grupo:
        lotes = list(grupo.map(lambda p: buscar(cfg, p[0], "L", p[1]), pedidos))
    achados = {}
    for lote in lotes:
        for c in lote:
            if alvo in (telefone_br(c.get("telefone_celular")), telefone_br(c.get("whatsapp"))):
                achados[numero(c["id"])] = c
    return list(achados.values())


def instante():
    return dt.datetime.now(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def pessoa(cliente):
    return dict(nome=str(cliente.get("razao") or cliente.get("fantasia") or "").strip()[:120],
                documento=mascarar(cliente.get("cnpj_cpf")))


def contrato_publico(c, alias=None):
    if alias:
        local, plano = alias["label"], alias.get("plan", "")
    else:
        rua = ", ".join(x for x in (str(c.get("endereco") or "").strip(), str(c.get("numero") or "").strip()) if x)
        local = " - ".join(x for x in (rua, str(c.get("bairro") or "").strip()) if x)
        plano = str(c.get("contrato") or "").strip()
    return dict(id=numero(c["id"]), local=local[:60], plano=plano[:80],
                status={"A": "ativo", "I": "inativo"}.get(c.get("status"), "outro"),
                internet={"A": "ativa", "CA": "bloqueada", "CM": "bloqueada"}.get(c.get("status_internet"), "indefinida"))


def contratos_do(cfg, cliente, ler):
    linhas_ = ler(cfg, "cliente_contrato", cliente)
    if any(numero(c["id_cliente"]) != cliente for c in linhas_):
        raise PermissionError()
    return [contrato_publico(c) for c in linhas_]


def conferir_org(cfg, org):
    if not org or org != cfg["organization_id"]:
        raise PermissionError()


def identificar(cfg, org, documento, telefone, ler=listar, buscar=procurar):
    conferir_org(cfg, org)
    achados = por_documento(cfg, documento, buscar) if documento else por_telefone(cfg, telefone, buscar)
    clientes = []
    for c in achados[:5]:
        cliente = numero(c["id"])
        clientes.append(dict(id=cliente, **pessoa(c), contratos=contratos_do(cfg, cliente, ler)))
    return dict(clientes=clientes, consulta=instante())


def centavos(valor):
    texto = str(valor or "0").strip()
    if "," in texto:
        texto = texto.replace(".", "").replace(",", ".")
    return round(float(texto)*100)


def data_ou_nada(valor):
    try:
        return dt.date.fromisoformat(str(valor)[:10]).isoformat()
    except ValueError:
        return None


def faturas(cfg, cliente, ler):
    abertas = []
    for f in ler(cfg, "fn_areceber", cliente, filtro={"status": "A"}):
        if f.get("status") != "A" or f.get("liberado") == "N":
            continue
        contrato = str(f.get("id_contrato") or "0")
        linha = digitos(f.get("linha_digitavel"))
        abertas.append(dict(
            id=numero(f["id"]), contrato=contrato if re.fullmatch(r"[1-9]\d{0,14}", contrato) else None,
            vencimento=data_ou_nada(f.get("data_vencimento")),
            valor_cents=centavos(f.get("valor_aberto") or f.get("valor")),
            linha_digitavel=linha if len(linha) in (47, 48) else None,
            boleto=bool(linha or f.get("nn_boleto")), pix=bool(f.get("pix_txid") or cfg.get("gerar_pix"))))
    abertas.sort(key=lambda f: f["vencimento"] or "9999")
    return dict(total=len(abertas), itens=abertas[:12])


CHAMADO = {"N": "novo", "P": "pendente", "EP": "em_andamento", "S": "solucionado", "C": "cancelado"}
ORDEM = {"A": "aberta", "AN": "em_analise", "EN": "encaminhada", "AS": "assumida", "AG": "agendada",
         "RAG": "reagendar", "DS": "deslocamento", "EX": "execucao", "F": "finalizada"}


def chamados(cfg, cliente, ler):
    zona = ZoneInfo(cfg["timezone"])
    return [dict(id=numero(c["id"]), protocolo=str(c.get("protocolo") or "")[:40],
                 titulo=str(c.get("titulo") or "").strip()[:120],
                 status=CHAMADO.get(c.get("su_status"), "outro"), aberto_em=horario(c.get("data_criacao"), zona))
            for c in ler(cfg, "su_ticket", cliente, recentes=10)]


def ordens(cfg, cliente, ler):
    zona = ZoneInfo(cfg["timezone"])
    # O texto livre da OS fica fora: costuma trazer senha, telefone e endereço.
    return [dict(id=numero(o["id"]), status=ORDEM.get(o.get("status"), "outro"),
                 aberta_em=horario(o.get("data_abertura"), zona), agenda=horario(o.get("data_agenda"), zona))
            for o in ler(cfg, "su_oss_chamado", cliente, recentes=10)]


def assinante(cfg, org, cliente, ler=listar):
    """Cadastro, contratos, faturas em aberto, chamados e ordens. Bloco que falhou volta None."""
    conferir_org(cfg, org)
    cliente = numero(cliente)

    def bloco(funcao):
        try:
            return funcao(cfg, cliente, ler)
        except FALHAS:
            return None
    with ThreadPoolExecutor(4) as grupo:
        partes = [grupo.submit(bloco, f) for f in (contratos_do, faturas, chamados, ordens)]
        cadastro = ler(cfg, "cliente", cliente)
        contratos, abertas, tickets, visitas = (p.result() for p in partes)
    if len(cadastro) != 1:
        raise PermissionError()
    return dict(cliente=pessoa(cadastro[0]), contratos=contratos, faturas=abertas,
                chamados=tickets, ordens=visitas, consulta=instante())


def crc16(texto):
    crc = 0xFFFF
    for byte in texto.encode():
        crc ^= byte << 8
        for _ in range(8):
            crc = ((crc << 1) ^ 0x1021 if crc & 0x8000 else crc << 1) & 0xFFFF
    return f"{crc:04X}"


def codigo_pix(bruto, agora=None):
    """Copia e cola da resposta do get_pix. PermissionError = o banco não oferece Pix para esta fatura."""
    resposta = json.loads(bruto)
    if resposta.get("type") == "error":
        raise PermissionError()
    pix = resposta["pix"]
    dados = pix.get("dadosPix") or {}
    # Cobrança já paga ou retirada no banco: não é caso de oferecer outra forma, e sim de conferir.
    if str(dados.get("status") or "").upper().startswith(("CONCLU", "REMOVID")):
        raise ValueError("pix")
    calendario = dados.get("calendario") or {}
    try:
        criacao = dt.datetime.fromisoformat(str(calendario["criacao"]).replace("Z", "+00:00"))
        fim = criacao + dt.timedelta(seconds=int(calendario["expiracao"]))
        vencido = fim <= (agora or dt.datetime.now(dt.timezone.utc))
    except (KeyError, TypeError, ValueError, OverflowError):
        vencido = False  # sem prazo legível: cobrança com vencimento ou gateway com outro formato
    if vencido:
        raise PermissionError()
    codigo = (pix.get("qrCode") or {}).get("qrcode") or dados.get("pixCopiaECola")
    codigo = codigo.strip() if isinstance(codigo, str) else ""
    if not re.fullmatch(r"000201[^\r\n]{10,990}6304[0-9A-Fa-f]{4}", codigo) or crc16(codigo[:-4]) != codigo[-4:].upper():
        raise ValueError("pix")
    return codigo


def cobranca(cfg, org, cliente, fatura, forma, ler=listar, acionar=pedir):
    """Segunda via de um título em aberto. Só gera cobrança nova no Pix, e só com `gerar_pix` ligado."""
    conferir_org(cfg, org)
    fatura = numero(fatura)
    titulos = ler(cfg, "fn_areceber", fatura, campo="id")
    if len(titulos) != 1 or numero(titulos[0]["id_cliente"]) != numero(cliente) or titulos[0].get("status") != "A":
        raise PermissionError()
    titulo = titulos[0]
    if forma == "pix" and (titulo.get("pix_txid") or (cfg.get("gerar_pix") and titulo.get("liberado") != "N")):
        return dict(forma="pix", codigo=codigo_pix(acionar(cfg, "get_pix", dict(id_areceber=fatura))))
    if forma == "boleto" and (titulo.get("linha_digitavel") or titulo.get("nn_boleto")):
        bruto = acionar(cfg, "get_boleto", dict(boletos=fatura, juro="N", multa="N", atualiza_boleto="N",
                                                tipo_boleto="arquivo", base64="S"), 7_000_000)
        try:
            pdf = base64.b64decode(bruto.strip().strip(b'"').replace(b"\\/", b"/"), validate=True)
        except binascii.Error:
            raise ValueError("boleto") from None
        if not pdf.startswith(b"%PDF"):
            raise ValueError("boleto")
        return dict(forma="boleto", nome="fatura-"+fatura+".pdf", pdf=base64.b64encode(pdf).decode())
    raise PermissionError()


def consultar(cfg, org, contato, escolha, ler=listar, cliente=None):
    """Contratos e rede. `cliente` vem do vínculo confirmado no CRM; sem ele vale o arquivo local."""
    conferir_org(cfg, org)
    vinculo = cfg.get("contacts", {}).get(contato)
    if cliente is None:
        if not vinculo:
            raise PermissionError()
        cliente = vinculo["customer_id"]
    elif not vinculo or str(vinculo["customer_id"]) != str(cliente):
        vinculo = None
    cliente = numero(cliente)
    apelidos = vinculo["contracts"] if vinculo else None
    contratos = []
    for c in ler(cfg, "cliente_contrato", cliente):
        contrato = numero(c["id"])
        if numero(c["id_cliente"]) != cliente:
            raise PermissionError()
        if apelidos is not None and contrato not in apelidos:
            continue
        contratos.append(contrato_publico(c, apelidos[contrato] if apelidos else None))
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
                coletivo=coletivo(cfg, apelidos[escolha]) if escolha and apelidos else None,
                consulta=instante())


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


# Cada consulta abre até cinco conexões com o ERP. Oito ao mesmo tempo bastam para uma central.
VAGAS = threading.BoundedSemaphore(8)


def responder(caminho, cabecalho):
    cfg = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    org = cabecalho["X-Organization"]
    cliente = cabecalho.get("X-Customer") or None
    if caminho == "/v1/instalacao":
        extra = dict(cliente=cliente) if cliente else {}
        return consultar(cfg, org, cabecalho["X-Contact"], cabecalho.get("X-Contract") or None, **extra)
    if caminho == "/v1/identificar":
        documento, telefone = cabecalho.get("X-Document"), cabecalho.get("X-Phone")
        if not documento and not telefone:
            raise PermissionError()
        return identificar(cfg, org, documento, telefone)
    if caminho == "/v1/assinante" and cliente:
        return assinante(cfg, org, cliente)
    if caminho == "/v1/cobranca" and cliente:
        return cobranca(cfg, org, cliente, cabecalho["X-Invoice"], cabecalho["X-Kind"])
    raise PermissionError()


class Leitor(BaseHTTPRequestHandler):
    timeout = 10

    def log_message(self, *args):
        pass

    def do_GET(self):
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(),
                                   ("Bearer "+os.environ["ISP_BRIDGE_SECRET"]).encode()):
            self.send_error(404)
            return
        if not VAGAS.acquire(timeout=4):
            self.send_error(503)
            return
        try:
            body = json.dumps(responder(self.path, self.headers), allow_nan=False).encode()
        except PermissionError:
            self.send_error(404)
            return
        except Exception:
            self.send_error(503)
            return
        finally:
            VAGAS.release()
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
    with ThreadingHTTPServer(("127.0.0.1", int(sys.argv[2])), Leitor) as server:
        server.serve_forever()
