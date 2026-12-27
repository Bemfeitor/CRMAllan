/**
 * /api/v1/team-chat/[id]/messages — GET as mensagens, da mais nova para a mais velha, por cursor;
 * POST uma mensagem de texto. Arquivo e áudio entram por `../files`.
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
import {
  codificarCursor,
  decodificarCursor,
  MENSAGENS_POR_PAGINA,
  TEXTO_MAXIMO,
} from "@/lib/team-chat/regras";
import {
  abrirChat,
  COLUNAS_DA_MENSAGEM,
  gravarMensagem,
  limiteDeEnvio,
  mensagemParaAApi,
  type LinhaDaMensagem,
} from "@/lib/team-chat/servidor";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

const envioSchema = z.object({
  /** Escolhido pelo navegador: é o que faz o reenvio da mesma mensagem não duplicar. */
  id: z.string().uuid(),
  body: z.string().trim().min(1).max(TEXTO_MAXIMO),
});

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const requestId = randomUUID();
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

  const bruto = req.nextUrl.searchParams.get("cursor");
  const cursor = bruto ? decodificarCursor(bruto) : null;
  if (bruto && !cursor) {
    return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  }

  let consulta = admin
    .from("team_chat_messages")
    .select(COLUNAS_DA_MENSAGEM)
    .eq("organization_id", org.orgId)
    .eq("chat_id", aberta.chat.id);
  if (cursor) {
    consulta = consulta.or(
      `created_at.lt.${cursor.created_at},and(created_at.eq.${cursor.created_at},id.lt.${cursor.id})`,
    );
  }
  const { data, error } = await consulta
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(MENSAGENS_POR_PAGINA + 1);
  if (error) {
    return fail("internal_error", t("Não foi possível carregar as mensagens."), 500, {
      requestId,
      causa: error,
    });
  }

  const linhas = (data ?? []) as LinhaDaMensagem[];
  const pagina = linhas.slice(0, MENSAGENS_POR_PAGINA);
  const temMais = linhas.length > MENSAGENS_POR_PAGINA;
  const ultima = pagina.at(-1);
  const nomes = await nomesDosAtendentesCom(admin, org.orgId, pagina.map((m) => m.author_user_id));
  return ok(
    pagina.map((m) => mensagemParaAApi(m, m.author_user_id ? (nomes.get(m.author_user_id) ?? null) : null)),
    {
      requestId,
      meta: {
        has_more: temMais,
        cursor: temMais && ultima ? codificarCursor({ created_at: ultima.created_at, id: ultima.id }) : null,
      },
    },
  );
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "team_chat" });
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

  const parsed = envioSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Escreva uma mensagem de até 4000 caracteres."), 422, { requestId });
  }

  const limite = await limiteDeEnvio(org.orgId, user.id);
  if (limite) {
    return fail("rate_limited", t("Muitas mensagens seguidas. Espere um minuto."), 429, {
      requestId,
      headers: limite,
    });
  }

  const envio = await gravarMensagem(admin, {
    orgId: org.orgId,
    chatId: aberta.chat.id,
    userId: user.id,
    id: parsed.data.id,
    body: parsed.data.body,
  });
  if (!envio.ok) {
    return fail("internal_error", t("Não foi possível enviar a mensagem."), 500, {
      requestId,
      causa: envio.erro,
    });
  }

  if (!envio.repetida) {
    void audit({
      action: "team_chat.message_sent",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "team_chat",
      resourceId: aberta.chat.id,
      metadata: { message_id: envio.mensagem.id, kind: "text" },
      requestId,
    });
  }
  const nomes = await nomesDosAtendentesCom(admin, org.orgId, [user.id]);
  return ok(mensagemParaAApi(envio.mensagem, nomes.get(user.id) ?? null), {
    status: envio.repetida ? 200 : 201,
    requestId,
  });
}
