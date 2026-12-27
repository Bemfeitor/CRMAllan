/** POST /api/v1/team-chat/[id]/leave — a pessoa sai do grupo. Conversa direta não tem saída. */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { abrirChat } from "@/lib/team-chat/servidor";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function POST(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  // `viewer` também sai: ele não escreve mensagem, mas não fica preso a um grupo em que o puseram.
  const authz = await requireRole("viewer", { requestId, resource: "team_chat" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);

  const admin = createAdminClient();
  const { id: pedida } = await ctx.params;
  const aberta = await abrirChat(
    admin,
    { orgId: org.orgId, userId: user.id, idioma: user.idioma, requestId },
    pedida,
  );
  if (!aberta.ok) return aberta.response;
  const { chat } = aberta;
  if (chat.kind !== "group") {
    return fail("validation_failed", t("Só dá para sair de um grupo."), 422, { requestId });
  }

  const { error } = await admin
    .from("team_chat_members")
    .delete()
    .eq("organization_id", org.orgId)
    .eq("chat_id", chat.id)
    .eq("user_id", user.id);
  if (error) {
    return fail("internal_error", t("Não foi possível sair do grupo."), 500, { requestId, causa: error });
  }

  void audit({
    action: "team_chat.left",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "team_chat",
    resourceId: chat.id,
    requestId,
  });
  return ok({ id: chat.id }, { requestId });
}
