/**
 * POST /api/v1/conversations/[id]/assinante/cobranca — a segunda via de uma fatura em aberto.
 *
 * O leitor recusa título de outro cliente, já pago ou sem boleto. O Pix de fatura que ainda não tem um só
 * é gerado no banco se o provedor ligou `gerar_pix` no leitor. Aqui nada é enviado: a tela leva o arquivo ou o código ao compositor, e quem manda é
 * a pessoa. POST, e não GET, para o id da fatura não ficar em URL.
 */
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { cobranca } from "@/lib/isp/assinante";
import { contextoIsp, semCache } from "@/lib/isp/contexto";
import { motivoDaFalha, NadaNoLeitor, perguntarAoLeitor } from "@/lib/isp/leitor";
import { lerVinculo } from "@/lib/isp/vinculo";
import { ehCodigoPix } from "@/lib/messaging/codigo-pix";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const pedido = z.object({ fatura: z.string().regex(/^[1-9]\d{0,14}$/), forma: z.enum(["boleto", "pix"]) }).strict();

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const recusado = await requireSupportWrite();
  if (recusado) return recusado;
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  const corpo = pedido.safeParse(await req.json().catch(() => null));
  if (!corpo.success) return c.negar();
  const teto = await checkRateLimit(`isp:cobranca:${c.userId}`, 20, 60);
  if (!teto.allowed) {
    return fail("rate_limited", traduzir("Muitas buscas em pouco tempo. Tente em um minuto.", c.idioma), 429, {
      requestId: c.requestId, headers: { "Retry-After": "60" },
    });
  }
  const { fatura, forma } = corpo.data;
  try {
    const cliente = await lerVinculo(createAdminClient(), c.orgId, c.contactId);
    if (!cliente) return c.negar();
    const lida = await perguntarAoLeitor(c.acesso, "cobranca",
      { "X-Customer": cliente, "X-Invoice": fatura, "X-Kind": forma }, cobranca, req.signal, 14_000);
    if (lida.forma !== forma || (lida.forma === "pix" && !ehCodigoPix(lida.codigo))) throw new Error("cobranca");
    if (!(await c.aindaVale())) return c.negar();
    void audit({
      action: "isp.invoice_copy_read", actorUserId: c.userId, organizationId: c.orgId, resourceType: "contact",
      resourceId: c.contactId, requestId: c.requestId, metadata: { conversation_id: c.conversationId, fatura, forma },
    });
    return semCache(ok(lida, { requestId: c.requestId }));
  } catch (causa) {
    return causa instanceof NadaNoLeitor
      ? fail("state_conflict", traduzir(forma === "pix"
        ? "O banco não gerou o Pix desta fatura. Envie o boleto ou atualize a consulta."
        : "Esta fatura não tem mais segunda via. Atualize a consulta.", c.idioma), 409, { requestId: c.requestId })
      : fail("isp_unavailable", traduzir("O sistema do provedor não respondeu. Tente de novo em instantes.", c.idioma), 503, { requestId: c.requestId, causa: motivoDaFalha(causa) });
  }
}
