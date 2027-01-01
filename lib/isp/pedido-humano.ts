import type pg from "pg";
import { acessoIsp } from "./acesso";
import { perguntarAoLeitor } from "./leitor";
import { z } from "zod";
const resposta = z
  .object({
    resultado: z.enum(["liberada", "sem_direito", "desligada", "incerta"]),
    situacao: z.string(),
  })
  .strict();
export const autorizado = `exists (select 1 from public.conversations c join public.isp_vinculos v on v.organization_id=c.organization_id and v.contact_id=c.contact_id
 join public.contacts t on t.id=c.contact_id and t.organization_id=c.organization_id
 where c.id=p.conversa and c.organization_id=p.org and c.contact_id=p.contato and v.customer_id::text=p.cliente and c.service_revision=p.revisao
 and not c.is_group and c.status='claimed' and c.assigned_to_user_id=p.usuario and c.assignee_kind='user' and t.is_anonymized=false)`;
export async function executarPedido(pool: pg.Pool) {
  const {
    rows: [p],
  } = await pool.query(`update prata_copiloto.pedidos p set estado='executando'
 where id=(select id from prata_copiloto.pedidos p where estado='fila' and enviado>now()-interval '10 seconds'
 and ${autorizado} order by enviado limit 1 for update skip locked) and estado='fila' returning *`);
  if (!p) return;
  const cfg = acessoIsp(p.org, p.usuario);
  let estado = "recusada";
  if (cfg)
    try {
      const r = await perguntarAoLeitor(
        cfg,
        "agente/confianca/liberar",
        { "X-Customer": p.cliente, "X-Contract": p.contrato },
        resposta,
        undefined,
        23500,
      );
      estado = r.resultado === "liberada" && r.situacao !== "ativa" ? "incerta" : r.resultado;
    } catch {
      estado = "incerta";
    }
  await pool.query(
    "update prata_copiloto.pedidos set estado=$2 where id=$1 and estado='executando'",
    [p.id, estado],
  );
}
export async function iniciarPedidos(pool: pg.Pool) {
  if (!process.env.ISP_LEITURA_JSON) return;
  if (!(await pool.query("select to_regclass('prata_copiloto.pedidos') as ok")).rows[0]?.ok) return;
  let ocupado = false,
    i = 0;
  setInterval(async () => {
    if (ocupado) return;
    ocupado = true;
    try {
      if (i++ % 30 === 0) {
        await pool.query(
          "update prata_copiloto.pedidos set estado='incerta' where estado in ('fila','executando') and enviado<now()-interval '60 seconds'",
        );
        await pool.query(
          "delete from prata_copiloto.pedidos where criado<now()-interval '30 days' or (estado='preparo' and criado<now()-interval '5 minutes')",
        );
      }
      await executarPedido(pool);
    } catch {
      console.warn("Copiloto: fila indisponível");
    } finally {
      ocupado = false;
    }
  }, 2000).unref();
}
