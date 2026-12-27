import json
import unittest

from conexao import sondar


class Resposta:
    def __init__(self, status, corpo):
        self.status, self.corpo = status, corpo

    def read(self, limite):
        return self.corpo


class Conexao:
    def __init__(self, status=200, corpo=b"{}", erro=None):
        self.resposta, self.erro, self.pedidos = Resposta(status, corpo), erro, []

    def __call__(self, host, **opcoes):
        return self

    def request(self, metodo, rota, body, headers):
        self.pedidos.append((metodo, rota, headers["ixcsoft"]))
        if self.erro:
            raise self.erro

    def getresponse(self):
        return self.resposta

    def close(self):
        pass


class TesteConexao(unittest.TestCase):
    def test_somente_listagem_e_sem_dados_na_mensagem(self):
        corpo = json.dumps({"total": "12", "registros": [{"razao": "Fulano Secreto"}]}).encode()
        conexao = Conexao(corpo=corpo)
        passou, mensagem = sondar("erp.example.invalid", "radusuarios", "segredo", conexao)
        self.assertTrue(passou)
        self.assertEqual(mensagem, "leitura liberada, 12 registros")
        self.assertEqual(conexao.pedidos, [("GET", "/webservice/v1/radusuarios", "listar")])

    def test_falhas_nao_expoem_o_token(self):
        casos = [Conexao(status=401), Conexao(status=500), Conexao(corpo=b"<html>"),
                 Conexao(corpo=b'{"type":"error"}'), Conexao(erro=TimeoutError("segredo"))]
        for conexao in casos:
            passou, mensagem = sondar("erp.example.invalid", "radusuarios", "segredo", conexao)
            self.assertFalse(passou)
            self.assertNotIn("segredo", mensagem)


if __name__ == "__main__":
    unittest.main()
