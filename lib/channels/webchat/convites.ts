/**
 * O link pessoal do chat no site: o atendente manda, o cliente continua a conversa na web.
 *
 * O token vai no FRAGMENTO da URL (`/chat/<chave>#c=<token>`): não chega ao servidor na abertura,
 * então não entra em log de proxy nem é gasto pela prévia de link do aplicativo de mensagens. O
 * banco guarda só o hash.
 *
 * Uso ÚNICO: quem abre primeiro fica com a conversa naquele aparelho. Aberto de novo em outro, o
 * link não mostra nada; o atendente gera outro. Um link novo aberto em outro aparelho LEVA a
 * conversa para ele, porque há uma conversa por contato nesta conexão.
 *
 * O cliente é de service role: toda consulta filtra `organization_id` à mão.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { logger } from "@/lib/logger";

import { conversaDoVisitante } from "./eventos";
import { abrirConversaDoVisitante } from "./ingest";

const VALIDADE_MS = 7 * 24 * 60 * 60 * 1000;

/** 32 bytes em base64url. */
export const FORMATO_DO_CONVITE = /^[A-Za-z0-9_-]{43}$/;

const hashDo = (token: string) => createHash("sha256").update(token).digest("hex");

export interface CriarConviteParams {
  organizationId: string;
  channelSessionId: string;
  contactId: string;
  conversationId: string;
  criadoPor: string;
  agora: Date;
}

/** Cria o convite e devolve o token, que só existe aqui: no banco fica o hash. */
export async function criarConvite(
  admin: SupabaseClient,
  p: CriarConviteParams,
): Promise<{ id: string; token: string; expiraEm: Date }> {
  const token = randomBytes(32).toString("base64url");
  const expiraEm = new Date(p.agora.getTime() + VALIDADE_MS);
  const { data, error } = await admin
    .from("webchat_convites")
    .insert({
      organization_id: p.organizationId,
      channel_session_id: p.channelSessionId,
      contact_id: p.contactId,
      origin_conversation_id: p.conversationId,
      token_hash: hashDo(token),
      expires_at: expiraEm.toISOString(),
      created_by: p.criadoPor,
    })
    .select("id")
    .single();
  if (error || !data) throw new Error(`webchat_convite_insert_failed: ${error?.code ?? ""}`.trim());
  return { id: (data as { id: string }).id, token, expiraEm };
}

export type ResultadoDoConvite =
  /** `visitanteId` é o deste convite: a sessão passa a ser dele. */
  { estado: "aceito" | "ja_e_seu"; visitanteId: string } | { estado: "invalido" };

export interface ResgatarConviteParams {
  organizationId: string;
  channelSessionId: string;
  token: string;
  /** O visitante do token que o navegador já tinha, conferido pela rota. */
  visitanteAtual: string | null;
  agora: Date;
}

interface Convite {
  id: string;
  contact_id: string;
  origin_conversation_id: string | null;
}

/**
 * Troca o convite pela conversa do contato. O UPDATE condicional decide quem abriu primeiro.
 * Convite vencido, usado por outro aparelho ou de contato que saiu do CRM: `invalido`.
 */
export async function resgatarConvite(
  admin: SupabaseClient,
  p: ResgatarConviteParams,
): Promise<ResultadoDoConvite> {
  const hash = hashDo(p.token);
  const visitanteId = randomUUID();
  const { data, error } = await admin
    .from("webchat_convites")
    .update({ used_at: p.agora.toISOString(), visitante_id: visitanteId })
    .eq("organization_id", p.organizationId)
    .eq("channel_session_id", p.channelSessionId)
    .eq("token_hash", hash)
    .is("used_at", null)
    .gt("expires_at", p.agora.toISOString())
    .select("id, contact_id, origin_conversation_id")
    .maybeSingle();
  if (error) throw new Error("webchat_convite_resgate_failed");
  const convite = data as Convite | null;
  if (!convite) return jaResgatado(admin, p, hash);

  try {
    if (!(await contatoVivo(admin, p.organizationId, convite.contact_id))) return { estado: "invalido" };
    const conversationId = await abrirConversaDoVisitante(admin, {
      organizationId: p.organizationId,
      contactId: convite.contact_id,
      channelSessionId: p.channelSessionId,
      visitanteId,
    });
    await herdarAtendente(admin, p.organizationId, convite.origin_conversation_id, conversationId);
    return { estado: "aceito", visitanteId };
  } catch (erro) {
    // A conversa não abriu: devolve o link, senão a pessoa perde o único uso num erro nosso.
    await admin
      .from("webchat_convites")
      .update({ used_at: null, visitante_id: null })
      .eq("organization_id", p.organizationId)
      .eq("id", convite.id);
    throw erro;
  }
}

/** O mesmo aparelho abriu o link outra vez, e a conversa ainda é dele. */
async function jaResgatado(
  admin: SupabaseClient,
  p: ResgatarConviteParams,
  hash: string,
): Promise<ResultadoDoConvite> {
  if (!p.visitanteAtual) return { estado: "invalido" };
  const { data, error } = await admin
    .from("webchat_convites")
    .select("id")
    .eq("organization_id", p.organizationId)
    .eq("channel_session_id", p.channelSessionId)
    .eq("token_hash", hash)
    .eq("visitante_id", p.visitanteAtual)
    .maybeSingle();
  if (error) throw new Error("webchat_convite_lookup_failed");
  if (!data) return { estado: "invalido" };
  const conversa = await conversaDoVisitante(admin, { ...p, visitanteId: p.visitanteAtual });
  return conversa ? { estado: "ja_e_seu", visitanteId: p.visitanteAtual } : { estado: "invalido" };
}

async function contatoVivo(admin: SupabaseClient, organizationId: string, contactId: string): Promise<boolean> {
  const { data, error } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("id", contactId)
    .eq("is_anonymized", false)
    .is("is_merged_into", null)
    .maybeSingle();
  if (error) throw new Error("webchat_contact_lookup_failed");
  return data !== null;
}

/**
 * Quem atendia segue atendendo: a conversa nova, se está sem dono, vai para o atendente da conversa
 * de origem. Falha aqui não impede o cliente de conversar; a conversa fica na fila.
 */
async function herdarAtendente(
  admin: SupabaseClient,
  organizationId: string,
  origemId: string | null,
  conversationId: string,
): Promise<void> {
  if (!origemId) return;
  const { data } = await admin
    .from("conversations")
    .select("assigned_to_user_id")
    .eq("organization_id", organizationId)
    .eq("id", origemId)
    .maybeSingle();
  const atendente = (data as { assigned_to_user_id: string | null } | null)?.assigned_to_user_id;
  if (!atendente) return;
  const { error } = await admin.rpc("fn_conversation_assign" as never, {
    p_organization_id: organizationId,
    p_conversation_id: conversationId,
    p_to_user_id: atendente,
    p_reason: "transfer",
    p_expected_assignee: null,
    p_enforce_expected: true,
    p_negocio_so_sem_dono: true,
  } as never);
  if (error) {
    logger.warn("webchat: a conversa do link não herdou o atendente; fica na fila", {
      rota: "webchat_convite",
      codigo: error.code ?? null,
    });
  }
}
