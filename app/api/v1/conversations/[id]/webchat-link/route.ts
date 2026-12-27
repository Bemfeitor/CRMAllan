/**
 * POST /api/v1/conversations/[id]/webchat-link — o link pessoal para continuar no chat web.
 *
 * Só GERA o link. Quem o manda ao cliente é o atendente, pelo compositor: nada sai daqui sozinho.
 * O token aparece nesta resposta e em nenhum outro lugar (`lib/channels/webchat/convites.ts`).
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { linkDireto } from "@/lib/channels/webchat/codigo-para-colar";
import { acharConexaoDoChat } from "@/lib/channels/webchat/conexao";
import { criarConvite } from "@/lib/channels/webchat/convites";
import { chatNoSiteLigado } from "@/lib/channels/webchat/modulo";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { conversaForaDoAlcance } from "@/lib/inbox/conversa-ao-alcance";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { basePublicaDaInstalacao } from "@/lib/webhooks/url-publica";

export const dynamic = "force-dynamic";

const LIMITE_POR_MINUTO = 20;

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const { id: conversationId } = await ctx.params;
  const authz = await requireRole("agent", { requestId, resource: "conversation_webchat_link" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const organizationId = authz.org.orgId;

  const db = await createClient();
  const foraDoAlcance = await conversaForaDoAlcance(
    db,
    { organizationId, actor: { type: "user", id: authz.user.id, role: authz.org.role } },
    conversationId,
    { requestId, t },
  );
  if (foraDoAlcance) return foraDoAlcance;

  const teto = await checkRateLimit(`webchat:link:${authz.user.id}`, LIMITE_POR_MINUTO, 60);
  if (!teto.allowed) {
    return fail("rate_limited", t("Muitos links em pouco tempo. Tente em um minuto."), 429, {
      requestId,
      headers: { "Retry-After": "60" },
    });
  }

  const admin = createAdminClient();
  const { data: conversa, error } = await db
    .from("conversations")
    .select("contact_id, is_group, contacts(is_anonymized)")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .maybeSingle();
  if (error) return fail("internal_error", t("Não foi possível ler a conversa."), 500, { requestId, causa: error });
  const lida = conversa as unknown as {
    contact_id: string | null;
    is_group: boolean | null;
    contacts: { is_anonymized: boolean } | null;
  } | null;
  if (!lida?.contact_id || lida.is_group || lida.contacts?.is_anonymized) {
    return fail("state_conflict", t("Esta conversa não tem um cliente para receber o link."), 409, { requestId });
  }

  try {
    const ligado = await chatNoSiteLigado(admin, organizationId);
    const conexao = ligado ? await acharConexaoDoChat(admin, organizationId) : null;
    if (!conexao || conexao.config.pausado) {
      return fail("state_conflict", t("O chat no site não está ativo. Ative em Conexões › Chat no site."), 409, { requestId });
    }
    const convite = await criarConvite(admin, {
      organizationId,
      channelSessionId: conexao.id,
      contactId: lida.contact_id,
      conversationId,
      criadoPor: authz.user.id,
      agora: new Date(),
    });
    void audit({
      action: "channel.webchat_link_created",
      actorUserId: authz.user.id,
      organizationId,
      resourceType: "conversation",
      resourceId: conversationId,
      requestId,
      metadata: { convite_id: convite.id, expira_em: convite.expiraEm.toISOString() },
    });
    return ok(
      {
        url: `${linkDireto(basePublicaDaInstalacao(req), conexao.publicKey)}#c=${convite.token}`,
        expira_em: convite.expiraEm.toISOString(),
      },
      { requestId, status: 201, headers: { "Cache-Control": "no-store" } },
    );
  } catch (causa) {
    return fail("internal_error", t("Não foi possível gerar o link. Tente de novo."), 500, { requestId, causa });
  }
}
