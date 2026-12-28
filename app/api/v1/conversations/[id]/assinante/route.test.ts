import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";
import { POST as SEGUNDA_VIA } from "./cobranca/route";
import { DELETE, GET, POST, PUT } from "./route";

const banco = vi.hoisted(() => ({ vinculo: null as string | null, telefone: "+5521999990001" as string | null, copia: null as unknown, gravado: vi.fn(), apagado: vi.fn() }));
vi.mock("@/lib/auth/require-role", () => ({ requireRole: vi.fn() }));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: vi.fn(async () => null) }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({ checkRateLimit: vi.fn(async () => ({ allowed: true })) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (tabela: string) => {
      const filtros: Record<string, string> = {};
      const q = {
        select: () => q,
        eq: (k: string, v: string) => { filtros[k] = v; return q; },
        contains: () => q,
        limit: async () => ({ error: null, data: banco.copia ? [banco.copia] : [] }),
        maybeSingle: async () => {
          expect(filtros.organization_id).toBe(org);
          return { error: null, data: tabela === "isp_espelho" ? banco.copia : tabela === "contacts" ? { phone_number: banco.telefone } : banco.vinculo && { customer_id: banco.vinculo } };
        },
        upsert: async (linha: unknown) => { banco.gravado(linha); return { error: null }; },
        delete: () => q,
        then: (ok: (r: { error: null }) => void) => { banco.apagado({ ...filtros }); ok({ error: null }); },
      };
      return q;
    },
  }),
}));

const org = "11111111-1111-4111-8111-111111111111";
const user = "22222222-2222-4222-8222-222222222222";
const contact = "33333333-3333-4333-8333-333333333333";
const id = "44444444-4444-4444-8444-444444444444";
const CPF = "529.982.247-25";
const instante = new Date().toISOString();
const contrato = { id: "70", local: "Centro", plano: "Fibra 500", status: "ativo", internet: "ativa" };
const achado = { id: "7", nome: "Maria Exemplo", documento: "***.982.247-**", contratos: [contrato] };
const ficha = { cliente: { nome: "Maria Exemplo", documento: "***.982.247-**" }, contratos: [contrato], faturas: { total: 0, itens: [] }, chamados: null, ordens: [], consulta: instante };
const leitor = vi.fn();
let conversa: Record<string, unknown>;

type Rota = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
const chamar = (rota: Rota, corpo?: unknown, headers: Record<string, string> = {}, busca = "") =>
  rota(new Request("http://localhost/" + busca, {
    method: corpo === undefined ? "GET" : "POST", ...(corpo === undefined ? {} : { body: JSON.stringify(corpo) }),
    headers: { "x-isp-contato": contact, "x-isp-revisao": "1", ...headers },
  }), { params: Promise.resolve({ id }) });
const ultima = () => { const [url, init] = leitor.mock.calls.at(-1)!; return { url: url as string, h: (init as RequestInit).headers as Record<string, string> }; };

beforeEach(() => {
  Object.assign(banco, { vinculo: null, telefone: "+5521999990001", copia: null });
  conversa = { contact_id: contact, status: "open", current_demanda_id: null, service_revision: 1, contato_pessoal: false };
  vi.stubEnv("ISP_LEITURA_JSON", JSON.stringify([{ organization_id: org, port: 18000, secret: "x".repeat(48) }]));
  vi.stubGlobal("fetch", leitor);
  vi.mocked(requireRole).mockResolvedValue({ ok: true, user: { id: user, idioma: "pt-BR" }, org: { orgId: org, role: "agent" } } as never);
  vi.mocked(createClient).mockResolvedValue({ from: (tabela: string) => {
    const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: tabela === "contacts" ? { is_anonymized: false } : conversa, error: null }) };
    return q;
  } } as never);
  leitor.mockImplementation(async (url: string) => Response.json(url.endsWith("/identificar") ? { clientes: [achado], consulta: instante } : ficha));
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it("sem vínculo, procura pelo telefone e devolve recibo no lugar do código do ERP", async () => {
  const res = await chamar(GET);
  const { data } = await res.json();
  expect(res.headers.get("Cache-Control")).toContain("no-store");
  expect(ultima()).toMatchObject({ url: "http://127.0.0.1:18000/v1/identificar", h: { "X-Phone": "5521999990001" } });
  expect(data).toMatchObject({ estado: "nao_identificado", respondeu: true, sugestoes: [{ nome: "Maria Exemplo" }] });
  expect(data.sugestoes[0].id).toBeUndefined();
  expect(banco.gravado).not.toHaveBeenCalled();
});

it("telefone de outro país não vira busca, e ERP mudo não vira cliente inexistente", async () => {
  banco.telefone = "+351912345678";
  expect((await (await chamar(GET)).json()).data).toEqual({ estado: "nao_identificado", sugestoes: [], respondeu: true });
  expect(leitor).not.toHaveBeenCalled();
  banco.telefone = "+5521999990001";
  leitor.mockRejectedValueOnce(new Error("fora do ar"));
  expect((await (await chamar(GET)).json()).data).toMatchObject({ respondeu: false });
});

it("procura pelo documento sem deixar rastro dele, e o recibo grava o vínculo", async () => {
  const res = await chamar(POST, { documento: CPF });
  const { data } = await res.json();
  expect(ultima().h["X-Document"]).toBe("52998224725");
  expect(ultima().url).not.toContain("529");
  expect(JSON.stringify(vi.mocked(audit).mock.calls)).not.toMatch(/529|Maria/);
  expect((await chamar(PUT, { recibo: data.candidatos[0].recibo })).status).toBe(200);
  expect(banco.gravado).toHaveBeenCalledWith(expect.objectContaining({ contact_id: contact, organization_id: org, customer_id: "7", confirmed_by: user }));
  expect(vi.mocked(audit).mock.calls.map((c) => c[0].action)).toEqual(["isp.subscriber_searched", "isp.subscriber_linked"]);
});

it("recusa documento inválido, recibo forjado e excesso de buscas sem ir ao ERP", async () => {
  expect((await chamar(POST, { documento: "111.111.111-11" })).status).toBe(422);
  expect((await chamar(POST, { documento: CPF, customer_id: "8" })).status).toBe(422);
  expect((await chamar(PUT, { recibo: "8.9999999999999." + "a".repeat(43) })).status).toBe(409);
  vi.mocked(checkRateLimit).mockResolvedValueOnce({ allowed: false } as never);
  expect((await chamar(POST, { documento: CPF })).status).toBe(429);
  expect(leitor).not.toHaveBeenCalled();
  expect(banco.gravado).not.toHaveBeenCalled();
});

it("com vínculo, devolve a ficha do cliente confirmado e recusa campo que não conhece", async () => {
  banco.vinculo = "7";
  const res = await chamar(GET);
  expect(ultima()).toMatchObject({ url: expect.stringContaining("/v1/assinante"), h: { "X-Customer": "7" } });
  expect((await res.json()).data).toMatchObject({ estado: "identificado", assinante: { chamados: null } });
  leitor.mockResolvedValueOnce(Response.json({ ...ficha, senha: "vazou" }));
  expect((await chamar(GET)).status).toBe(503);
  leitor.mockResolvedValueOnce(new Response(null, { status: 404 }));
  const sumiu = await chamar(GET);
  expect([sumiu.status, (await sumiu.json()).error.code]).toEqual([404, "isp_subscriber_not_found"]);
});

it("diz de onde veio a ficha: a cópia do CRM ou o provedor, que só é chamado quando pedido", async () => {
  banco.vinculo = "7";
  banco.copia = {
    customer_id: "7", nome: "Maria Exemplo", documento_mascarado: "***.982.247-**", contratos: [],
    financeiro: { titulos_abertos: 0, atualizado: Math.floor(Date.now() / 1000), faturas: [] },
    rede: { logins_ativos: 0, online: 0, atualizado: 1 }, coletado_em: new Date(Date.now() - 1000).toISOString(),
  };
  expect((await (await chamar(GET)).json()).data).toMatchObject({ estado: "identificado", origem: "espelho" });
  expect(leitor).not.toHaveBeenCalled();
  expect((await (await chamar(GET, undefined, {}, "?ao_vivo=1")).json()).data).toMatchObject({ estado: "identificado", origem: "provedor" });
  expect(ultima().url).toContain("/v1/assinante");
});

it("a falha do provedor deixa o motivo no log, sem dado do cliente", async () => {
  const log = vi.spyOn(logger, "error").mockImplementation(() => undefined);
  banco.vinculo = "7";
  leitor.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await chamar(GET);
  leitor.mockResolvedValueOnce(Response.json({ ...ficha, cliente: { nome: 5, documento: "Maria" }, "senha-vazada": 1 }));
  await chamar(GET);
  leitor.mockRejectedValueOnce(new DOMException("x", "TimeoutError"));
  await chamar(GET);
  expect(log.mock.calls.map((c) => (c[1] as { causa: string }).causa))
    .toEqual(["leitor: status 503", "leitor: resposta fora do contrato", "leitor: prazo esgotado"]);
  expect(JSON.stringify(log.mock.calls)).not.toMatch(/Maria|senha-vazada/);
  log.mockRestore();
});

it("desfaz só o vínculo deste contato nesta organização", async () => {
  expect((await chamar(DELETE, {})).status).toBe(200);
  expect(banco.apagado).toHaveBeenCalledWith({ organization_id: org, contact_id: contact });
});

it("token, contato trocado, revisão antiga, suporte e conversa encerrada não passam", async () => {
  for (const h of [{ authorization: "Bearer dsk_x" }, { "x-isp-contato": id }, { "x-isp-revisao": "8" }] as Record<string, string>[]) {
    for (const rota of [GET, POST, PUT, DELETE, SEGUNDA_VIA] as Rota[]) expect((await chamar(rota, rota === GET ? undefined : {}, h)).status).toBe(404);
  }
  conversa.status = "closed";
  expect((await chamar(GET)).status).toBe(404);
  conversa.status = "open";
  vi.mocked(requireSupportWrite).mockResolvedValue(new Response(null, { status: 403 }) as never);
  for (const rota of [POST, PUT, DELETE, SEGUNDA_VIA] as Rota[]) expect((await chamar(rota, { documento: CPF })).status).toBe(403);
  vi.mocked(requireSupportWrite).mockResolvedValue(null as never);
  expect(leitor).not.toHaveBeenCalled();
});

it("segunda via: só do cliente confirmado, na forma pedida, com Pix conferido", async () => {
  const pedir = () => chamar(SEGUNDA_VIA, { fatura: "2", forma: "boleto" });
  expect((await pedir()).status).toBe(404);
  expect(leitor).not.toHaveBeenCalled();
  banco.vinculo = "7";
  leitor.mockResolvedValueOnce(Response.json({ forma: "boleto", nome: "fatura-2.pdf", pdf: "JVBERg==" }));
  expect((await pedir()).status).toBe(200);
  expect(ultima().h).toMatchObject({ "X-Customer": "7", "X-Invoice": "2", "X-Kind": "boleto" });
  leitor.mockResolvedValueOnce(Response.json({ forma: "pix", codigo: "0".repeat(40) }));
  expect((await chamar(SEGUNDA_VIA, { fatura: "2", forma: "pix" })).status).toBe(503);
  leitor.mockResolvedValueOnce(new Response(null, { status: 404 }));
  expect((await pedir()).status).toBe(409);
});
