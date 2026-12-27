/**
 * DELETE /api/v1/team-chat/[id]/messages/[messageId] — a pessoa apaga a PRÓPRIA mensagem.
 *
 * A linha fica, com `deleted_at`, para a conversa mostrar "Mensagem apagada" no lugar. O texto e o
 * arquivo não ficam: quem apagou espera que ninguém mais os leia.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";
import { abrirChat, BALDE } from "@/lib/team-chat/servidor";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string; messageId: string }>;
}

export async function DELETE(_req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "team_chat" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);
  const erroInterno = (causa: unknown) =>
    fail("internal_error", t("Não foi possível apagar a mensagem."), 500, { requestId, causa });

  const admin = createAdminClient();
  const { id: pedida, messageId } = await ctx.params;
  const aberta = await abrirChat(
    admin,
    { orgId: org.orgId, userId: user.id, idioma: user.idioma, requestId },
    pedida,
  );
  if (!aberta.ok) return aberta.response;
  const naoAchou = () => fail("not_found", t("Mensagem não encontrada."), 404, { requestId });
  if (!z.string().uuid().safeParse(messageId).success) return naoAchou();

  const { data: mensagem, error } = await admin
    .from("team_chat_messages")
    .select("id, media_storage_path")
    .eq("organization_id", org.orgId)
    .eq("chat_id", aberta.chat.id)
    .eq("id", messageId)
    // Mensagem de outra pessoa é "não encontrada" para esta ação, seja qual for o papel.
    .eq("author_user_id", user.id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) return erroInterno(error);
  if (!mensagem) return naoAchou();
  const arquivo = (mensagem as { media_storage_path: string | null }).media_storage_path;

  // A fila de remoção entra ANTES de perder o ponteiro: é ela que tenta de novo se o Storage falhar.
  if (arquivo) {
    const { error: erroDaFila } = await admin.from("storage_redaction_queue").upsert(
      {
        organization_id: org.orgId,
        bucket: BALDE,
        object_path: arquivo,
        status: "pending",
        attempts: 0,
        processed_at: null,
        error_message: null,
      },
      { onConflict: "bucket,object_path" },
    );
    if (erroDaFila) return erroInterno(erroDaFila);
  }

  const { error: erroDaGravacao } = await admin
    .from("team_chat_messages")
    .update({
      deleted_at: new Date().toISOString(),
      body: null,
      media_storage_path: null,
      media_mime: null,
      media_name: null,
      media_size_bytes: null,
    })
    .eq("organization_id", org.orgId)
    .eq("chat_id", aberta.chat.id)
    .eq("id", messageId);
  if (erroDaGravacao) return erroInterno(erroDaGravacao);

  void audit({
    action: "team_chat.message_deleted",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "team_chat",
    resourceId: aberta.chat.id,
    metadata: { message_id: messageId, had_file: arquivo !== null },
    requestId,
  });
  return ok({ id: messageId }, { requestId });
}
