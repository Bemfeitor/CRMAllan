// @vitest-environment node
/**
 * As rotas do chat da equipe contra tabelas em memória: quem não participa recebe 404, a direta é uma
 * só, o reenvio não duplica, ninguém apaga mensagem alheia e a auditoria nunca leva o texto.
 * O que é do banco (RLS, privilégios, chaves) está em `tests/invariants/chat-da-equipe-isolamento.test.ts`.
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { pedidoComTamanho } from "@/tests/helpers/pedido-com-tamanho";

type Linha = Record<string, unknown>;

const h = vi.hoisted(() => ({
  org: "aaaaaaaa-0000-4000-8000-000000000001",
  user: "11111111-1111-4111-8111-111111111111",
  role: "agent",
  tabelas: {} as Record<string, Record<string, unknown>[]>,
  permitido: true,
  audit: vi.fn(),
  upload: vi.fn(async () => ({ error: null })),
  remove: vi.fn(async () => ({ error: null })),
}));

const CHAVES: Record<string, (l: Linha) => string | null> = {
  team_chats: (l) => (l.direct_key ? `${String(l.organization_id)}|${String(l.direct_key)}` : null),
  team_chat_members: (l) => `${String(l.chat_id)}|${String(l.user_id)}`,
  team_chat_messages: (l) => String(l.id),
};

interface Resultado {
  data: Linha[];
  error: { code: string; message: string } | null;
  count: number;
}
interface Consulta {
  select: () => Consulta;
  insert: (valor?: Linha | Linha[]) => Consulta;
  upsert: (valor?: Linha | Linha[]) => Consulta;
  update: (valor?: Linha | Linha[]) => Consulta;
  delete: (valor?: Linha | Linha[]) => Consulta;
  eq: (coluna: string, valor: unknown) => Consulta;
  in: (coluna: string, valores: unknown[]) => Consulta;
  is: (coluna: string, valor: unknown) => Consulta;
  not: (coluna: string, operador: string, valor: unknown) => Consulta;
  lt: (coluna: string, valor: string) => Consulta;
  or: () => Consulta;
  order: (coluna: string, opcoes?: { ascending?: boolean }) => Consulta;
  limit: (n: number) => Consulta;
  single: () => Promise<{ data: Linha | null; error: Resultado["error"] }>;
  maybeSingle: () => Promise<{ data: Linha | null; error: Resultado["error"] }>;
  then: (resolver: (r: Resultado) => unknown) => Promise<unknown>;
}

/** O bastante do PostgREST para estas rotas. */
function consulta(tabela: string): Consulta {
  const linhas = (h.tabelas[tabela] ??= []);
  const filtros: ((l: Linha) => boolean)[] = [];
  let escrita: { tipo: "insert" | "upsert" | "update" | "delete"; valor?: Linha | Linha[] } | null = null;
  let teto = Infinity;
  let decrescente = false;

  function executar(): Resultado {
    const achadas = linhas.filter((l) => filtros.every((f) => f(l)));
    if (escrita?.tipo === "insert" || escrita?.tipo === "upsert") {
      const novas: Linha[] = [];
      for (const valor of [escrita.valor ?? []].flat()) {
        const chave = CHAVES[tabela]?.(valor) ?? null;
        if (chave && linhas.some((l) => CHAVES[tabela]?.(l) === chave)) {
          if (escrita.tipo === "upsert") continue;
          return { data: [], error: { code: "23505", message: "duplicada" }, count: 0 };
        }
        const nova = {
          id: crypto.randomUUID(),
          created_at: new Date(Date.UTC(2026, 11, 27, 10, 0, linhas.length)).toISOString(),
          last_read_at: "2026-01-01T00:00:00.000Z",
          deleted_at: null,
          ...valor,
        };
        linhas.push(nova);
        novas.push(nova);
      }
      return { data: novas, error: null, count: novas.length };
    }
    if (escrita?.tipo === "update") achadas.forEach((l) => Object.assign(l, escrita?.valor));
    if (escrita?.tipo === "delete") h.tabelas[tabela] = linhas.filter((l) => !achadas.includes(l));
    const ordenadas = decrescente ? [...achadas].reverse() : achadas;
    return { data: ordenadas.slice(0, teto), error: null, count: achadas.length };
  }
  const umaSo = async () => {
    const r = executar();
    return { data: r.data[0] ?? null, error: r.error };
  };
  const filtrar = (f: (l: Linha) => boolean) => {
    filtros.push(f);
    return q;
  };
  const escrever = (tipo: "insert" | "upsert" | "update" | "delete") => (valor?: Linha | Linha[]) => {
    escrita = { tipo, ...(valor ? { valor } : {}) };
    return q;
  };
  const q: Consulta = {
    select: () => q,
    insert: escrever("insert"),
    upsert: escrever("upsert"),
    update: escrever("update"),
    delete: escrever("delete"),
    eq: (c: string, v: unknown) => filtrar((l) => l[c] === v),
    in: (c: string, v: unknown[]) => filtrar((l) => v.includes(l[c])),
    is: (c: string, v: unknown) => filtrar((l) => (l[c] ?? null) === v),
    not: (c: string, _op: string, v: unknown) => filtrar((l) => (l[c] ?? null) !== v),
    lt: (c: string, v: string) => filtrar((l) => String(l[c]) < v),
    or: () => q,
    order: (_c: string, o?: { ascending?: boolean }) => {
      decrescente = o?.ascending === false;
      return q;
    },
    limit: (n: number) => {
      teto = n;
      return q;
    },
    single: umaSo,
    maybeSingle: umaSo,
    then: (resolver) => Promise.resolve(executar()).then(resolver),
  };
  return q;
}

vi.mock("@/lib/auth/require-role", () => ({
  requireRole: async () => ({
    ok: true,
    org: { orgId: h.org, name: "Org", role: h.role },
    user: { id: h.user, idioma: "pt-BR" },
  }),
}));
vi.mock("@/lib/impersonate/support", () => ({ requireSupportWrite: async () => null }));
vi.mock("@/lib/audit", () => ({ audit: h.audit }));
vi.mock("@/lib/users/nome-do-atendente", () => ({ nomesDosAtendentesCom: async () => new Map() }));
vi.mock("@/lib/ai/dispatcher/rate-limit", () => ({
  checkRateLimit: async () => ({ allowed: h.permitido, count: 1, limit: 60 }),
}));
vi.mock("@/lib/messaging/media/voice-transcode", () => ({
  paraReproducaoAac: async () => Buffer.from("aac"),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: consulta,
    storage: { from: () => ({ upload: h.upload, remove: h.remove }) },
  }),
}));

import { DELETE as APAGAR } from "@/app/api/v1/team-chat/[id]/messages/[messageId]/route";
import { POST as ARQUIVO } from "@/app/api/v1/team-chat/[id]/files/route";
import { POST as SAIR } from "@/app/api/v1/team-chat/[id]/leave/route";
import { GET as MENSAGENS, POST as ENVIAR } from "@/app/api/v1/team-chat/[id]/messages/route";
import { PATCH as EDITAR } from "@/app/api/v1/team-chat/[id]/route";
import { POST as CRIAR } from "@/app/api/v1/team-chat/route";

const ANA = "11111111-1111-4111-8111-111111111111";
const BIA = "22222222-2222-4222-8222-222222222222";
const CAIO = "33333333-3333-4333-8333-333333333333";
const DE_FORA = "44444444-4444-4444-8444-444444444444";
const MSG = "55555555-5555-4555-8555-555555555555";

const pedido = (corpo: unknown = {}, metodo = "POST") =>
  new NextRequest("http://local/api/v1/team-chat", { method: metodo, body: JSON.stringify(corpo) });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const entrar = (user: string, role = "agent") => {
  h.user = user;
  h.role = role;
};
const dado = async (r: Response) => ((await r.json()) as { data: { id: string } }).data;

async function abrirDireta(): Promise<string> {
  return (await dado(await CRIAR(pedido({ kind: "direct", user_id: BIA })))).id;
}
async function criarGrupo(membros = [BIA]): Promise<string> {
  return (await dado(await CRIAR(pedido({ kind: "group", name: "Vendas", member_ids: membros })))).id;
}

beforeEach(() => {
  vi.clearAllMocks();
  entrar(ANA);
  h.permitido = true;
  h.tabelas = {
    user_organizations: [
      ...[ANA, BIA, CAIO].map((user_id) => ({
        organization_id: h.org,
        user_id,
        accepted_at: "2026-01-01T00:00:00Z",
        revoked_at: null,
      })),
      { organization_id: "outra", user_id: DE_FORA, accepted_at: "2026-01-01T00:00:00Z", revoked_at: null },
    ],
  };
});

describe("abrir conversa", () => {
  it("a direta entre as mesmas duas pessoas é uma só, dos dois lados", async () => {
    const primeira = await CRIAR(pedido({ kind: "direct", user_id: BIA }));
    expect(primeira.status).toBe(201);
    entrar(BIA);
    const segunda = await CRIAR(pedido({ kind: "direct", user_id: ANA }));
    expect(segunda.status).toBe(200);
    expect((await dado(segunda)).id).toBe((await dado(primeira)).id);
    expect(h.tabelas.team_chat_members).toHaveLength(2);
    expect(h.audit).toHaveBeenCalledTimes(1);
  });

  it("recusa pessoa de outra organização e conversa só consigo", async () => {
    expect((await CRIAR(pedido({ kind: "direct", user_id: DE_FORA }))).status).toBe(422);
    expect((await CRIAR(pedido({ kind: "group", name: "G", member_ids: [BIA, DE_FORA] }))).status).toBe(422);
    expect((await CRIAR(pedido({ kind: "direct", user_id: ANA }))).status).toBe(422);
    expect(h.tabelas.team_chats ?? []).toHaveLength(0);
  });
});

describe("mensagens", () => {
  it("quem não participa recebe 404, mesmo sendo administrador", async () => {
    const chat = await abrirDireta();
    entrar(CAIO, "admin");
    expect((await MENSAGENS(pedidoGet(), ctx(chat))).status).toBe(404);
    expect((await ENVIAR(pedido({ id: MSG, body: "oi" }), ctx(chat))).status).toBe(404);
    expect(h.tabelas.team_chat_messages ?? []).toHaveLength(0);
  });

  it("o autor é o da sessão, o reenvio não duplica e a auditoria não leva o texto", async () => {
    const chat = await abrirDireta();
    const corpo = { id: MSG, body: "segredo", author_user_id: BIA };
    expect((await ENVIAR(pedido(corpo), ctx(chat))).status).toBe(201);
    expect((await ENVIAR(pedido(corpo), ctx(chat))).status).toBe(200);
    expect(h.tabelas.team_chat_messages).toHaveLength(1);
    expect(h.tabelas.team_chat_messages?.[0]?.author_user_id).toBe(ANA);
    expect(JSON.stringify(h.audit.mock.calls)).not.toContain("segredo");
  });

  it("recusa texto vazio, texto longo demais e envio acima do limite", async () => {
    const chat = await abrirDireta();
    expect((await ENVIAR(pedido({ id: MSG, body: "   " }), ctx(chat))).status).toBe(422);
    expect((await ENVIAR(pedido({ id: MSG, body: "a".repeat(4001) }), ctx(chat))).status).toBe(422);
    h.permitido = false;
    const recusado = await ENVIAR(pedido({ id: MSG, body: "oi" }), ctx(chat));
    expect(recusado.status).toBe(429);
    expect(recusado.headers.get("Retry-After")).toBe("60");
  });

  it("a página tem 50, a mais nova primeiro, e diz que há mais", async () => {
    const chat = await abrirDireta();
    h.tabelas.team_chat_messages = Array.from({ length: 51 }, (_, i) => ({
      id: `55555555-5555-4555-8555-${String(i).padStart(12, "0")}`,
      organization_id: h.org,
      chat_id: chat,
      author_user_id: ANA,
      body: String(i),
      created_at: new Date(Date.UTC(2026, 11, 27, 10, 0, i)).toISOString(),
      deleted_at: null,
    }));
    const r = (await (await MENSAGENS(pedidoGet(), ctx(chat))).json()) as {
      data: { body: string }[];
      meta: { has_more: boolean; cursor: string | null };
    };
    expect(r.data).toHaveLength(50);
    expect(r.data[0]?.body).toBe("50");
    expect(r.meta.has_more).toBe(true);
    expect(r.meta.cursor).toBeTruthy();
    expect((await MENSAGENS(pedidoGet("?cursor=forjado"), ctx(chat))).status).toBe(422);
  });

  it("só o autor apaga, e o conteúdo e o arquivo saem", async () => {
    const chat = await abrirDireta();
    const caminho = `${h.org}/team-chat/${chat}/a.pdf`;
    h.tabelas.team_chat_messages = [
      {
        id: MSG,
        organization_id: h.org,
        chat_id: chat,
        author_user_id: ANA,
        body: "x",
        media_storage_path: caminho,
        deleted_at: null,
      },
    ];
    const alvo = { params: Promise.resolve({ id: chat, messageId: MSG }) };
    entrar(BIA, "admin");
    expect((await APAGAR(pedido({}, "DELETE"), alvo)).status).toBe(404);
    entrar(ANA);
    expect((await APAGAR(pedido({}, "DELETE"), alvo)).status).toBe(200);
    expect(h.tabelas.team_chat_messages?.[0]).toMatchObject({ body: null, media_storage_path: null });
    expect(h.tabelas.team_chat_messages?.[0]?.deleted_at).toBeTruthy();
    expect(h.tabelas.storage_redaction_queue?.[0]).toMatchObject({ bucket: "internal-media", object_path: caminho });
    expect((await APAGAR(pedido({}, "DELETE"), alvo)).status).toBe(404);
  });
});

describe("arquivo", () => {
  function comArquivo(arquivo: File, extra: Record<string, string> = {}) {
    const form = new FormData();
    form.append("id", MSG);
    for (const [k, v] of Object.entries(extra)) form.append(k, v);
    form.append("file", arquivo);
    return pedidoComTamanho("http://local/api/v1/team-chat/x/files", { method: "POST", body: form });
  }

  it("sobe no caminho da conversa, e o reenvio descarta a cópia", async () => {
    const chat = await abrirDireta();
    const pdf = () => new File(["%PDF-1.4"], "proposta.pdf", { type: "application/pdf" });
    expect((await ARQUIVO(await comArquivo(pdf()), ctx(chat))).status).toBe(201);
    const linha = h.tabelas.team_chat_messages?.[0];
    expect(linha?.media_storage_path).toMatch(new RegExp(`^${h.org}/team-chat/${chat}/[0-9a-f-]{36}\\.pdf$`));
    expect(linha?.media_name).toBe("proposta.pdf");
    expect(h.remove).not.toHaveBeenCalled();
    expect((await ARQUIVO(await comArquivo(pdf()), ctx(chat))).status).toBe(200);
    expect(h.remove).toHaveBeenCalledTimes(1);
  });

  it("a gravação vira AAC, que toca em qualquer aparelho", async () => {
    const chat = await abrirDireta();
    const voz = new File(["webm"], "audio.webm", { type: "audio/webm;codecs=opus" });
    expect((await ARQUIVO(await comArquivo(voz, { gravado: "1" }), ctx(chat))).status).toBe(201);
    expect(h.tabelas.team_chat_messages?.[0]).toMatchObject({ media_mime: "audio/mp4", media_name: null });
  });

  it("recusa tipo não aceito sem subir nada", async () => {
    const chat = await abrirDireta();
    const html = new File(["<script>"], "x.html", { type: "text/html" });
    expect((await ARQUIVO(await comArquivo(html), ctx(chat))).status).toBe(415);
    expect(h.upload).not.toHaveBeenCalled();
  });
});

describe("grupo", () => {
  it("criador edita, membro comum não, gerente que participa sim", async () => {
    const chat = await criarGrupo();
    expect((await EDITAR(pedido({ name: "Suporte", add: [CAIO] }, "PATCH"), ctx(chat))).status).toBe(200);
    expect(h.tabelas.team_chats?.[0]?.name).toBe("Suporte");
    expect(h.tabelas.team_chat_members).toHaveLength(3);
    entrar(BIA);
    expect((await EDITAR(pedido({ name: "X" }, "PATCH"), ctx(chat))).status).toBe(403);
    entrar(BIA, "manager");
    expect((await EDITAR(pedido({ remove: [CAIO] }, "PATCH"), ctx(chat))).status).toBe(200);
    expect(h.tabelas.team_chat_members).toHaveLength(2);
  });

  it("qualquer um sai do grupo e deixa de ler; da direta não se sai", async () => {
    const chat = await criarGrupo();
    entrar(BIA);
    expect((await SAIR(pedido(), ctx(chat))).status).toBe(200);
    expect((await MENSAGENS(pedidoGet(), ctx(chat))).status).toBe(404);
    entrar(ANA);
    expect((await SAIR(pedido(), ctx(await abrirDireta()))).status).toBe(422);
  });
});

function pedidoGet(busca = "") {
  return new NextRequest(`http://local/api/v1/team-chat/x/messages${busca}`);
}
