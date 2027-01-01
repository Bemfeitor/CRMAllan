import { env } from "@/lib/env";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { contextoIsp, semCache } from "@/lib/isp/contexto";
import { ok, fail } from "@/lib/api/wrappers";
import { createAdminClient } from "@/lib/supabase/admin";
import { triagem } from "@/lib/isp/triagem-jev";
import { lerVinculo } from "@/lib/isp/vinculo";
import { painel } from "@/lib/isp/painel";
import { perguntarAoLeitor } from "@/lib/isp/leitor";
import { createPool } from "@/lib/agent-engine/db/pool";
import { autorizado } from "@/lib/isp/pedido-humano";
import { z } from "zod";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ id: string }> };
let pool: ReturnType<typeof createPool> | undefined;
export async function GET(req: Request, ctx: Ctx) {
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  const { data } = await createAdminClient()
    .from("messages")
    .select("body")
    .eq("organization_id", c.orgId)
    .eq("conversation_id", c.conversationId)
    .eq("service_revision", Number(req.headers.get("x-isp-revisao")))
    .eq("direction", "inbound")
    .is("revoked_at", null)
    .gte("created_at", new Date(Date.now() - 1800000).toISOString())
    .order("created_at", { ascending: false })
    .limit(6);
  const resultado = await triagem(
    c.orgId,
    (data ?? []).map((x) => x.body ?? ""),
  );
  return (await c.aindaVale()) ? semCache(ok(resultado, { requestId: c.requestId })) : c.negar();
}
const pedido = z
  .object({
    contrato: z.string().regex(/^[1-9]\d{0,14}$/),
    confirmar: z.string().uuid().optional(),
  })
  .strict();
export async function POST(req: Request, ctx: Ctx) {
  const recusado = await requireSupportWrite();
  if (recusado) return recusado;
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  if (
    req.headers.get("origin") !== new URL(env.NEXT_PUBLIC_APP_URL).origin ||
    req.headers.get("sec-fetch-site") !== "same-origin" ||
    !req.headers.get("content-type")?.startsWith("application/json")
  )
    return c.negar();
  const b = pedido.safeParse(await req.json().catch(() => null));
  if (!b.success) return c.negar();
  const { contrato, confirmar } = b.data;
  const sucesso = (d: object) => semCache(ok(d, { requestId: c.requestId }));
  try {
    const cliente = await lerVinculo(createAdminClient(), c.orgId, c.contactId);
    if (!cliente || !process.env.SUPABASE_DB_URL) return c.negar();
    const db = (pool ??= createPool(process.env.SUPABASE_DB_URL));
    const args = [
      c.orgId,
      c.conversationId,
      c.contactId,
      c.userId,
      req.headers.get("x-isp-revisao"),
      cliente,
      contrato,
    ];
    if (!confirmar) {
      const p = await perguntarAoLeitor(
        c.acesso,
        "painel",
        { "X-Customer": cliente, "X-Contract": contrato },
        painel,
        req.signal,
      );
      if (
        p.contrato !== contrato ||
        p.internet !== "bloqueio_atraso" ||
        p.confianca?.situacao !== "tem_direito" ||
        Math.abs(Date.now() - Date.parse(p.consulta)) > 120000 ||
        !(await c.aindaVale())
      )
        return c.negar();
      const { rows } = await db.query(
        `insert into prata_copiloto.pedidos(org,conversa,contato,usuario,revisao,cliente,contrato)
 select * from (values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::text,$7::text)) p(org,conversa,contato,usuario,revisao,cliente,contrato)
 where ${autorizado} returning id`,
        args,
      );
      return rows[0] ? sucesso({ recibo: rows[0].id }) : c.negar();
    }
    if (!(await c.aindaVale())) return c.negar();
    const r = await db.query(
      `update prata_copiloto.pedidos p set estado='fila',enviado=now() where org=$1 and conversa=$2 and contato=$3 and usuario=$4 and revisao=$5 and cliente=$6 and contrato=$7 and id=$8 and estado='preparo' and criado>now()-interval '60 seconds' and ${autorizado}
 and not exists(select 1 from prata_copiloto.pedidos q where q.org=p.org and q.contrato=p.contrato and q.enviado>now()-interval '5 minutes')`,
      [...args, confirmar],
    );
    if (!r.rowCount) return c.negar();
    for (let i = 0; i < 36; i++) {
      await new Promise((resolve) => setTimeout(resolve, 800));
      const {
        rows: [x],
      } = await db.query("select estado from prata_copiloto.pedidos where id=$1", [confirmar]);
      if (x && !["fila", "executando"].includes(x.estado))
        return (await c.aindaVale()) ? sucesso({ resultado: x.estado }) : c.negar();
    }
    return sucesso({ resultado: "incerta" });
  } catch {
    return fail("isp_unavailable", "Confira a situação no IXC antes de repetir.", 503, {
      requestId: c.requestId,
    });
  }
}
