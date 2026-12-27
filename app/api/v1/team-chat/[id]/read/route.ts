/**
 * POST /api/v1/team-chat/[id]/read — marca a conversa como lida até a última mensagem que existe.
 *
 * Usa o instante da mensagem, e não o relógio do servidor: a que chegar entre a leitura e a gravação
 * continua não lida. Não gera auditoria: é estado pessoal de leitura e aconteceria a cada mensagem.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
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
  const authz = await requireRole("viewer", { requestId, resource: "team_chat" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const erroInterno = (causa: unknown) =>
    fail("internal_error", traduzir("Não foi possível marcar a conversa como lida.", user.idioma), 500, {
      requestId,
      causa,
    });

  const admin = createAdminClient();
  const { id: pedida } = await ctx.params;
  const aberta = await abrirChat(
    admin,
    { orgId: org.orgId, userId: user.id, idioma: user.idioma, requestId },
    pedida,
  );
  if (!aberta.ok) return aberta.response;
  const { chat } = aberta;

  const { data: ultima, error } = await admin
    .from("team_chat_messages")
    .select("created_at")
    .eq("organization_id", org.orgId)
    .eq("chat_id", chat.id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return erroInterno(error);
  if (!ultima) return ok({ last_read_at: chat.last_read_at }, { requestId });

  const lidaAte = (ultima as { created_at: string }).created_at;
  // `lt`: sem mensagem nova nada é gravado, e o Realtime não avisa as outras abas à toa.
  const { error: erroDaGravacao } = await admin
    .from("team_chat_members")
    .update({ last_read_at: lidaAte })
    .eq("organization_id", org.orgId)
    .eq("chat_id", chat.id)
    .eq("user_id", user.id)
    .lt("last_read_at", lidaAte);
  if (erroDaGravacao) return erroInterno(erroDaGravacao);
  return ok({ last_read_at: lidaAte }, { requestId });
}
