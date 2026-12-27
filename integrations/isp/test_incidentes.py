import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

from incidentes import analisar


def lote(hora, fora=(), sem_leitura=(), dia="26", portas=("1:10", "2:20"), por_porta=4):
    rows = []
    for porta in portas:
        olt, pon = porta.split(":")
        for n in range(por_porta):
            code = f"{porta}-{n}"
            estado = "desconhecido" if code in sem_leitura else "Sem Energia" if code in fora else "Online"
            rows.append(dict(code=code, olt_id=int(olt), pon_id=int(pon), estado=estado,
                             online=estado == "Online"))
    return dict(consulta=f"2026-12-{dia}T{hora}:00-03:00", rows=rows)


A = [f"1:10-{n}" for n in range(4)]
B = [f"2:20-{n}" for n in range(4)]


class Incidentes(unittest.TestCase):
    def test_reproduz_26_12_com_um_evento_principal_e_a_oscilacao_separada(self):
        # Mesma sequência de horários do relatório do piloto, com acessos fictícios.
        d = analisar([lote("19:13"), lote("19:18", A + B), lote("19:23", A + B), lote("19:28", A),
                      lote("19:33"), lote("19:38"),
                      lote("22:03"), lote("22:08", A[:2]), lote("22:13"), lote("22:18")])
        self.assertEqual([(e["inicio"], e["fim"], e["portas"], e["afetados"]) for e in d["eventos"]], [
            ("2026-12-26T22:18:00Z", "2026-12-26T22:38:00Z", 2, 8),
            ("2026-12-27T01:08:00Z", "2026-12-27T01:18:00Z", 1, 2)])
        self.assertEqual({p["estado"] for p in d["portas"].values()}, {"normal"})
        self.assertEqual(d["eventos"][0]["causa"], "indeterminada")

    def test_queda_isolada_nao_e_coletiva(self):
        d = analisar([lote("10:00"), lote("10:05", [A[0], B[0]])])
        self.assertEqual(d["eventos"], [])
        self.assertEqual(d["portas"]["1:10"]["estado"], "normal")

    def test_falta_de_leitura_nao_e_queda_nem_retorno(self):
        self.assertEqual(analisar([lote("10:00"), lote("10:05", sem_leitura=A)])["eventos"], [])
        d = analisar([lote("10:00"), lote("10:05", A), lote("10:10", sem_leitura=A), lote("10:15", sem_leitura=A)])
        self.assertIsNone(d["eventos"][0]["fim"])
        self.assertEqual(d["eventos"][0]["pendentes"], 4)

    def test_porta_sem_leitura_nao_aparece_como_normal(self):
        d = analisar([lote("10:00"), lote("10:05", portas=("1:10",))])
        self.assertNotIn("2:20", d["portas"])

    def test_retorno_exige_duas_leituras_seguidas(self):
        inicio = [lote("10:00"), lote("10:05", A), lote("10:10")]
        self.assertEqual(analisar(inicio)["portas"]["1:10"]["estado"], "recuperacao")
        recaida = analisar(inicio + [lote("10:15", A), lote("10:20")])
        self.assertEqual(len(recaida["eventos"]), 1)
        self.assertIsNone(recaida["eventos"][0]["fim"])
        self.assertIsNotNone(analisar(inicio + [lote("10:15")])["eventos"][0]["fim"])

    def test_lote_repetido_nao_conta_como_evidencia(self):
        d = analisar([lote("10:00"), lote("10:05", A), lote("10:10"), lote("10:10")])
        self.assertIsNone(d["eventos"][0]["fim"])

    def test_lacuna_marca_inicio_incerto(self):
        self.assertTrue(analisar([lote("10:00"), lote("11:00", A)])["eventos"][0]["inicio_incerto"])
        self.assertFalse(analisar([lote("10:00"), lote("10:05", A)])["eventos"][0]["inicio_incerto"])

    def test_cli_nao_publica_identificadores_e_ignora_linha_incompleta(self):
        with tempfile.TemporaryDirectory() as pasta:
            entrada, saida = Path(pasta, "onu.jsonl"), Path(pasta, "coletivo.json")
            conteudo = "".join(json.dumps(x) + "\n" for x in [lote("10:00"), lote("10:05", A)]) + '{"consulta":'
            entrada.write_text(conteudo, encoding="utf-8")
            script = str(Path(__file__).with_name("incidentes.py"))
            subprocess.run([sys.executable, "-B", script, str(entrada), str(saida)], check=True)
            texto = saida.read_text(encoding="utf-8")
            self.assertEqual(json.loads(texto)["portas"]["1:10"]["afetados"], 4)
            self.assertNotIn(A[0], texto)
            self.assertEqual(entrada.read_text(encoding="utf-8"), conteudo)
            recusa = subprocess.run([sys.executable, "-B", script, str(entrada), str(entrada)],
                                    capture_output=True)
            self.assertNotEqual(recusa.returncode, 0)
