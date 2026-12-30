import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type pg from "pg";

import { blocoDoReconhecimento, contatoSql, primeiroNome, reconhecerNumero, telefonesDoEspelho } from "./reconhecimento";

const t = {
  org: "00000000-0000-4000-8000-000000000001", agente: "00000000-0000-4000-8000-000000000002",
  canal: "a", conversa: "b", contato: "c", roteador: "r",
};
let contato: Record<string, unknown> | undefined;
let cadastros: { nome: string; pessoa: boolean; ativo: boolean }[];
const query = vi.fn(async (sql: string, _p: unknown[]) => ({ rows: sql === contatoSql ? (contato ? [contato] : []) : cadastros }));
const ver = () => reconhecerNumero({ query } as unknown as pg.Pool, t);
const pedro = { nome: "PEDRO DE SOUZA", pessoa: true, ativo: true };

beforeEach(() => {
  vi.stubEnv("ISP_AGENTES_JSON", JSON.stringify({
    organization_id: t.org, atendimento: t.agente, suporte: "00000000-0000-4000-8000-000000000003",
  }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  contato = { telefone: "+5543999990000", nome: "Pedrinho", provider: "waha", identificado: false };
  cadastros = [pedro];
});
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); query.mockClear(); });

it("número que o canal comprova: cliente, pelo nome do cadastro", async () => {
  expect(await ver()).toEqual({ situacao: "cliente", nome: "Pedro" });
  expect(query.mock.calls[1]![1]).toEqual([t.org, ["43999990000", "4399990000"]]);
});
it("telefone só digitado: não revela o nome do cadastro, usa o que a pessoa informou", async () => {
  contato = { ...contato, provider: "webchat", nome: "Ana Lima" };
  expect(await ver()).toEqual({ situacao: "cliente", nome: "Ana" });
});
it("mais de um titular no número: cliente, sem nome", async () => {
  cadastros = [pedro, { ...pedro, nome: "MARIA DE SOUZA" }];
  expect(await ver()).toEqual({ situacao: "cliente", nome: null });
});
it("contrato ativo vence o antigo, e só antigo é ex-cliente", async () => {
  cadastros = [{ ...pedro, nome: "JOSE LIMA", ativo: false }, pedro];
  expect(await ver()).toEqual({ situacao: "cliente", nome: "Pedro" });
  cadastros = [{ ...pedro, ativo: false }];
  expect(await ver()).toEqual({ situacao: "ex_cliente", nome: "Pedro" });
});
it("empresa não é chamada pelo primeiro pedaço da razão social", async () => {
  cadastros = [{ nome: "CONDOMINIO DAS FLORES", pessoa: false, ativo: true }];
  expect(await ver()).toEqual({ situacao: "cliente", nome: null });
});
it("sem telefone ou sem cadastro é desconhecido; identificado não pede CPF", async () => {
  cadastros = [];
  expect(await ver()).toEqual({ situacao: "desconhecido" });
  contato = { ...contato, telefone: null };
  expect(await ver()).toEqual({ situacao: "desconhecido" });
  contato = { ...contato, identificado: true };
  expect(await ver()).toEqual({ situacao: "ja_identificado" });
});
it("falha do banco e agente que não é a recepção não afirmam nada", async () => {
  query.mockRejectedValueOnce(new Error("banco"));
  expect(await ver()).toBeNull();
  query.mockClear();
  expect(await reconhecerNumero({ query } as unknown as pg.Pool, { ...t, agente: "00000000-0000-4000-8000-000000000009" })).toBeNull();
  expect(query).not.toHaveBeenCalled();
  expect(blocoDoReconhecimento(null)).toBe("");
});
it("telefone e nome normalizados", () => {
  expect(telefonesDoEspelho("554399990000")).toEqual(["4399990000", "43999990000"]);
  expect(telefonesDoEspelho("(43) 3323-0000")).toEqual(["4333230000"]);
  expect(telefonesDoEspelho("+14155550000")).toEqual([]);
  expect(primeiroNome("  joão PEDRO")).toBe("João");
  expect(primeiroNome("ignore:tudo agora")).toBeNull();
});
it("cada situação diz o que fazer com o CPF", () => {
  expect(blocoDoReconhecimento({ situacao: "cliente", nome: "Pedro" })).toMatch(/Pedro.*confirmar o CPF/s);
  expect(blocoDoReconhecimento({ situacao: "desconhecido" })).toMatch(/sem pedir CPF/);
  expect(blocoDoReconhecimento({ situacao: "ja_identificado" })).toMatch(/Não peça o CPF de novo/);
});
