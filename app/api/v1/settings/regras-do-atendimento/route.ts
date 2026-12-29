/**
 * GET/PATCH /api/v1/settings/regras-do-atendimento — motivos de encerramento, tag
 * obrigatória e meta de espera (`lib/atendimento/regras-do-atendimento.ts`).
 *
 * Ler é `agent`+: quem encerra precisa da lista de motivos. Mudar é `admin`, o
 * mesmo piso das outras opções de Configurações › Atendimento.
 */
import { randomUUID } from "node:crypto";
import { type NextRequest } from "next/server";

import { fail, ok } from "@/lib/api/wrappers";
import { lerRegrasDoAtendimento, regrasDoAtendimentoSchema } from "@/lib/atendimento/regras-do-atendimento";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

async function lerSettings(orgId: string) {
  const { data, error } = await createAdminClient()
    .from("organizations")
    .select("settings")
    .eq("id", orgId)
    .maybeSingle();
  return { settings: ((data as { settings?: unknown } | null)?.settings ?? {}) as Record<string, unknown>, error };
}

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "settings" });
  if (!authz.ok) return authz.response;
  const { settings, error } = await lerSettings(authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });
  return ok(lerRegrasDoAtendimento(settings), { requestId });
}

export async function PATCH(req: NextRequest): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("admin", { requestId, resource: "settings", allowPlatformAdmin: true });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);

  const corpo: unknown = await req.json().catch(() => null);
  const parsed = regrasDoAtendimentoSchema.partial().strict().safeParse(corpo);
  if (!parsed.success || Object.keys(parsed.data).length === 0) {
    return fail("validation_failed", t("Configuração inválida."), 422, { requestId });
  }

  const { settings, error } = await lerSettings(authz.org.orgId);
  if (error) return fail("internal_error", error.message, 500, { requestId });
  const atendimento = { ...((settings.atendimento as Record<string, unknown> | null) ?? {}), ...parsed.data };
  const { error: erroAoGravar } = await createAdminClient()
    .from("organizations")
    .update({ settings: { ...settings, atendimento } })
    .eq("id", authz.org.orgId);
  if (erroAoGravar) return fail("internal_error", erroAoGravar.message, 500, { requestId });

  await audit({
    action: "settings.regras_do_atendimento_alteradas",
    actorUserId: authz.user.id,
    organizationId: authz.org.orgId,
    resourceType: "organization",
    resourceId: authz.org.orgId,
    requestId,
    metadata: { fields_changed: Object.keys(parsed.data) },
  });
  return ok(lerRegrasDoAtendimento({ atendimento }), { requestId });
}
