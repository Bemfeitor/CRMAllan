/**
 * O link pessoal do chat no site e o que entra por ele — migration 9810.
 *
 * O que se cobra, no banco de verdade:
 *   - o link abre UMA vez, só na organização e na conexão dele, e só até vencer;
 *   - quem abre fala como o contato do CRM: mesma pessoa, mesmo atendente, sem contato novo;
 *   - o banco guarda o hash, nunca o token, e só o servidor lê a tabela;
 *   - o arquivo do visitante entra como mensagem de mídia da conversa dele, com pedido de leitura;
 *   - o histórico devolve só a conversa do visitante, sem falha de envio.
 *
 * Roda no Postgres descartável (`scripts/test-db.sh`), pela ponte `routing-pg-supabase`.
 */
import { createHash, randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { TEXTO_DO_AVISO_VERSAO } from "@/lib/channels/webchat/config";
import { criarConvite, resgatarConvite } from "@/lib/channels/webchat/convites";
import { conversaDoVisitante, lerSaidasNovas } from "@/lib/channels/webchat/eventos";
import { lerHistorico } from "@/lib/channels/webchat/historico";
import { ingerirMensagemDoChat } from "@/lib/channels/webchat/ingest";

import { routingPgSupabase } from "../support/routing-pg-supabase";

vi.mock("@/lib/channels/pos-entrada", () => ({ aplicarEfeitosPosEntrada: vi.fn(async () => undefined) }));

if (!process.env.TEST_DB_CONTAINER) {
  throw new Error("TEST_DB_CONTAINER not set — rode via `pnpm test:db` (scripts/test-db.sh)");
}
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${Number(process.env.TEST_DB_PORT ?? 54329)}/postgres`,
  max: 2,
});
const admin = routingPgSupabase(pool).client;

const uuid = (n: number) => `c4a79810-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = uuid(1);
const OUTRA_ORG = uuid(2);
const SESSAO = uuid(3);
const OUTRA_SESSAO = uuid(4);
const SESSAO_ZAP = uuid(5);
const ATENDENTE = uuid(6);
const AGORA = new Date();
const ACEITE = { versao: TEXTO_DO_AVISO_VERSAO, em: AGORA.toISOString() };

const consulta = async (sql: string, v: unknown[] = []) => (await pool.query(sql, v)).rows as Record<string, unknown>[];

/** Um cliente com conversa no outro canal, atendido por ATENDENTE, e um link para ele. */
async function clienteComLink(agora = AGORA) {
  const contactId = randomUUID();
  const conversationId = randomUUID();
  await consulta("insert into contacts (id, organization_id, name) values ($1, $2, 'Cliente de Teste')", [contactId, ORG]);
  await consulta(
    `insert into conversations (id, organization_id, contact_id, channel_session_id, channel, status, assigned_to_user_id)
     values ($1, $2, $3, $4, 'whatsapp', 'claimed', $5)`,
    [conversationId, ORG, contactId, SESSAO_ZAP, ATENDENTE],
  );
  const convite = await criarConvite(admin, {
    organizationId: ORG, channelSessionId: SESSAO, contactId, conversationId, criadoPor: ATENDENTE, agora,
  });
  return { contactId, conversationId, ...convite };
}

const resgatar = (token: string, extra: Partial<Parameters<typeof resgatarConvite>[1]> = {}) =>
  resgatarConvite(admin, { organizationId: ORG, channelSessionId: SESSAO, token, visitanteAtual: null, agora: AGORA, ...extra });

beforeAll(async () => {
  await consulta("insert into auth.users (id, email) values ($1, 'atendente-convite@teste.local') on conflict do nothing", [ATENDENTE]);
  for (const [id, slug] of [[ORG, "convite-a"], [OUTRA_ORG, "convite-b"]]) {
    await consulta(
      `insert into organizations (id, slug, legal_name, display_name, status)
       values ($1, $2::citext, $2::text, $2::text, 'active') on conflict (id) do nothing`,
      [id, slug],
    );
  }
  await consulta(
    `insert into user_organizations (user_id, organization_id, role, accepted_at)
     values ($1, $2, 'agent', now()) on conflict do nothing`,
    [ATENDENTE, ORG],
  );
  for (const [id, org, chave] of [[SESSAO, ORG, "wck_convite_a"], [OUTRA_SESSAO, OUTRA_ORG, "wck_convite_b"]]) {
    await consulta(
      `insert into channel_sessions (id, organization_id, provider, webchat_public_key, webhook_secret_encrypted)
       values ($1, $2, 'webchat', $3, $4)`,
      [id, org, chave, Buffer.alloc(1)],
    );
  }
  await consulta(
    `insert into channel_sessions (id, organization_id, provider, waha_session_name, webhook_secret_encrypted)
     values ($1, $2, 'waha', 'convite-zap', $3)`,
    [SESSAO_ZAP, ORG, Buffer.alloc(1)],
  );
});

afterAll(() => pool.end());

describe("link pessoal", () => {
  it("abre uma vez: o primeiro aparelho fica com a conversa, o segundo não vê nada", async () => {
    const c = await clienteComLink();
    const primeiro = await resgatar(c.token);
    if (primeiro.estado !== "aceito") throw new Error(`esperava aceito, veio ${primeiro.estado}`);

    expect(await resgatar(c.token)).toEqual({ estado: "invalido" });
    expect(await resgatar(c.token, { visitanteAtual: randomUUID() })).toEqual({ estado: "invalido" });
    expect(await resgatar(c.token, { visitanteAtual: primeiro.visitanteId })).toEqual({
      estado: "ja_e_seu",
      visitanteId: primeiro.visitanteId,
    });
  });

  it("dois aparelhos ao mesmo tempo: só um entra", async () => {
    const c = await clienteComLink();
    const r = await Promise.all([resgatar(c.token), resgatar(c.token)]);
    expect(r.map((x) => x.estado).sort()).toEqual(["aceito", "invalido"]);
  });

  it("não abre vencido, nem pela organização ou pela conexão de outro", async () => {
    const vencido = await clienteComLink(new Date(AGORA.getTime() - 8 * 24 * 60 * 60 * 1000));
    expect(await resgatar(vencido.token)).toEqual({ estado: "invalido" });
    const c = await clienteComLink();
    expect(await resgatar(c.token, { organizationId: OUTRA_ORG, channelSessionId: OUTRA_SESSAO })).toEqual({ estado: "invalido" });
    expect(await resgatar(c.token, { channelSessionId: OUTRA_SESSAO })).toEqual({ estado: "invalido" });
    expect((await resgatar(c.token)).estado).toBe("aceito");
  });

  it("não abre para contato anonimizado", async () => {
    const c = await clienteComLink();
    await consulta("update contacts set is_anonymized = true, anonymized_at = now() where id = $1", [c.contactId]);
    expect(await resgatar(c.token)).toEqual({ estado: "invalido" });
  });

  it("a conversa nova é do mesmo contato e do mesmo atendente, e a mensagem não cria outro contato", async () => {
    const c = await clienteComLink();
    const r = await resgatar(c.token);
    if (r.estado !== "aceito") throw new Error("convite recusado");
    const conversationId = await conversaDoVisitante(admin, { organizationId: ORG, channelSessionId: SESSAO, visitanteId: r.visitanteId });
    const [conversa] = await consulta("select contact_id, channel, assigned_to_user_id from conversations where id = $1", [conversationId]);
    expect(conversa).toEqual({ contact_id: c.contactId, channel: "webchat", assigned_to_user_id: ATENDENTE });

    const antes = await consulta("select count(*)::int as n from contacts where organization_id = $1", [ORG]);
    const base = { organizationId: ORG, channelSessionId: SESSAO, visitanteId: r.visitanteId, texto: "oi", agora: AGORA };
    expect((await ingerirMensagemDoChat(admin, { ...base, mensagemId: randomUUID() })).status).toBe("recusada");
    const entrada = await ingerirMensagemDoChat(admin, {
      ...base,
      mensagemId: randomUUID(),
      aceite: ACEITE,
      contato: { nome: "Outro Nome" },
      coleta: { nome: "obrigatorio", telefone: "obrigatorio", email: "obrigatorio" },
    });
    expect(entrada.status).toBe("ingested");
    expect(await consulta("select count(*)::int as n from contacts where organization_id = $1", [ORG])).toEqual(antes);
    expect(await consulta("select name from contacts where id = $1", [c.contactId])).toEqual([{ name: "Cliente de Teste" }]);
    expect(await consulta("select contact_id from messages where conversation_id = $1", [conversationId])).toEqual([{ contact_id: c.contactId }]);
  });

  it("o banco guarda só o hash, e só o servidor lê a tabela", async () => {
    const c = await clienteComLink();
    const [linha] = await consulta("select w.*, w::text as inteira from webchat_convites w where w.id = $1", [c.id]);
    expect(linha!.token_hash).toBe(createHash("sha256").update(c.token).digest("hex"));
    expect(linha!.inteira).not.toContain(c.token);

    const cliente = await pool.connect();
    try {
      for (const papel of ["anon", "authenticated"]) {
        await cliente.query("begin");
        await cliente.query(`set local role ${papel}`);
        await expect(cliente.query("select 1 from webchat_convites")).rejects.toMatchObject({ code: "42501" });
        await cliente.query("rollback");
      }
      // Mesmo com o GRANT de volta por engano, a RLS sem policy não devolve linha a um membro.
      await cliente.query("begin");
      await cliente.query("grant select on webchat_convites to authenticated");
      await cliente.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: ATENDENTE, role: "authenticated" })]);
      await cliente.query("set local role authenticated");
      expect((await cliente.query("select 1 from webchat_convites")).rowCount).toBe(0);
      await cliente.query("rollback");
      await cliente.query("begin");
      await cliente.query("set local role service_role");
      expect((await cliente.query("select 1 from webchat_convites where id = $1", [c.id])).rowCount).toBe(1);
      await cliente.query("rollback");
    } finally {
      cliente.release();
    }
  });
});

describe("arquivo e histórico", () => {
  it("o áudio entra na conversa do visitante, com pedido de transcrição, e repetir não duplica", async () => {
    const visitanteId = randomUUID();
    const gravar = vi.fn(async (conversationId: string) => `${ORG}/${conversationId}/in-teste.webm`);
    const entrada = {
      organizationId: ORG, channelSessionId: SESSAO, visitanteId, mensagemId: randomUUID(), texto: "", agora: AGORA, aceite: ACEITE,
      midia: { tipo: "audio" as const, mime: "audio/webm", tamanho: 321, nome: "audio.webm", gravar },
    };
    const r = await ingerirMensagemDoChat(admin, entrada);
    if (r.status !== "ingested") throw new Error(`entrada ${r.status}`);
    expect((await ingerirMensagemDoChat(admin, entrada)).status).toBe("duplicate");
    expect(gravar).toHaveBeenCalledTimes(1);

    const conversationId = await conversaDoVisitante(admin, { organizationId: ORG, channelSessionId: SESSAO, visitanteId });
    const [m] = await consulta(
      "select conversation_id, type, body, media_storage_path, media_mime, media_size_bytes::int as tamanho, metadata->>'media_filename' as nome from messages where id = $1",
      [r.messageId],
    );
    expect(m).toEqual({
      conversation_id: conversationId, type: "audio", body: null, media_storage_path: `${ORG}/${conversationId}/in-teste.webm`,
      media_mime: "audio/webm", tamanho: 321, nome: "audio.webm",
    });
    expect(await consulta("select organization_id from event_log where event_type = 'media.derive_requested' and entity_id = $1", [r.messageId])).toEqual([
      { organization_id: ORG },
    ]);
  });

  it("o histórico traz os dois lados em ordem, com o arquivo, e deixa fora a falha e a conversa alheia", async () => {
    const visitanteId = randomUUID();
    const mensagemId = randomUUID();
    const base = { organizationId: ORG, channelSessionId: SESSAO, agora: AGORA, aceite: ACEITE };
    await ingerirMensagemDoChat(admin, { ...base, visitanteId, mensagemId, texto: "minha pergunta" });
    await ingerirMensagemDoChat(admin, { ...base, visitanteId: randomUUID(), mensagemId: randomUUID(), texto: "de outra pessoa" });
    const conversationId = (await conversaDoVisitante(admin, { organizationId: ORG, channelSessionId: SESSAO, visitanteId }))!;
    for (const [segundos, status, tipo, corpo] of [
      [1, "sent", "document", null], [2, "failed", "text", "não saiu"], [3, "sent", "text", "resposta"],
    ] as const) {
      await consulta(
        `insert into messages (organization_id, conversation_id, contact_id, channel_session_id, external_id, direction, sent_via,
                               status, type, body, sent_at, created_at, media_mime, media_size_bytes, metadata)
         select organization_id, id, contact_id, channel_session_id, $2, 'outbound', 'user', $3, $4, $5, now(),
                now() + make_interval(secs => $6), $7, $8, $9::jsonb from conversations where id = $1`,
        [conversationId, `wc:out:${randomUUID()}`, status, tipo, corpo, segundos,
          tipo === "document" ? "application/pdf" : null, tipo === "document" ? 1000 : null,
          JSON.stringify(tipo === "document" ? { media_filename: "fatura.pdf" } : {})],
      );
    }
    const historico = await lerHistorico(admin, { organizationId: ORG, conversationId });
    expect(historico.map((m) => [m.de, m.tipo ?? "text", m.texto])).toEqual([
      ["visitante", "text", "minha pergunta"], ["atendente", "document", ""], ["atendente", "text", "resposta"],
    ]);
    expect(historico[0]!.mensagem_id).toBe(mensagemId);
    expect(historico[1]!.midia).toMatchObject({ nome: "fatura.pdf", mime: "application/pdf" });
    expect(await lerHistorico(admin, { organizationId: OUTRA_ORG, conversationId })).toEqual([]);
    expect((await lerSaidasNovas(admin, { organizationId: ORG, conversationId })).map((m) => m.texto)).toEqual(["", "resposta"]);
  });
});
