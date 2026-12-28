import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it } from "vitest";

import { fichaEspelhada, sugestoesEspelhadas } from "./espelho";

const org = "11111111-1111-4111-8111-111111111111";
const atras = (minutos: number) => Date.now() - minutos * 60_000;
const fatura = (id: string, vencimento: string | null, valor: string | null = "99.90") =>
  ({ id, contrato: "70", vencimento, valor, boleto: false, pix: false });
let linha: Record<string, unknown>;
let filtros: Record<string, unknown>;
let achadas: unknown[] | null;

const banco = () => {
  const q = {
    select: () => q, eq: (k: string, v: unknown) => { filtros[k] = v; return q; }, contains: () => q,
    limit: async () => ({ data: achadas ?? [linha], error: null }), maybeSingle: async () => ({ data: linha, error: null }),
  };
  return { from: () => q } as unknown as SupabaseClient;
};
const financeiro = (faturas: unknown[], minutos = 10, total = faturas.length) =>
  ({ titulos_abertos: total, atualizado: Math.floor(atras(minutos) / 1000), faturas });

beforeEach(() => {
  filtros = {};
  achadas = null;
  linha = {
    customer_id: "7", nome: "Maria Exemplo", documento_mascarado: "***.982.247-**",
    contratos: [{ id: "70", plano: "Fibra 500", status: "A", internet: "CA" }],
    financeiro: financeiro([fatura("1", "2027-01-10")]),
    rede: { logins_ativos: 1, online: 1, atualizado: 1 }, coletado_em: new Date(atras(10)).toISOString(),
  };
});

it("a cópia vale até a próxima chegar e vence depois disso", async () => {
  linha.coletado_em = new Date(atras(34)).toISOString();
  expect(await fichaEspelhada(banco(), org, "7")).toMatchObject({ contratos: [{ internet: "bloqueada" }], chamados: null, ordens: null });
  expect(filtros).toEqual({ organization_id: org, customer_id: "7" });
  linha.coletado_em = new Date(atras(36)).toISOString();
  expect(await fichaEspelhada(banco(), org, "7")).toBeNull();
});

it("põe a fatura mais antiga primeiro e lê valor com vírgula", async () => {
  linha.financeiro = financeiro([fatura("3", null), fatura("2", "2027-02-10", "1.234,56"), fatura("1", "2026-11-10")]);
  const ficha = await fichaEspelhada(banco(), org, "7");
  expect(ficha!.faturas!.itens.map((f) => [f.id, f.valor_cents])).toEqual([["1", 9990], ["2", 123456], ["3", 9990]]);
});

it("valor que não é número manda consultar o provedor em vez de derrubar a ficha", async () => {
  for (const valor of ["abc", "-5.00", "", null]) {
    linha.financeiro = financeiro([fatura("1", "2027-01-10", valor)]);
    expect(await fichaEspelhada(banco(), org, "7")).toBeNull();
  }
});

it("títulos com mais de duas horas saem como não respondidos, sem esconder o cadastro", async () => {
  linha.financeiro = financeiro([fatura("1", "2027-01-10")], 121);
  expect(await fichaEspelhada(banco(), org, "7")).toMatchObject({ cliente: { nome: "Maria Exemplo" }, faturas: null });
});

it("a hora da ficha é a da parte mais antiga", async () => {
  linha.financeiro = financeiro([fatura("1", "2027-01-10")], 60);
  const ficha = await fichaEspelhada(banco(), org, "7");
  expect(Math.round((Date.now() - Date.parse(ficha!.consulta)) / 60_000)).toBe(60);
});

it("telefone que não está na cópia é perguntado ao provedor", async () => {
  achadas = [];
  expect(await sugestoesEspelhadas(banco(), org, "5521999990001")).toBeNull();
});

it("sugestão pelo telefone fora do contrato da tela vira consulta, não erro", async () => {
  expect(await sugestoesEspelhadas(banco(), org, "5521999990001")).toHaveLength(1);
  linha.documento_mascarado = "x".repeat(30);
  expect(await sugestoesEspelhadas(banco(), org, "5521999990001")).toBeNull();
});
