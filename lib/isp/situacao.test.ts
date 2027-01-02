import { expect, it } from "vitest";

import type { Painel } from "./painel";
import { explicarConfianca, situacoes } from "./situacao";

const agora = Date.parse("2027-01-02T12:00:00Z");
const instante = new Date(agora - 60_000).toISOString();
const p: Painel = {
  contrato: "1", consulta: instante, internet: "ativa", confianca: null, pagas: null,
  rede: { sessao: "online", atualizacao: instante, rx: -20, sinal_em: instante }, quedas: null, wifi: null, regiao: null,
};
const fatura = (vencimento: string) => ({ id: "1", contrato: "1", vencimento, valor_cents: 9900, linha_digitavel: null, boleto: false, pix: false });
const ler = (extra: Partial<Parameters<typeof situacoes>[0]> = {}) => situacoes({
  t: (x) => x, dinheiro: (c) => `R$ ${c / 100}`, dia: (d) => d ?? "", p, faturas: { total: 0, itens: [] }, hoje: "2027-01-02", agora, consultando: false, ...extra,
});

it("resume o que foi lido, e a conexão ruim vem antes da conta em atraso", () => {
  expect(ler().inicio).toMatchObject({ titulo: "Online, sem alertas", nivel: "bom" });
  const atrasada = { total: 1, itens: [fatura("2026-12-01")] };
  expect(ler({ faturas: atrasada }).inicio.titulo).toBe("R$ 99 em atraso");
  expect(ler({ faturas: atrasada, p: { ...p, internet: "bloqueio_atraso" } }).inicio.titulo).toBe("Internet: bloqueada por atraso");
});

it("sem leitura nunca diz que está tudo bem", () => {
  const s = ler({ p: undefined, faturas: null });
  for (const f of Object.values(s)) expect(f).toMatchObject({ titulo: expect.stringMatching(/sem leitura/), nivel: "neutro" });
  // A lista cortada pode esconder uma fatura vencida.
  expect(ler({ faturas: { total: 20, itens: [fatura("2027-02-01")] } }).financeiro.nivel).toBe("neutro");
  expect(explicarConfianca(undefined)).toMatch(/não informou/);
});
