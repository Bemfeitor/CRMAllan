/**
 * /api/v1/conversations/[id]/assinante — quem é este contato no ERP do provedor.
 *
 *   GET     a ficha (cadastro, faturas, chamados) do cliente já confirmado, ou as sugestões pelo telefone
 *   POST    procura pelo CPF ou CNPJ que o atendente digitou; não grava nada
 *   PUT     confirma um dos achados e grava o vínculo (`isp_vinculos`)
 *   DELETE  desfaz o vínculo
 *
 * O documento chega no corpo, vai ao leitor em cabeçalho e não é gravado nem auditado.
 */
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { documentoDoPagador } from "@/lib/cobranca/documento";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { achados, assinante, type Achado, type Candidato, type EstadoDoAssinante } from "@/lib/isp/assinante";
import { contextoIsp, semCache, type ContextoIsp } from "@/lib/isp/contexto";
import { fichaEspelhada, sugestoesEspelhadas } from "@/lib/isp/espelho";
import { motivoDaFalha, NadaNoLeitor, perguntarAoLeitor } from "@/lib/isp/leitor";
import { abrirRecibo, apagarVinculo, emitirRecibo, gravarVinculo, lerVinculo } from "@/lib/isp/vinculo";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Rota = { params: Promise<{ id: string }> };
const BUSCAS_POR_MINUTO = 20;

const semResposta = (c: ContextoIsp, causa: unknown) =>
  fail("isp_unavailable", traduzir("O sistema do provedor não respondeu. Tente de novo em instantes.", c.idioma), 503, { requestId: c.requestId, causa: motivoDaFalha(causa) });

function candidatos(c: ContextoIsp, lista: Achado[]): Candidato[] {
  return lista.map(({ id, ...resto }) => ({ ...resto, recibo: emitirRecibo(c.acesso, c, id) }));
}

function registrar(c: ContextoIsp, action: "isp.subscriber_searched" | "isp.subscriber_linked" | "isp.subscriber_unlinked", metadata = {}) {
  void audit({
    action, actorUserId: c.userId, organizationId: c.orgId, resourceType: "contact", resourceId: c.contactId,
    requestId: c.requestId, metadata: { conversation_id: c.conversationId, ...metadata },
  });
}

export async function GET(req: Request, ctx: Rota): Promise<Response> {
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  const admin = createAdminClient();
  let estado: EstadoDoAssinante;
  try {
    const cliente = await lerVinculo(admin, c.orgId, c.contactId);
    if (cliente) {
      const copia = new URL(req.url).searchParams.get("ao_vivo") === "1" ? null : await fichaEspelhada(admin, c.orgId, cliente);
      estado = copia
        ? { estado: "identificado", origem: "espelho", assinante: copia }
        : { estado: "identificado", origem: "provedor",
          assinante: await perguntarAoLeitor(c.acesso, "assinante", { "X-Customer": cliente }, assinante, req.signal) };
    } else {
      const { data } = await admin.from("contacts").select("phone_number")
        .eq("organization_id", c.orgId).eq("id", c.contactId).maybeSingle();
      const telefone = (data as { phone_number: string | null } | null)?.phone_number?.replace(/\D/g, "") ?? "";
      estado = { estado: "nao_identificado", sugestoes: [], respondeu: true };
      // Só número do Brasil: o ERP guarda DDD e número, sem país.
      if (/^55\d{10,11}$/.test(telefone)) {
        try {
          const espelho = await sugestoesEspelhadas(admin, c.orgId, telefone);
          if (espelho) estado.sugestoes = candidatos(c, espelho);
          else {
            const lido = await perguntarAoLeitor(c.acesso, "identificar", { "X-Phone": telefone }, achados, req.signal);
            estado.sugestoes = candidatos(c, lido.clientes);
          }
        } catch (causa) {
          if (!(causa instanceof NadaNoLeitor)) estado.respondeu = false;
        }
      }
    }
  } catch (causa) {
    return causa instanceof NadaNoLeitor
      ? fail("isp_subscriber_not_found", traduzir("O cliente confirmado não existe mais no sistema do provedor. Identifique de novo.", c.idioma), 404, { requestId: c.requestId })
      : semResposta(c, causa);
  }
  if (!(await c.aindaVale())) return c.negar();
  return semCache(ok(estado, { requestId: c.requestId }));
}

export async function POST(req: Request, ctx: Rota): Promise<Response> {
  const recusado = await requireSupportWrite();
  if (recusado) return recusado;
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  const corpo = z.object({ documento: z.string().max(30) }).strict().safeParse(await req.json().catch(() => null));
  const documento = corpo.success ? documentoDoPagador(corpo.data.documento) : null;
  if (!documento) {
    return fail("validation_failed", traduzir("CPF ou CNPJ inválido. Confira os números.", c.idioma), 422, { requestId: c.requestId });
  }
  const teto = await checkRateLimit(`isp:identificar:${c.userId}`, BUSCAS_POR_MINUTO, 60);
  if (!teto.allowed) {
    return fail("rate_limited", traduzir("Muitas buscas em pouco tempo. Tente em um minuto.", c.idioma), 429, {
      requestId: c.requestId, headers: { "Retry-After": "60" },
    });
  }
  try {
    const lido = await perguntarAoLeitor(c.acesso, "identificar", { "X-Document": documento }, achados, req.signal);
    if (!(await c.aindaVale())) return c.negar();
    registrar(c, "isp.subscriber_searched", { encontrados: lido.clientes.length });
    return semCache(ok({ candidatos: candidatos(c, lido.clientes) }, { requestId: c.requestId }));
  } catch (causa) {
    return semResposta(c, causa);
  }
}

export async function PUT(req: Request, ctx: Rota): Promise<Response> {
  const recusado = await requireSupportWrite();
  if (recusado) return recusado;
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  const corpo = z.object({ recibo: z.string().max(120) }).strict().safeParse(await req.json().catch(() => null));
  const customerId = corpo.success ? abrirRecibo(c.acesso, c, corpo.data.recibo) : null;
  if (!customerId) {
    return fail("state_conflict", traduzir("Esta busca venceu. Procure o cliente de novo.", c.idioma), 409, { requestId: c.requestId });
  }
  try {
    await gravarVinculo(createAdminClient(), { organizationId: c.orgId, contactId: c.contactId, customerId, userId: c.userId });
  } catch (causa) {
    return fail("internal_error", traduzir("Não foi possível salvar. Tente de novo.", c.idioma), 500, { requestId: c.requestId, causa });
  }
  registrar(c, "isp.subscriber_linked");
  return ok({ salvo: true }, { requestId: c.requestId });
}

export async function DELETE(req: Request, ctx: Rota): Promise<Response> {
  const recusado = await requireSupportWrite();
  if (recusado) return recusado;
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  try {
    await apagarVinculo(createAdminClient(), c.orgId, c.contactId);
  } catch (causa) {
    return fail("internal_error", traduzir("Não foi possível salvar. Tente de novo.", c.idioma), 500, { requestId: c.requestId, causa });
  }
  registrar(c, "isp.subscriber_unlinked");
  return ok({ salvo: true }, { requestId: c.requestId });
}
