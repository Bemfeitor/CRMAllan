// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { Fatura } from "@/lib/isp/assinante";
import type { ModeloDoPainel } from "@/lib/inbox/modelo-do-painel";

import { AcoesDoAtendimento } from "./AcoesDoAtendimento";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn() } }));
afterEach(cleanup);

const AGORA = 600_000;
const p = {
  contrato: "1", consulta: new Date(AGORA).toISOString(), internet: "ativa" as const, rede: null, confianca: null, quedas: null, wifi: null,
  pagas: null, regiao: null,
};
const fatura = { id: "9", contrato: "1", vencimento: "2026-12-10", valor_cents: 5900, linha_digitavel: null, boleto: false, pix: true } as Fatura;
const estado = (o = {}) => ({ data: { ligadas: ["reiniciar", "reconectar", "senha_wifi", "chamado"], senha_definida: true, feitas: [], ...o } });
const irPara = vi.fn(), escrever = vi.fn(() => true), pedir = vi.fn(), reler = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(apiClient.get).mockResolvedValue(estado());
});

function abrir(modelo: Exclude<ModeloDoPainel, "atual">, o: Partial<Parameters<typeof AcoesDoAtendimento>[0]> = {}) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <AcoesDoAtendimento
        coluna={{ modelo, alvo: null, irPara }} p={p} contrato="1" agora={AGORA + 1} hoje="2027-01-01" confirmado pendente={false} tema="offline"
        copiloto={<p>copiloto aqui</p>} faturas={[fatura]} faturasAoVivo chamados={[]} ordens={[]} base="/teste" headers={{}} chave={["x"]}
        reler={reler} pedir={pedir} pedindo={false} escrever={escrever} {...o}
      />
    </QueryClientProvider>,
  );
}
const acao = (id: string) => document.querySelector<HTMLButtonElement>(`[data-acao="${id}"]`)!;
const liberada = (id: string) => waitFor(() => expect(acao(id).disabled).toBe(false));

it.each(["atalhos", "copiloto", "situacao"] as const)("no modelo %s, a manutenção só sai com a senha", async (modelo) => {
  vi.mocked(apiClient.post).mockResolvedValue({ data: { resultado: "feita", link: null } });
  abrir(modelo);
  await liberada("reiniciar");
  fireEvent.click(acao("reiniciar"));
  expect(screen.getByText(/alguns minutos sem internet/)).toBeTruthy();
  const confirmar = screen.getByRole<HTMLButtonElement>("button", { name: "Confirmar" });
  expect(confirmar.disabled).toBe(true);
  expect(apiClient.post).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText("Senha de manutenção"), { target: { value: "segredo" } });
  fireEvent.click(confirmar);
  await screen.findByText("Reiniciar aparelho: feito.");
  expect(vi.mocked(apiClient.post).mock.calls[0]?.[1]).toEqual({ contrato: "1", acao: "reiniciar", senha: "segredo" });
  expect(reler).toHaveBeenCalled();
});

it("Pix, orientação e chamado não pedem senha", async () => {
  vi.mocked(apiClient.post).mockResolvedValue({ data: { resultado: "feita", link: null } });
  abrir("atalhos");
  await liberada("chamado");
  fireEvent.click(acao("pix"));
  expect(pedir).toHaveBeenCalledWith(fatura, "pix");
  fireEvent.click(acao("orientacao"));
  expect(escrever).toHaveBeenCalledWith(expect.stringContaining("30 segundos"));
  fireEvent.click(acao("chamado"));
  expect(screen.queryByLabelText("Senha de manutenção")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
  await screen.findByText("Abrir chamado: feito.");
  expect(vi.mocked(apiClient.post).mock.calls[0]?.[1]).toEqual({ contrato: "1", acao: "chamado" });
});

it("senha errada mantém a confirmação aberta e limpa o campo", async () => {
  vi.mocked(apiClient.post).mockRejectedValue(new ApiError(403, "forbidden", undefined, "r1", "Senha de manutenção incorreta."));
  abrir("copiloto");
  await liberada("reiniciar");
  fireEvent.click(acao("reiniciar"));
  fireEvent.change(screen.getByLabelText("Senha de manutenção"), { target: { value: "errada" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
  await screen.findByText("Senha de manutenção incorreta.");
  expect(screen.getByLabelText<HTMLInputElement>("Senha de manutenção").value).toBe("");
});

it("o link do Wi-Fi vai para a mensagem, não para a tela", async () => {
  vi.mocked(apiClient.post).mockResolvedValue({ data: { resultado: "feita", link: "https://exemplo.test/x" } });
  abrir("atalhos");
  await liberada("senha_wifi");
  fireEvent.click(acao("senha_wifi"));
  fireEvent.change(screen.getByLabelText("Senha de manutenção"), { target: { value: "segredo" } });
  fireEvent.click(screen.getByRole("button", { name: "Confirmar" }));
  await screen.findByText(/O link está na mensagem/);
  expect(escrever).toHaveBeenCalledWith(expect.stringContaining("https://exemplo.test/x"));
  expect(screen.queryByText(/exemplo\.test/)).toBeNull();
});

it.each([
  ["o provedor não ligou", { ligadas: [] }, "Falta ligar no servidor"],
  ["não há senha definida", { senha_definida: false }, "Falta definir a senha"],
])("trava a manutenção quando %s", async (_, o, texto) => {
  vi.mocked(apiClient.get).mockResolvedValue(estado(o));
  abrir("atalhos");
  expect((await screen.findAllByText(texto)).length).toBeGreaterThan(0);
  expect(acao("reiniciar").disabled).toBe(true);
  expect(acao("pix").disabled).toBe(false);
});

it("sem contrato confirmado nada que age no cliente fica liberado", async () => {
  abrir("atalhos", { confirmado: false });
  await waitFor(() => expect(apiClient.get).toHaveBeenCalled());
  for (const id of ["pix", "boleto", "orientacao", "leitura", "reiniciar", "chamado"]) expect(acao(id).disabled).toBe(true);
  fireEvent.click(screen.getByRole("button", { name: "Confirmar o contrato" }));
  expect(irPara).toHaveBeenCalledWith("inicio");
});
