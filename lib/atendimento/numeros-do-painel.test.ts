import { describe, expect, it } from "vitest";

import {
  campeao,
  duracao,
  ordenarLinhas,
  resolucaoDaLinha,
  resolucaoDoDia,
  type LinhaNomeada,
  type NumerosDoPainel,
} from "./numeros-do-painel";

const linha = (id: string | null, em_andamento: number, encerrados_hoje: number, tempo: number | null = null): LinhaNomeada => ({
  id, nome: id, em_andamento, em_espera: 0, encerrados_hoje, tempo_medio_s: tempo,
});
const numeros = (iniciados: number, encerrados: number): NumerosDoPainel => ({
  em_espera: 0, em_andamento: 0, na_automacao: 0, iniciados_hoje: iniciados,
  encerrados_hoje: { atendentes: encerrados, automacao: 0, outros: 0 },
  espera_media_s: null, maior_espera_s: null, ultima_atividade: null,
});

describe("números do Painel de atendimento", () => {
  it("sem atendimento não inventa porcentagem", () => {
    expect(resolucaoDaLinha(linha("a", 0, 0))).toBeNull();
    expect(resolucaoDoDia(numeros(0, 3))).toBeNull();
  });

  it("calcula a resolução e para em 100%", () => {
    expect(resolucaoDaLinha(linha("a", 1, 3))).toBe(75);
    expect(resolucaoDoDia(numeros(4, 1))).toBe(25);
    expect(resolucaoDoDia(numeros(2, 5))).toBe(100);
  });

  it("campeão é quem mais encerrou; empate vai para o mais rápido; zero não ganha", () => {
    expect(campeao([linha("a", 9, 0)])).toBeNull();
    expect(campeao([linha(null, 0, 9), linha("a", 0, 2, 600), linha("b", 0, 2, 60)])?.id).toBe("b");
  });

  it("ordena sem alterar a lista e deixa o vazio no fim nos dois sentidos", () => {
    const lista = [linha("a", 1, 1, null), linha("b", 3, 1, 20), linha("c", 2, 1, 10)];
    expect(ordenarLinhas(lista, "tempo_medio_s", true).map((l) => l.id)).toEqual(["c", "b", "a"]);
    expect(ordenarLinhas(lista, "tempo_medio_s", false).map((l) => l.id)).toEqual(["b", "c", "a"]);
    expect(lista.map((l) => l.id)).toEqual(["a", "b", "c"]);
  });

  it("escreve a duração", () => {
    expect([null, 45, 720, 3900].map(duracao)).toEqual([null, "45 s", "12 min", "1 h 05 min"]);
  });
});
