import type { SupabaseClient } from "@supabase/supabase-js";

import { lerRegrasDoAtendimento } from "./regras-do-atendimento";

/**
 * A organização exige tag para encerrar e esta conversa não tem nenhuma?
 *
 * Só a pessoa é cobrada (a rota chama isto para sessão). Leitura que falha não
 * trava o encerramento: a regra é de organização, não de segurança.
 */
export async function faltaTagParaEncerrar(
  db: SupabaseClient,
  organizationId: string,
  conversationId: string,
): Promise<boolean> {
  try {
    const { data: org } = await db.from("organizations").select("settings").eq("id", organizationId).maybeSingle();
    if (!lerRegrasDoAtendimento(org?.settings).tag_obrigatoria) return false;
    const { data: conversa } = await db
      .from("conversations")
      .select("tags")
      .eq("organization_id", organizationId)
      .eq("id", conversationId)
      .maybeSingle();
    return conversa != null && ((conversa.tags as string[] | null) ?? []).length === 0;
  } catch {
    return false;
  }
}
