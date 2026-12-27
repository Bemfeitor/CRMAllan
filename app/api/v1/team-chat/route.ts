/**
 * /api/v1/team-chat — as conversas da equipe de que a pessoa participa.
 *
 * GET lista (última mensagem, não lidas, quem participa); POST abre uma direta ou cria um grupo.
 * Abrir a direta de novo devolve a mesma conversa: quem garante é o índice único por par.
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
  chaveDaDireta,
  MEMBROS_MAXIMO,
  NOME_DO_GRUPO_MAXIMO,
  podeGerenciarGrupo,
  type ConversaDaEquipe,
  type TipoDeConversa,
} from "@/lib/team-chat/regras";
import { pessoasAtivas } from "@/lib/team-chat/servidor";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

const criacaoSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("direct"), user_id: z.string().uuid() }),
  z.object({
    kind: z.literal("group"),
    name: z.string().trim().min(1).max(NOME_DO_GRUPO_MAXIMO),
    member_ids: z.array(z.string().uuid()).min(1).max(MEMBROS_MAXIMO - 1),
  }),
]);

interface LinhaDaLista {
  chat_id: string;
  kind: TipoDeConversa;
  name: string | null;
  created_by: string | null;
  member_ids: string[];
  unread: number;
  last_author_user_id: string | null;
  last_body: string | null;
  last_media_mime: string | null;
  last_deleted: boolean | null;
  last_at: string | null;
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("viewer", { requestId, resource: "team_chat" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);

  const admin = createAdminClient();
  const { data, error } = await admin.rpc("fn_team_chat_lista", { p_org: org.orgId, p_user: user.id });
  if (error) {
    return fail("internal_error", t("Não foi possível carregar as conversas da equipe."), 500, {
      requestId,
      causa: error,
    });
  }
  const linhas = (data ?? []) as LinhaDaLista[];
  if (linhas.length === 0) return ok<ConversaDaEquipe[]>([], { requestId });

  let ativas: Set<string>;
  try {
    ativas = await pessoasAtivas(admin, org.orgId);
  } catch (causa) {
    return fail("internal_error", t("Não foi possível carregar as conversas da equipe."), 500, {
      requestId,
      causa,
    });
  }
  const nomes = await nomesDosAtendentesCom(admin, org.orgId, linhas.flatMap((l) => l.member_ids));

  const conversas: ConversaDaEquipe[] = linhas.map((l) => ({
    id: l.chat_id,
    kind: l.kind,
    name: l.name,
    created_by: l.created_by,
    members: l.member_ids
      .map((id) => ({ user_id: id, full_name: nomes.get(id) ?? null, active: ativas.has(id) }))
      // Num grupo, quem saiu da empresa deixa de aparecer. Na direta, continua: é o título dela.
      .filter((m) => l.kind === "direct" || m.active),
    unread: l.unread,
    can_manage: podeGerenciarGrupo(l, { userId: user.id, role: org.role }),
    last_message: l.last_at
      ? {
          author_user_id: l.last_author_user_id,
          body: l.last_body,
          media_mime: l.last_media_mime,
          deleted: l.last_deleted === true,
          created_at: l.last_at,
        }
      : null,
  }));
  return ok(conversas, { requestId });
}

export async function POST(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "team_chat" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);
  const erroInterno = (causa: unknown) =>
    fail("internal_error", t("Não foi possível criar a conversa."), 500, { requestId, causa });

  const parsed = criacaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const pedido = parsed.data;
  const outros = [...new Set(pedido.kind === "direct" ? [pedido.user_id] : pedido.member_ids)].filter(
    (id) => id !== user.id,
  );
  if (outros.length === 0) {
    return fail("validation_failed", t("Escolha pelo menos uma pessoa além de você."), 422, { requestId });
  }
  const participantes = [user.id, ...outros];

  const admin = createAdminClient();
  try {
    // Inclui quem pede: administrador da plataforma fora da equipe não abre conversa dentro dela.
    const ativas = await pessoasAtivas(admin, org.orgId);
    const deFora = participantes.filter((id) => !ativas.has(id));
    if (deFora.length > 0) {
      return fail("validation_failed", t("Uma das pessoas escolhidas não faz parte desta empresa."), 422, {
        requestId,
        details: { user_ids: deFora },
      });
    }
  } catch (causa) {
    return erroInterno(causa);
  }

  const direta = pedido.kind === "direct" ? chaveDaDireta(user.id, pedido.user_id) : null;
  const { data: criada, error } = await admin
    .from("team_chats")
    .insert({
      organization_id: org.orgId,
      kind: pedido.kind,
      name: pedido.kind === "group" ? pedido.name : null,
      direct_key: direta,
      created_by: user.id,
    })
    .select("id")
    .single();

  let id = (criada as { id: string } | null)?.id ?? null;
  const nova = id !== null;
  if (error && error.code === "23505" && direta) {
    const { data: existente, error: erroDaLeitura } = await admin
      .from("team_chats")
      .select("id")
      .eq("organization_id", org.orgId)
      .eq("direct_key", direta)
      .maybeSingle();
    if (erroDaLeitura) return erroInterno(erroDaLeitura);
    id = (existente as { id: string } | null)?.id ?? null;
  }
  if (!id) return erroInterno(error);
  const chatId = id;

  // `ignoreDuplicates` conserta a direta que ficou sem um dos dois, sem mexer no que já foi lido.
  const { error: erroDosMembros } = await admin.from("team_chat_members").upsert(
    participantes.map((userId) => ({ organization_id: org.orgId, chat_id: chatId, user_id: userId })),
    { onConflict: "chat_id,user_id", ignoreDuplicates: true },
  );
  if (erroDosMembros) {
    if (nova) await admin.from("team_chats").delete().eq("organization_id", org.orgId).eq("id", chatId);
    return erroInterno(erroDosMembros);
  }

  if (nova) {
    void audit({
      action: "team_chat.created",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "team_chat",
      resourceId: chatId,
      metadata: { kind: pedido.kind, members: participantes.length },
      requestId,
    });
  }
  return ok({ id: chatId }, { status: nova ? 201 : 200, requestId });
}
