import { beforeEach, expect, it, vi } from "vitest";
import type pg from "pg";

const m = vi.hoisted(() => ({ identificar: vi.fn(), financeiro: vi.fn(), preparar: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/isp/recepcao", () => ({
  identificarTitular: m.identificar, consultarFinanceiro: m.financeiro, prepararCobranca: m.preparar,
}));
vi.mock("@/lib/audit", () => ({ audit: m.audit }));
import { ferramentasDaRecepcao } from "./ferramentas-da-recepcao";

const turno = { org: "o", conversa: "b", contato: "c", canal: "a", agente: "g", roteador: "r" };
const registrar = vi.fn();
const enviar = vi.fn();
const montar = () => ferramentasDaRecepcao({ pool: {} as pg.Pool, turno, registrar, enviar });
const usar = (f: { execute?: unknown }, args: object = {}) => (f.execute as (a: object, o: object) => Promise<Record<string, unknown>>)(args, {});
const PIX = "00020126580014br.gov.bcb.pix";
const pedido = { fatura: "9", forma: "pix" };

beforeEach(() => {
  vi.resetAllMocks();
  m.preparar.mockResolvedValue({ resultado: "pronta", texto: "Pix da fatura", codigo: PIX, pdf: null });
  enviar.mockResolvedValue("enviada");
});

it("envia uma vez por turno e o código não volta ao modelo", async () => {
  const f = montar();
  const [a, b] = await Promise.all([usar(f.enviar_cobranca, pedido), usar(f.enviar_cobranca, pedido)]);
  expect(enviar).toHaveBeenCalledOnce();
  expect([a!.resultado, b!.resultado].sort()).toEqual(["enviada", "ja_enviada"]);
  expect(JSON.stringify([a, b])).not.toContain(PIX);
  expect(m.audit).toHaveBeenCalledOnce();
  expect(JSON.stringify(m.audit.mock.calls)).not.toContain(PIX);
});
it("o que não saiu pode ser tentado de novo e não é auditado", async () => {
  const f = montar();
  enviar.mockResolvedValueOnce("nao_enviada");
  expect((await usar(f.enviar_cobranca, pedido)).resultado).toBe("nao_enviada");
  expect(m.audit).not.toHaveBeenCalled();
  enviar.mockRejectedValueOnce(new Error("storage"));
  await expect(usar(f.enviar_cobranca, pedido)).rejects.toThrow("storage");
  expect((await usar(f.enviar_cobranca, pedido)).resultado).toBe("enviada");
});
it("turno interrompido encerra sem mandar chamar uma pessoa", async () => {
  enviar.mockResolvedValueOnce("interrompida");
  const r = await usar(montar().enviar_cobranca, pedido);
  expect(r).toMatchObject({ resultado: "interrompida", orientacao: expect.stringContaining("encerre") });
  expect(m.audit).not.toHaveBeenCalled();
});
it("cobrança que não ficou pronta não chama o envio", async () => {
  m.preparar.mockResolvedValue({ resultado: "forma_indisponivel" });
  expect(await usar(montar().enviar_cobranca, pedido)).toMatchObject({ resultado: "forma_indisponivel" });
  expect(enviar).not.toHaveBeenCalled();
});
it("só a consulta que respondeu vira prova do turno", async () => {
  const f = montar();
  m.financeiro.mockResolvedValueOnce({ resultado: "indisponivel" });
  expect(await usar(f.consultar_financeiro)).toMatchObject({ resultado: "indisponivel", orientacao: expect.stringContaining("pessoa") });
  expect(registrar).not.toHaveBeenCalled();
  const lida = { resultado: "consulta_ao_vivo", faturas_em_aberto: null };
  m.financeiro.mockResolvedValueOnce(lida);
  expect(await usar(f.consultar_financeiro)).toEqual(lida);
  expect(registrar).toHaveBeenCalledWith(lida);
});
it("nenhuma ferramenta aceita cliente ou documento do modelo", () => {
  const f = montar();
  const aceita = (x: { inputSchema: unknown }, v: object) => (x.inputSchema as { safeParse: (v: object) => { success: boolean } }).safeParse(v).success;
  expect(aceita(f.identificar_titular, { documento: "52998224725" })).toBe(false);
  expect(aceita(f.consultar_financeiro, { cliente: "31" })).toBe(false);
  expect(aceita(f.enviar_cobranca, { ...pedido, cliente: "31" })).toBe(false);
  expect(aceita(f.enviar_cobranca, pedido)).toBe(true);
});
