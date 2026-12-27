"""Agrupa quedas simultâneas de ONUs em incidentes. Só lê arquivos locais já coletados.

Entrada: o onu.jsonl do observador óptico (uma linha por lote, sem consulta nova à rede).
Saída: contagens por porta e por evento, sem código, contrato ou nome de assinante.
Os limiares são experimentais e exigem confirmação da operação de rede.
"""
import datetime as dt
import json
import os
import re
import sys
from pathlib import Path

MIN_TRANSICOES = 2       # ONUs que caem juntas na mesma porta para abrir a suspeita
LEITURAS_DE_RETORNO = 2  # lotes normalizados seguidos para encerrar
JUNCAO_MINUTOS = 10      # outra porta que cai até aqui entra no mesmo evento
LACUNA_MINUTOS = 12      # intervalo maior entre lotes torna o início incerto
SEM_LEITURA = {"", "none", "unknown", "desconhecido", "unavailable"}


def instante(valor):
    data = dt.datetime.fromisoformat(valor)
    if data.tzinfo is None:
        raise ValueError("horario sem fuso")
    return data


def utc(data):
    return data.astimezone(dt.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def minutos(antes, depois):
    return (depois - antes).total_seconds() / 60


def porta_de(linha):
    porta = f"{linha['olt_id']}:{linha['pon_id']}"
    if not re.fullmatch(r"[1-9]\d{0,10}:[1-9]\d{0,10}", porta, re.ASCII):
        raise ValueError("porta")
    return porta


def estado_de(linha):
    """True online, False fora, None sem leitura. Ausência de leitura nunca é queda."""
    if str(linha.get("estado")).strip().lower() in SEM_LEITURA:
        return None
    return linha.get("online") if isinstance(linha.get("online"), bool) else None


def analisar(lotes):
    anterior = {}
    eventos = []
    portas = {}
    ultimo = None
    for lote in lotes:
        agora = instante(lote["consulta"])
        if ultimo and agora <= ultimo:
            continue  # lote repetido ou fora de ordem não é evidência nova
        incerto = ultimo is not None and minutos(ultimo, agora) > LACUNA_MINUTOS
        atual, quedas, lidas = {}, {}, {}
        for linha in lote["rows"]:
            chave = (porta_de(linha), str(linha["code"]))
            estado = estado_de(linha)
            if estado is None:
                continue
            atual[chave] = estado
            lidas[chave[0]] = lidas.get(chave[0], 0) + 1
            if anterior.get(chave) is True and estado is False:
                quedas.setdefault(chave[0], set()).add(chave)

        for porta, chaves in quedas.items():
            aberto = next((e for e in eventos if e["fim"] is None and porta in e["portas"]), None)
            if aberto:
                aberto["portas"][porta] |= chaves
                continue
            if len(chaves) < MIN_TRANSICOES:
                continue
            evento = next((e for e in eventos if e["fim"] is None
                           and minutos(e["expansao"], agora) <= JUNCAO_MINUTOS), None)
            if not evento:
                evento = dict(inicio=agora, fim=None, incerto=incerto, portas={}, retorno=0)
                eventos.append(evento)
            evento["portas"][porta] = set(chaves)
            evento["expansao"] = agora

        for evento in (e for e in eventos if e["fim"] is None):
            # Mesmo limiar da abertura: um acesso que sobra fora vira caso individual.
            # Quem não foi lido conta como pendente, nunca como recuperado.
            normal = all(sum(atual.get(c) is not True for c in chaves) < MIN_TRANSICOES
                         for chaves in evento["portas"].values())
            evento["retorno"] = evento["retorno"] + 1 if normal else 0
            evento["pendentes"] = sum(atual.get(c) is not True
                                      for chaves in evento["portas"].values() for c in chaves)
            if evento["retorno"] >= LEITURAS_DE_RETORNO:
                evento["fim"] = agora

        # Sem leitura o último estado conhecido permanece, para a queda não se perder.
        anterior.update(atual)
        portas = lidas
        ultimo = agora

    if not ultimo:
        raise ValueError("sem lotes")
    saida = {p: dict(estado="normal", inicio=None, afetados=0, portas=0) for p in portas}
    for evento in (e for e in eventos if e["fim"] is None):
        for porta, chaves in evento["portas"].items():
            saida[porta] = dict(estado="recuperacao" if evento["retorno"] else "suspeita",
                                inicio=utc(evento["inicio"]), afetados=len(chaves),
                                portas=len(evento["portas"]))
    return dict(consulta=utc(ultimo), portas=saida, eventos=[dict(
        inicio=utc(e["inicio"]), fim=utc(e["fim"]) if e["fim"] else None,
        inicio_incerto=e["incerto"], portas=len(e["portas"]),
        afetados=sum(map(len, e["portas"].values())), pendentes=e["pendentes"],
        causa="indeterminada") for e in eventos])


def carregar(caminho):
    linhas = Path(caminho).read_text(encoding="utf-8").splitlines(keepends=True)
    for i, linha in enumerate(linhas):
        # O coletor pode estar gravando a última linha neste instante.
        if i == len(linhas) - 1 and not linha.endswith("\n"):
            return
        if linha.strip():
            yield json.loads(linha)


if __name__ == "__main__":
    if len(sys.argv) != 3 or Path(sys.argv[1]).resolve() == Path(sys.argv[2]).resolve():
        sys.exit("Uso: incidentes.py onu.jsonl coletivo.json")
    destino = Path(sys.argv[2])
    parcial = destino.with_name(destino.name + ".tmp")
    parcial.write_text(json.dumps(analisar(carregar(sys.argv[1]))), encoding="utf-8")
    os.replace(parcial, destino)
