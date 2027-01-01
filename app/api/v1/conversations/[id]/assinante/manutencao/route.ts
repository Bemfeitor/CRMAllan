/**
 * /api/v1/conversations/[id]/assinante/manutencao — as ações que o provedor executa a pedido do atendente.
 *
 * GET diz quais o provedor já ligou, se há senha de manutenção e o que foi feito nesta conversa.
 * POST pede uma ação. As de manutenção (`pedeSenha`) só entram na fila com a senha certa. Quem executa
 * é o worker, pela ponte: esta rota não fala com o aparelho de ninguém.
 */
import type pg from "pg";
import { z } from "zod";

import { createPool } from "@/lib/agent-engine/db/pool";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { ACOES_DO_PROVEDOR, ehDoProvedor, pedeSenha } from "@/lib/isp/acoes";
import { contextoIsp, semCache, type ContextoIsp } from "@/lib/isp/contexto";
import { motivoDaFalha, perguntarAoLeitor } from "@/lib/isp/leitor";
import { painel } from "@/lib/isp/painel";
import { autorizado } from "@/lib/isp/pedido-humano";
import { conferirSenha, situacaoDaSenha } from "@/lib/isp/senha-de-manutencao";
import { lerVinculo } from "@/lib/isp/vinculo";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const saude = z.object({ acoes: z.array(z.string()).default([]) });
const pedido = z.object({
  contrato: z.string().regex(/^[1-9]\d{0,14}$/),
  acao: z.enum(ACOES_DO_PROVEDOR),
  senha: z.string().min(1).max(64).optional(),
}).strict();

let pool: pg.Pool | undefined;
const banco = () => (process.env.SUPABASE_DB_URL ? (pool ??= createPool(process.env.SUPABASE_DB_URL)) : null);

const ligadas = async (c: ContextoIsp, sinal: AbortSignal) =>
  (await perguntarAoLeitor(c.acesso, "saude", {}, saude, sinal, 5_000)).acoes.filter(ehDoProvedor);

export async function GET(req: Request, ctx: Ctx): Promise<Response> {
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  const db = banco();
  const [acoes, guardado] = await Promise.all([
    // Ponte fora do ar é "nada ligado": o botão trava em vez de prometer.
    ligadas(c, req.signal).catch(() => []),
    db ? Promise.all([
      situacaoDaSenha(db, c.orgId),
      db.query(
        "select id,acao,estado,enviado from prata_copiloto.acoes where org=$1 and conversa=$2 and revisao=$3::bigint order by enviado desc limit 10",
        [c.orgId, c.conversationId, req.headers.get("x-isp-revisao")],
      ),
    ]).catch(() => null) : null,
  ]);
  if (!(await c.aindaVale())) return c.negar();
  return semCache(ok({
    // Sem as tabelas não há fila: nenhuma ação é oferecida.
    ligadas: guardado ? acoes : [],
    senha_definida: guardado?.[0].definida ?? false,
    feitas: (guardado?.[1].rows ?? []).map((a) => ({ id: a.id, acao: a.acao, estado: a.estado, em: new Date(a.enviado).toISOString() })),
  }, { requestId: c.requestId }));
}

export async function POST(req: Request, ctx: Ctx): Promise<Response> {
  const recusado = await requireSupportWrite();
  if (recusado) return recusado;
  const c = await contextoIsp(req, ctx.params);
  if (!c.ok) return c.response;
  if (req.headers.get("sec-fetch-site") !== "same-origin" || !req.headers.get("content-type")?.startsWith("application/json")) return c.negar();
  const corpo = pedido.safeParse(await req.json().catch(() => null));
  const db = banco();
  if (!corpo.success || !db) return c.negar();
  const { contrato, acao, senha } = corpo.data;
  const recusar = (codigo: "state_conflict" | "forbidden" | "rate_limited", texto: string, status: number) =>
    fail(codigo, traduzir(texto, c.idioma), status, { requestId: c.requestId });
  const registrar = (action: "isp.provider_action_requested" | "isp.maintenance_password_refused", resultado: string) =>
    void audit({
      action, actorUserId: c.userId, organizationId: c.orgId, resourceType: "contact", resourceId: c.contactId,
      requestId: c.requestId, metadata: { conversation_id: c.conversationId, contrato, acao, resultado },
    });
  try {
    const cliente = await lerVinculo(createAdminClient(), c.orgId, c.contactId);
    if (!cliente) return c.negar();
    // O contrato vem do corpo: o provedor confirma que ele é deste cliente antes de qualquer ação.
    const [acoes, lido] = await Promise.all([
      ligadas(c, req.signal),
      perguntarAoLeitor(c.acesso, "painel", { "X-Customer": cliente, "X-Contract": contrato }, painel, req.signal, 8_000),
    ]);
    if (lido.contrato !== contrato) return c.negar();
    if (!acoes.includes(acao)) return recusar("state_conflict", "Esta ação ainda não foi ligada no servidor do provedor.", 409);
    const dados = [c.orgId, c.conversationId, c.contactId, c.userId, req.headers.get("x-isp-revisao"), cliente, contrato];
    const { rows: [pode] } = await db.query(
      `select ${autorizado} as sim from (values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::text,$7::text)) p(org,conversa,contato,usuario,revisao,cliente,contrato)`,
      dados,
    );
    if (!pode?.sim) return recusar("state_conflict", "Assuma a conversa antes de executar esta ação.", 409);
    if (pedeSenha(acao)) {
      if (!senha) return recusar("forbidden", "Senha de manutenção incorreta.", 403);
      const conferencia = await conferirSenha(db, c.orgId, c.userId, senha);
      if (conferencia !== "certa") {
        registrar("isp.maintenance_password_refused", conferencia);
        if (conferencia === "sem_senha") return recusar("state_conflict", "Quem administra ainda não definiu a senha de manutenção.", 409);
        return conferencia === "bloqueada"
          ? recusar("rate_limited", "Muitas tentativas com a senha errada. Espere 10 minutos.", 429)
          : recusar("forbidden", "Senha de manutenção incorreta.", 403);
      }
    }
    if (!(await c.aindaVale())) return c.negar();
    // O índice único barra duas ao mesmo tempo no contrato; a repetição em seguida é barrada aqui.
    const { rows: [novo] } = await db.query(
      `insert into prata_copiloto.acoes(org,conversa,contato,usuario,revisao,cliente,contrato,acao)
       select p.*,$8 from (values($1::uuid,$2::uuid,$3::uuid,$4::uuid,$5::bigint,$6::text,$7::text)) p(org,conversa,contato,usuario,revisao,cliente,contrato)
       where ${autorizado} and not exists(select 1 from prata_copiloto.acoes q where q.org=p.org and q.contrato=p.contrato and q.acao=$8
         and q.estado in ('feita','incerta') and q.enviado>now()-interval '5 minutes')
       on conflict do nothing returning id`,
      [...dados, acao],
    );
    if (!novo) return recusar("state_conflict", "Uma ação já foi pedida para este contrato. Espere alguns minutos antes de repetir.", 409);
    let resultado = "incerta";
    let link: string | null = null;
    for (let i = 0; i < 36; i++) {
      await new Promise((seguir) => setTimeout(seguir, 800));
      const { rows: [a] } = await db.query("select estado,retorno from prata_copiloto.acoes where id=$1", [novo.id]);
      if (a && !["fila", "executando"].includes(a.estado)) {
        resultado = a.estado;
        link = a.retorno;
        break;
      }
    }
    registrar("isp.provider_action_requested", resultado);
    if (!(await c.aindaVale())) return c.negar();
    return semCache(ok({ resultado, link }, { requestId: c.requestId }));
  } catch (causa) {
    return fail("isp_unavailable", traduzir("Sem confirmação do provedor. Confira a situação antes de repetir.", c.idioma), 503, {
      requestId: c.requestId, causa: motivoDaFalha(causa),
    });
  }
}
