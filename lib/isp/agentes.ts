import type pg from "pg";
import { z } from "zod";
import { painel } from "./painel";

const id = z.string().uuid();
const papeis = z.object({
  organization_id: id,
  atendimento: id,
  suporte: id,
}).strict().refine(d => d.atendimento !== d.suporte);
const acesso = z.object({
  organization_id: id, port: z.literal(18240), secret: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
});
const sessao = z.enum(["online", "offline", "indefinida"]);
const semFicha = z.object({ resultado: z.enum(["conferir_contrato", "indisponivel"]) }).strict();
const espelho = z.object({
  resultado: z.literal("espelho"), sessao, titulos_abertos: z.boolean().nullable(),
  historico: z.object({ amostras_24h: z.number().int().nonnegative(), offline_24h: z.number().int().nonnegative() }).strict().nullable().optional(),
}).strict().or(semFicha);
const suporte = z.object({
  diagnostico: painel.pick({ wifi:true, quedas:true, regiao:true, consulta:true }).extend({
    sinal_em: z.string().datetime().nullable(),
  }).strict().optional(),
  resultado: z.literal("consulta_ao_vivo"), sessao, rx: z.number().min(-60).max(0).nullable(),
}).strict().or(semFicha);

export type Turno = {
  org: string; conversa: string; contato: string; canal: string; agente: string; roteador: string;
};

export function papelDoTurno(t: Turno, raw = process.env.ISP_AGENTES_JSON) {
  try {
    const p = papeis.parse(JSON.parse(raw || "{}"));
    if (p.organization_id !== t.org) return null;
    if (p.atendimento === t.agente) return "resumo";
    if (p.suporte === t.agente) return "suporte";
  } catch { return null; }
  return null;
}

// Nenhum ID vem do modelo. O turno vale enquanto a conversa está com este agente, publicado e ativo
// no roteador, sem pessoa no atendimento. Repetir após o HTTP.
// O status não diz quem atende: a IA responde com a conversa em 'open', e 'ai_handling' só nasce quando
// alguém devolve a conversa ao automático. Quem cala a IA é o responsável, o silêncio ou o encerramento.
const colunasDoTurno = `c.service_revision, c.current_demanda_id, d.revision, c.active_agent_set_at, a.published_version_id`;
const origemDoTurno = `from conversations c
  join contacts p on p.organization_id=c.organization_id and p.id=c.contact_id
  join ai_routers r on r.organization_id=c.organization_id and r.channel_session_id=c.channel_session_id
  join ai_router_members m on m.organization_id=r.organization_id and m.router_id=r.id
  join ai_agents a on a.organization_id=c.organization_id and a.id=m.agent_id
  left join demandas d on d.organization_id=c.organization_id and d.contact_id=p.id and d.id=c.current_demanda_id`;
const condicaoDoTurno = `where c.organization_id=$1 and c.id=$2 and c.contact_id=$3 and c.channel_session_id=$4
   and c.active_ai_agent_id=$5 and a.id=$5 and r.id=$6 and r.is_active and a.is_active
   and a.published_version_id is not null and a.paused_at is null and a.archived_at is null
   and c.status in ('open','pending','ai_handling') and c.assigned_to_user_id is null and not c.is_group
   and c.assignee_kind is distinct from 'user' and not p.is_anonymized
   and (c.bot_silenced_until is null or c.bot_silenced_until<=now())
   and c.service_closed_at is null
   and (c.current_demanda_id is null or (d.id is not null and d.fechada_em is null))
   and ($7::boolean=false or c.active_agent_transfer_at>=c.service_started_at)
   and coalesce(r.config->>'sticky','true')='true'`;

/** O turno antes da identificação: ainda não há titular. */
export const turnoSql = `select ${colunasDoTurno} ${origemDoTurno} ${condicaoDoTurno}`;

/** O turno com o titular conferido neste atendimento, há no máximo 30 minutos. */
export const escopoSql = `select v.customer_id, v.confirmed_at, ${colunasDoTurno} ${origemDoTurno}
  join isp_vinculos v on v.organization_id=c.organization_id and v.contact_id=p.id
 ${condicaoDoTurno}
   and v.confirmed_at>=c.service_started_at and v.confirmed_at>=now()-interval '30 minutes'`;

/** Liga o contato ao titular só se o turno ainda vale, na mesma instrução: ninguém assume no meio. */
export const identificarSql = `insert into isp_vinculos (contact_id, organization_id, customer_id, confirmed_by, confirmed_at)
 select c.contact_id, c.organization_id, $8::text, null, now() ${origemDoTurno} ${condicaoDoTurno}
   and c.service_revision is not distinct from $9::bigint
 on conflict (contact_id) do update set customer_id=excluded.customer_id, confirmed_by=null, confirmed_at=excluded.confirmed_at
  where isp_vinculos.organization_id=excluded.organization_id
 returning contact_id`;

export const parametrosDoTurno = (t: Turno, suporte: boolean) =>
  [t.org, t.conversa, t.contato, t.canal, t.agente, t.roteador, suporte];

/** O endereço e o segredo da ponte. Lança quando a configuração não é desta organização. */
export function acessoDoTurno(t: Turno, raw = process.env.ISP_LEITURA_JSON) {
  const [cfg] = z.tuple([acesso]).parse(JSON.parse(raw || "[]"));
  if (cfg.organization_id !== t.org) throw new Error("organizacao");
  return cfg;
}

export async function consultarDoTurno(pool: pg.Pool, t: Turno, acao: "resumo" | "suporte") {
  const falha = { resultado: "indisponivel" } as const;
  if (papelDoTurno(t) !== acao) return falha;
  try {
    const cfg = acessoDoTurno(t);
    async function conferir() {
      const r = await pool.query(escopoSql, parametrosDoTurno(t, acao === "suporte"));
      if (r.rows.length !== 1 || !/^[1-9]\d{0,14}$/.test(r.rows[0].customer_id)) return null;
      return r.rows[0] as { customer_id: string };
    }
    const vinculo = await conferir();
    if (!vinculo) return { resultado: "confirmar_com_atendente" } as const;
    const r = await fetch("http://127.0.0.1:" + cfg.port + "/v1/agente/" + acao, {
      headers: { Authorization: "Bearer " + cfg.secret, "X-Organization": t.org, "X-Customer": vinculo.customer_id },
      method: "GET", redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10500),
    });
    if (!r.ok) return falha;
    const resposta = (acao === "resumo" ? espelho : suporte).parse(await r.json());
    return JSON.stringify(await conferir()) === JSON.stringify(vinculo) ? resposta : falha;
  } catch { return falha; }
}
