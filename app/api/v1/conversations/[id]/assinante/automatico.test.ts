/** As duas rotas que trabalham sem o atendente digitar: o documento da conversa e o painel. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import * as conversa from "@/lib/isp/documento-da-conversa";
import { lerVinculo } from "@/lib/isp/vinculo";
import { createClient } from "@/lib/supabase/server";
import { GET as VER, POST as IDENTIFICAR } from "./documento/route";
import { GET as PAINEL } from "./painel/route";

vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/isp/vinculo", async (real) => ({ ...(await real<object>()), lerVinculo: vi.fn(async () => "7") }));
vi.mock("@/lib/isp/documento-da-conversa", async (real) => ({ ...(await real<object>()), documentoDaConversa: vi.fn(), vincularPeloDocumento: vi.fn(async () => true) }));

const org = "11111111-1111-4111-8111-111111111111";
const user = "22222222-2222-4222-8222-222222222222";
const contact = "33333333-3333-4333-8333-333333333333";
const id = "44444444-4444-4444-8444-444444444444";
const instante = new Date().toISOString();
const contrato = { id: "70", local: "", plano: "Fibra 500", status: "ativo", internet: "bloqueada" };
const achado = { id: "7", nome: "Maria Exemplo", documento: "***.982.247-**", contratos: [contrato] };
const lido = { documento: "52998224725", em: instante, pendente: true, aguardarAgente: false, vinculadoEm: null };
const corpoDoPainel = { contrato: "70", internet: "bloqueio_atraso", confianca: null, pagas: [], rede: null, quedas: null, wifi: null, regiao: null, consulta: instante };
const leitor = vi.fn();
type Rota = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const chamar = (rota: Rota, headers: Record<string, string> = {}, method = "GET") =>
  rota(new Request("http://localhost/", { method, headers: { "x-isp-contato": contact, "x-isp-revisao": "1", ...headers } }), { params: Promise.resolve({ id }) });
const dados = async (r: Response) => (await r.json()).data;

beforeEach(() => {
  vi.stubEnv("ISP_LEITURA_JSON", JSON.stringify([{ organization_id: org, port: 18000, secret: "x".repeat(48) }]));
  vi.stubGlobal("fetch", leitor);
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: user, idioma: "pt-BR" }, org: { orgId: org, role: "agent" } } as never);
  vi.mocked(createClient).mockResolvedValue({ from: (tabela: string) => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ error: null, data: tabela === "contacts" ? { is_anonymized: false }
      : { contact_id: contact, status: "open", current_demanda_id: null, service_revision: 1, contato_pessoal: false } }) };
    return q;
  } } as never);
  vi.mocked(conversa.documentoDaConversa).mockResolvedValue(lido);
  leitor.mockImplementation(async (url: string) => Response.json(url.endsWith("/identificar") ? { clientes: [achado], consulta: instante } : corpoDoPainel));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("a leitura diz que há documento, sem mostrar o número nem ir ao provedor", async () => {
  const r = await chamar(VER);
  expect(r.headers.get("Cache-Control")).toContain("no-store");
  expect(await dados(r)).toEqual({ em: instante, pendente: true, aguardar_agente: false, vinculado_em: null });
  expect(leitor).not.toHaveBeenCalled();
});

it("um titular só: grava e audita sem o documento", async () => {
  const r = await chamar(IDENTIFICAR, {}, "POST");
  const texto = await r.text();
  expect(JSON.parse(texto).data).toEqual({ resultado: "identificado" });
  expect(texto + JSON.stringify(vi.mocked(audit).mock.calls)).not.toMatch(/529|Maria/);
  expect((leitor.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ "X-Document": "52998224725" });
  expect(conversa.vincularPeloDocumento).toHaveBeenCalledWith({}, { orgId: org, contactId: contact, customerId: "7", documentoEm: instante });
  expect(vi.mocked(audit).mock.calls[0]![0]).toMatchObject({ action: "isp.subscriber_linked", actorUserId: user });
});

it("dois titulares: pede confirmação e não grava; nenhum: avisa", async () => {
  leitor.mockResolvedValueOnce(Response.json({ clientes: [achado, { ...achado, id: "8", contratos: [{ ...contrato, id: "71" }] }], consulta: instante }));
  const d = await dados(await chamar(IDENTIFICAR, {}, "POST"));
  expect(d).toMatchObject({ resultado: "escolher", candidatos: [{ nome: "Maria Exemplo" }, {}] });
  expect(d.candidatos[0].id).toBeUndefined();
  leitor.mockResolvedValueOnce(Response.json({ clientes: [], consulta: instante }));
  expect(await dados(await chamar(IDENTIFICAR, {}, "POST"))).toEqual({ resultado: "nao_encontrado" });
  expect(conversa.vincularPeloDocumento).not.toHaveBeenCalled();
});

it("não consulta quando nada está pendente, o agente está cuidando, o teto estourou ou o suporte só lê", async () => {
  for (const extra of [{ pendente: false }, { aguardarAgente: true }, { documento: null, em: null }]) {
    vi.mocked(conversa.documentoDaConversa).mockResolvedValueOnce({ ...lido, ...extra });
    expect(await dados(await chamar(IDENTIFICAR, {}, "POST"))).toEqual({ resultado: "nada" });
  }
  vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false } as never);
  expect((await chamar(IDENTIFICAR, {}, "POST")).status).toBe(429);
  vi.mocked(requireSupportWrite).mockResolvedValueOnce(new Response(null, { status: 403 }) as never);
  expect((await chamar(IDENTIFICAR, {}, "POST")).status).toBe(403);
  expect((await chamar(IDENTIFICAR, { authorization: "Bearer x" }, "POST")).status).toBe(404);
  expect(leitor).not.toHaveBeenCalled();
});

it("painel: vai com o cliente confirmado e o contrato pedido", async () => {
  expect(await dados(await chamar(PAINEL, { "x-isp-contrato": "70" }))).toMatchObject({ internet: "bloqueio_atraso" });
  expect(leitor.mock.calls[0]![0]).toBe("http://127.0.0.1:18000/v1/painel");
  expect((leitor.mock.calls[0]![1] as RequestInit).headers).toMatchObject({ "X-Customer": "7", "X-Contract": "70" });
  expect((await chamar(PAINEL, { "x-isp-contrato": "71" })).status).toBe(404);
  expect((await chamar(PAINEL)).status).toBe(404);
  vi.mocked(lerVinculo).mockResolvedValueOnce(null);
  expect((await chamar(PAINEL, { "x-isp-contrato": "70" })).status).toBe(404);
});

it("painel com leitor antigo usa a consulta da instalação; ERP mudo é 503", async () => {
  leitor.mockImplementation(async (url: string) => url.endsWith("/painel") ? new Response("{}", { status: 404 }) : Response.json({
    contratos: [contrato], consulta: instante,
    leitura: { contrato: "70", sessao: "online", atualizacao: instante, rx: -20, sinal_em: instante, vinculo: "unico" },
  }));
  expect(await dados(await chamar(PAINEL, { "x-isp-contrato": "70" }))).toMatchObject({ internet: "bloqueada", quedas: null, rede: { rx: -20 } });
  leitor.mockRejectedValue(new Error("fora"));
  expect((await chamar(PAINEL, { "x-isp-contrato": "70" })).status).toBe(503);
});
