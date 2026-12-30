import { describe, expect, it } from "vitest";

import { paraAJanela } from "@/lib/channels/webchat/eventos";
import { lerApresentacao } from "./apresentacao-da-mensagem";

const cobranca = { numero: "333046", total_cents: 11990 };
const linha = (metadata: unknown) => ({ id: "1", body: "Deseja o PDF da fatura?", created_at: "2026-12-30T15:00:00Z", type: "text", metadata });

describe("apresentação da mensagem", () => {
  it("lê o cartão e as respostas, e a janela do chat os recebe", () => {
    expect(lerApresentacao({ cobranca, opcoes: ["Sim", "Não precisa"], ai_actor_id: "x" })).toEqual({ cobranca, opcoes: ["Sim", "Não precisa"] });
    expect(paraAJanela(linha({ opcoes: ["Sim"] }))).toMatchObject({ texto: "Deseja o PDF da fatura?", opcoes: ["Sim"] });
    // Nada do que o servidor guarda na mensagem escapa junto.
    expect(paraAJanela(linha({ ai_actor_id: "x", idempotency_key: "k" }))).toEqual({
      id: "1", texto: "Deseja o PDF da fatura?", em: "2026-12-30T15:00:00Z",
    });
  });

  it("o que não confere fica de fora, sem lançar", () => {
    for (const ruim of [null, undefined, "x", [], { cobranca: { numero: "<b>", total_cents: 1 } }, { cobranca: { numero: "1", total_cents: "9" } },
      { opcoes: [] }, { opcoes: ["a", "b", "c", "d"] }, { opcoes: ["x".repeat(21)] }]) {
      expect(lerApresentacao(ruim)).toEqual({});
    }
  });
});
