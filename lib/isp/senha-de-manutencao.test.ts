import { expect, it, vi } from "vitest";

import { confere, conferirSenha, resumir, senhaDeManutencaoSchema, TENTATIVAS } from "./senha-de-manutencao";

/** Banco de mentira: guarda o resumo e conta as tentativas, como as duas tabelas. */
function banco(resumo: string | null) {
  let tentativas = 0;
  const query = vi.fn(async (sql: string) => {
    if (sql.startsWith("select resumo")) return { rows: resumo ? [{ resumo }] : [] };
    if (sql.startsWith("select count")) return { rows: [{ total: tentativas }] };
    if (sql.startsWith("insert into prata_copiloto.tentativas")) tentativas++;
    if (sql.startsWith("delete from prata_copiloto.tentativas")) tentativas = 0;
    return { rows: [] };
  });
  return { connect: async () => ({ query, release: vi.fn() }) } as unknown as Parameters<typeof conferirSenha>[0];
}

it("guarda só o resumo, com sal diferente a cada vez", async () => {
  const [a, b] = await Promise.all([resumir("segredo1"), resumir("segredo1")]);
  expect(a).not.toBe(b);
  expect(a).not.toContain("segredo1");
  expect(await confere("segredo1", a)).toBe(true);
  expect(await confere("segredo2", a)).toBe(false);
  expect(await confere("segredo1", "lixo")).toBe(false);
});

it("bloqueia depois das tentativas erradas, até com a senha certa", async () => {
  const db = banco(await resumir("segredo1"));
  for (let i = 0; i < TENTATIVAS; i++) expect(await conferirSenha(db, "o", "u", "errada")).toBe("errada");
  expect(await conferirSenha(db, "o", "u", "segredo1")).toBe("bloqueada");
});

it("a senha certa zera as tentativas, e sem senha definida nada passa", async () => {
  const db = banco(await resumir("segredo1"));
  expect(await conferirSenha(db, "o", "u", "errada")).toBe("errada");
  expect(await conferirSenha(db, "o", "u", "segredo1")).toBe("certa");
  for (let i = 0; i < TENTATIVAS; i++) expect(await conferirSenha(db, "o", "u", "errada")).toBe("errada");
  expect(await conferirSenha(banco(null), "o", "u", "segredo1")).toBe("sem_senha");
});

it("exige de 6 a 64 caracteres", () => {
  expect(senhaDeManutencaoSchema.safeParse("12345").success).toBe(false);
  expect(senhaDeManutencaoSchema.safeParse("123456").success).toBe(true);
});
