"use server";

/** O modelo do painel de atendimento de cada pessoa. Mesma casa e mesma régua de `modulosDaLateral.ts`. */

import { revalidatePath } from "next/cache";

import { audit } from "@/lib/audit";
import { invalidarUsuario } from "@/lib/auth/cache-curto";
import { loadAuthUser } from "@/lib/auth/server";
import { supportWriteError } from "@/lib/impersonate/support";
import { CHAVE_DO_MODELO, lerModeloDoPainel, modeloDoPainelSchema, type ModeloDoPainel } from "@/lib/inbox/modelo-do-painel";
import { logger } from "@/lib/logger";
import { createClient } from "@/lib/supabase/server";

export type RespostaDoModelo =
  | { ok: true; modelo: ModeloDoPainel }
  | { ok: false; erro: "sessao" | "somente_leitura" | "validacao" | "falha" };

export async function salvarModeloDoPainel(input: ModeloDoPainel): Promise<RespostaDoModelo> {
  const parsed = modeloDoPainelSchema.safeParse(input);
  if (!parsed.success) return { ok: false, erro: "validacao" };
  const authUser = await loadAuthUser();
  if (!authUser) return { ok: false, erro: "sessao" };
  if (supportWriteError(authUser.support)) return { ok: false, erro: "somente_leitura" };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ data: { [CHAVE_DO_MODELO]: parsed.data } });
  invalidarUsuario(authUser.id);
  if (error) {
    logger.error("[modelo-do-painel] updateUser falhou", { user_id: authUser.id, error: error.message });
    return { ok: false, erro: "falha" };
  }
  await audit({
    action: "user.service_panel_updated", actorUserId: authUser.id, organizationId: null,
    resourceType: "user", resourceId: authUser.id, metadata: { modelo: parsed.data },
  });
  revalidatePath("/app/inbox");
  return { ok: true, modelo: parsed.data };
}

/** Falha de leitura é o painel de sempre, nunca a tela sem painel. */
export async function carregarModeloDoPainel(): Promise<ModeloDoPainel> {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  return lerModeloDoPainel(data.user?.user_metadata);
}
