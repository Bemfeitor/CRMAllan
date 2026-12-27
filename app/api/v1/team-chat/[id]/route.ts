/**
 * PATCH /api/v1/team-chat/[id] — renomeia o grupo e muda quem participa.
 * Só quem criou o grupo, ou gerente e administrador que participe dele.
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
import { MEMBROS_MAXIMO, NOME_DO_GRUPO_MAXIMO, podeGerenciarGrupo } from "@/lib/team-chat/regras";
import { abrirChat, pessoasAtivas } from "@/lib/team-chat/servidor";

export const dynamic = "force-dynamic";

const ids = z.array(z.string().uuid()).max(MEMBROS_MAXIMO);
const edicaoSchema = z
  .object({
    name: z.string().trim().min(1).max(NOME_DO_GRUPO_MAXIMO).optional(),
    add: ids.optional(),
    remove: ids.optional(),
  })
  .refine((v) => v.name !== undefined || !!v.add?.length || !!v.remove?.length);

interface RouteCtx {
  params: Promise<{ id: string }>;
}

export async function PATCH(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "team_chat" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);
  const erroInterno = (causa: unknown) =>
    fail("internal_error", t("Não foi possível salvar o grupo."), 500, { requestId, causa });

  const admin = createAdminClient();
  const { id: pedida } = await ctx.params;
  const aberta = await abrirChat(
    admin,
    { orgId: org.orgId, userId: user.id, idioma: user.idioma, requestId },
    pedida,
  );
  if (!aberta.ok) return aberta.response;
  const { chat } = aberta;
  if (!podeGerenciarGrupo(chat, { userId: user.id, role: org.role })) {
    return fail("forbidden", t("Só quem criou o grupo ou a gerência pode alterá-lo."), 403, { requestId });
  }

  const parsed = edicaoSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, {
      requestId,
      details: parsed.error.flatten(),
    });
  }
  const { name } = parsed.data;
  const entram = [...new Set(parsed.data.add ?? [])];
  // Sair é outra rota: aqui a pessoa não se remove por engano ao editar a lista.
  const saem = [...new Set(parsed.data.remove ?? [])].filter((id) => id !== user.id && !entram.includes(id));

  if (entram.length > 0) {
    try {
      const ativas = await pessoasAtivas(admin, org.orgId);
      const deFora = entram.filter((id) => !ativas.has(id));
      if (deFora.length > 0) {
        return fail("validation_failed", t("Uma das pessoas escolhidas não faz parte desta empresa."), 422, {
          requestId,
          details: { user_ids: deFora },
        });
      }
    } catch (causa) {
      return erroInterno(causa);
    }
    const { count, error } = await admin
      .from("team_chat_members")
      .select("user_id", { count: "exact", head: true })
      .eq("organization_id", org.orgId)
      .eq("chat_id", chat.id);
    if (error) return erroInterno(error);
    if ((count ?? 0) + entram.length - saem.length > MEMBROS_MAXIMO) {
      return fail("validation_failed", t("O grupo chegou ao limite de pessoas."), 422, {
        requestId,
        details: { max: MEMBROS_MAXIMO },
      });
    }
    const { error: erroDaEntrada } = await admin.from("team_chat_members").upsert(
      entram.map((userId) => ({ organization_id: org.orgId, chat_id: chat.id, user_id: userId })),
      { onConflict: "chat_id,user_id", ignoreDuplicates: true },
    );
    if (erroDaEntrada) return erroInterno(erroDaEntrada);
  }

  if (saem.length > 0) {
    const { error } = await admin
      .from("team_chat_members")
      .delete()
      .eq("organization_id", org.orgId)
      .eq("chat_id", chat.id)
      .in("user_id", saem);
    if (error) return erroInterno(error);
  }

  const { error } = await admin
    .from("team_chats")
    .update({ ...(name !== undefined ? { name } : {}), updated_at: new Date().toISOString() })
    .eq("organization_id", org.orgId)
    .eq("id", chat.id);
  if (error) return erroInterno(error);

  void audit({
    action: "team_chat.updated",
    actorUserId: user.id,
    organizationId: org.orgId,
    resourceType: "team_chat",
    resourceId: chat.id,
    metadata: { renamed: name !== undefined, added: entram, removed: saem },
    requestId,
  });
  return ok({ id: chat.id }, { requestId });
}
