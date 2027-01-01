/**
 * /api/v1/isp/senha-de-manutencao — quem administra define a senha que o atendente digita antes de mexer
 * na conexão de um assinante. GET diz se existe e quando mudou; a senha nunca volta.
 */
import { randomUUID } from "node:crypto";

import type pg from "pg";
import { z } from "zod";

import { createPool } from "@/lib/agent-engine/db/pool";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { acessoIsp } from "@/lib/isp/acesso";
import { semCache } from "@/lib/isp/contexto";
import { guardarSenha, senhaDeManutencaoSchema, situacaoDaSenha } from "@/lib/isp/senha-de-manutencao";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

let pool: pg.Pool | undefined;

async function entrar(req: Request) {
  const requestId = randomUUID();
  const nao = (response: Response) => ({ ok: false as const, response });
  // Só pessoa com sessão: token de API não define senha de gente.
  if (req.headers.has("authorization")) return nao(fail("not_found", "Não encontrado.", 404, { requestId }));
  const auth = await requireRole("admin", { requestId, resource: "organizations" });
  if (!auth.ok) return nao(auth.response);
  const url = process.env.SUPABASE_DB_URL;
  if (auth.user.support || !url || !acessoIsp(auth.org.orgId, auth.user.id)) {
    return nao(fail("not_found", traduzir("A conexão com o provedor não está ligada nesta empresa.", auth.user.idioma), 404, { requestId }));
  }
  return { ok: true as const, requestId, db: (pool ??= createPool(url)), orgId: auth.org.orgId, user: auth.user };
}

const indisponivel = (requestId: string, idioma: Parameters<typeof traduzir>[1]) =>
  fail("isp_unavailable", traduzir("A senha de manutenção ainda não está disponível nesta instalação.", idioma), 503, { requestId });

export async function GET(req: Request): Promise<Response> {
  const c = await entrar(req);
  if (!c.ok) return c.response;
  try {
    return semCache(ok(await situacaoDaSenha(c.db, c.orgId), { requestId: c.requestId }));
  } catch {
    return indisponivel(c.requestId, c.user.idioma);
  }
}

export async function PUT(req: Request): Promise<Response> {
  const recusado = await requireSupportWrite();
  if (recusado) return recusado;
  const c = await entrar(req);
  if (!c.ok) return c.response;
  const corpo = z.object({ senha: senhaDeManutencaoSchema }).strict().safeParse(await req.json().catch(() => null));
  if (!corpo.success) {
    return fail("validation_failed", traduzir("Use de 6 a 64 caracteres.", c.user.idioma), 422, { requestId: c.requestId });
  }
  try {
    await guardarSenha(c.db, c.orgId, c.user.id, corpo.data.senha);
    void audit({
      action: "isp.maintenance_password_changed", actorUserId: c.user.id, organizationId: c.orgId,
      resourceType: "organization", resourceId: c.orgId, requestId: c.requestId, metadata: {},
    });
    return semCache(ok(await situacaoDaSenha(c.db, c.orgId), { requestId: c.requestId }));
  } catch {
    return indisponivel(c.requestId, c.user.idioma);
  }
}
