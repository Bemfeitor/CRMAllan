/** GET — situação da internet, faturas pagas e diagnóstico da conexão de um contrato. Só leitura. */
import { fail, ok } from "@/lib/api/wrappers";
import { traduzir } from "@/lib/i18n/dicionario";
import { contextoIsp, semCache } from "@/lib/isp/contexto";
import { ficha, validarFicha } from "@/lib/isp/ficha";
import { motivoDaFalha, NadaNoLeitor, perguntarAoLeitor } from "@/lib/isp/leitor";
import { painel, painelDaFicha, type Painel } from "@/lib/isp/painel";
import { lerVinculo } from "@/lib/isp/vinculo";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }): Promise<Response> {
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  const contrato = req.headers.get("x-isp-contrato");
  if (!contrato || !/^[1-9]\d{0,14}$/.test(contrato)) return c.negar();
  try {
    const cliente = await lerVinculo(createAdminClient(), c.orgId, c.contactId);
    if (!cliente) return c.negar();
    const alvo = { "X-Customer": cliente, "X-Contract": contrato };
    let lido: Painel | null;
    try {
      lido = await perguntarAoLeitor(c.acesso, "painel", alvo, painel, req.signal);
    } catch (causa) {
      if (!(causa instanceof NadaNoLeitor)) throw causa;
      // Leitor de antes do painel: a consulta da instalação traz o contrato e a conexão. Contrato de outro
      // cliente também cai aqui, e ela o recusa.
      const antiga = await perguntarAoLeitor(c.acesso, "instalacao", { ...alvo, "X-Contact": c.contactId }, ficha, req.signal);
      lido = painelDaFicha(validarFicha(antiga, contrato));
    }
    if (!lido || lido.contrato !== contrato || !(await c.aindaVale())) return c.negar();
    return semCache(ok(lido, { requestId: c.requestId }));
  } catch (causa) {
    if (causa instanceof NadaNoLeitor) return c.negar();
    return fail("isp_unavailable", traduzir("O sistema do provedor não respondeu. Tente de novo em instantes.", c.idioma), 503, {
      requestId: c.requestId, causa: motivoDaFalha(causa),
    });
  }
}
