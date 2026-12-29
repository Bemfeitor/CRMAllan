import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { RespostaDoPainel } from "@/lib/atendimento/numeros-do-painel";
import { NumerosDoAtendimento } from "./NumerosDoAtendimento";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({ activeOrg: { orgId: "org-a", timezone: "America/Sao_Paulo" } }),
}));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

afterEach(cleanup);

const VAZIO: RespostaDoPainel = {
  em_espera: 0, em_andamento: 0, na_automacao: 0, iniciados_hoje: 0,
  encerrados_hoje: { atendentes: 0, automacao: 0, outros: 0 },
  espera_media_s: null, maior_espera_s: null, ultima_atividade: null,
  meta_espera_min: 5, atendentes: [], departamentos: [],
};
const pessoa = (nome: string, em_andamento: number, encerrados_hoje: number) => ({
  id: nome, nome, em_andamento, em_espera: 0, encerrados_hoje, tempo_medio_s: 120,
});

function abrir(resposta: RespostaDoPainel | Error) {
  vi.mocked(apiClient.get).mockImplementation(async () => {
    if (resposta instanceof Error) throw resposta;
    return { data: resposta };
  });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <NumerosDoAtendimento />
    </QueryClientProvider>,
  );
}

it("sem dado mostra vazio, e não inventa porcentagem, campeão nem departamento", async () => {
  abrir(VAZIO);
  const painel = await screen.findByTestId("numeros-do-atendimento");
  expect(within(painel).getByText("Nenhum atendimento hoje.")).toBeTruthy();
  expect(within(painel).getByText("Ninguém encerrou hoje ainda.")).toBeTruthy();
  expect(within(painel).queryByText(/\d+%/)).toBeNull();
  expect(within(painel).queryByRole("tab", { name: "Departamentos" })).toBeNull();
});

it("mostra os totais, destaca a espera acima da meta e ordena a tabela pela coluna clicada", async () => {
  abrir({
    ...VAZIO,
    em_andamento: 5, iniciados_hoje: 4, encerrados_hoje: { atendentes: 1, automacao: 1, outros: 0 },
    espera_media_s: 60, maior_espera_s: 900,
    atendentes: [pessoa("Ana Teste", 4, 0), pessoa("Bia Teste", 1, 1)],
  });
  const tabela = await screen.findByRole("table");
  const nomes = () => within(tabela).getAllByRole("rowheader").map((c) => c.textContent);
  expect(nomes()[0]).toContain("Ana Teste");
  fireEvent.click(within(tabela).getByRole("button", { name: "Encerrados hoje" }));
  expect(nomes()[0]).toContain("Bia Teste");
  expect(screen.getAllByText("50%").length).toBeGreaterThan(0);
  expect(screen.getByText("15 min").className).toContain("text-error-fg");
  expect(screen.getByText("1 min").className).not.toContain("text-error-fg");
});

it("quem não pode ver a equipe lê o motivo, e não um painel zerado", async () => {
  abrir(new ApiError(403, "forbidden", undefined, "req"));
  expect(await screen.findByText("Os números da equipe são vistos por gestores.")).toBeTruthy();
  expect(screen.queryByTestId("numeros-do-atendimento")).toBeNull();
});
