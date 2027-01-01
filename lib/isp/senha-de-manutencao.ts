/**
 * A SENHA DE MANUTENÇÃO: uma por organização, definida por quem administra, pedida ao atendente antes
 * de cada ação na conexão do assinante. O banco guarda só o resumo (scrypt com sal), num schema que
 * nenhum papel da API alcança.
 */
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";

import type pg from "pg";
import { z } from "zod";

export const senhaDeManutencaoSchema = z.string().min(6).max(64);

export const TENTATIVAS = 5;
export const ESPERA_MIN = 10;

export type Conferencia = "certa" | "errada" | "bloqueada" | "sem_senha";

const derivar = (senha: string, sal: Buffer) =>
  new Promise<Buffer>((certo, erro) => scrypt(senha.normalize("NFKC"), sal, 32, (e, k) => (e ? erro(e) : certo(k))));

export async function resumir(senha: string): Promise<string> {
  const sal = randomBytes(16);
  return `scrypt.${sal.toString("base64url")}.${(await derivar(senha, sal)).toString("base64url")}`;
}

export async function confere(senha: string, resumo: string): Promise<boolean> {
  const [forma, sal, chave] = resumo.split(".");
  if (forma !== "scrypt" || !sal || !chave) return false;
  const certa = Buffer.from(chave, "base64url");
  const lida = await derivar(senha, Buffer.from(sal, "base64url"));
  return lida.length === certa.length && timingSafeEqual(lida, certa);
}

export async function situacaoDaSenha(db: Pick<pg.Pool, "query">, org: string): Promise<{ definida: boolean; trocada_em: string | null }> {
  const { rows: [s] } = await db.query("select trocada_em from prata_copiloto.senha_manutencao where org=$1", [org]);
  return { definida: !!s, trocada_em: s ? new Date(s.trocada_em).toISOString() : null };
}

/** Troca a senha e zera as tentativas de todos: quem errava a antiga pode usar a nova. */
export async function guardarSenha(db: Pick<pg.Pool, "query">, org: string, usuario: string, senha: string): Promise<void> {
  await db.query(
    `with s as (insert into prata_copiloto.senha_manutencao(org,resumo,trocada_por) values($1,$2,$3)
       on conflict (org) do update set resumo=excluded.resumo,trocada_por=excluded.trocada_por,trocada_em=now())
     delete from prata_copiloto.tentativas where org=$1`,
    [org, await resumir(senha), usuario],
  );
}

/** A tentativa é contada ANTES da conferência, com trava por pessoa: pedidos ao mesmo tempo não escapam do teto. */
export async function conferirSenha(pool: Pick<pg.Pool, "connect">, org: string, usuario: string, senha: string): Promise<Conferencia> {
  const db = await pool.connect();
  try {
    const { rows: [s] } = await db.query("select resumo from prata_copiloto.senha_manutencao where org=$1", [org]);
    if (!s) return "sem_senha";
    await db.query("begin");
    await db.query("select pg_advisory_xact_lock(hashtextextended($1,0))", [`manutencao:${org}:${usuario}`]);
    const { rows: [n] } = await db.query(
      `select count(*)::int as total from prata_copiloto.tentativas where org=$1 and usuario=$2 and em>now()-make_interval(mins=>$3)`,
      [org, usuario, ESPERA_MIN],
    );
    if (n.total >= TENTATIVAS) {
      await db.query("commit");
      return "bloqueada";
    }
    await db.query("insert into prata_copiloto.tentativas(org,usuario) values($1,$2)", [org, usuario]);
    await db.query("commit");
    if (!(await confere(senha, s.resumo))) return "errada";
    await db.query("delete from prata_copiloto.tentativas where org=$1 and usuario=$2", [org, usuario]);
    return "certa";
  } catch (causa) {
    await db.query("rollback").catch(() => undefined);
    throw causa;
  } finally {
    db.release();
  }
}
