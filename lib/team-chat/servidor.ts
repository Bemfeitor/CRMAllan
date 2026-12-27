/**
 * Chat da equipe, lado do servidor.
 *
 * Tudo aqui usa o cliente de serviço, que não passa pela RLS: por isso cada consulta leva o
 * `organization_id` da sessão, e nenhuma rota lê ou escreve sem antes passar por `acessoAoChat`.
 */
import type { NextResponse } from "next/server";
import { z } from "zod";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { fail, type ApiError } from "@/lib/api/wrappers";
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { TipoDeConversa } from "@/lib/team-chat/regras";

type Admin = ReturnType<typeof createAdminClient>;

export const BALDE = "internal-media";
export const COLUNAS_DA_MENSAGEM =
  "id, author_user_id, body, media_storage_path, media_mime, media_name, media_size_bytes, created_at, deleted_at";

export interface LinhaDaMensagem {
  id: string;
  author_user_id: string | null;
  body: string | null;
  media_storage_path: string | null;
  media_mime: string | null;
  media_name: string | null;
  media_size_bytes: number | null;
  created_at: string;
  deleted_at: string | null;
}

export interface ChatAcessivel {
  id: string;
  kind: TipoDeConversa;
  name: string | null;
  created_by: string | null;
  last_read_at: string;
}

/**
 * A conversa, se a pessoa participa dela. `null` quando não participa OU quando não existe: a rota
 * responde 404 nos dois casos, para não confirmar a existência de conversa alheia.
 */
export async function acessoAoChat(
  admin: Admin,
  orgId: string,
  userId: string,
  chatId: string,
): Promise<ChatAcessivel | null> {
  const { data: membro, error } = await admin
    .from("team_chat_members")
    .select("last_read_at")
    .eq("organization_id", orgId)
    .eq("chat_id", chatId)
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`team_chat_members: ${error.message}`);
  if (!membro) return null;

  const { data: chat, error: erroDoChat } = await admin
    .from("team_chats")
    .select("id, kind, name, created_by")
    .eq("organization_id", orgId)
    .eq("id", chatId)
    .maybeSingle();
  if (erroDoChat) throw new Error(`team_chats: ${erroDoChat.message}`);
  if (!chat) return null;
  return { ...(chat as Omit<ChatAcessivel, "last_read_at">), last_read_at: membro.last_read_at as string };
}

const uuid = z.string().uuid();

/** `acessoAoChat` com as respostas prontas: 404 para quem não participa, 500 quando o banco falha. */
export async function abrirChat(
  admin: Admin,
  quem: { orgId: string; userId: string; idioma: Idioma; requestId: string },
  chatId: string,
): Promise<{ ok: true; chat: ChatAcessivel } | { ok: false; response: NextResponse<ApiError> }> {
  const { requestId } = quem;
  const naoAchou = () =>
    fail("not_found", traduzir("Conversa não encontrada.", quem.idioma), 404, { requestId });
  if (!uuid.safeParse(chatId).success) return { ok: false, response: naoAchou() };
  try {
    const chat = await acessoAoChat(admin, quem.orgId, quem.userId, chatId);
    return chat ? { ok: true, chat } : { ok: false, response: naoAchou() };
  } catch (causa) {
    return {
      ok: false,
      response: fail("internal_error", traduzir("Não foi possível abrir a conversa.", quem.idioma), 500, {
        requestId,
        causa,
      }),
    };
  }
}

/** Quem pertence à organização hoje: convite aceito e acesso não revogado. */
export async function pessoasAtivas(admin: Admin, orgId: string): Promise<Set<string>> {
  const { data, error } = await admin
    .from("user_organizations")
    .select("user_id")
    .eq("organization_id", orgId)
    .is("revoked_at", null)
    .not("accepted_at", "is", null);
  if (error) throw new Error(`user_organizations: ${error.message}`);
  return new Set(((data ?? []) as Array<{ user_id: string }>).map((l) => l.user_id));
}

const JANELA_S = 60;
const ENVIOS_POR_JANELA = 60;

/** Os cabeçalhos do 429, ou `null` quando a pessoa ainda pode enviar. */
export async function limiteDeEnvio(orgId: string, userId: string): Promise<HeadersInit | null> {
  const r = await checkRateLimit(`team-chat:${orgId}:${userId}`, ENVIOS_POR_JANELA, JANELA_S);
  if (r.allowed) return null;
  return {
    "Retry-After": String(JANELA_S),
    "X-RateLimit-Limit": String(r.limit),
    "X-RateLimit-Remaining": "0",
  };
}

export type ResultadoDoEnvio =
  | { ok: true; mensagem: LinhaDaMensagem; repetida: boolean }
  | { ok: false; erro: string };

/**
 * Grava a mensagem com o id que o navegador escolheu. O reenvio da mesma mensagem (rede que caiu
 * depois do commit) bate na chave primária e devolve a linha que já existe, sem duplicar.
 */
export async function gravarMensagem(
  admin: Admin,
  dados: {
    orgId: string;
    chatId: string;
    userId: string;
    id: string;
    body: string | null;
    arquivo?: { path: string; mime: string; nome: string | null; bytes: number };
  },
): Promise<ResultadoDoEnvio> {
  const { data, error } = await admin
    .from("team_chat_messages")
    .insert({
      id: dados.id,
      organization_id: dados.orgId,
      chat_id: dados.chatId,
      author_user_id: dados.userId,
      body: dados.body,
      media_storage_path: dados.arquivo?.path ?? null,
      media_mime: dados.arquivo?.mime ?? null,
      media_name: dados.arquivo?.nome ?? null,
      media_size_bytes: dados.arquivo?.bytes ?? null,
    })
    .select(COLUNAS_DA_MENSAGEM)
    .single();
  if (!error) return { ok: true, mensagem: data as LinhaDaMensagem, repetida: false };
  if (error.code !== "23505") return { ok: false, erro: error.message };

  const { data: existente } = await admin
    .from("team_chat_messages")
    .select(COLUNAS_DA_MENSAGEM)
    .eq("organization_id", dados.orgId)
    .eq("chat_id", dados.chatId)
    .eq("author_user_id", dados.userId)
    .eq("id", dados.id)
    .maybeSingle();
  if (!existente) return { ok: false, erro: error.message };
  return { ok: true, mensagem: existente as LinhaDaMensagem, repetida: true };
}

/** O que a API devolve: sem o caminho do arquivo, que só a rota de mídia conhece. */
export function mensagemParaAApi(linha: LinhaDaMensagem, nome: string | null) {
  return {
    id: linha.id,
    author_user_id: linha.author_user_id,
    author_name: nome,
    body: linha.body,
    media_mime: linha.media_mime,
    media_name: linha.media_name,
    media_size_bytes: linha.media_size_bytes,
    created_at: linha.created_at,
    deleted: linha.deleted_at !== null,
  };
}
