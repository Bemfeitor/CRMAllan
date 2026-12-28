import { fail, ok } from "@/lib/api/wrappers";
import { contextoIsp, semCache } from "@/lib/isp/contexto";
import { ficha, validarFicha } from "@/lib/isp/ficha";
import { motivoDaFalha, NadaNoLeitor, perguntarAoLeitor } from "@/lib/isp/leitor";
import { lerVinculo } from "@/lib/isp/vinculo";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Contratos e rede do assinante. Só sessão humana, só leitura (`lib/isp/contexto.ts`). */
export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  const contrato = req.headers.get("x-isp-contrato");
  if (contrato !== null && !/^[1-9]\d{0,14}$/.test(contrato)) return c.negar();
  try {
    const cliente = await lerVinculo(createAdminClient(), c.orgId, c.contactId);
    const lida = await perguntarAoLeitor(c.acesso, "instalacao", {
      "X-Contact": c.contactId,
      ...(cliente ? { "X-Customer": cliente } : {}),
      ...(contrato ? { "X-Contract": contrato } : {}),
    }, ficha, req.signal);
    const data = validarFicha(lida, contrato);
    if (!(await c.aindaVale())) return c.negar();
    return semCache(ok(data, { requestId: c.requestId }));
  } catch (causa) {
    if (causa instanceof NadaNoLeitor) return c.negar();
    return fail("isp_unavailable", "Consulta indisponível. Tente novamente.", 503, { requestId: c.requestId, causa: motivoDaFalha(causa) });
  }
}
