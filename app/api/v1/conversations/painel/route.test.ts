import { beforeEach, describe, expect, it, vi } from "vitest";

import { requireRole } from "@/lib/auth/require-role";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { GET } from "./route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: vi.fn(async () => true) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentes: async () => new Map([["u1", "Ana Teste"]]) }));

const linha = { em_andamento: 1, em_espera: 0, encerrados_hoje: 2, tempo_medio_s: 60 };
const DO_BANCO = {
  em_espera: 1, em_andamento: 1, na_automacao: 0, iniciados_hoje: 3,
  encerrados_hoje: { atendentes: 2, automacao: 0, outros: 0 },
  espera_media_s: 10, maior_espera_s: 10, ultima_atividade: null,
  atendentes: [{ dono: "u1", ...linha }],
  departamentos: [{ setor: "s1", ...linha }, { setor: null, ...linha }],
};
let rpc: ReturnType<typeof vi.fn>;

function preparar(role: string, settings: Record<string, unknown>) {
  vi.mocked(requireRole).mockResolvedValue({
    ok: true, user: { id: "u1", idioma: "pt-BR" }, org: { orgId: "org-a", role },
  } as unknown as Awaited<ReturnType<typeof requireRole>>);
  rpc = vi.fn(async () => ({ data: DO_BANCO, error: null }));
  const from = (tabela: string) => {
    const q = {
      select: () => q,
      eq: (_: string, valor: string) => (expect(valor).toBe("org-a"), q),
      order: async () => ({ data: [{ id: "s1", name: "Suporte" }, { id: "s2", name: "Vendas" }] }),
      maybeSingle: async () => ({
        data: tabela === "organizations" ? { settings, timezone: "America/Sao_Paulo" } : null, error: null,
      }),
    };
    return q;
  };
  vi.mocked(createAdminClient).mockReturnValue({ from, rpc } as unknown as ReturnType<typeof createAdminClient>);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(moduloLigado).mockResolvedValue(true);
});

describe("GET /api/v1/conversations/painel", () => {
  it("devolve nomes, a meta configurada e todo departamento, mesmo o parado", async () => {
    preparar("manager", { atendimento: { meta_espera_min: 9 } });
    const res = await GET();
    const { data } = (await res.json()) as { data: Record<string, unknown> & { departamentos: Array<{ nome: string | null; em_andamento: number }> } };
    expect(res.status).toBe(200);
    expect(data).toMatchObject({ meta_espera_min: 9, atendentes: [{ id: "u1", nome: "Ana Teste", em_andamento: 1 }] });
    expect(data.departamentos.map((d) => [d.nome, d.em_andamento])).toEqual([["Suporte", 1], ["Vendas", 0], [null, 1]]);
    // O dia começa à meia-noite de São Paulo.
    expect(rpc).toHaveBeenCalledWith("fn_painel_de_atendimento", { p_org: "org-a", p_inicio: expect.stringMatching(/T03:00:00/) });
  });

  it("atendente só vê a equipe quando a organização deixa todos verem tudo", async () => {
    preparar("agent", {});
    expect((await GET()).status).toBe(403);
    expect(rpc).not.toHaveBeenCalled();
    preparar("agent", { visibility_mode: "all" });
    expect((await GET()).status).toBe(200);
  });

  it("com o módulo desligado a rota não existe", async () => {
    preparar("admin", {});
    vi.mocked(moduloLigado).mockResolvedValue(false);
    expect((await GET()).status).toBe(404);
    expect(rpc).not.toHaveBeenCalled();
  });
});
