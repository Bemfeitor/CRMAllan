import { expect, it } from "vitest";

import { textoDaConversa } from "./texto-da-conversa";

const base = { type: "text", sent_at: null, revoked_at: null, texto_retido: false, sent_by_user_name: null } as const;

it("copia em ordem, com quem falou, e deixa de fora o que a tela esconde", () => {
  const mensagens = [
    { ...base, body: "Resposta", direction: "outbound", created_at: "2026-01-02T12:01:00Z", sent_by_user_name: "Atendente" },
    { ...base, body: "Pergunta", direction: "inbound", created_at: "2026-01-02T12:00:00Z" },
    { ...base, body: null, type: "image", direction: "outbound", created_at: "2026-01-02T12:02:00Z" },
    { ...base, body: "apagada", direction: "inbound", created_at: "2026-01-02T12:03:00Z", revoked_at: "2026-01-02T12:04:00Z" },
    { ...base, body: "retida", direction: "inbound", created_at: "2026-01-02T12:05:00Z", texto_retido: true },
  ] as unknown as Parameters<typeof textoDaConversa>[0];
  const linhas = textoDaConversa(mensagens, { cliente: "Cliente", locale: "pt-BR", t: (x) => x }).split("\n");
  expect(linhas.map((l) => l.replace(/^\[.*?\] /, ""))).toEqual(["Cliente: Pergunta", "Atendente: Resposta", "Equipe: (mídia)"]);
});
