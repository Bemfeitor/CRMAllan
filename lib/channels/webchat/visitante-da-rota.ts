/**
 * A porta das rotas do visitante que leem ou recebem arquivo: token, limite e conexão, nesta ordem.
 * A conexão e a organização saem do token assinado e da linha no banco, nunca do pedido.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { fail } from "@/lib/api/wrappers";
import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

import { conexaoPeloId, tokenDoBearer, type ConexaoPublica } from "./conexao-pela-chave";
import { lerTokenDeVisitante } from "./token";

export const JANELA_SEGUNDOS = 60;

export function recusaPorLimite(segundos = JANELA_SEGUNDOS) {
  return fail("rate_limited", "Too many requests.", 429, { headers: { "Retry-After": String(segundos) } });
}

export interface VisitanteNaRota {
  ok: true;
  admin: SupabaseClient;
  conexao: ConexaoPublica;
  visitanteId: string;
  renovar: boolean;
}

export async function visitanteDaRota(
  req: Request,
  rota: string,
  limitePorMinuto: number,
  agora: Date,
): Promise<VisitanteNaRota | { ok: false; resposta: Response }> {
  const recusa = (resposta: Response) => ({ ok: false as const, resposta });
  const token = tokenDoBearer(req.headers);
  if (!token) return recusa(fail("unauthenticated", "Missing token.", 401));

  const visitante = lerTokenDeVisitante(token, agora);
  if (!visitante.ok) {
    // Sem segredo no servidor nenhum token pode ser conferido: defeito de configuração, não 401.
    if (visitante.motivo === "segredo_ausente") {
      logger.error("webchat: INTERNAL_SECRET ausente; token de visitante não pode ser conferido", {
        rota,
        motivo: visitante.motivo,
      });
      return recusa(fail("internal_error", "Internal error.", 500));
    }
    return recusa(fail("unauthenticated", "Invalid token.", 401));
  }

  const teto = await checkRateLimit(`webchat:${rota}:visitante:${visitante.visitanteId}`, limitePorMinuto, JANELA_SEGUNDOS);
  if (!teto.allowed) return recusa(recusaPorLimite());

  const admin = createAdminClient();
  const conexao = await conexaoPeloId(admin, visitante.channelSessionId);
  // Conexão arquivada, organização suspensa ou módulo desligado: o mesmo 404 da chave.
  if (!conexao) return recusa(fail("not_found", "Not found.", 404));
  return { ok: true, admin, conexao, visitanteId: visitante.visitanteId, renovar: visitante.renovar };
}
