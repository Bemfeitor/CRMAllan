import http.client
import json
import threading
import unittest
from http.server import HTTPServer
from reader import Leitor
from unittest.mock import patch, MagicMock
from reader import consultar, listar

CFG = {"organization_id": "org", "timezone": "UTC", "host": "example.invalid",
       "contacts": {"c": {"customer_id": "1", "contracts": {"2": {"label": "Centro"}}}}}


class Leitura(unittest.TestCase):
    def setUp(self):
        self.rows = {
            "cliente_contrato": [{"id": "2", "id_cliente": "1", "status": "A", "senha": "omitido"},
                                 {"id": "5", "id_cliente": "1"}],
            "radusuarios": [{"id": "3", "id_cliente": "1", "id_contrato": "2", "ativo": "S", "online": "S"}],
            "radpop_radio_cliente_fibra": [{"id_login": "3", "id_contrato": "2", "serial": "omitido",
                                           "sinal_rx": "-21,4", "data_sinal": "2026-01-01 12:00:00"}]}
        self.calls = []

    def ler(self, cfg, recurso, valor):
        self.calls.append(recurso)
        return self.rows[recurso]

    @patch.dict("os.environ", {"ISP_BRIDGE_SECRET":"x"*48})
    @patch("reader.sys.argv", ["reader.py", "config.json"])
    @patch("reader.Path.read_text", return_value=json.dumps(CFG))
    def test_loopback(self, _):
        with HTTPServer(("127.0.0.1", 0), Leitor) as server:
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                for method, segredo, status in [("POST", "x"*48, 501), ("GET", "invalido", 404),
                                               ("GET", "x"*48, 200)]:
                    conn = http.client.HTTPConnection(*server.server_address, timeout=4)
                    with patch("reader.consultar", return_value={"contratos":[]}) as consulta:
                        conn.request(method, "/v1/instalacao", headers={
                            "Authorization":"Bearer "+segredo, "X-Organization":"org", "X-Contact":"c"})
                        res = conn.getresponse()
                        self.assertEqual(res.status, status)
                        if status == 200:
                            self.assertEqual(json.loads(res.read()), {"contratos":[]})
                            consulta.assert_called_once_with(CFG, "org", "c", None)
                        else:
                            consulta.assert_not_called()
                    conn.close()
            finally:
                server.shutdown()
                worker.join(2)

    def test_lista(self):
        d = consultar(CFG, "org", "c", None, self.ler)
        self.assertEqual(self.calls, ["cliente_contrato"])
        self.assertEqual([x["id"] for x in d["contratos"]], ["2"])
        self.assertIsNone(d["leitura"])
        self.assertNotIn("omitido", str(d))

    def test_tenant(self):
        for org, contato in [("outra","c"), ("org","outro")]:
            with self.assertRaises(PermissionError):
                consultar(CFG, org, contato, "2", self.ler)
        self.assertFalse(self.calls)
        with self.assertRaises(PermissionError):
            consultar(CFG, "org", "c", "5", self.ler)
        self.assertEqual(self.calls, ["cliente_contrato"])

    @patch("reader.ZoneInfo", return_value=__import__("datetime").timezone.utc)
    def test_vinculo(self, _):
        d = consultar(CFG, "org", "c", "2", self.ler)
        self.assertEqual(d["leitura"]["rx"], -21.4)
        self.assertNotIn("omitido", str(d))
        self.rows["radpop_radio_cliente_fibra"][0]["id_contrato"] = "7"
        self.assertIsNone(consultar(CFG, "org", "c", "2", self.ler)["leitura"]["rx"])
        self.rows["radusuarios"] *= 2
        r = consultar(CFG, "org", "c", "2", self.ler)["leitura"]
        self.assertEqual(r["vinculo"], "ambiguo")
        self.assertEqual(r["sessao"], "indefinida")

    @patch("reader.ssl.create_default_context")
    @patch("reader.http.client.HTTPSConnection")
    @patch.dict("os.environ", {"IXC_READ_TOKEN":"fake"})
    def test_http(self, conn, _):
        res = MagicMock(status=200)
        res.read.return_value = b'{"total":0}'
        conn.return_value.getresponse.return_value = res
        self.assertEqual(listar(CFG, "cliente_contrato", "1"), [])
        req = conn.return_value.request.call_args
        self.assertEqual(req.args, ("GET", "/webservice/v1/cliente_contrato"))
        self.assertEqual(req.kwargs["headers"]["ixcsoft"], "listar")
        with self.assertRaises(KeyError):
            listar(CFG, "escrita", "1")
        res.read.return_value = b'{"total":"2","registros":[]}'
        with self.assertRaises(ValueError):
            listar(CFG, "cliente_contrato", "1")

    @patch("reader.ZoneInfo", return_value=__import__("datetime").timezone.utc)
    def test_coletivo(self, _):
        contrato = {"label": "Centro", "port": "1:10"}
        cfg = {**CFG, "collective": "coletivo.json",
               "contacts": {"c": {"customer_id": "1", "contracts": {"2": contrato}}}}
        porta = {"estado": "suspeita", "inicio": "2026-01-01T00:00:00Z", "afetados": 3, "portas": 1}
        arquivo = json.dumps({"consulta": "2026-01-01T00:05:00Z", "portas": {"1:10": porta}, "eventos": []})
        with patch("reader.Path.read_text", return_value=arquivo):
            self.assertEqual(consultar(cfg, "org", "c", "2", self.ler)["coletivo"],
                             {**porta, "consulta": "2026-01-01T00:05:00Z"})
            self.assertIsNone(consultar(cfg, "org", "c", None, self.ler)["coletivo"])
            contrato["port"] = "1:99"
            self.assertIsNone(consultar(cfg, "org", "c", "2", self.ler)["coletivo"])
        contrato["port"] = "1:10"
        for falha in [{"side_effect": OSError}, {"return_value": "{"}, {"return_value": "[]"}]:
            with patch("reader.Path.read_text", **falha):
                d = consultar(cfg, "org", "c", "2", self.ler)
                self.assertIsNone(d["coletivo"])
                self.assertEqual(d["leitura"]["sessao"], "online")
