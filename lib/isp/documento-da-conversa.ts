/**
 * O CPF OU CNPJ QUE O CLIENTE ESCREVEU NESTE ATENDIMENTO, para a ficha abrir sem o atendente copiar.
 *
 * Mesma regra do agente (`identificarTitular`): só mensagem recebida, só depois do início do
 * atendimento, e vale o último documento. O número não sai do servidor: a tela recebe só a hora.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import type { Achado } from "@/lib/isp/assinante";
import { documentosNoTexto } from "@/lib/isp/documento";

/** Documentos diferentes por atendimento. Acima disso é consulta de terceiros, não identificação. */
export const MAX_DOCUMENTOS = 3;
/** Enquanto o agente atende, a identificação é dele. Sem resposta neste prazo, a tela identifica. */
export const ESPERA_DO_AGENTE_MS = 90_000;

export interface DocumentoDaConversa {
  documento: string | null;
  /** Hora da mensagem em que ele apareceu por último. */
  em: string | null;
  /** O documento é mais novo que a última decisão: identificação salva ou desfeita. */
  pendente: boolean;
  aguardarAgente: boolean;
  vinculadoEm: string | null;
}

type Conversa = {
  service_started_at: string | null; is_group: boolean; assigned_to_user_id: string | null;
  assignee_kind: string | null; bot_silenced_until: string | null; active_ai_agent_id: string | null;
};
type Mensagem = { body: string | null; type: string; media_derived_text: string | null; sent_at: string };

/** `infinity` não é data para o JavaScript: silêncio sem fim continua sendo silêncio. */
const silenciada = (ate: string | null, agora: number) => ate !== null && !(Date.parse(ate) <= agora);

export async function documentoDaConversa(
  admin: SupabaseClient, alvo: { orgId: string; conversationId: string; contactId: string }, agora = Date.now(),
): Promise<DocumentoDaConversa> {
  const [conversa, vinculo] = await Promise.all([
    admin.from("conversations")
      .select("service_started_at, is_group, assigned_to_user_id, assignee_kind, bot_silenced_until, active_ai_agent_id")
      .eq("organization_id", alvo.orgId).eq("id", alvo.conversationId).maybeSingle(),
    admin.from("isp_vinculos").select("confirmed_at")
      .eq("organization_id", alvo.orgId).eq("contact_id", alvo.contactId).maybeSingle(),
  ]);
  if (conversa.error) throw conversa.error;
  if (vinculo.error) throw vinculo.error;
  const c = conversa.data as Conversa | null;
  const vinculadoEm = (vinculo.data as { confirmed_at: string } | null)?.confirmed_at ?? null;
  const nada = { documento: null, em: null, pendente: false, aguardarAgente: false, vinculadoEm };
  if (!c || c.is_group || !c.service_started_at) return nada;

  const { data, error } = await admin.from("messages").select("body, type, media_derived_text, sent_at")
    .eq("organization_id", alvo.orgId).eq("conversation_id", alvo.conversationId)
    .eq("direction", "inbound").is("revoked_at", null).gte("sent_at", c.service_started_at)
    .order("sent_at", { ascending: false }).order("id", { ascending: false }).limit(200);
  if (error) throw error;
  const lidos = ((data ?? []) as Mensagem[]).flatMap((m) =>
    documentosNoTexto([m.body, m.type === "audio" ? m.media_derived_text : null].filter(Boolean).join(" "))
      .reverse().map((documento) => ({ documento, em: m.sent_at })));
  const ultimo = lidos[0];
  if (!ultimo) return nada;

  // "Alterar cliente" apaga a identificação. O mesmo documento, já na conversa, não pode refazê-la.
  let recusadoEm: string | null = null;
  if (vinculadoEm === null) {
    const saida = await admin.from("api_audit_log").select("created_at")
      .eq("organization_id", alvo.orgId).eq("resource_type", "contact").eq("resource_id", alvo.contactId)
      .eq("action", "isp.subscriber_unlinked").order("created_at", { ascending: false }).limit(1).maybeSingle();
    if (saida.error) throw saida.error;
    recusadoEm = (saida.data as { created_at: string } | null)?.created_at ?? null;
  }
  const decididoEm = vinculadoEm ?? recusadoEm;
  const pendente = new Set(lidos.map((l) => l.documento)).size <= MAX_DOCUMENTOS &&
    (decididoEm === null || Date.parse(decididoEm) < Date.parse(ultimo.em));
  const comAgente = c.active_ai_agent_id !== null && c.assigned_to_user_id === null &&
    c.assignee_kind !== "user" && !silenciada(c.bot_silenced_until, agora);
  return {
    ...ultimo, pendente, vinculadoEm,
    aguardarAgente: pendente && comAgente && agora - Date.parse(ultimo.em) < ESPERA_DO_AGENTE_MS,
  };
}

/** Cadastro repetido é comum no IXC: vale o único que tem contrato ativo. Dúvida é do atendente. */
export function titularUnico(clientes: Achado[]): Achado | null {
  const ativos = clientes.filter((c) => c.contratos.some((k) => k.status === "ativo"));
  const escolha = ativos.length === 1 ? ativos : clientes;
  return escolha.length === 1 ? escolha[0]! : null;
}

/**
 * Grava o titular só se nada mais novo que a mensagem foi salvo antes: o agente ou outra pessoa pode ter
 * identificado durante a consulta, e a escolha deles não pode ser desfeita. `false` = já havia uma.
 */
export async function vincularPeloDocumento(
  admin: SupabaseClient, v: { orgId: string; contactId: string; customerId: string; documentoEm: string },
): Promise<boolean> {
  const linha = { customer_id: v.customerId, confirmed_by: null, confirmed_at: new Date().toISOString() };
  const trocado = await admin.from("isp_vinculos").update(linha)
    .eq("organization_id", v.orgId).eq("contact_id", v.contactId).lt("confirmed_at", v.documentoEm).select("contact_id");
  if (trocado.error) throw trocado.error;
  if (trocado.data.length > 0) return true;
  const novo = await admin.from("isp_vinculos").insert({ ...linha, organization_id: v.orgId, contact_id: v.contactId });
  if (novo.error && novo.error.code !== "23505") throw novo.error;
  return !novo.error;
}
