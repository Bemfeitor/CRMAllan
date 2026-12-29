/**
 * Protocolo, motivo e números do Painel de atendimento — migrations 9814 a 9816.
 *
 * O que se cobra, no banco de verdade:
 *   - cada vez que a conversa abre nasce UM atendimento com protocolo próprio, e o
 *     encerramento o fecha com quem, por quê e em que departamento;
 *   - só o servidor lê, grava e chama as funções; nem o membro da organização alcança;
 *   - o painel conta por organização e não mistura contato pessoal;
 *   - um funil só se liga a departamento da própria organização.
 */
import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

if (!process.env.TEST_DB_CONTAINER) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${Number(process.env.TEST_DB_PORT ?? 54329)}/postgres`,
  max: 2,
});
const uuid = (n: number) => `c4a79814-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = uuid(1);
const OUTRA_ORG = uuid(2);
const ATENDENTE = uuid(3);
const SUPORTE = uuid(4);
const SETOR_DE_OUTRA = uuid(5);
const CANAL = { [ORG]: uuid(6), [OUTRA_ORG]: uuid(7) };

const consulta = async (sql: string, v: unknown[] = []) => (await pool.query(sql, v)).rows as Record<string, unknown>[];

async function conversa(org = ORG, colunas: Record<string, unknown> = {}) {
  const [contato, id] = [randomUUID(), randomUUID()];
  await consulta("insert into contacts (id, organization_id, name) values ($1, $2, 'Cliente de Teste')", [contato, org]);
  const linha: Record<string, unknown> = {
    id, organization_id: org, contact_id: contato, channel_session_id: CANAL[org], channel: "whatsapp", ...colunas,
  };
  const nomes = Object.keys(linha);
  await consulta(
    `insert into conversations (${nomes.join(", ")}) values (${nomes.map((_, i) => `$${i + 1}`).join(", ")})`,
    Object.values(linha),
  );
  return id;
}
const atendimentos = (id: string) =>
  consulta("select * from atendimentos where conversation_id = $1 order by started_at, created_at, protocolo", [id]);
const revisao = async (id: string) =>
  Number((await consulta("select service_revision from conversations where id = $1", [id]))[0]!.service_revision);
const encerrar = async (id: string, motivo: string, org = ORG) =>
  consulta("select * from fn_encerrar_atendimento($1, $2, $3, $4, $5)", [org, id, await revisao(id), motivo, ATENDENTE]);
const painel = async (org: string) =>
  (await consulta("select fn_painel_de_atendimento($1, date_trunc('day', now())) as p", [org]))[0]!.p as Record<string, unknown> & {
    encerrados_hoje: Record<string, number>;
    departamentos: Array<Record<string, unknown>>;
    atendentes: Array<Record<string, unknown>>;
  };

beforeAll(async () => {
  await consulta("insert into auth.users (id, email) values ($1, 'atendente-protocolo@teste.local') on conflict do nothing", [ATENDENTE]);
  for (const [id, slug] of [[ORG, "protocolo-a"], [OUTRA_ORG, "protocolo-b"]] as const) {
    await consulta(
      `insert into organizations (id, slug, legal_name, display_name, status)
       values ($1, $2::citext, $2::text, $2::text, 'active') on conflict (id) do nothing`,
      [id, slug],
    );
    await consulta(
      `insert into channel_sessions (id, organization_id, waha_session_name, status, webhook_path_token, webhook_secret_encrypted)
       values ($1, $2, $3, 'WORKING', $3, '\\x00'::bytea) on conflict (id) do nothing`,
      [CANAL[id], id, slug],
    );
  }
  await consulta(
    `insert into user_organizations (user_id, organization_id, role, accepted_at)
     values ($1, $2, 'admin', now()) on conflict do nothing`,
    [ATENDENTE, ORG],
  );
  await consulta("insert into attendant_sectors (id, organization_id, name, kind) values ($1, $2, 'Suporte', 'atendimento')", [SUPORTE, ORG]);
  await consulta("insert into attendant_sectors (id, organization_id, name) values ($1, $2, 'Alheio')", [SETOR_DE_OUTRA, OUTRA_ORG]);
});
afterAll(() => pool.end());

it("abre um atendimento por vez, fecha com motivo e abre outro protocolo ao reabrir", async () => {
  const id = await conversa(ORG, { sector_id: SUPORTE });
  let linhas = await atendimentos(id);
  expect(linhas).toHaveLength(1);
  expect(linhas[0]!.protocolo).toMatch(/^20\d{6}\d{6,}$/);
  expect(linhas[0]!.closed_at).toBeNull();

  await encerrar(id, "  Resolvido  ");
  linhas = await atendimentos(id);
  expect(linhas).toHaveLength(1);
  expect(linhas[0]).toMatchObject({
    close_reason: "Resolvido", closed_kind: "atendente", closed_by_user_id: ATENDENTE, sector_id: SUPORTE,
  });
  expect(linhas[0]!.closed_at).not.toBeNull();

  // Encerrar de novo não troca o motivo de quem encerrou.
  await encerrar(id, "Engano");
  expect((await atendimentos(id))[0]!.close_reason).toBe("Resolvido");

  await consulta("select fn_service_status($1, $2, 'open', $3)", [ORG, id, await revisao(id)]);
  linhas = await atendimentos(id);
  expect(linhas).toHaveLength(2);
  expect(new Set(linhas.map((l) => l.protocolo)).size).toBe(2);
  expect(linhas.filter((l) => l.closed_at === null)).toHaveLength(1);
});

it("a falha do registro não impede a conversa de encerrar", async () => {
  const id = await conversa();
  const cliente = await pool.connect();
  try {
    await cliente.query("begin");
    await cliente.query("alter table atendimentos rename to atendimentos_fora");
    await cliente.query("update conversations set status = 'closed' where id = $1", [id]);
    expect((await cliente.query("select status from conversations where id = $1", [id])).rows[0].status).toBe("closed");
  } finally {
    await cliente.query("rollback");
    cliente.release();
  }
});

it("só o servidor alcança a tabela e as funções, mesmo com o GRANT de volta por engano", async () => {
  const id = await conversa();
  const cliente = await pool.connect();
  const negado = async (papel: string, sql: string) => {
    await cliente.query("begin");
    await cliente.query(`set local role ${papel}`);
    await expect(cliente.query(sql)).rejects.toMatchObject({ code: "42501" });
    await cliente.query("rollback");
  };
  try {
    for (const papel of ["anon", "authenticated"]) {
      await negado(papel, "select 1 from atendimentos");
      await negado(papel, `select fn_painel_de_atendimento('${ORG}', now())`);
      await negado(papel, `select fn_novo_protocolo('${ORG}', now())`);
      await negado(papel, `select fn_encerrar_atendimento('${ORG}', '${id}', 1, 'x', null)`);
    }
    await cliente.query("begin");
    await cliente.query("grant select on atendimentos to authenticated");
    await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ATENDENTE, role: "authenticated" })]);
    await cliente.query("set local role authenticated");
    expect((await cliente.query("select 1 from atendimentos")).rowCount).toBe(0);
    await cliente.query("rollback");
    await cliente.query("begin");
    await cliente.query("set local role service_role");
    expect((await cliente.query("select 1 from atendimentos where conversation_id = $1", [id])).rowCount).toBe(1);
    await cliente.query("rollback");
  } finally {
    await cliente.query("rollback").catch(() => undefined);
    cliente.release();
  }
});

it("não encerra atendimento de outra organização", async () => {
  const id = await conversa(OUTRA_ORG);
  await expect(encerrar(id, "Resolvido", ORG)).rejects.toBeTruthy();
  expect((await atendimentos(id))[0]!.closed_at).toBeNull();
});

it("o painel conta só a própria organização, por atendente e departamento", async () => {
  const antes = await painel(ORG);
  const alheio = await painel(OUTRA_ORG);
  await conversa(ORG, { sector_id: SUPORTE, assigned_to_user_id: ATENDENTE });
  const id = await conversa(ORG, { sector_id: SUPORTE, assigned_to_user_id: ATENDENTE });
  await encerrar(id, "Resolvido");
  const depois = await painel(ORG);

  expect(Number(depois.em_andamento)).toBe(Number(antes.em_andamento) + 1);
  expect(depois.encerrados_hoje.atendentes).toBe((antes.encerrados_hoje.atendentes ?? 0) + 1);
  expect(Number(depois.iniciados_hoje)).toBe(Number(antes.iniciados_hoje) + 2);
  const meu = depois.atendentes.find((a) => a.dono === ATENDENTE)!;
  expect(meu).toMatchObject({ em_andamento: 1 });
  expect(depois.departamentos.some((d) => d.setor === SUPORTE)).toBe(true);
  expect(await painel(OUTRA_ORG)).toEqual(alheio);
});

it("departamento nasce comercial e o funil só aceita departamento da própria organização", async () => {
  expect((await consulta("select kind from attendant_sectors where id = $1", [SETOR_DE_OUTRA]))[0]!.kind).toBe("comercial");
  await expect(consulta("update attendant_sectors set kind = 'outro' where id = $1", [SUPORTE])).rejects.toMatchObject({ code: "23514" });
  const funil = randomUUID();
  await consulta("insert into crm_pipelines (id, organization_id, name, slug, sector_id) values ($1, $2, 'Suporte Técnico', 'suporte-tecnico', $3)", [funil, ORG, SUPORTE]);
  await expect(consulta("update crm_pipelines set sector_id = $1 where id = $2", [SETOR_DE_OUTRA, funil])).rejects.toMatchObject({ code: "23503" });
  await consulta("delete from attendant_sectors where id = $1", [SUPORTE]);
  expect((await consulta("select sector_id, organization_id from crm_pipelines where id = $1", [funil]))[0]).toEqual({ sector_id: null, organization_id: ORG });
});

it("atendimento resolvido não vira venda, e levar o negócio ou o funil de volta ao comercial desfaz", async () => {
  const [setor, funil, comercial, contato, negocio] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  await consulta("insert into attendant_sectors (id, organization_id, name, kind) values ($1, $2, 'Financeiro', 'atendimento')", [setor, ORG]);
  const etapa: Record<string, string> = {};
  for (const [id, slug, dono] of [[funil, "financeiro-t", setor], [comercial, "comercial-t", null]] as const) {
    await consulta("insert into crm_pipelines (id, organization_id, name, slug, sector_id) values ($1, $2, $3, $3, $4)", [id, ORG, slug, dono]);
    etapa[id] = randomUUID();
    await consulta("insert into crm_stages (id, organization_id, pipeline_id, name, slug, position) values ($1, $2, $3, 'Novo', 'novo', 1)", [etapa[id], ORG, id]);
  }
  await consulta("insert into contacts (id, organization_id, name) values ($1, $2, 'Cliente de Teste')", [contato, ORG]);
  await consulta(
    "insert into crm_leads (id, organization_id, pipeline_id, stage_id, contact_id, title, position_in_stage) values ($1, $2, $3, $4, $5, 'Atendimento', 1)",
    [negocio, ORG, funil, etapa[funil], contato],
  );
  const marcado = async () =>
    (await consulta("select nao_comercial_em is not null as m from crm_leads where id = $1", [negocio]))[0]!.m;
  expect(await marcado()).toBe(true);
  await consulta("update crm_leads set pipeline_id = $1, stage_id = $2 where id = $3", [comercial, etapa[comercial], negocio]);
  expect(await marcado()).toBe(false);
  await consulta("update crm_pipelines set sector_id = $1 where id = $2", [setor, comercial]);
  expect(await marcado()).toBe(true);
  await consulta("update attendant_sectors set kind = 'comercial' where id = $1", [setor]);
  expect(await marcado()).toBe(false);
});
