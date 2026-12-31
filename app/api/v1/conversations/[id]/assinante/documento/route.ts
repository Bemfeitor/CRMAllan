/**
 * /api/v1/conversations/[id]/assinante/documento — o CPF ou CNPJ que o cliente escreveu na conversa.
 *
 *   GET   diz se há documento esperando identificação; não consulta o provedor
 *   POST  procura o titular e, sendo um só, abre a ficha sem ninguém digitar
 *
 * O documento é lido e usado no servidor. A resposta leva a hora da mensagem, nunca o número.
 */
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { achados, type DocumentoNaConversa, type IdentificacaoAutomatica } from "@/lib/isp/assinante";
import { contextoIsp, semCache } from "@/lib/isp/contexto";
import { documentoDaConversa, titularUnico, vincularPeloDocumento } from "@/lib/isp/documento-da-conversa";
import { motivoDaFalha, perguntarAoLeitor } from "@/lib/isp/leitor";
import { emitirRecibo } from "@/lib/isp/vinculo";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Rota = { params: Promise<{ id: string }> };
const BUSCAS_POR_MINUTO = 20;

export async function GET(req: Request, ctx: Rota): Promise<Response> {
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  try {
    const d = await documentoDaConversa(createAdminClient(), c);
    const resposta: DocumentoNaConversa = {
      em: d.em, pendente: d.pendente, aguardar_agente: d.aguardarAgente, vinculado_em: d.vinculadoEm,
    };
    return semCache(ok(resposta, { requestId: c.requestId }));
  } catch (causa) {
    return fail("internal_error", traduzir("Não foi possível carregar. Tente de novo.", c.idioma), 500, { requestId: c.requestId, causa });
  }
}

export async function POST(req: Request, ctx: Rota): Promise<Response> {
  const recusado = await requireSupportWrite();
  if (recusado) return recusado;
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  const responder = (r: IdentificacaoAutomatica) => semCache(ok(r, { requestId: c.requestId }));
  const admin = createAdminClient();
  try {
    const d = await documentoDaConversa(admin, c);
    if (!d.documento || !d.em || !d.pendente || d.aguardarAgente) return responder({ resultado: "nada" });
    // O mesmo teto da busca digitada: os dois caminhos consultam o cadastro do provedor.
    const teto = await checkRateLimit(`isp:identificar:${c.userId}`, BUSCAS_POR_MINUTO, 60);
    if (!teto.allowed) {
      return fail("rate_limited", traduzir("Muitas buscas em pouco tempo. Tente em um minuto.", c.idioma), 429, {
        requestId: c.requestId, headers: { "Retry-After": "60" },
      });
    }
    const { clientes } = await perguntarAoLeitor(c.acesso, "identificar", { "X-Document": d.documento }, achados, req.signal);
    if (!(await c.aindaVale())) return c.negar();
    const titular = titularUnico(clientes);
    if (!titular) {
      return responder(clientes.length === 0 ? { resultado: "nao_encontrado" } : {
        resultado: "escolher", candidatos: clientes.map(({ id, ...resto }) => ({ ...resto, recibo: emitirRecibo(c.acesso, c, id) })),
      });
    }
    const gravou = await vincularPeloDocumento(admin, {
      orgId: c.orgId, contactId: c.contactId, customerId: titular.id, documentoEm: d.em,
    });
    if (gravou) {
      void audit({
        action: "isp.subscriber_linked", actorUserId: c.userId, organizationId: c.orgId, resourceType: "contact",
        resourceId: c.contactId, requestId: c.requestId,
        metadata: { conversation_id: c.conversationId, origem: "documento_na_conversa" },
      });
    }
    return responder({ resultado: gravou ? "identificado" : "nada" });
  } catch (causa) {
    return fail("isp_unavailable", traduzir("O sistema do provedor não respondeu. Tente de novo em instantes.", c.idioma), 503, {
      requestId: c.requestId, causa: motivoDaFalha(causa),
    });
  }
}
