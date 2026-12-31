import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, expect, it } from "vitest";

import { documentoDaConversa, titularUnico, vincularPeloDocumento } from "./documento-da-conversa";

const t = Date.parse("2026-12-31T15:00:00Z");
const ha = (s: number) => new Date(t - s * 1000).toISOString();
const alvo = { orgId: "org", conversationId: "conv", contactId: "contato" };
const A = "529.982.247-25", B = "111.444.777-35", C = "390.533.447-05", D = "123.456.789-09";
let conversa: Record<string, unknown> | null, vinculo: string | null, desfeito: string | null;
let mensagens: { body: string | null; type: string; media_derived_text: string | null; sent_at: string }[];
let filtros: Record<string, Record<string, unknown>>;

const banco = {
  from: (tabela: string) => {
    const f: Record<string, unknown> = (filtros[tabela] = {});
    const q = {
      select: () => q, order: () => q, eq: (k: string, v: unknown) => { f[k] = v; return q; },
      is: (k: string, v: unknown) => { f[k] = v; return q; }, gte: (k: string, v: unknown) => { f["desde:" + k] = v; return q; },
      limit: () => q,
      maybeSingle: async () => ({
        error: null,
        data: tabela === "conversations" ? conversa : tabela === "isp_vinculos" ? vinculo && { confirmed_at: vinculo } : desfeito && { created_at: desfeito },
      }),
      then: (ok: (r: unknown) => void) => ok({ data: mensagens, error: null }),
    };
    return q;
  },
} as unknown as SupabaseClient;
const ler = () => documentoDaConversa(banco, alvo, t);
const texto = (body: string, s: number) => ({ body, type: "text", media_derived_text: null, sent_at: ha(s) });

beforeEach(() => {
  filtros = {};
  conversa = { service_started_at: ha(3600), is_group: false, assigned_to_user_id: "u1", assignee_kind: "user", bot_silenced_until: "infinity", active_ai_agent_id: null };
  vinculo = desfeito = null;
  mensagens = [texto("obrigado", 5), texto(`meu cpf é ${A}`, 10)];
});

it("vale o último documento recebido neste atendimento", async () => {
  expect(await ler()).toEqual({ documento: "52998224725", em: ha(10), pendente: true, aguardarAgente: false, vinculadoEm: null });
  expect(filtros.messages).toMatchObject({ organization_id: "org", conversation_id: "conv", direction: "inbound", revoked_at: null, "desde:sent_at": ha(3600) });
  mensagens.unshift({ body: null, type: "audio", media_derived_text: `é ${B}`, sent_at: ha(2) });
  expect((await ler()).documento).toBe("11144477735");
  mensagens = [texto("111.111.111-11 e 4399999", 1)];
  expect((await ler()).pendente).toBe(false);
});

it("documento de terceiros em série, grupo e atendimento não iniciado não identificam", async () => {
  mensagens = [A, B, C, D].map((d, i) => texto(d, i));
  expect((await ler()).pendente).toBe(false);
  mensagens = [texto(A, 1)];
  conversa!.is_group = true;
  expect((await ler()).documento).toBeNull();
  Object.assign(conversa!, { is_group: false, service_started_at: null });
  expect((await ler()).documento).toBeNull();
});

it("só documento mais novo que a identificação, ou que o Alterar cliente, conta", async () => {
  vinculo = ha(5);
  expect(await ler()).toMatchObject({ pendente: false, vinculadoEm: ha(5) });
  vinculo = ha(20);
  expect((await ler()).pendente).toBe(true);
  vinculo = null;
  desfeito = ha(5);
  expect((await ler()).pendente).toBe(false);
  expect(filtros.api_audit_log).toMatchObject({ organization_id: "org", resource_id: "contato", action: "isp.subscriber_unlinked" });
  desfeito = ha(20);
  expect((await ler()).pendente).toBe(true);
});

it("com o agente no comando, a tela espera; passou o prazo ou alguém assumiu, identifica", async () => {
  const comAgente = { assigned_to_user_id: null, assignee_kind: null, bot_silenced_until: null, active_ai_agent_id: "a1" };
  Object.assign(conversa!, comAgente);
  expect((await ler()).aguardarAgente).toBe(true);
  conversa!.bot_silenced_until = "infinity";
  expect((await ler()).aguardarAgente).toBe(false);
  Object.assign(conversa!, comAgente, { assigned_to_user_id: "u1" });
  expect((await ler()).aguardarAgente).toBe(false);
  Object.assign(conversa!, comAgente);
  mensagens = [texto(A, 91)];
  expect(await ler()).toMatchObject({ pendente: true, aguardarAgente: false });
});

it("cadastro repetido: só o único com contrato ativo", () => {
  const c = (id: string, status: "ativo" | "inativo") => ({ id, nome: "", documento: "", contratos: [{ id: "1", local: "", plano: "", status, internet: "ativa" as const }] });
  expect(titularUnico([c("1", "inativo"), c("2", "ativo")])?.id).toBe("2");
  expect(titularUnico([c("1", "ativo"), c("2", "ativo")])).toBeNull();
  expect(titularUnico([c("1", "inativo")])?.id).toBe("1");
  expect(titularUnico([])).toBeNull();
});

it("não passa por cima de quem identificou durante a consulta", async () => {
  const gravar = (trocadas: number, codigo?: string) => {
    const feito: string[] = [];
    const q = {
      update: () => { feito.push("update"); return q; }, eq: () => q, lt: (k: string, v: string) => { feito.push(`${k}<${v}`); return q; },
      select: async () => ({ data: Array(trocadas).fill({}), error: null }),
      insert: async () => { feito.push("insert"); return { error: codigo ? { code: codigo } : null }; },
    };
    return vincularPeloDocumento({ from: () => q } as unknown as SupabaseClient, { orgId: "org", contactId: "c", customerId: "7", documentoEm: ha(10) })
      .then((ok) => ({ ok, feito }));
  };
  expect(await gravar(1)).toEqual({ ok: true, feito: ["update", `confirmed_at<${ha(10)}`] });
  expect(await gravar(0)).toMatchObject({ ok: true, feito: expect.arrayContaining(["insert"]) });
  expect(await gravar(0, "23505")).toMatchObject({ ok: false });
  await expect(gravar(0, "42501")).rejects.toMatchObject({ code: "42501" });
});
