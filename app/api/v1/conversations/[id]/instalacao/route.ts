import { randomUUID } from "node:crypto";
import { z } from "zod";
import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { createClient } from "@/lib/supabase/server";
import { COLUNAS_DA_MARCA, marcaPermite } from "@/lib/inbox/pessoal";
import { conferirOrgNaLeitura } from "@/lib/inbox/autorizacao-da-leitura";
import { assertCurrentServiceBoundary, type CurrentServiceBoundary } from "@/lib/atendimento/fronteira";
import { acessoIsp } from "@/lib/isp/acesso";
import { validarFicha } from "@/lib/isp/ficha";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Exclusivo de sessão humana. Nenhuma autoridade implícita para agentes ou tokens MCP.
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const requestId = randomUUID();
  const negar = () => fail("not_found", "Ficha indisponível.", 404, { requestId });
  if (req.headers.has("authorization")) return negar();
  const auth = await requireRole("agent", { requestId, resource: "conversations" });
  if (!auth.ok) return auth.response;
  const { org, user } = auth;
  const orgId = org.orgId;
  const acesso = acessoIsp(orgId, user.id);
  if (!acesso || user.support || !["agent","manager","admin"].includes(org.role)) return negar();
  const conflito = conferirOrgNaLeitura(req, orgId, requestId);
  if (conflito) return conflito;
  const { id } = await ctx.params;
  const contrato = req.headers.get("x-isp-contrato");
  const contato = req.headers.get("x-isp-contato");
  const revisao = req.headers.get("x-isp-revisao");
  if (!z.string().uuid().safeParse(id).success || !contato || !z.string().uuid().safeParse(contato).success ||
      (contrato !== null && !/^[1-9]\d{0,14}$/.test(contrato))) return negar();

  const db = await createClient();
  async function contexto(): Promise<CurrentServiceBoundary | null> {
    const { data: c, error } = await db.from("conversations")
      .select(`contact_id, service_revision, current_demanda_id, status, ${COLUNAS_DA_MARCA}`)
      .eq("organization_id", orgId).eq("id", id).maybeSingle();
    if (error || !c || !c.contact_id || c.contact_id !== contato || String(c.service_revision) !== revisao ||
        !marcaPermite({ type: "user", id: user.id }, c)) return null;
    const contatoAtual = await db.from("contacts").select("is_anonymized")
      .eq("organization_id", orgId).eq("id", c.contact_id).maybeSingle();
    if (contatoAtual.error || contatoAtual.data?.is_anonymized !== false) return null;
    let revisaoDemanda: number | null = null;
    if (c.current_demanda_id) {
      const demanda = await db.from("demandas").select("revision, fechada_em")
        .eq("organization_id", orgId).eq("contact_id", c.contact_id).eq("id", c.current_demanda_id).maybeSingle();
      if (demanda.error || !demanda.data || demanda.data.fechada_em) return null;
      revisaoDemanda = demanda.data.revision;
    }
    return { organization_id: orgId, conversation_id: id, contact_id: c.contact_id,
      service_revision: c.service_revision, status: c.status, demanda_id: c.current_demanda_id,
      demanda_revision: revisaoDemanda, demanda_fechada_em: null };
  }

  const antes = await contexto();
  if (!antes) return negar();
  try { assertCurrentServiceBoundary(antes, antes); } catch { return negar(); }
  try {
    const res = await fetch(`http://127.0.0.1:${acesso.port}/v1/instalacao`, {
      method: "GET", cache: "no-store", redirect: "error",
      signal: AbortSignal.any([req.signal, AbortSignal.timeout(11000)]),
      headers: { Authorization: "Bearer " + acesso.secret, "X-Organization": orgId,
        "X-Contact": antes.contact_id, ...(contrato ? { "X-Contract": contrato } : {}) },
    });
    if (res.status === 404) return negar();
    if (!res.ok) throw Error("leitor");
    const data = validarFicha(await res.json(), contrato);
    try { assertCurrentServiceBoundary(antes, await contexto()); } catch { return negar(); }
    const resposta = ok(data, { requestId });
    resposta.headers.set("Cache-Control", "private, no-store");
    return resposta;
  } catch {
    return fail("isp_unavailable", "Consulta indisponível. Tente novamente.", 503, { requestId });
  }
}
