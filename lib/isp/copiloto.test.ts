import { it, expect, vi } from "vitest";
import { termos, local, orientar } from "./copiloto";
import { triagem } from "./triagem-jev";
import { decidirNoPonto } from "@/lib/ai/decisao/ponto";
import type { Painel } from "./painel";
vi.mock("@/lib/ai/decisao/ponto", () => ({
  decidirNoPonto: vi.fn().mockResolvedValue({ ok: false }),
}));
it.each([
  ["Já paguei o boleto", "pagamento"],
  ["Me envia Pix", "financeiro"],
  ["desbloqueia a internet", "confianca"],
  ["sem internet", "offline"],
  ["conexão caindo", "quedas"],
  ["Wi-Fi lento", "wifi"],
  ["oi", "geral"],
])("classificação local %s", (s, v) => expect(local(termos(s))).toBe(v));
it("mantém a demanda depois do documento e filtra dados", async () => {
  expect(await triagem("org", ["000.000.000-00", "Ana quer boleto 99999"])).toEqual({
    tema: "financeiro",
    fonte: "Regras locais",
  });
  expect(vi.mocked(decidirNoPonto).mock.calls[0]?.[0].estado).toEqual({ palavras: ["boleto"] });
});
it("descarta decisão antiga e prioriza falha coletiva", () => {
  const p: Painel = {
    contrato: "1",
    consulta: new Date(600000).toISOString(),
    internet: "ativa",
    rede: null,
    confianca: null,
    quedas: null,
    wifi: null,
    pagas: null,
    regiao: { estado: "suspeita", fora: 18, vizinhos: 19 },
  };
  expect(orientar(p, "wifi", 600000).join(" ")).toContain("mesma porta");
  expect(orientar(p, "wifi", 960000).join(" ")).toContain("Atualize");
});
