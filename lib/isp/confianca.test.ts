import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type pg from "pg";

import { consultarConfianca, liberarConfianca } from "./confianca";

const t = {
  org: "00000000-0000-4000-8000-000000000001", agente: "00000000-0000-4000-8000-000000000002",
  canal: "a", conversa: "b", contato: "c", roteador: "r",
};
const http = vi.fn();
let vinculos: unknown[];
const query = vi.fn(async () => ({ rows: vinculos.length > 1 ? [vinculos.shift()] : vinculos }));
const db = { query } as unknown as pg.Pool;
const responder = (corpo: unknown, status = 200) =>
  http.mockResolvedValueOnce({ ok: status === 200, status, json: async () => corpo });
const contrato = (mais: object = {}) => ({ id: "7", plano: "Plano 500", situacao: "tem_direito", ultima: "2026-11-30", ...mais });
const direito = (...contratos: object[]) => responder({ consulta: "2026-12-30T12:00:00.000Z", contratos });
const verbos = () => http.mock.calls.map(([url, o]) => `${o.method} ${String(url).split("/v1/")[1]}`);

beforeEach(() => {
  vi.stubEnv("ISP_AGENTES_JSON", JSON.stringify({
    organization_id: t.org, atendimento: t.agente, suporte: "00000000-0000-4000-8000-000000000003",
  }));
  vi.stubEnv("ISP_LEITURA_JSON", JSON.stringify([{ organization_id: t.org, port: 18240, secret: "x".repeat(48) }]));
  vi.stubGlobal("fetch", http);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vinculos = [{ customer_id: "31" }];
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); http.mockReset(); query.mockClear();
});

it("consulta o direito sem alterar nada e sem mandar o código do cliente ao modelo", async () => {
  direito(contrato(), contrato({ id: "8", situacao: "sem_bloqueio", ultima: null }));
  const r = await consultarConfianca(db, t);
  expect(r).toEqual({ resultado: "consulta_ao_vivo", contratos: [
    { contrato: "7", plano: "Plano 500", situacao: "tem_direito", ultima_liberacao: "30/11/2026" },
    { contrato: "8", plano: "Plano 500", situacao: "sem_bloqueio", ultima_liberacao: null },
  ] });
  expect(verbos()).toEqual(["GET agente/confianca"]);
  expect(http.mock.calls[0]![1].headers["X-Customer"]).toBe("31");
});
it("libera por POST o contrato do titular que tem direito", async () => {
  direito(contrato(), contrato({ id: "8", situacao: "sem_bloqueio" }));
  responder({ resultado: "liberada", situacao: "ativa" });
  expect(await liberarConfianca(db, t, {})).toEqual({ resultado: "liberada", contrato: "7" });
  expect(verbos()).toEqual(["GET agente/confianca", "POST agente/confianca/liberar"]);
  expect(http.mock.calls[1]![1].headers).toMatchObject({ "X-Customer": "31", "X-Contract": "7" });
});
it.each(["usada_no_mes", "ativa", "sem_bloqueio", "nao_permitido", "conferir"])("sem direito (%s) não pede a liberação", async (situacao) => {
  direito(contrato({ situacao }));
  expect(await liberarConfianca(db, t, {})).toEqual({ resultado: "sem_direito", situacao });
  expect(verbos()).toEqual(["GET agente/confianca"]);
});
it("contrato que não é do titular não é liberado", async () => {
  direito(contrato());
  expect(await liberarConfianca(db, t, { contrato: "99" })).toEqual({ resultado: "sem_direito", situacao: "conferir" });
  expect(http).toHaveBeenCalledOnce();
});
it("dois contratos com direito: o cliente escolhe", async () => {
  direito(contrato(), contrato({ id: "8", plano: "Plano 800" }));
  expect(await liberarConfianca(db, t, {})).toMatchObject({ resultado: "escolher_contrato", contratos: [{ contrato: "7" }, { contrato: "8" }] });
  expect(http).toHaveBeenCalledOnce();
  direito(contrato(), contrato({ id: "8" }));
  responder({ resultado: "liberada", situacao: "ativa" });
  expect(await liberarConfianca(db, t, { contrato: "8" })).toEqual({ resultado: "liberada", contrato: "8" });
});
it("quem não se identificou não consulta nem libera", async () => {
  vinculos = [];
  expect(await consultarConfianca(db, t)).toEqual({ resultado: "identificar_primeiro" });
  expect(await liberarConfianca(db, t, {})).toEqual({ resultado: "identificar_primeiro" });
  expect(http).not.toHaveBeenCalled();
});
it("titular trocado ou pessoa no atendimento durante a leitura: não libera", async () => {
  vinculos = [{ customer_id: "31" }, { customer_id: "32" }];
  direito(contrato());
  expect(await liberarConfianca(db, t, {})).toEqual({ resultado: "indisponivel" });
  expect(verbos()).toEqual(["GET agente/confianca"]);
});
it("outro agente não consulta nem libera", async () => {
  const outro = { ...t, agente: "00000000-0000-4000-8000-000000000003" };
  expect(await consultarConfianca(db, outro)).toEqual({ resultado: "indisponivel" });
  expect(await liberarConfianca(db, outro, {})).toEqual({ resultado: "indisponivel" });
  expect(http).not.toHaveBeenCalled();
});
it("ponte sem a rota é indisponível; falha depois do pedido é incerta, nunca liberada", async () => {
  responder({}, 404);
  expect(await consultarConfianca(db, t)).toEqual({ resultado: "indisponivel" });
  direito(contrato());
  responder({}, 404);
  expect(await liberarConfianca(db, t, {})).toEqual({ resultado: "indisponivel" });
  for (const falha of [() => responder({}, 503), () => responder({ resultado: "ok" }), () => http.mockRejectedValueOnce(new TypeError("rede"))]) {
    direito(contrato());
    falha();
    expect(await liberarConfianca(db, t, {})).toEqual({ resultado: "incerta", contrato: "7" });
  }
});
it("o Dell confere de novo e a resposta dele vale", async () => {
  direito(contrato());
  responder({ resultado: "sem_direito", situacao: "inativo" });
  expect(await liberarConfianca(db, t, {})).toEqual({ resultado: "sem_direito", situacao: "conferir" });
  direito(contrato());
  responder({ resultado: "desligada", situacao: "tem_direito" });
  expect(await liberarConfianca(db, t, {})).toEqual({ resultado: "desligada", contrato: "7" });
});
