// @vitest-environment node
/**
 * As rotas de arquivo e de histórico do visitante: quem decide a conversa é o token, quem decide o
 * tipo são os bytes, e o arquivo de outra conversa é o mesmo 404 de um que não existe.
 */
import { randomUUID } from "node:crypto";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { GET as arquivo } from "@/app/api/v1/webchat/midia/[id]/route";
import { POST as enviar } from "@/app/api/v1/webchat/midia/route";
import { GET as historico } from "@/app/api/v1/webchat/historico/route";
import { assinarTokenDeVisitante } from "@/lib/channels/webchat/token";

const h = vi.hoisted(() => ({
  linhas: {} as Record<string, Array<Record<string, unknown>>>,
  contador: new Map<string, number>(),
  ingerir: vi.fn(),
  subir: vi.fn(async (..._a: unknown[]) => ({ error: null })),
  remover: vi.fn(async (..._a: unknown[]) => ({ error: null })),
  aac: vi.fn(async (..._a: unknown[]) => Buffer.from("aac")),
}));

vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/http/ip-do-cliente", () => ({ ipDoCliente: () => "203.0.113.7" }));
vi.mock("@/lib/channels/webchat/modulo", () => ({ chatNoSiteLigado: async () => true }));
vi.mock("@/lib/channels/webchat/ingest", () => ({ ingerirMensagemDoChat: (...a: unknown[]) => h.ingerir(...a) }));
vi.mock("@/lib/messaging/media/voice-transcode", () => ({
  paraReproducaoAac: (...a: unknown[]) => h.aac(...a),
  ConversorOcupado: class extends Error {},
  TETO_REPRODUCAO_BYTES: 5 * 1024 * 1024,
}));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async (balde: string, limite: number) => {
    const n = (h.contador.get(balde) ?? 0) + 1;
    h.contador.set(balde, n);
    return { allowed: n <= limite };
  },
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from(tabela: string) {
      const filtros: Array<(l: Record<string, unknown>) => boolean> = [];
      const achar = () => (h.linhas[tabela] ?? []).filter((l) => filtros.every((f) => f(l)));
      const q: Record<string, unknown> = {
        select: () => q,
        order: () => q,
        limit: () => q,
        eq: (c: string, v: unknown) => (filtros.push((l) => l[c] === v), q),
        in: (c: string, v: unknown[]) => (filtros.push((l) => v.includes(l[c])), q),
        is: (c: string, v: null) => (filtros.push((l) => (l[c] ?? null) === v), q),
        maybeSingle: async () => ({ data: achar()[0] ?? null, error: null }),
        then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: achar(), error: null }).then(ok),
      };
      return q;
    },
    storage: {
      from: () => ({
        upload: h.subir,
        remove: h.remover,
        download: async (caminho: string) => ({ data: new Blob([`bytes de ${caminho}`]), error: null }),
      }),
    },
  }),
}));

const ORG = "22222222-2222-4222-8222-222222222222";
const CS = "11111111-1111-4111-8111-111111111111";
const VISITANTE = "44444444-4444-4444-8444-444444444444";
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(40)]);
const token = (visitanteId = VISITANTE) => assinarTokenDeVisitante({ channelSessionId: CS, visitanteId, agora: new Date() });

function pedidoDeEnvio(bytes: Buffer, nome: string, tipo: string, dados: unknown = { mensagem_id: randomUUID() }, comToken = true) {
  const form = new FormData();
  form.append("dados", JSON.stringify(dados));
  form.append("arquivo", new File([new Uint8Array(bytes)], nome, { type: tipo }));
  return new Request("https://crm.example.com/api/v1/webchat/midia", {
    method: "POST",
    headers: comToken ? { authorization: `Bearer ${token()}` } : {},
    body: form,
  });
}

const baixar = (id: string, busca = "", visitante = VISITANTE) =>
  arquivo(
    new Request(`https://crm.example.com/api/v1/webchat/midia/${id}${busca}`, { headers: { authorization: `Bearer ${token(visitante)}` } }),
    { params: Promise.resolve({ id }) },
  );

const mensagem = (extra: Record<string, unknown> = {}) => ({
  id: randomUUID(), organization_id: ORG, conversation_id: "conversa-1", type: "document", status: "delivered", direction: "outbound",
  body: null, created_at: "2026-12-27T12:00:00Z", media_storage_path: `${ORG}/conversa-1/out.pdf`, media_url: null, media_mime: "application/pdf",
  metadata: { media_filename: "fatura.pdf" }, ...extra,
});

beforeAll(() => {
  process.env.INTERNAL_SECRET = "segredo-de-teste-do-chat-no-site";
});

beforeEach(() => {
  vi.clearAllMocks();
  h.contador.clear();
  h.linhas = {
    channel_sessions: [{ id: CS, organization_id: ORG, provider: "webchat", webchat_public_key: "wck_x", archived_at: null, metadata: {} }],
    organizations: [{ id: ORG, status: "active" }],
    conversations: [
      { id: "conversa-1", organization_id: ORG, channel: "webchat", channel_session_id: CS, provider_conversation_id: VISITANTE },
    ],
  };
  h.ingerir.mockImplementation(async (_admin: unknown, p: { midia: { gravar: (c: string) => Promise<string> } }) => {
    await p.midia.gravar("conversa-1");
    return { status: "ingested", messageId: "m-1" };
  });
});

describe("POST /webchat/midia", () => {
  it("grava na pasta da organização e da conversa, com o tipo dos bytes e o nome corrigido", async () => {
    const res = await enviar(pedidoDeEnvio(PNG, "../foto.exe", "application/octet-stream"));
    expect(res.status).toBe(201);
    const [caminho, , opcoes] = h.subir.mock.calls[0]! as [string, Buffer, { contentType: string }];
    expect(caminho).toMatch(new RegExp(`^${ORG}/conversa-1/in-[0-9a-f-]{36}\\.png$`));
    expect(opcoes.contentType).toBe("image/png");
    const midia = h.ingerir.mock.calls[0]![1].midia;
    expect(midia).toMatchObject({ tipo: "image", mime: "image/png", tamanho: PNG.length });
    expect(midia.nome).toMatch(/\.png$/);
    expect(midia.nome).not.toContain("/");
  });

  it("recusa o que não está na lista, mesmo declarado como imagem, antes de gravar", async () => {
    const res = await enviar(pedidoDeEnvio(Buffer.from("<svg onload=alert(1)>"), "x.png", "image/png"));
    expect(res.status).toBe(415);
    expect(h.ingerir).not.toHaveBeenCalled();
    expect(h.subir).not.toHaveBeenCalled();
  });

  it("recusa acima de 10 MB, sem token e com dados fora do formato", async () => {
    expect((await enviar(pedidoDeEnvio(Buffer.concat([PNG, Buffer.alloc(11 * 1024 * 1024)]), "a.png", "image/png"))).status).toBe(413);
    expect((await enviar(pedidoDeEnvio(PNG, "a.png", "image/png", undefined, false))).status).toBe(401);
    expect((await enviar(pedidoDeEnvio(PNG, "a.png", "image/png", { mensagem_id: "x" }))).status).toBe(422);
    expect(h.ingerir).not.toHaveBeenCalled();
  });

  it("quem perde a corrida do mesmo id não deixa arquivo órfão", async () => {
    h.ingerir.mockImplementation(async (_a: unknown, p: { midia: { gravar: (c: string) => Promise<string> } }) => {
      await p.midia.gravar("conversa-1");
      return { status: "duplicate", messageId: "m-1" };
    });
    expect((await enviar(pedidoDeEnvio(PNG, "a.png", "image/png"))).status).toBe(201);
    expect(h.remover).toHaveBeenCalledWith([h.subir.mock.calls[0]![0]]);
  });

  it("limita os envios por visitante", async () => {
    const status: number[] = [];
    for (let i = 0; i < 9; i++) status.push((await enviar(pedidoDeEnvio(PNG, "a.png", "image/png"))).status);
    expect(status).toEqual([...Array(8).fill(201), 429]);
  });
});

describe("GET /webchat/midia/<id>", () => {
  it("entrega o arquivo da própria conversa, sem cache e sem adivinhar o tipo", async () => {
    const m = mensagem();
    h.linhas.messages = [m];
    const res = await baixar(m.id);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("out.pdf");
    expect(res.headers.get("cache-control")).toContain("no-store");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("404 para outra conversa, outro visitante, envio que falhou e caminho de outra organização", async () => {
    const alheia = mensagem({ conversation_id: "conversa-2" });
    const falha = mensagem({ status: "failed" });
    const fora = mensagem({ media_storage_path: "99999999-9999-4999-8999-999999999999/conversa-1/x.pdf" });
    const propria = mensagem();
    h.linhas.messages = [alheia, falha, fora, propria];
    for (const m of [alheia, falha, fora]) expect((await baixar(m.id)).status).toBe(404);
    expect((await baixar(propria.id, "", randomUUID())).status).toBe(404);
    expect((await baixar("nao-e-uuid")).status).toBe(404);
  });

  it("converte a voz só quando o aparelho pede e o arquivo é ogg ou webm", async () => {
    const voz = mensagem({ type: "audio", media_mime: "audio/ogg", media_storage_path: `${ORG}/conversa-1/v.ogg` });
    const pdf = mensagem();
    h.linhas.messages = [voz, pdf];
    const res = await baixar(voz.id, "?formato=aac");
    expect(res.headers.get("content-type")).toContain("audio/mp4");
    await baixar(pdf.id, "?formato=aac");
    await baixar(voz.id);
    expect(h.aac).toHaveBeenCalledTimes(1);
    expect((await baixar(voz.id, "?formato=mp3")).status).toBe(422);
  });
});

describe("GET /webchat/historico", () => {
  it("traz só a conversa do token; visitante sem conversa recebe lista vazia", async () => {
    h.linhas.messages = [mensagem(), mensagem({ conversation_id: "conversa-2" })];
    const pedir = (v: string) => historico(new Request("https://x/y", { headers: { authorization: `Bearer ${token(v)}` } }));
    const corpo = (await (await pedir(VISITANTE)).json()) as { data: Array<{ de: string; midia: { nome: string } }> };
    expect(corpo.data).toHaveLength(1);
    expect(corpo.data[0]).toMatchObject({ de: "atendente", midia: { nome: "fatura.pdf" } });
    expect(((await (await pedir(randomUUID())).json()) as { data: unknown[] }).data).toEqual([]);
  });
});
