"""Identificação por documento ou telefone, ficha do assinante e segunda via. Dados fictícios."""
import base64
import json
import unittest
from pathlib import Path
from unittest.mock import patch

import reader

CFG = {"organization_id": "org", "timezone": "UTC", "host": "example.invalid"}
DOC = "52998224725"
CLIENTE = {"id": "7", "razao": "Maria Exemplo", "cnpj_cpf": "529.982.247-25",
           "telefone_celular": "(21) 99999-0001", "whatsapp": "", "senha": "omitido"}


def linhas_do_erp():
    return {
        "cliente": [CLIENTE],
        "cliente_contrato": [{"id": "70", "id_cliente": "7", "status": "A", "status_internet": "CA",
                              "contrato": "Fibra 500", "endereco": "Rua Teste", "numero": "10", "bairro": "Centro"}],
        "fn_areceber": [
            {"id": "2", "id_cliente": "7", "id_contrato": "70", "status": "A", "data_vencimento": "2026-02-10",
             "valor": "99.90", "valor_aberto": "99.90", "linha_digitavel": "1" * 47, "pix_txid": "abc"},
            {"id": "1", "id_cliente": "7", "id_contrato": "0", "status": "A", "data_vencimento": "2026-01-10",
             "valor": "1.099,90", "valor_aberto": ""},
            {"id": "3", "id_cliente": "7", "status": "R"}],
        "su_ticket": [{"id": "5", "id_cliente": "7", "protocolo": "P1", "titulo": "Sem sinal", "su_status": "EP",
                       "data_criacao": "2026-01-01 12:00:00", "menssagem": "omitido"}],
        "su_oss_chamado": [{"id": "6", "id_cliente": "7", "status": "AG", "mensagem": "omitido",
                            "data_abertura": "2026-01-01 12:00:00", "data_agenda": "0000-00-00 00:00:00"}]}


# Código fictício com dígito verificador válido.
PIX = "00020101021226580014br.gov.bcb.pix2536pix.example.com/v2/cobv/teste-000001520400005303986540599.905802BR5905PRATA6008LONDRINA62070503***6304"
PIX += reader.crc16(PIX)


def resposta_pix(dados=None, codigo=PIX):
    return json.dumps({"type": "success", "pix": {"dadosPix": dados or {}, "qrCode": {"qrcode": codigo}}}).encode()


class Assinante(unittest.TestCase):
    def setUp(self):
        self.rows = linhas_do_erp()
        self.buscas = []
        fuso = patch("reader.ZoneInfo", return_value=__import__("datetime").timezone.utc)
        fuso.start()
        self.addCleanup(fuso.stop)

    def ler(self, cfg, recurso, valor, **_):
        return self.rows[recurso]

    def buscar(self, cfg, campo, oper, texto):
        self.buscas.append((campo, oper, texto))
        return [CLIENTE] if texto in ("529.982.247-25", "9999-0001") else []

    def test_documento(self):
        d = reader.identificar(CFG, "org", DOC, None, self.ler, self.buscar)
        self.assertEqual(self.buscas, [("cnpj_cpf", "=", "529.982.247-25")])
        c = d["clientes"][0]
        self.assertEqual((c["id"], c["nome"], c["documento"]), ("7", "Maria Exemplo", "***.982.247-**"))
        self.assertEqual(c["contratos"][0], {"id": "70", "local": "Rua Teste, 10 - Centro", "plano": "Fibra 500",
                                             "status": "ativo", "internet": "bloqueada"})
        self.assertNotIn("omitido", str(d))
        self.assertNotIn(DOC, reader.digitos(str(d)))

    def test_documento_que_o_erp_devolve_errado_nao_passa(self):
        outro = lambda *_: [{**CLIENTE, "cnpj_cpf": "111.444.777-35"}]
        self.assertEqual(reader.identificar(CFG, "org", DOC, None, self.ler, outro)["clientes"], [])
        for doc in ("123", "../1", "1" * 12):
            with self.assertRaises(PermissionError):
                reader.identificar(CFG, "org", doc, None, self.ler, self.buscar)

    def test_telefone_com_e_sem_o_nono_digito(self):
        for numero in ("+5521999990001", "+552199990001"):
            d = reader.identificar(CFG, "org", None, numero, self.ler, self.buscar)
            self.assertEqual([c["id"] for c in d["clientes"]], ["7"], numero)
        # Mesmo final em outro DDD é outra pessoa.
        for numero in ("+5511999990001", "+351912345678"):
            self.assertEqual(reader.identificar(CFG, "org", None, numero, self.ler, self.buscar)["clientes"], [])

    def test_outra_organizacao(self):
        for chamada in (lambda: reader.identificar(CFG, "outra", DOC, None, self.ler, self.buscar),
                        lambda: reader.assinante(CFG, None, "7", self.ler),
                        lambda: reader.cobranca(CFG, "outra", "7", "2", "pix", self.ler)):
            with self.assertRaises(PermissionError):
                chamada()
        self.assertEqual(self.buscas, [])

    def test_ficha(self):
        d = reader.assinante(CFG, "org", "7", self.ler)
        self.assertEqual([f["id"] for f in d["faturas"]["itens"]], ["1", "2"])
        self.assertEqual([f["valor_cents"] for f in d["faturas"]["itens"]], [109990, 9990])
        self.assertEqual([(f["boleto"], f["pix"]) for f in d["faturas"]["itens"]], [(False, False), (True, True)])
        self.assertEqual(d["chamados"][0]["status"], "em_andamento")
        self.assertEqual((d["ordens"][0]["status"], d["ordens"][0]["agenda"]), ("agendada", None))
        self.assertNotIn("omitido", str(d))

    def test_contrato_com_o_crm(self):
        """O mesmo arquivo passa pelos schemas do CRM em lib/isp/vinculo.test.ts."""
        agora = "2026-01-01T00:00:00Z"
        ficha = {"identificar": reader.identificar(CFG, "org", DOC, None, self.ler, self.buscar),
                 "assinante": reader.assinante(CFG, "org", "7", self.ler),
                 "instalacao": reader.consultar(CFG, "org", "contato", None, self.ler, "7")}
        for parte in ficha.values():
            self.assertEqual(len(parte["consulta"]), len(agora))
            parte["consulta"] = agora
        exemplo = Path(__file__).with_name("exemplo-de-contrato.json")
        self.assertEqual(ficha, json.loads(exemplo.read_text(encoding="utf-8")))

    def test_bloco_que_falha_nao_vira_lista_vazia(self):
        def ler(cfg, recurso, valor, **_):
            if recurso == "fn_areceber":
                raise ValueError("ixc")
            return self.rows[recurso]
        d = reader.assinante(CFG, "org", "7", ler)
        self.assertIsNone(d["faturas"])
        self.assertEqual(len(d["chamados"]), 1)

    def test_segunda_via(self):
        pdf = b"%PDF-1.4 teste"
        pedidos = []

        def titulo(cfg, recurso, valor, **_):
            return [r for r in self.rows["fn_areceber"] if r["id"] == valor]

        def acionar(cfg, recurso, payload, teto=0):
            pedidos.append((recurso, payload))
            if recurso == "get_pix":
                return resposta_pix()
            return b'"' + base64.b64encode(pdf) + b'"'
        self.assertEqual(reader.cobranca(CFG, "org", "7", "2", "pix", titulo, acionar)["codigo"], PIX)
        d = reader.cobranca(CFG, "org", "7", "2", "boleto", titulo, acionar)
        self.assertEqual(base64.b64decode(d["pdf"]), pdf)
        self.assertEqual(pedidos[1][1]["atualiza_boleto"], "N")
        # Título de outro cliente, já pago, sem boleto ou sem Pix: nada é pedido ao ERP.
        for cliente, fatura, forma in (("8", "2", "pix"), ("7", "3", "boleto"), ("7", "1", "pix"),
                                       ("7", "1", "boleto"), ("7", "2", "gravar")):
            with self.assertRaises(PermissionError):
                reader.cobranca(CFG, "org", cliente, fatura, forma, titulo, acionar)
        self.assertEqual(len(pedidos), 2)

    def test_pix_sob_demanda_so_com_a_chave_ligada(self):
        ligado = dict(CFG, gerar_pix=True)
        ler = lambda cfg, recurso, valor, **_: [r for r in self.rows["fn_areceber"] if r["id"] == valor]
        pedidos = []

        def acionar(cfg, recurso, payload, teto=0):
            pedidos.append((recurso, payload))
            return resposta_pix()
        # A fatura 1 ainda não tem Pix no IXC. Sem a chave, nada é pedido e a tela não oferece.
        self.assertFalse(reader.faturas(CFG, "7", self.ler)["itens"][0]["pix"])
        with self.assertRaises(PermissionError):
            reader.cobranca(CFG, "org", "7", "1", "pix", ler, acionar)
        self.assertEqual(pedidos, [])
        self.assertTrue(reader.faturas(ligado, "7", self.ler)["itens"][0]["pix"])
        self.assertEqual(reader.cobranca(ligado, "org", "7", "1", "pix", ler, acionar), dict(forma="pix", codigo=PIX))
        self.assertEqual(pedidos, [("get_pix", {"id_areceber": "1"})])
        # Ligada, continua valendo para o título aberto do próprio cliente e já liberado.
        for cliente, fatura in (("8", "1"), ("7", "3")):
            with self.assertRaises(PermissionError):
                reader.cobranca(ligado, "org", cliente, fatura, "pix", ler, acionar)
        preso = lambda *a, **_: [dict(ler(*a)[0], liberado="N")]
        with self.assertRaises(PermissionError):
            reader.cobranca(ligado, "org", "7", "1", "pix", preso, acionar)
        self.assertEqual(len(pedidos), 1)

    def test_resposta_do_pix(self):
        agora = reader.dt.datetime(2026, 12, 29, 15, 0, tzinfo=reader.dt.timezone.utc)
        prazo = lambda criacao: {"calendario": {"criacao": criacao, "expiracao": 3600}}
        self.assertEqual(reader.codigo_pix(resposta_pix(prazo("2026-12-29T14:30:00.000Z")), agora), PIX)
        self.assertEqual(reader.codigo_pix(json.dumps({"pix": {"dadosPix": {"pixCopiaECola": PIX}}}), agora), PIX)
        self.assertEqual(reader.codigo_pix(resposta_pix({"calendario": {"dataDeVencimento": "2026-12-01"}}), agora), PIX)
        # O banco recusou ou o código já expirou: existe a outra forma.
        for corpo in (json.dumps({"type": "error", "message": "x"}), resposta_pix(prazo("2026-12-29T13:00:00Z"))):
            with self.assertRaises(PermissionError):
                reader.codigo_pix(corpo, agora)
        # Pago, retirado ou código corrompido: não se entrega e não se conclui nada.
        for corpo in (resposta_pix({"status": "CONCLUIDA"}), resposta_pix({"status": "REMOVIDA_PELO_PSP"}),
                      resposta_pix(codigo=PIX[:-1]+"0"), resposta_pix(codigo="0"*40), resposta_pix(codigo=None)):
            with self.assertRaises(ValueError):
                reader.codigo_pix(corpo, agora)

    def test_vinculo_do_crm_dispensa_o_arquivo(self):
        d = reader.consultar(CFG, "org", "c", None, self.ler, cliente="7")
        self.assertEqual([c["id"] for c in d["contratos"]], ["70"])
        with self.assertRaises(PermissionError):
            reader.consultar(CFG, "org", "c", None, self.ler)

    @patch.dict("os.environ", {"IXC_READ_TOKEN": "fake"})
    def test_so_os_recursos_listados(self):
        with self.assertRaises(KeyError):
            reader.pedir(CFG, "cliente_contrato_ativar_cliente", {})

    @patch("reader.sys.argv", ["reader.py", "config.json"])
    @patch("reader.Path.read_text", return_value=json.dumps(CFG))
    def test_rotas(self, _):
        cab = {"X-Organization": "org", "X-Customer": "7", "X-Invoice": "2", "X-Kind": "pix", "X-Document": DOC}
        for caminho, funcao in (("/v1/identificar", "identificar"), ("/v1/assinante", "assinante"),
                                ("/v1/cobranca", "cobranca")):
            with patch("reader."+funcao, return_value={}) as f:
                reader.responder(caminho, cab)
                f.assert_called_once()
        for caminho, cabecalho in (("/v1/assinante", {"X-Organization": "org"}), ("/v1/identificar", {"X-Organization": "org"}),
                                   ("/v1/outra", cab)):
            with self.assertRaises(PermissionError):
                reader.responder(caminho, cabecalho)


if __name__ == "__main__":
    unittest.main()
