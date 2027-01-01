// @vitest-environment jsdom
import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { vi, expect, it, afterEach } from "vitest";
import { Copiloto } from "./Copiloto";
import { apiClient } from "@/lib/api/client";
import type { Painel } from "@/lib/isp/painel";
vi.mock("@/lib/api/client", () => ({ apiClient: { post: vi.fn() } }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const p: Painel = {
  contrato: "1",
  consulta: new Date(600000).toISOString(),
  internet: "bloqueio_atraso",
  rede: null,
  confianca: { situacao: "tem_direito", ultima: null },
  quedas: null,
  wifi: null,
  pagas: null,
  regiao: null,
};
const props = {
  p,
  alvo: "1",
  confirmado: true,
  pendente: false,
  agora: 600001,
  base: "/teste",
  headers: {},
  reler: vi.fn(),
  cobranca: null,
};
it("só solicita execução após confirmar", async () => {
  vi.mocked(apiClient.post)
    .mockResolvedValueOnce({ data: { recibo: "simulado" } })
    .mockResolvedValueOnce({ data: { resultado: "liberada" } });
  render(<Copiloto {...props} />);
  expect(apiClient.post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Verificar e desbloquear"));
  const botao = await screen.findByText("Confirmar liberação");
  expect(vi.mocked(apiClient.post).mock.calls[0]?.[1]).toEqual({ contrato: "1" });
  fireEvent.click(botao);
  expect(await screen.findByText(/confirmada pelo Dell/)).toBeTruthy();
  expect(vi.mocked(apiClient.post).mock.calls[1]?.[1]).toEqual({
    contrato: "1",
    confirmar: "simulado",
  });
});
it.each([
  { confirmado: false },
  { pendente: true },
  { agora: 900000 },
  { alvo: "2" },
  { p: { ...p, confianca: null } },
  { p: { ...p, internet: "bloqueio_manual" as const } },
])("recusa condição insegura %#", (o) => {
  render(<Copiloto {...props} {...o} />);
  expect(screen.queryByRole("button")).toBeNull();
  expect(apiClient.post).not.toHaveBeenCalled();
});
