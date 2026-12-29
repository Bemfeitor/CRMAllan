import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";

import { mostraVendas } from "./departamento";
import { lerRegrasDoAtendimento, MOTIVOS_PADRAO } from "./regras-do-atendimento";
import { faltaTagParaEncerrar } from "./tag-ao-encerrar";

describe("regras do atendimento", () => {
  it("config ausente ou inválida vale o padrão, campo a campo", () => {
    expect(lerRegrasDoAtendimento(null)).toEqual({ motivos: [...MOTIVOS_PADRAO], tag_obrigatoria: false, meta_espera_min: 5 });
    expect(lerRegrasDoAtendimento({ atendimento: { motivos: [], tag_obrigatoria: true, meta_espera_min: "x" } })).toEqual({
      motivos: [...MOTIVOS_PADRAO], tag_obrigatoria: true, meta_espera_min: 5,
    });
  });

  it("os campos de venda só somem onde o departamento é de atendimento", () => {
    const setores = [{ id: "v", kind: "comercial" }, { id: "s", kind: "atendimento" }];
    expect(mostraVendas(setores, "v")).toBe(true);
    expect(mostraVendas(setores, "s")).toBe(false);
    expect(mostraVendas(setores, null)).toBe(false);
    // Quem nunca separou os dois continua vendo tudo.
    expect(mostraVendas([{ id: "v", kind: "comercial" }], null)).toBe(true);
    expect(mostraVendas([], null)).toBe(true);
  });
});

/** Um banco de mentira que responde por tabela e guarda os filtros usados. */
function banco(respostas: Record<string, unknown>) {
  const filtros: string[] = [];
  const db = {
    from: (tabela: string) => {
      const q = {
        select: () => q,
        eq: (coluna: string, valor: string) => (filtros.push(`${tabela}.${coluna}=${valor}`), q),
        maybeSingle: async () => ({ data: respostas[tabela] ?? null }),
      };
      return q;
    },
  } as unknown as SupabaseClient;
  return { db, filtros };
}

describe("tag obrigatória ao encerrar", () => {
  const exige = { settings: { atendimento: { tag_obrigatoria: true } } };

  it("só cobra quando a organização pediu e a conversa não tem tag", async () => {
    expect(await faltaTagParaEncerrar(banco({ organizations: { settings: {} }, conversations: { tags: [] } }).db, "o", "c")).toBe(false);
    expect(await faltaTagParaEncerrar(banco({ organizations: exige, conversations: { tags: ["x"] } }).db, "o", "c")).toBe(false);
    const { db, filtros } = banco({ organizations: exige, conversations: { tags: [] } });
    expect(await faltaTagParaEncerrar(db, "o", "c")).toBe(true);
    expect(filtros).toContain("conversations.organization_id=o");
  });

  it("conversa que não existe não vira 'falta tag'", async () => {
    expect(await faltaTagParaEncerrar(banco({ organizations: exige }).db, "o", "c")).toBe(false);
  });
});
