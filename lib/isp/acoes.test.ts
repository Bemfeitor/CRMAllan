import { expect, it } from "vitest";

import { ACOES_DO_PROVEDOR, pedeSenha, sugerirAcoes } from "./acoes";
import type { Painel } from "./painel";

const agora = 600_000;
const p: Painel = {
  contrato: "1", consulta: new Date(agora).toISOString(), internet: "ativa", rede: null, confianca: null, quedas: null, wifi: null, pagas: null, regiao: null,
};

it("a senha é só da manutenção", () => {
  expect(ACOES_DO_PROVEDOR.filter(pedeSenha)).toEqual(["reconectar", "reiniciar", "senha_wifi"]);
});

it("sugere pelo pedido do cliente e pela situação lida", () => {
  expect(sugerirAcoes("financeiro", p, agora)).toEqual(["pix", "boleto"]);
  expect(sugerirAcoes("offline", p, agora)).toContain("reiniciar");
  expect(sugerirAcoes("offline", { ...p, internet: "bloqueio_atraso" }, agora)).toEqual(["pix", "boleto"]);
  expect(sugerirAcoes("geral", undefined, agora)).toEqual(["leitura"]);
});

it("com suspeita na região, não manda mexer no aparelho do cliente", () => {
  const regiao = { estado: "suspeita" as const, vizinhos: 20, fora: 9 };
  expect(sugerirAcoes("offline", { ...p, regiao }, agora)).toEqual(["incidentes", "chamado"]);
  // Leitura velha não sustenta a suspeita.
  expect(sugerirAcoes("offline", { ...p, regiao }, agora + 10 * 60_000)).toContain("reiniciar");
});
