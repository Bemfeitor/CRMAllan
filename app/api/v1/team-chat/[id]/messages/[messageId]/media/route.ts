/**
 * GET /api/v1/team-chat/[id]/messages/[messageId]/media — o arquivo da mensagem, para quem participa.
 * `?baixar=1` força o download com o nome original.
 */
import { randomUUID } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { assinarMidiaParaONavegador } from "@/lib/messaging/media/midia-no-navegador";
import { isMediaPathOwnedBy } from "@/lib/messaging/media/upload-validation";
import { createAdminClient } from "@/lib/supabase/admin";
import { abrirChat, BALDE } from "@/lib/team-chat/servidor";

export const dynamic = "force-dynamic";

/** Cinco minutos: o áudio pede o arquivo aos pedaços enquanto toca, e um minuto cortaria no meio. */
const VALIDADE_S = 300;

interface RouteCtx {
  params: Promise<{ id: string; messageId: string }>;
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "team_chat" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);

  const admin = createAdminClient();
  const { id: pedida, messageId } = await ctx.params;
  const aberta = await abrirChat(
    admin,
    { orgId: org.orgId, userId: user.id, idioma: user.idioma, requestId },
    pedida,
  );
  if (!aberta.ok) return aberta.response;
  const chatId = aberta.chat.id;
  const naoAchou = () => fail("not_found", t("Arquivo não encontrado."), 404, { requestId });
  if (!z.string().uuid().safeParse(messageId).success) return naoAchou();

  const { data, error } = await admin
    .from("team_chat_messages")
    .select("media_storage_path, media_mime, media_name")
    .eq("organization_id", org.orgId)
    .eq("chat_id", chatId)
    .eq("id", messageId)
    .is("deleted_at", null)
    .maybeSingle();
  if (error) {
    return fail("internal_error", t("Não foi possível abrir o arquivo."), 500, { requestId, causa: error });
  }
  const midia = data as {
    media_storage_path: string | null;
    media_mime: string | null;
    media_name: string | null;
  } | null;
  const caminho = midia?.media_storage_path;
  if (!midia || !caminho || !isMediaPathOwnedBy(caminho, org.orgId, `team-chat/${chatId}`)) return naoAchou();

  const assinada = await assinarMidiaParaONavegador(admin.storage.from(BALDE), caminho, VALIDADE_S, {
    mime: midia.media_mime,
    nome: midia.media_name,
    baixar: req.nextUrl.searchParams.get("baixar") === "1",
  });
  if ("erro" in assinada) {
    return fail("internal_error", t("Não foi possível abrir o arquivo."), 500, {
      requestId,
      causa: assinada.erro,
    });
  }
  const resposta = comIdDaRequisicao(NextResponse.redirect(assinada.url, 302), requestId);
  resposta.headers.set("Cache-Control", "private, no-store");
  return resposta;
}
