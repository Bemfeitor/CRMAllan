/**
 * POST /api/v1/team-chat/[id]/files — arquivo ou áudio gravado, que já nasce como mensagem.
 *
 * Subir e gravar a mensagem são um pedido só: não sobra arquivo sem dono no bucket. Se a linha não
 * grava, o arquivo é removido na hora.
 */
import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { fail, ok } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { requireRole } from "@/lib/auth/require-role";
import { traduzir } from "@/lib/i18n/dicionario";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { extFromMime } from "@/lib/messaging/media/types";
import { mimeParaUpload, validateOutboundMedia } from "@/lib/messaging/media/upload-validation";
import { paraReproducaoAac } from "@/lib/messaging/media/voice-transcode";
import { createAdminClient } from "@/lib/supabase/admin";
import { ARQUIVO_MAXIMO_BYTES } from "@/lib/team-chat/regras";
import { abrirChat, BALDE, gravarMensagem, limiteDeEnvio, mensagemParaAApi } from "@/lib/team-chat/servidor";
import { nomesDosAtendentesCom } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

interface RouteCtx {
  params: Promise<{ id: string }>;
}

/** O nome que a pessoa vê e baixa, sem barra nem caractere de controle; guarda o fim, que tem a extensão. */
function nomeLimpo(nome: string): string | null {
  return nome.replace(/[\p{Cc}/\\]/gu, "").trim().slice(-200) || null;
}

export async function POST(req: NextRequest, ctx: RouteCtx): Promise<Response> {
  const supportDenied = await requireSupportWrite();
  if (supportDenied) return supportDenied;

  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "team_chat" });
  if (!authz.ok) return authz.response;
  const { user, org } = authz;
  const t = (texto: string) => traduzir(texto, user.idioma);
  const grandeDemais = t("O arquivo precisa ter até 15 MB.");

  const admin = createAdminClient();
  const { id: pedida } = await ctx.params;
  const aberta = await abrirChat(
    admin,
    { orgId: org.orgId, userId: user.id, idioma: user.idioma, requestId },
    pedida,
  );
  if (!aberta.ok) return aberta.response;
  const chatId = aberta.chat.id;

  // Antes de ler o corpo: quem estourou o limite não faz o servidor receber mais 15 MB.
  const limite = await limiteDeEnvio(org.orgId, user.id);
  if (limite) {
    return fail("rate_limited", t("Muitas mensagens seguidas. Espere um minuto."), 429, {
      requestId,
      headers: limite,
    });
  }

  const corpo = await lerCorpoComTeto(req, ARQUIVO_MAXIMO_BYTES + 1_048_576, {
    requestId,
    idioma: user.idioma,
    acimaDoTeto: grandeDemais,
  });
  if (!corpo.ok) return corpo.response;
  const form = await corpo.corpo.formData().catch(() => null);
  const file = form?.get("file");
  const mensagemId = z.string().uuid().safeParse(form?.get("id"));
  if (!(file instanceof File) || !mensagemId.success) {
    return fail("validation_failed", t("Dados inválidos."), 422, { requestId });
  }
  if (file.size > ARQUIVO_MAXIMO_BYTES) return fail("payload_too_large", grandeDemais, 413, { requestId });

  let mime = mimeParaUpload(file.type, file.name);
  const verdict = validateOutboundMedia(mime, file.size);
  if (!verdict.ok) {
    return verdict.code === "unsupported_media_type"
      ? fail(verdict.code, t("Este tipo de arquivo não é aceito aqui."), 415, { requestId })
      : fail("validation_failed", t("O arquivo está vazio."), 422, { requestId });
  }

  let buffer: Buffer = Buffer.from(await file.arrayBuffer());
  const gravado = form?.get("gravado") === "1" && verdict.kind === "audio";
  if (gravado && !mime.startsWith("audio/mp4")) {
    // O navegador grava em webm ou ogg, que o iPhone antigo não toca. AAC toca em todos. Se o conversor
    // estiver ocupado ou falhar, vai o original: áudio que quase todos ouvem é melhor que envio perdido.
    try {
      buffer = await paraReproducaoAac(buffer, org.orgId);
      mime = "audio/mp4";
    } catch {
      /* segue com o original */
    }
  }

  const path = `${org.orgId}/team-chat/${chatId}/${randomUUID()}.${extFromMime(mime)}`;
  const { error: erroDoEnvio } = await admin.storage
    .from(BALDE)
    .upload(path, buffer, { contentType: mime, upsert: false });
  if (erroDoEnvio) {
    return fail("internal_error", t("Não foi possível enviar o arquivo."), 500, {
      requestId,
      causa: erroDoEnvio.message,
    });
  }

  const envio = await gravarMensagem(admin, {
    orgId: org.orgId,
    chatId,
    userId: user.id,
    id: mensagemId.data,
    body: null,
    arquivo: { path, mime, nome: gravado ? null : nomeLimpo(file.name), bytes: buffer.length },
  });
  // Reenvio que já estava gravado aponta para o primeiro arquivo; este aqui é a cópia.
  if (!envio.ok || envio.repetida) await admin.storage.from(BALDE).remove([path]);
  if (!envio.ok) {
    return fail("internal_error", t("Não foi possível enviar o arquivo."), 500, {
      requestId,
      causa: envio.erro,
    });
  }

  if (!envio.repetida) {
    void audit({
      action: "team_chat.message_sent",
      actorUserId: user.id,
      organizationId: org.orgId,
      resourceType: "team_chat",
      resourceId: chatId,
      metadata: { message_id: envio.mensagem.id, kind: verdict.kind, bytes: buffer.length },
      requestId,
    });
  }
  const nomes = await nomesDosAtendentesCom(admin, org.orgId, [user.id]);
  return ok(mensagemParaAApi(envio.mensagem, nomes.get(user.id) ?? null), {
    status: envio.repetida ? 200 : 201,
    requestId,
  });
}
