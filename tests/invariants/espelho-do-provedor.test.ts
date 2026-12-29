/**
 * O espelho do ERP do provedor (migration 9813) é só do servidor: guarda dado de
 * assinante, e nenhuma sessão do navegador pode lê-lo, nem com o GRANT de volta.
 */
import pg from "pg";
import { afterAll, expect, it } from "vitest";

if (!process.env.TEST_DB_CONTAINER) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${Number(process.env.TEST_DB_PORT ?? 54329)}/postgres`,
  max: 1,
});
const ORG = "c4a79813-0000-4000-8000-000000000001";
const MEMBRO = "c4a79813-0000-4000-8000-000000000002";
afterAll(() => pool.end());

it("anon e authenticated não leem o espelho; com o GRANT de volta, o membro lê zero", async () => {
  const c = await pool.connect();
  try {
    for (const papel of ["anon", "authenticated"]) {
      await c.query("begin");
      await c.query(`set local role ${papel}`);
      await expect(c.query("select 1 from isp_espelho")).rejects.toMatchObject({ code: "42501" });
      await c.query("rollback");
    }
    await c.query("begin");
    await c.query("insert into auth.users (id, email) values ($1, 'espelho@teste.local')", [MEMBRO]);
    await c.query("insert into organizations (id, slug, legal_name, display_name, status) values ($1, 'espelho-a', 'espelho-a', 'espelho-a', 'active')", [ORG]);
    await c.query("insert into user_organizations (user_id, organization_id, role, accepted_at) values ($1, $2, 'admin', now())", [MEMBRO, ORG]);
    await c.query(
      "insert into isp_espelho (organization_id, customer_id, nome, documento_mascarado, coletado_em) values ($1, '101', 'Assinante de Teste', '***', now())",
      [ORG],
    );
    await c.query("grant select on isp_espelho to authenticated");
    await c.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: MEMBRO, role: "authenticated" })]);
    await c.query("set local role authenticated");
    expect((await c.query("select 1 from isp_espelho")).rowCount).toBe(0);
    await c.query("set local role service_role");
    expect((await c.query("select 1 from isp_espelho where organization_id = $1", [ORG])).rowCount).toBe(1);
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
});
