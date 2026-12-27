/**
 * As últimas mensagens da conversa do visitante, para a janela não abrir vazia ao recarregar.
 *
 * Só o que a janela já mostrou ou mostraria: entrada do visitante e saída que o canal aceitou.
 * `system`, falha de envio e nota interna (que mora em outra tabela) ficam de fora. A leitura não
 * marca nada como entregue: quem entrega é o stream.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import {
  COLUNAS_DA_JANELA,
  paraAJanela,
  TIPOS_DA_JANELA,
  type LinhaDaMensagem,
  type SaidaParaEntregar,
} from "./eventos";

export const LIMITE_DO_HISTORICO = 60;

export interface MensagemDoHistorico extends SaidaParaEntregar {
  de: "visitante" | "atendente";
  /** O id que o navegador deu à mensagem dele: é por ele que a janela não a mostra duas vezes. */
  mensagem_id?: string;
}

export async function lerHistorico(
  admin: SupabaseClient,
  p: { organizationId: string; conversationId: string },
): Promise<MensagemDoHistorico[]> {
  const { data, error } = await admin
    .from("messages")
    .select(`${COLUNAS_DA_JANELA}, direction, external_id`)
    .eq("organization_id", p.organizationId)
    .eq("conversation_id", p.conversationId)
    .in("type", [...TIPOS_DA_JANELA])
    .in("status", ["sent", "delivered", "read"])
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(LIMITE_DO_HISTORICO);
  if (error) throw new Error("webchat_historico_falhou");
  return ((data ?? []) as unknown as Array<LinhaDaMensagem & { direction: string; external_id: string | null }>)
    .reverse()
    .map((l) => {
      if (l.direction !== "inbound") return { ...paraAJanela(l), de: "atendente" };
      const mensagemId = l.external_id?.split(":").at(-1);
      return { ...paraAJanela(l), de: "visitante", ...(mensagemId ? { mensagem_id: mensagemId } : {}) };
    });
}
