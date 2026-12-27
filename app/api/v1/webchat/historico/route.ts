/**
 * GET /api/v1/webchat/historico — as últimas mensagens da conversa do visitante.
 *
 * Pública, com o token de visitante no `Authorization: Bearer`. A conversa sai do token; o pedido
 * não traz parâmetro nenhum que escolha dado.
 */
import { fail, ok } from "@/lib/api/wrappers";
import { descreverErro } from "@/lib/channels/webchat/entrada-publica";
import { conversaDoVisitante } from "@/lib/channels/webchat/eventos";
import { lerHistorico } from "@/lib/channels/webchat/historico";
import { visitanteDaRota } from "@/lib/channels/webchat/visitante-da-rota";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

const LIMITE_POR_MINUTO = 20;

export async function GET(req: Request): Promise<Response> {
  try {
    const v = await visitanteDaRota(req, "historico", LIMITE_POR_MINUTO, new Date());
    if (!v.ok) return v.resposta;
    const organizationId = v.conexao.organizationId;
    const conversationId = await conversaDoVisitante(v.admin, {
      organizationId,
      channelSessionId: v.conexao.id,
      visitanteId: v.visitanteId,
    });
    const mensagens = conversationId ? await lerHistorico(v.admin, { organizationId, conversationId }) : [];
    return ok(mensagens, { headers: { "Cache-Control": "no-store" } });
  } catch (erro) {
    logger.error("webchat: erro na rota pública de histórico", { rota: "historico", ...descreverErro(erro) });
    return fail("internal_error", "Internal error.", 500);
  }
}
