/**
 * QUEM PODE LER A FICHA DO ASSINANTE, e de qual atendimento. Porta única das rotas do provedor.
 *
 * Exclusivo de sessão humana: nenhuma autoridade implícita para agentes ou tokens. O contato e a
 * revisão do atendimento vêm da tela só para serem CONFERIDOS com o banco; `aindaVale()` confere de
 * novo depois da consulta, e resposta que chegou tarde é descartada.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";

import { fail } from "@/lib/api/wrappers";
import { assertCurrentServiceBoundary, type CurrentServiceBoundary } from "@/lib/atendimento/fronteira";
import { requireRole } from "@/lib/auth/require-role";
import type { Idioma } from "@/lib/i18n/idiomas";
import { conferirOrgNaLeitura } from "@/lib/inbox/autorizacao-da-leitura";
import { COLUNAS_DA_MARCA, marcaPermite } from "@/lib/inbox/pessoal";
import { acessoIsp, type AcessoIsp } from "@/lib/isp/acesso";
import { createClient } from "@/lib/supabase/server";

export interface ContextoIsp {
  ok: true;
  requestId: string;
  acesso: AcessoIsp;
  orgId: string;
  userId: string;
  idioma: Idioma;
  contactId: string;
  conversationId: string;
  aindaVale: () => Promise<boolean>;
  negar: () => Response;
}

const uuid = z.string().uuid();

export async function contextoIsp(
  req: Request,
  params: Promise<{ id: string }>,
): Promise<ContextoIsp | { ok: false; response: Response }> {
  const requestId = randomUUID();
  const negar = () => fail("not_found", "Ficha indisponível.", 404, { requestId });
  const recusa = (response: Response) => ({ ok: false as const, response });
  if (req.headers.has("authorization")) return recusa(negar());
  const auth = await requireRole("agent", { requestId, resource: "conversations" });
  if (!auth.ok) return recusa(auth.response);
  const { org, user } = auth;
  const orgId = org.orgId;
  const acesso = acessoIsp(orgId, user.id);
  if (!acesso || user.support || !["agent","manager","admin"].includes(org.role)) return recusa(negar());
  const conflito = conferirOrgNaLeitura(req, orgId, requestId);
  if (conflito) return recusa(conflito);
  const { id } = await params;
  const contato = req.headers.get("x-isp-contato");
  const revisao = req.headers.get("x-isp-revisao");
  if (!uuid.safeParse(id).success || !contato || !uuid.safeParse(contato).success) return recusa(negar());

  const db = await createClient();
  async function fronteira(): Promise<CurrentServiceBoundary | null> {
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

  const antes = await fronteira();
  const confere = (agora: CurrentServiceBoundary | null) => {
    try { assertCurrentServiceBoundary(antes, agora); return true; } catch { return false; }
  };
  if (!antes || !confere(antes)) return recusa(negar());
  return {
    ok: true, requestId, acesso, orgId, userId: user.id, idioma: user.idioma, contactId: antes.contact_id,
    conversationId: id, negar, aindaVale: async () => confere(await fronteira()),
  };
}

/** Dado do ERP não fica em cache nenhum, nem no do navegador. */
export function semCache(resposta: Response): Response {
  resposta.headers.set("Cache-Control", "private, no-store");
  return resposta;
}
