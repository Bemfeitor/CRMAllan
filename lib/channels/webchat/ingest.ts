/**
 * Entrada do chat no site: mensagem do visitante → contato, conversa, mensagem.
 *
 * Molde do bot do Telegram (`lib/channels/bot/ingest.ts`): o contato entra por
 * `contacts.social_identity`, a conversa é endereçada por `provider_conversation_id`
 * (aqui, o id do visitante), e a mensagem é idempotente por `external_id`.
 *
 * ─── O que este canal tem de diferente ─────────────────────────────────────
 *
 * Nada de telefone nem de robô. A identidade é `webchat:<sessão>:<visitante>`:
 * o visitante não tem número, e o id da sessão separa dois sites da mesma
 * organização. O nome nasce como `NOME_DO_VISITANTE` até o visitante dizer o dele.
 *
 * ─── Idempotência ──────────────────────────────────────────────────────────
 *
 * O widget reenvia o que não recebeu resposta. A chave é `unique (organization_id,
 * external_id)` com `23505` lido como "duplicate", não como erro: tratar como erro
 * devolveria 500 e o reenvio nunca pararia. O `external_id` leva a sessão e o
 * visitante, para que o id de um visitante não engula a mensagem de outro.
 *
 * ─── Aceite de LGPD e coleta (primeira mensagem) ───────────────────────────
 *
 * "Primeira mensagem" = o visitante ainda não tem mensagem de entrada na conversa dele.
 * A checagem vem DEPOIS da idempotência: reenvio de mensagem já gravada devolve o
 * `duplicate` de sempre, sem exigir aceite. Na primeira, sem aceite ou sem um campo
 * `obrigatorio`, a ingestão recusa ANTES de criar contato, conversa ou mensagem.
 * A hora do aceite é a que chega em `aceite.em` (a rota põe a do servidor), e só a
 * primeira mensagem o grava em `messages.metadata.webchat_aceite`.
 *
 * ─── Convidado por link pessoal ────────────────────────────────────────────
 *
 * Quem abriu um link pessoal (`convites.ts`) já tem conversa com o contato do CRM, sem a
 * identidade social deste canal. O contato sai então da conversa do visitante. Dele não se
 * pede coleta nem se sobrescreve dado: o atendente já o conhece. O aceite continua valendo.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

import { estamparOrigemDaPagina, normalizarUtm } from "@/lib/leads/origem-do-site";
import { logger } from "@/lib/logger";
import { CHAVE_DO_NOME_NA_METADATA } from "@/lib/messaging/media/nome-de-arquivo";

import { previaDaMensagem } from "@/lib/messaging/previa-da-mensagem";

import { marcarConversaComMensagem } from "../marcar-conversa";
import { aplicarEfeitosPosEntrada } from "../pos-entrada";

import type { ModoDeColeta } from "./config";

/** `conversations.channel` e `contacts.source` deste canal. */
export const CANAL_WEBCHAT = "webchat";

/** Nome provisório do contato até o visitante informar o dele. */
export const NOME_DO_VISITANTE = "Visitante do site";

/** Os campos que o visitante pode informar no primeiro contato. */
export type CampoDeColeta = "nome" | "telefone" | "email";

export interface AceiteDoVisitante {
  versao: string;
  /** Hora do servidor, ISO-8601. A ingestão não a inventa: recebe a que a rota decidiu. */
  em: string;
}

export interface DadosDoContatoDoVisitante {
  nome?: string | undefined;
  telefone?: string | undefined;
  email?: string | undefined;
}

export type ColetaDoChat = Partial<Record<CampoDeColeta, ModoDeColeta>>;

/** Um arquivo já conferido. `gravar` só roda depois que a mensagem é aceita. */
export interface MidiaDoVisitante {
  tipo: "image" | "audio" | "video" | "document";
  mime: string;
  tamanho: number;
  nome: string | null;
  /** Guarda o arquivo na conversa e devolve o caminho no bucket. */
  gravar: (conversationId: string) => Promise<string>;
}

export interface IngerirMensagemDoChatInput {
  organizationId: string;
  channelSessionId: string;
  visitanteId: string;
  mensagemId: string;
  texto: string;
  /** O arquivo do visitante. Com ele, `texto` é a legenda e pode vir vazio. */
  midia?: MidiaDoVisitante | undefined;
  agora: Date;
  aceite?: AceiteDoVisitante | undefined;
  contato?: DadosDoContatoDoVisitante | undefined;
  coleta?: ColetaDoChat | undefined;
  /**
   * Página e UTM de onde o visitante veio. Só a primeira mensagem usa; nas seguintes é ignorado.
   * Rótulo de origem, não permissão: as UTM passam por `normalizarUtm` antes de qualquer gravação.
   */
  contexto?: { href?: string | undefined; referrer?: string | undefined; utm?: Record<string, string> | undefined } | undefined;
}

/** Por que a primeira mensagem não entrou. Não diz ao visitante qual campo falta. */
export type MotivoDaRecusa = "aceite_ausente" | "campo_obrigatorio";

export type IngerirMensagemDoChatResult =
  | { status: "ingested" | "duplicate"; conversationId: string; messageId: string | null }
  | { status: "recusada"; motivo: MotivoDaRecusa; conversationId: null; messageId: null };

const CAMPOS: readonly CampoDeColeta[] = ["nome", "telefone", "email"];

export async function ingerirMensagemDoChat(
  admin: SupabaseClient,
  p: IngerirMensagemDoChatInput,
): Promise<IngerirMensagemDoChatResult> {
  const identity = `webchat:${p.channelSessionId}:${p.visitanteId}`;
  const externalId = `wc:${p.channelSessionId}:${p.visitanteId}:${p.mensagemId}`;

  // Idempotência ANTES de tudo: um reenvio não cria nada e não pede nada.
  const jaGravada = await lerMensagemPeloExternalId(admin, p.organizationId, externalId);
  if (jaGravada) {
    return { status: "duplicate", conversationId: jaGravada.conversationId, messageId: null };
  }

  const proprio = await lerContatoVivo(admin, p.organizationId, identity);
  const convidado = proprio ? null : await lerContatoConvidado(admin, p);
  const contatoAtual = proprio ?? convidado?.id ?? null;
  const primeira = await ehAPrimeiraMensagem(admin, {
    organizationId: p.organizationId,
    channelSessionId: p.channelSessionId,
    contactId: contatoAtual,
  });
  if (primeira) {
    const motivo = motivoDaRecusa(p, convidado !== null);
    if (motivo) return { status: "recusada", motivo, conversationId: null, messageId: null };
  }

  const contactId = contatoAtual ?? (await upsertContact(admin, p.organizationId, identity));
  const conversationId = await abrirConversaDoVisitante(admin, {
    organizationId: p.organizationId,
    contactId,
    channelSessionId: p.channelSessionId,
    visitanteId: p.visitanteId,
  });

  // Só a primeira mensagem grava os dados que o visitante informou. Nas seguintes o `contato`
  // é ignorado por completo: não sobrescreve o que o operador corrigiu no CRM.
  if (primeira && !convidado) {
    await atualizarDadosDoContato(admin, {
      organizationId: p.organizationId,
      contactId,
      contato: p.contato,
      coleta: p.coleta,
    });
  }

  const metadata = {
    ...(primeira ? metadataDaPrimeira(p) : undefined),
    ...(p.midia?.nome ? { [CHAVE_DO_NOME_NA_METADATA]: p.midia.nome } : {}),
  };
  const caminho = p.midia ? await p.midia.gravar(conversationId) : null;
  const inserted = await insertMessage(admin, {
    organizationId: p.organizationId,
    conversationId,
    contactId,
    channelSessionId: p.channelSessionId,
    externalId,
    texto: p.texto,
    sentAt: p.agora,
    ...(p.midia && caminho ? { midia: { ...p.midia, caminho } } : {}),
    ...(Object.keys(metadata).length > 0 ? { metadata } : {}),
  });
  if (inserted === "duplicate") return { status: "duplicate", conversationId, messageId: null };

  if (primeira) await estamparOrigemDaPrimeira(admin, p, contactId);

  await marcarConversaComMensagem(admin, {
    organizationId: p.organizationId,
    conversationId,
    direction: "inbound",
    preview: previaDaMensagem(p.texto, p.midia?.tipo ?? "text").slice(0, 200),
    at: p.agora.toISOString(),
    canal: CANAL_WEBCHAT,
  });

  if (p.midia) await pedirLeituraDaMidia(admin, p.organizationId, inserted);

  await aplicarEfeitosPosEntrada(admin, {
    organizationId: p.organizationId,
    contactId,
    conversationId,
    messageId: inserted,
    channelSessionId: p.channelSessionId,
    texto: p.texto || null,
    nomeDoContato: convidado?.nome ?? NOME_DO_VISITANTE,
    origem: "webchat_widget",
    canal: CANAL_WEBCHAT,
  });

  return { status: "ingested", conversationId, messageId: inserted };
}

/** Pede a transcrição do áudio e a leitura da foto e do PDF. O arquivo já está no bucket. */
async function pedirLeituraDaMidia(admin: SupabaseClient, organizationId: string, messageId: string): Promise<void> {
  const { error } = await admin.rpc("emit_event" as never, {
    p_event_type: "media.derive_requested",
    p_entity_kind: "message",
    p_entity_id: messageId,
    p_payload: { message_id: messageId },
    p_metadata: { source: "webchat_widget" },
    p_organization_id: organizationId,
  } as never);
  if (error) logger.warn("webchat: leitura da mídia não foi pedida (a mensagem entra assim mesmo)", { rota: "webchat_ingest" });
}

/**
 * O `metadata` da primeira mensagem: o aceite e a página de origem, só o que veio.
 * Sem nenhum dos dois, `undefined` — a mensagem sai sem metadata, como antes.
 */
function metadataDaPrimeira(p: IngerirMensagemDoChatInput): Record<string, unknown> | undefined {
  const metadata: Record<string, unknown> = {};
  if (p.aceite) metadata.webchat_aceite = { versao: p.aceite.versao, em: p.aceite.em };
  const pagina: Record<string, string> = {};
  if (p.contexto?.href) pagina.href = p.contexto.href;
  if (p.contexto?.referrer) pagina.referrer = p.contexto.referrer;
  if (Object.keys(pagina).length > 0) metadata.webchat_pagina = pagina;
  return Object.keys(metadata).length > 0 ? metadata : undefined;
}

/**
 * Estampa a origem da página (UTM) no contato, pela mesma função do WhatsApp. Sem UTM válida não
 * chama nada. A mensagem JÁ está gravada: exceção ou recusa viram aviso, nunca erro para o widget.
 */
async function estamparOrigemDaPrimeira(
  admin: SupabaseClient,
  p: IngerirMensagemDoChatInput,
  contactId: string,
): Promise<void> {
  const utm = normalizarUtm(p.contexto?.utm);
  if (Object.keys(utm).length === 0) return;
  try {
    const gravou = await estamparOrigemDaPagina(admin, p.organizationId, contactId, {
      utm,
      capturadaEm: p.agora.toISOString(),
    });
    if (!gravou) {
      logger.warn("webchat: origem da página NÃO gravada (a mensagem entra assim mesmo)", { rota: "webchat_ingest" });
    }
  } catch {
    logger.warn("webchat: origem da página NÃO gravada por exceção (a mensagem entra assim mesmo)", {
      rota: "webchat_ingest",
    });
  }
}

/** O texto aparado do campo, ou `null` quando veio vazio ou ausente. */
function textoDoCampo(contato: DadosDoContatoDoVisitante | undefined, campo: CampoDeColeta): string | null {
  const bruto = contato?.[campo]?.trim();
  return bruto ? bruto : null;
}

/** O campo que a ingestão grava: `null` se o modo é `oculto` (o que o visitante mandou é ignorado). */
function valorGravavel(
  contato: DadosDoContatoDoVisitante | undefined,
  coleta: ColetaDoChat | undefined,
  campo: CampoDeColeta,
): string | null {
  if ((coleta?.[campo] ?? "opcional") === "oculto") return null;
  return textoDoCampo(contato, campo);
}

function motivoDaRecusa(p: IngerirMensagemDoChatInput, convidado: boolean): MotivoDaRecusa | null {
  if (!p.aceite) return "aceite_ausente";
  if (convidado) return null;
  for (const campo of CAMPOS) {
    if (p.coleta?.[campo] === "obrigatorio" && !textoDoCampo(p.contato, campo)) return "campo_obrigatorio";
  }
  return null;
}

/**
 * O contato pela identidade social. O índice único é PARCIAL (`is_merged_into is
 * null`): uma linha fundida e uma viva com a mesma identidade são estado legítimo,
 * por isso a leitura filtra o VIVO.
 */
async function lerContatoVivo(admin: SupabaseClient, organizationId: string, identity: string): Promise<string | null> {
  const { data, error } = await admin
    .from("contacts")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("social_identity", identity)
    .is("is_merged_into", null)
    .maybeSingle();
  if (error) throw new Error("webchat_contact_lookup_failed");
  return data ? (data as { id: string }).id : null;
}

/** O contato de quem abriu um link pessoal: o da conversa deste visitante, se ainda é uma pessoa viva no CRM. */
async function lerContatoConvidado(
  admin: SupabaseClient,
  p: Pick<IngerirMensagemDoChatInput, "organizationId" | "channelSessionId" | "visitanteId">,
): Promise<{ id: string; nome: string | null } | null> {
  const { data: conversa, error } = await admin
    .from("conversations")
    .select("contact_id")
    .eq("organization_id", p.organizationId)
    .eq("channel", CANAL_WEBCHAT)
    .eq("channel_session_id", p.channelSessionId)
    .eq("provider_conversation_id", p.visitanteId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("webchat_conversation_lookup_failed");
  const contactId = (conversa as { contact_id: string | null } | null)?.contact_id;
  if (!contactId) return null;

  const { data, error: erroContato } = await admin
    .from("contacts")
    .select("id, name")
    .eq("organization_id", p.organizationId)
    .eq("id", contactId)
    .eq("is_anonymized", false)
    .is("is_merged_into", null)
    .maybeSingle();
  if (erroContato) throw new Error("webchat_contact_lookup_failed");
  const contato = data as { id: string; name: string | null } | null;
  return contato ? { id: contato.id, nome: contato.name } : null;
}

async function upsertContact(admin: SupabaseClient, organizationId: string, identity: string): Promise<string> {
  const { data, error } = await admin
    .from("contacts")
    .insert({
      organization_id: organizationId,
      social_identity: identity,
      name: NOME_DO_VISITANTE,
      display_name: NOME_DO_VISITANTE,
      source: CANAL_WEBCHAT,
    })
    .select("id")
    .single();

  // 23505 = a mesma pessoa abriu duas mensagens ao mesmo tempo. Quem perdeu a
  // corrida procura o VIVO.
  if (error?.code === "23505") {
    const vivo = await lerContatoVivo(admin, organizationId, identity);
    if (!vivo) throw new Error("webchat_contact_race_failed");
    return vivo;
  }
  if (error || !data) throw new Error("webchat_contact_create_failed");
  return (data as { id: string }).id;
}

/**
 * Primeira mensagem = a conversa deste visitante não existe, ou não tem nenhuma mensagem
 * de entrada. A conversa é a de `(organização, contato, sessão)`, a mesma que a RPC cria.
 */
async function ehAPrimeiraMensagem(
  admin: SupabaseClient,
  input: { organizationId: string; channelSessionId: string; contactId: string | null },
): Promise<boolean> {
  if (!input.contactId) return true;

  const { data: conversa, error: erroConversa } = await admin
    .from("conversations")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("contact_id", input.contactId)
    .eq("channel_session_id", input.channelSessionId)
    .maybeSingle();
  if (erroConversa) throw new Error("webchat_conversation_lookup_failed");
  if (!conversa) return true;

  const { data: entrada, error: erroEntrada } = await admin
    .from("messages")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("conversation_id", (conversa as { id: string }).id)
    .eq("direction", "inbound")
    .limit(1)
    .maybeSingle();
  if (erroEntrada) throw new Error("webchat_message_lookup_failed");
  return entrada === null;
}

/** A mensagem já gravada com este `external_id`, ou `null`. */
async function lerMensagemPeloExternalId(
  admin: SupabaseClient,
  organizationId: string,
  externalId: string,
): Promise<{ conversationId: string } | null> {
  const { data, error } = await admin
    .from("messages")
    .select("conversation_id")
    .eq("organization_id", organizationId)
    .eq("external_id", externalId)
    .maybeSingle();
  if (error) throw new Error("webchat_message_lookup_failed");
  if (!data) return null;
  return { conversationId: (data as { conversation_id: string }).conversation_id };
}

/**
 * Grava os campos que o visitante informou. Campo `oculto` é ignorado; campo vazio ou
 * ausente não apaga o que o contato já tem; nome real não some por um vazio.
 */
async function atualizarDadosDoContato(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    contactId: string;
    contato: DadosDoContatoDoVisitante | undefined;
    coleta: ColetaDoChat | undefined;
  },
): Promise<void> {
  const nome = valorGravavel(input.contato, input.coleta, "nome");
  const telefone = valorGravavel(input.contato, input.coleta, "telefone");
  const email = valorGravavel(input.contato, input.coleta, "email");

  const patch: Record<string, string> = {};
  if (nome) {
    patch.name = nome;
    patch.display_name = nome;
  }
  if (telefone) patch.phone_number = telefone;
  if (email) patch.email = email;
  if (Object.keys(patch).length === 0) return;

  const { error } = await admin
    .from("contacts")
    .update(patch)
    .eq("organization_id", input.organizationId)
    .eq("id", input.contactId);

  // 23505: telefone ou e-mail já é de outro contato da organização. A mensagem entra mesmo
  // assim, sem o campo repetido; o nome, se veio, é gravado sozinho.
  if (error?.code === "23505") {
    logger.warn("webchat: telefone ou e-mail já usado por outro contato; mensagem gravada sem ele", {
      rota: "webchat_ingest",
    });
    if (!nome) return;
    const { error: erroNome } = await admin
      .from("contacts")
      .update({ name: nome, display_name: nome })
      .eq("organization_id", input.organizationId)
      .eq("id", input.contactId);
    if (erroNome) throw new Error(`webchat_contact_update_failed: ${erroNome.code ?? ""}`.trim());
    return;
  }
  if (error) throw new Error(`webchat_contact_update_failed: ${error.code ?? ""}`.trim());
}

/**
 * A conversa deste visitante, com o canal e o endereço gravados SEMPRE.
 *
 * `fn_upsert_wa_conversation` nasce a linha com `channel = 'whatsapp'`; o canal e
 * o `provider_conversation_id` entram no UPDATE logo depois, sem condição (`neq` em
 * SQL não alcança NULL, e a conversa recém-criada tem a coluna NULL).
 */
export async function abrirConversaDoVisitante(
  admin: SupabaseClient,
  input: { organizationId: string; contactId: string; channelSessionId: string; visitanteId: string },
): Promise<string> {
  const { data, error } = await admin.rpc("fn_upsert_wa_conversation" as never, {
    p_org: input.organizationId,
    p_contact: input.contactId,
    p_session: input.channelSessionId,
  } as never);
  if (error || !data) throw new Error("webchat_conversation_upsert_failed");
  const conversationId = data as string;

  const { error: updateError } = await admin
    .from("conversations")
    .update({ channel: CANAL_WEBCHAT, provider_conversation_id: input.visitanteId })
    .eq("organization_id", input.organizationId)
    .eq("id", conversationId);
  if (updateError) {
    throw new Error(`webchat_conversation_update_failed: ${updateError.code ?? ""}`.trim());
  }

  return conversationId;
}

async function insertMessage(
  admin: SupabaseClient,
  input: {
    organizationId: string;
    conversationId: string;
    contactId: string;
    channelSessionId: string;
    externalId: string;
    texto: string;
    sentAt: Date;
    midia?: MidiaDoVisitante & { caminho: string };
    metadata?: Record<string, unknown>;
  },
): Promise<string | "duplicate"> {
  const { error, data } = await admin
    .from("messages")
    .insert({
      organization_id: input.organizationId,
      conversation_id: input.conversationId,
      contact_id: input.contactId,
      channel_session_id: input.channelSessionId,
      external_id: input.externalId,
      direction: "inbound",
      // Chegou pelo webhook do widget, não pelo composer: o default `'crm'` mentiria.
      // `messages_sent_via_check` não aceita um valor próprio do webchat.
      sent_via: "external_device",
      status: "delivered",
      type: input.midia?.tipo ?? "text",
      body: input.texto || null,
      ...(input.midia
        ? {
            media_storage_path: input.midia.caminho,
            media_mime: input.midia.mime,
            media_size_bytes: input.midia.tamanho,
          }
        : {}),
      sent_at: input.sentAt.toISOString(),
      ...(input.metadata ? { metadata: input.metadata } : {}),
    })
    .select("id")
    .maybeSingle();

  if (error?.code === "23505") return "duplicate";
  if (error || !data) throw new Error(`webchat_ingest_insert_failed: ${error?.message ?? "sem id"}`);
  return (data as { id: string }).id;
}
