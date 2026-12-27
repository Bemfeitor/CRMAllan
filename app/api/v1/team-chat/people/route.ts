/**
 * GET /api/v1/team-chat/people — com quem dá para conversar: as pessoas ativas da organização.
 *
 * Existe ao lado de `/team/assignable` porque aquela é o destino de transferência de atendimento e
 * deixa de fora quem só tem leitura. Expõe o mínimo: id e nome, sem e-mail.
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { createAdminClient } from "@/lib/supabase/admin";
import type { PessoaDaEquipe } from "@/lib/team-chat/regras";
import { pessoasAtivas } from "@/lib/team-chat/servidor";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "team_chat" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;

  const admin = createAdminClient();
  let ids: string[];
  try {
    ids = [...(await pessoasAtivas(admin, org.orgId))].filter((id) => id !== user.id);
  } catch (causa) {
    return fail("internal_error", traduzir("Não foi possível carregar a equipe.", user.idioma), 500, {
      requestId,
      causa,
    });
  }
  const nomes = await nomesDosAtendentesCom(admin, org.orgId, ids);
  const pessoas: PessoaDaEquipe[] = ids.map((id) => ({
    user_id: id,
    full_name: nomes.get(id) ?? null,
    active: true,
  }));
  return ok(pessoas, { requestId });
}
