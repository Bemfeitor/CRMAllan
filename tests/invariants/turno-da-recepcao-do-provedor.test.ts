import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

import { escopoSql, identificarSql, parametrosDoTurno, turnoSql } from "@/lib/isp/agentes";

/**
 * QUANDO o agente do provedor pode consultar o titular, medido no Postgres.
 *
 * Os testes de `lib/isp` trocam o banco por um dublê que devolve a linha pronta, e por isso deixaram
 * passar uma condição que nunca era verdadeira: `status = 'ai_handling'`. A IA responde com a conversa
 * em `open`; `ai_handling` só nasce quando alguém a devolve ao automático. No primeiro atendimento
 * real, o cliente informou o CPF e a consulta foi recusada antes de sair do CRM.
 *
 * Cada caso semeia, mede e desfaz na mesma transação. Dados sintéticos, sem documento de ninguém.
 */
const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("TEST_DB_CONTAINER ausente: rode por `pnpm test:db`");

const id = (n: number) => `d0d0d0d0-000${n}-4000-8000-00000000000a`;
const [ORG, CANAL, CONTATO, AGENTE, VERSAO, ROTEADOR, CONVERSA, PESSOA] = [1, 2, 3, 4, 5, 6, 7, 8].map(id) as [
  string, string, string, string, string, string, string, string,
];
const turno = { org: ORG, conversa: CONVERSA, contato: CONTATO, canal: CANAL, agente: AGENTE, roteador: ROTEADOR };

const SEMENTE = `
  insert into auth.users (id, email) values ('${PESSOA}', 'recepcao@invariant.test');
  insert into public.organizations (id, slug, legal_name, display_name)
    values ('${ORG}', 'recepcao-inv', 'Recepcao Invariante', 'Recepcao');
  insert into public.channel_sessions (id, organization_id, waha_session_name, webhook_secret_encrypted)
    values ('${CANAL}', '${ORG}', 'recepcao-inv', '\\x00'::bytea);
  insert into public.contacts (id, organization_id, name) values ('${CONTATO}', '${ORG}', 'Contato Sintetico');
  insert into public.ai_agents (id, organization_id, name, system_prompt)
    values ('${AGENTE}', '${ORG}', 'Recepcao Invariante', 'prompt de invariante');
  insert into public.ai_agent_versions
    (id, organization_id, agent_id, version_number, system_prompt, provider, model, channel_session_id, status)
    values ('${VERSAO}', '${ORG}', '${AGENTE}', 1, 'prompt de invariante', 'anthropic', 'modelo', '${CANAL}', 'published');
  update public.ai_agents set published_version_id = '${VERSAO}' where id = '${AGENTE}';
  insert into public.ai_routers (id, organization_id, name, channel_session_id)
    values ('${ROTEADOR}', '${ORG}', 'Roteador Invariante', '${CANAL}');
  insert into public.ai_router_members (organization_id, router_id, agent_id, intent_name, intent_description)
    values ('${ORG}', '${ROTEADOR}', '${AGENTE}', 'geral', 'todo contato');
  insert into public.conversations (id, organization_id, contact_id, channel_session_id, status, service_started_at)
    values ('${CONVERSA}', '${ORG}', '${CONTATO}', '${CANAL}', 'open', now() - interval '1 minute');
  update public.conversations set active_ai_agent_id = '${AGENTE}', active_agent_set_at = now() where id = '${CONVERSA}';
`;

const comValores = (sql: string, valores: unknown[]) =>
  sql.replace(/\$(\d+)/g, (_, n: string) => {
    const v = valores[Number(n) - 1];
    return v === null || v === undefined ? "null" : `'${String(v)}'`;
  });

/** Quantas linhas a consulta devolve depois da mudança pedida, sem deixar nada no banco. */
function linhas(consulta: string, mudanca = ""): number {
  const saida = execFileSync(
    "docker",
    ["exec", "-i", container as string, "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-qtA", "-f", "-"],
    {
      input: `begin; ${SEMENTE} ${mudanca} with r as (${consulta}) select 'linhas=' || count(*) from r; rollback;`,
      encoding: "utf8",
    },
  );
  return Number(/linhas=(\d+)/.exec(saida)?.[1] ?? Number.NaN);
}

const doTurno = comValores(turnoSql, parametrosDoTurno(turno, false));
const naConversa = (campos: string) => `update public.conversations set ${campos} where id = '${CONVERSA}';`;

describe("turno da recepção do provedor no banco", () => {
  it.each(["open", "pending", "ai_handling"])("vale com a conversa em %s, que é como a IA atende", (status) => {
    expect(linhas(doTurno, naConversa(`status = '${status}'`))).toBe(1);
  });

  it.each([
    ["uma pessoa assumiu", naConversa(`status = 'claimed', assigned_to_user_id = '${PESSOA}', assignee_kind = 'user'`)],
    ["a IA foi silenciada", naConversa("bot_silenced_until = 'infinity'")],
    ["o atendimento foi encerrado", naConversa("status = 'closed'")],
    ["outro agente conduz", naConversa("active_ai_agent_id = null")],
    ["o agente foi pausado", `update public.ai_agents set paused_at = now() where id = '${AGENTE}';`],
    ["o roteador foi desligado", `update public.ai_routers set is_active = false where id = '${ROTEADOR}';`],
  ])("não vale quando %s", (_caso, mudanca) => {
    expect(linhas(doTurno, mudanca)).toBe(0);
  });

  it("identifica o titular com a conversa aberta, e o vínculo passa a valer neste atendimento", () => {
    // O `with` de uma escrita precisa ser a consulta inteira, então o vínculo é gravado como mudança.
    const revisao = `(select service_revision from public.conversations where id = '${CONVERSA}')`;
    const gravar = comValores(identificarSql, [...parametrosDoTurno(turno, false), "77", "REVISAO"]).replace(
      "'REVISAO'", revisao,
    );
    expect(linhas(gravar)).toBe(1);
    expect(linhas(comValores(escopoSql, parametrosDoTurno(turno, false)), `${gravar};`)).toBe(1);
  });
});
