/**
 * GET /api/v1/conversations/[id]/atendimentos — o protocolo do atendimento atual e
 * o histórico do contato, do mais recente para o mais antigo.
 *
 * `atendimentos` é tabela só do servidor: quem decide o que a pessoa enxerga é a
 * RLS de `conversations`, lida com o client DELA. Só depois o client de serviço
 * lê os atendimentos daquelas conversas, com a organização filtrada à mão.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { conversaForaDoAlcance } from "@/lib/inbox/conversa-ao-alcance";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

const LIMITE = 30;

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;

  const { id } = await ctx.params;
  if (!z.uuid().safeParse(id).success) {
    return fail("not_found", t("Conversa não encontrada."), 404, { requestId });
  }
  const supabase = await createClient();
  const foraDoAlcance = await conversaForaDoAlcance(
    supabase,
    { organizationId: orgId, actor: { type: "user", id: authz.user.id } },
    id,
    { requestId, t },
  );
  if (foraDoAlcance) return foraDoAlcance;

  const { data: conversa, error: erroDaConversa } = await supabase
    .from("conversations")
    .select("id, contact_id")
    .eq("organization_id", orgId)
    .eq("id", id)
    .maybeSingle();
  if (erroDaConversa) return fail("internal_error", t("Erro ao ler a conversa."), 500, { requestId });
  if (!conversa) return fail("not_found", t("Conversa não encontrada."), 404, { requestId });

  let ids = [id];
  if (conversa.contact_id) {
    const { data: doContato, error } = await supabase
      .from("conversations")
      .select("id")
      .eq("organization_id", orgId)
      .eq("contact_id", conversa.contact_id)
      .order("last_message_at", { ascending: false, nullsFirst: false })
      .limit(LIMITE);
    if (error) return fail("internal_error", t("Erro ao ler a conversa."), 500, { requestId });
    ids = [...new Set([id, ...(doContato ?? []).map((c) => c.id as string)])];
  }

  const { data, error } = await createAdminClient()
    .from("atendimentos")
    .select("id, conversation_id, protocolo, started_at, closed_at, close_reason, closed_kind, assigned_to_user_id, sector_id")
    .eq("organization_id", orgId)
    .in("conversation_id", ids)
    .order("started_at", { ascending: false })
    .limit(LIMITE);
  if (error) return fail("internal_error", error.message, 500, { requestId });

  const linhas = data ?? [];
  const nomes = await nomesDosAtendentes(orgId, linhas.map((a) => a.assigned_to_user_id));
  return ok(
    linhas.map((a) => ({
      ...a,
      assigned_to_user_name: a.assigned_to_user_id ? (nomes.get(a.assigned_to_user_id) ?? null) : null,
    })),
    { requestId },
  );
}
