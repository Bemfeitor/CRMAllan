/**
 * CHAT DA EQUIPE (migration 9811) contra o Postgres de verdade: só o membro da conversa que ainda
 * pertence à organização lê, e ninguém escreve pela sessão do navegador.
 *
 * Um caso por modo de falha:
 *   - o membro lê a própria conversa (controle positivo) e não vê a linha de participação do colega;
 *   - o colega que não participa, inclusive o administrador, lê zero nas três tabelas;
 *   - a outra organização lê zero;
 *   - quem perde o acesso à organização para de ler, mesmo com a linha de participação de pé;
 *   - INSERT, UPDATE e DELETE pela sessão falham por falta de privilégio, inclusive com autor forjado;
 *   - a função da lista não é chamável pela sessão;
 *   - a direta é única por par, e a mensagem não aponta para conversa nem arquivo de outra organização.
 */
import { beforeAll, describe, expect, it } from "vitest";

import { countAs, lastLine, sql } from "./gov-helpers";

const ORG_A = "98110000-0000-4000-8000-00000000000a";
const ORG_B = "98110000-0000-4000-8000-00000000000b";
const ANA = "98110000-1111-4000-8000-000000000001";
const BIA = "98110000-1111-4000-8000-000000000002";
const ADMIN_DE_FORA = "98110000-1111-4000-8000-000000000003";
const VIZINHO = "98110000-1111-4000-8000-000000000004";
const DIRETA = "98110000-2222-4000-8000-000000000001";
const DO_VIZINHO = "98110000-2222-4000-8000-000000000002";
const MSG = "98110000-3333-4000-8000-000000000001";

const TABELAS = ["team_chats", "team_chat_members", "team_chat_messages"] as const;
const conta = (tabela: string) => `select count(*) from public.${tabela} where organization_id = '${ORG_A}';`;

/** Roda como a sessão da pessoa e devolve o erro do banco; estoura se o banco ACEITAR. */
function recusa(userId: string, dml: string): string {
  try {
    sql(`
      set role authenticated;
      select set_config('request.jwt.claims', '{"sub":"${userId}"}', false);
      ${dml}
    `);
  } catch (err) {
    return (err as { stderr?: string }).stderr ?? String(err);
  }
  throw new Error(`o banco aceitou: ${dml}`);
}

function erroDoBanco(dml: string): string {
  try {
    sql(dml);
  } catch (err) {
    return (err as { stderr?: string }).stderr ?? String(err);
  }
  throw new Error(`o banco aceitou: ${dml}`);
}

beforeAll(() => {
  const pessoas: [string, string, string][] = [
    [ANA, ORG_A, "agent"],
    [BIA, ORG_A, "agent"],
    [ADMIN_DE_FORA, ORG_A, "admin"],
    [VIZINHO, ORG_B, "admin"],
  ];
  sql(`
    insert into public.organizations (id, slug, legal_name, display_name) values
      ('${ORG_A}', 'chat-equipe-a', 'Chat A LTDA', 'Chat A'),
      ('${ORG_B}', 'chat-equipe-b', 'Chat B LTDA', 'Chat B') on conflict do nothing;
    ${pessoas
      .map(
        ([id, org, papel]) => `
      insert into auth.users (id, email) values ('${id}', 'chat-${id.slice(-1)}@invariant.test') on conflict do nothing;
      insert into public.user_organizations (user_id, organization_id, role, accepted_at)
        values ('${id}', '${org}', '${papel}', now()) on conflict do nothing;`,
      )
      .join("\n")}
    insert into public.team_chats (id, organization_id, kind, direct_key, created_by) values
      ('${DIRETA}', '${ORG_A}', 'direct', '${ANA}:${BIA}', '${ANA}');
    insert into public.team_chats (id, organization_id, kind, name, created_by) values
      ('${DO_VIZINHO}', '${ORG_B}', 'group', 'Vizinhos', '${VIZINHO}');
    insert into public.team_chat_members (organization_id, chat_id, user_id, last_read_at) values
      ('${ORG_A}', '${DIRETA}', '${ANA}', now() - interval '1 hour'),
      ('${ORG_A}', '${DIRETA}', '${BIA}', now() - interval '1 hour'),
      ('${ORG_B}', '${DO_VIZINHO}', '${VIZINHO}', now());
    insert into public.team_chat_messages (id, organization_id, chat_id, author_user_id, body) values
      ('${MSG}', '${ORG_A}', '${DIRETA}', '${ANA}', 'só entre nós');
  `);
});

describe("chat da equipe: quem lê", () => {
  it("quem participa lê a conversa e só a própria linha de participação", () => {
    expect(countAs(BIA, conta("team_chats"))).toBe(1);
    expect(countAs(BIA, conta("team_chat_messages"))).toBe(1);
    expect(countAs(BIA, conta("team_chat_members"))).toBe(1);
  });

  it.each(TABELAS)("%s: administrador que não participa e a outra organização leem zero", (tabela) => {
    expect(countAs(ADMIN_DE_FORA, conta(tabela))).toBe(0);
    expect(countAs(VIZINHO, conta(tabela))).toBe(0);
  });

  it("quem perde o acesso à organização para de ler", () => {
    const acesso = (valor: string) =>
      sql(`update public.user_organizations set revoked_at = ${valor} where user_id = '${BIA}' and organization_id = '${ORG_A}';`);
    acesso("now()");
    try {
      for (const tabela of TABELAS) expect(countAs(BIA, conta(tabela)), tabela).toBe(0);
    } finally {
      acesso("null");
    }
    expect(countAs(BIA, conta("team_chat_messages"))).toBe(1);
  });
});

describe("chat da equipe: ninguém escreve pela sessão", () => {
  const mensagem = (autor: string) =>
    `insert into public.team_chat_messages (organization_id, chat_id, author_user_id, body)
       values ('${ORG_A}', '${DIRETA}', '${autor}', 'forjada');`;

  it.each([
    ["membro com o próprio autor", BIA, mensagem(BIA)],
    ["membro forjando outro autor", BIA, mensagem(ANA)],
    ["administrador que não participa", ADMIN_DE_FORA, mensagem(ADMIN_DE_FORA)],
    ["outra organização", VIZINHO, mensagem(VIZINHO)],
    ["editar mensagem", ANA, `update public.team_chat_messages set body = 'x' where id = '${MSG}';`],
    ["apagar mensagem", ANA, `delete from public.team_chat_messages where id = '${MSG}';`],
    [
      "entrar sozinho na conversa",
      ADMIN_DE_FORA,
      `insert into public.team_chat_members (organization_id, chat_id, user_id)
         values ('${ORG_A}', '${DIRETA}', '${ADMIN_DE_FORA}');`,
    ],
    ["renomear", ANA, `update public.team_chats set name = 'x' where id = '${DIRETA}';`],
    ["listar as conversas de outra pessoa", BIA, `select * from public.fn_team_chat_lista('${ORG_A}', '${ANA}');`],
  ])("%s", (_caso, pessoa, dml) => {
    expect(recusa(pessoa, dml)).toContain("permission denied");
  });

  it("nada mudou depois das tentativas", () => {
    expect(lastLine(sql(conta("team_chat_messages")))).toBe("1");
    expect(lastLine(sql(conta("team_chat_members")))).toBe("2");
  });
});

describe("chat da equipe: o que o banco garante ao servidor", () => {
  it("a lista conta a mensagem do colega como não lida, e a própria não", () => {
    const naoLidas = (pessoa: string) =>
      lastLine(sql(`select unread from public.fn_team_chat_lista('${ORG_A}', '${pessoa}');`));
    expect(naoLidas(BIA)).toBe("1");
    expect(naoLidas(ANA)).toBe("0");
  });

  it("a direta é única por par", () => {
    expect(
      erroDoBanco(
        `insert into public.team_chats (organization_id, kind, direct_key) values ('${ORG_A}', 'direct', '${ANA}:${BIA}');`,
      ),
    ).toContain("team_chats_direta_unica");
  });

  it("mensagem não aponta para conversa nem para arquivo de outra organização", () => {
    expect(
      erroDoBanco(
        `insert into public.team_chat_messages (organization_id, chat_id, author_user_id, body)
           values ('${ORG_A}', '${DO_VIZINHO}', '${ANA}', 'x');`,
      ),
    ).toContain("team_chat_messages_chat_fkey");
    expect(
      erroDoBanco(
        `insert into public.team_chat_messages (organization_id, chat_id, author_user_id, media_storage_path)
           values ('${ORG_A}', '${DIRETA}', '${ANA}', '${ORG_B}/team-chat/${DO_VIZINHO}/a.pdf');`,
      ),
    ).toContain("team_chat_messages_arquivo_da_conversa");
  });
});
