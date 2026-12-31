import { expect, it } from "vitest";

import { analisar, nivelDoSinal, painel, painelDaFicha, qualidadeDoWifi, resumoFinanceiro, type Painel } from "./painel";

const t = Date.parse("2026-12-31T15:00:00Z");
const ha = (min: number) => new Date(t - min * 60_000).toISOString();
const base = (extra: Partial<Painel> = {}): Painel => ({
  contrato: "70", internet: "ativa", confianca: null, pagas: null, quedas: null, wifi: null, regiao: null, consulta: ha(0),
  rede: { sessao: "online", atualizacao: ha(5), rx: -19.8, sinal_em: ha(60) }, ...extra,
});
const rede = (extra: Partial<NonNullable<Painel["rede"]>>) => ({ ...base().rede!, ...extra });
const wifi = (extra = {}) => ({ dispositivos: 14, regulares: 2, fracos: 0, media: -55, atualizado: ha(10), ...extra });
const fatura = (id: string, vencimento: string | null, contrato: string | null = "70") =>
  ({ id, contrato, vencimento, valor_cents: 11990, linha_digitavel: null, boleto: false, pix: false });

it("aceita a resposta do leitor e recusa campo a mais", () => {
  expect(painel.safeParse(base({ quedas: { total: 3, ultima: ha(9), fonte: "leituras" }, wifi: wifi() })).success).toBe(true);
  expect(painel.safeParse({ ...base(), login: "x" }).success).toBe(false);
});

it("falta de leitura nunca vira tudo certo", () => {
  expect(analisar(base({ rede: null }), t)).toEqual({ nivel: "neutro", frases: ["Faltam leituras recentes para analisar a conexão."] });
  expect(analisar(base({ rede: rede({ atualizacao: ha(31) }) }), t).nivel).toBe("neutro");
  expect(analisar(base(), t).nivel).toBe("bom");
});

it("o bloqueio e a falha na região vêm antes de culpar o aparelho", () => {
  const offline = rede({ sessao: "offline" });
  expect(analisar(base({ rede: offline }), t).frases[0]).toMatch(/offline/);
  // O IXC não renova a hora de quem está fora: hora antiga não invalida o offline. Consulta antiga invalida.
  const haDias = base({ rede: rede({ sessao: "offline", atualizacao: ha(4_000) }) });
  expect(analisar(haDias, t).frases[0]).toMatch(/offline/);
  expect(analisar(haDias, t + 31 * 60_000).nivel).toBe("neutro");
  const bloqueado = analisar(base({ rede: offline, internet: "bloqueio_atraso" }), t);
  expect(bloqueado.frases).toHaveLength(1);
  expect(bloqueado.frases[0]).toMatch(/bloqueada no IXC/);
  const regiao = analisar(base({ rede: offline, regiao: { estado: "suspeita", vizinhos: 20, fora: 9 } }), t);
  expect(regiao.frases).toHaveLength(1);
  expect(regiao.frases[0]).toMatch(/mesma porta/);
});

it("faixas do sinal e do Wi-Fi", () => {
  expect([-25, -25.1, -27, -27.1].map((rx) => nivelDoSinal(rede({ rx }), t))).toEqual(["bom", "atencao", "atencao", "ruim"]);
  expect(nivelDoSinal(rede({ sinal_em: ha(1441) }), t)).toBe("neutro");
  expect(qualidadeDoWifi(wifi(), t)?.rotulo).toBe("Boa");
  expect(qualidadeDoWifi(wifi({ fracos: 1 }), t)?.rotulo).toBe("Regular");
  expect(qualidadeDoWifi(wifi({ fracos: 5 }), t)?.rotulo).toBe("Fraca");
  expect(qualidadeDoWifi(wifi({ atualizado: ha(361) }), t)).toBeNull();
  expect(qualidadeDoWifi(wifi({ media: null, fracos: null, regulares: null }), t)).toBeNull();
});

it("financeiro: a vencida mais nova fala mais alto que a última paga", () => {
  const pagas = [{ vencimento: "2026-12-10", paga_em: "2026-12-09", valor_cents: 9900 }];
  const emDia = resumoFinanceiro([fatura("2", "2027-02-10"), fatura("1", "2027-01-10"), fatura("9", "2026-01-10", "71")], pagas, "70", "2026-12-31");
  expect(emDia).toMatchObject({ mensalidade_cents: 11990, proximo: "2027-01-10", vencidas: 0, ultima: { paga: true, paga_em: "2026-12-09" } });
  const devendo = resumoFinanceiro([fatura("1", "2026-12-20", null), fatura("2", "2026-11-20")], pagas, "70", "2026-12-31");
  expect(devendo).toMatchObject({ proximo: null, mensalidade_cents: 9900, vencidas: 2, vencidas_cents: 23980, ultima: { paga: false, vencimento: "2026-12-20" } });
  expect(resumoFinanceiro([], null, "70", "2026-12-31")).toMatchObject({ mensalidade_cents: null, ultima: null });
});

it("leitor antigo: monta o que dá pela ficha", () => {
  const ficha = {
    contratos: [{ id: "70", local: "", plano: "", status: "ativo" as const, internet: "bloqueada" as const }], consulta: ha(0),
    leitura: { contrato: "70", sessao: "online" as const, atualizacao: ha(1), rx: -20, sinal_em: ha(1), vinculo: "unico" as const },
  };
  const p = painelDaFicha(ficha);
  expect(painel.parse(p)).toMatchObject({ internet: "bloqueada", quedas: null, wifi: null, rede: { rx: -20 } });
  expect(painelDaFicha({ ...ficha, leitura: null })).toBeNull();
});
