/**
 * O vínculo entre contato e cliente do ERP do provedor — migration 9812.
 *
 * O que se cobra, no banco de verdade:
 *   - só o servidor lê e grava; nem o membro da própria organização alcança a tabela;
 *   - um vínculo por contato, e só de contato da mesma organização;
 *   - na fusão o vínculo acompanha a ficha principal; na anonimização some.
 *
 * Roda no Postgres descartável (`scripts/test-db.sh`), pela ponte `routing-pg-supabase`.
 */
import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";

import { apagarVinculo, lerVinculo } from "@/lib/isp/vinculo";

import { routingPgSupabase } from "../support/routing-pg-supabase";

if (!process.env.TEST_DB_CONTAINER) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${Number(process.env.TEST_DB_PORT ?? 54329)}/postgres`,
  max: 2,
});
const admin = routingPgSupabase(pool).client;

const uuid = (n: number) => `c4a79812-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = uuid(1);
const OUTRA_ORG = uuid(2);
const ATENDENTE = uuid(3);

const consulta = async (sql: string, v: unknown[] = []) => (await pool.query(sql, v)).rows as Record<string, unknown>[];

async function contato(org = ORG) {
  const id = randomUUID();
  await consulta("insert into contacts (id, organization_id, name) values ($1, $2, 'Cliente de Teste')", [id, org]);
  return id;
}
// A ponte não tem `upsert`: o SQL é o que `gravarVinculo` faz no PostgREST (conflito em `contact_id`).
const ligar = (contactId: string, customerId: string) =>
  consulta(
    `insert into isp_vinculos (contact_id, organization_id, customer_id, confirmed_by) values ($1, $2, $3, $4)
     on conflict (contact_id) do update set customer_id = excluded.customer_id, confirmed_by = excluded.confirmed_by`,
    [contactId, ORG, customerId, ATENDENTE],
  );

beforeAll(async () => {
  await consulta("insert into auth.users (id, email) values ($1, 'atendente-vinculo@teste.local') on conflict do nothing", [ATENDENTE]);
  for (const [id, slug] of [[ORG, "vinculo-a"], [OUTRA_ORG, "vinculo-b"]]) {
    await consulta(
      `insert into organizations (id, slug, legal_name, display_name, status)
       values ($1, $2::citext, $2::text, $2::text, 'active') on conflict (id) do nothing`,
      [id, slug],
    );
  }
  await consulta(
    `insert into user_organizations (user_id, organization_id, role, accepted_at)
     values ($1, $2, 'admin', now()) on conflict do nothing`,
    [ATENDENTE, ORG],
  );
});
afterAll(() => pool.end());

it("grava, troca e apaga um vínculo por contato, sempre dentro da organização", async () => {
  const c = await contato();
  await ligar(c, "7");
  await ligar(c, "8");
  expect(await lerVinculo(admin, ORG, c)).toBe("8");
  expect(await lerVinculo(admin, OUTRA_ORG, c)).toBeNull();
  await apagarVinculo(admin, OUTRA_ORG, c);
  expect(await lerVinculo(admin, ORG, c)).toBe("8");
  await apagarVinculo(admin, ORG, c);
  expect(await lerVinculo(admin, ORG, c)).toBeNull();
});

it("recusa contato de outra organização e código que não é do ERP", async () => {
  const deOutra = await contato(OUTRA_ORG);
  await expect(ligar(deOutra, "7")).rejects.toMatchObject({ code: "23503" });
  await expect(ligar(await contato(), "7 or 1=1")).rejects.toMatchObject({ code: "23514" });
});

it("só o servidor alcança a tabela, mesmo com o GRANT de volta por engano", async () => {
  const c = await contato();
  await ligar(c, "7");
  const cliente = await pool.connect();
  try {
    for (const papel of ["anon", "authenticated"]) {
      await cliente.query("begin");
      await cliente.query(`set local role ${papel}`);
      await expect(cliente.query("select 1 from isp_vinculos")).rejects.toMatchObject({ code: "42501" });
      await cliente.query("rollback");
    }
    await cliente.query("begin");
    await cliente.query("grant select on isp_vinculos to authenticated");
    await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ATENDENTE, role: "authenticated" })]);
    await cliente.query("set local role authenticated");
    expect((await cliente.query("select 1 from isp_vinculos")).rowCount).toBe(0);
    await cliente.query("rollback");
    await cliente.query("begin");
    await cliente.query("set local role service_role");
    expect((await cliente.query("select 1 from isp_vinculos where contact_id = $1", [c])).rowCount).toBe(1);
    await cliente.query("rollback");
  } finally {
    cliente.release();
  }
});

it("na fusão o vínculo vai para a ficha principal; o que ela já tem prevalece", async () => {
  const cliente = await pool.connect();
  const fundir = async (principal: string, outra: string) => {
    await cliente.query("begin");
    await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ATENDENTE, role: "authenticated" })]);
    await cliente.query("select public.fn_mesclar_contatos($1, $2, $3::uuid[])", [ORG, principal, [outra]]);
    await cliente.query("commit");
  };
  try {
    const [a, b, c, d] = [await contato(), await contato(), await contato(), await contato()];
    await ligar(b, "7");
    await fundir(a, b);
    expect(await lerVinculo(admin, ORG, a)).toBe("7");
    await ligar(c, "1");
    await ligar(d, "2");
    await fundir(c, d);
    expect(await lerVinculo(admin, ORG, c)).toBe("1");
  } finally {
    await cliente.query("rollback").catch(() => undefined);
    cliente.release();
  }
});

it("anonimizar o contato apaga o caminho até a pessoa no ERP", async () => {
  const c = await contato();
  await ligar(c, "7");
  await consulta("update contacts set is_anonymized = true, anonymized_at = now() where id = $1", [c]);
  expect(await lerVinculo(admin, ORG, c)).toBeNull();
});
