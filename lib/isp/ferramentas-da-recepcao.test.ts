import { beforeEach, expect, it, vi } from "vitest";
import type pg from "pg";

const m = vi.hoisted(() => ({ identificar: vi.fn(), financeiro: vi.fn(), preparar: vi.fn(), atraso: vi.fn(), audit: vi.fn(),
  confianca: vi.fn(), liberar: vi.fn() }));
vi.mock("@/lib/isp/confianca", () => ({ consultarConfianca: m.confianca, liberarConfianca: m.liberar }));
vi.mock("@/lib/isp/recepcao", () => ({
  identificarTitular: m.identificar, consultarFinanceiro: m.financeiro, prepararCobranca: m.preparar,
  prepararAvisoDeAtraso: m.atraso,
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
  expect(aceita(f.consultar_confianca, { cliente: "31" })).toBe(false);
  expect(aceita(f.liberar_confianca, { cliente: "31" })).toBe(false);
  expect(aceita(f.liberar_confianca, {})).toBe(true);
  expect(aceita(f.enviar_cobranca, pedido)).toBe(true);
});

const consulta = { resultado: "consulta_ao_vivo", faturas_em_aberto: null };
const atraso = {
  resultado: "em_atraso", consulta, bloqueada: true, vencidas: 1, fatura: "9", forma: "pix",
  cobranca: {
    resultado: "pronta", texto: "Pedro, identificamos uma fatura", codigo: PIX, cartao: { numero: "9", total_cents: 9990 }, pdf: null,
    pergunta: { texto: "Deseja o PDF da fatura?", opcoes: ["Sim", "Não precisa"] } as object | null,
  },
};
const pedro = { resultado: "identificado", primeiro_nome: "Pedro", vocativo: "Pedro", repetido: false };

it("identificou com atraso: o aviso com o Pix sai sozinho, uma vez, e o modelo retoma a demanda inicial", async () => {
  m.identificar.mockResolvedValue(pedro); m.atraso.mockResolvedValue(atraso);
  const f = montar();
  const r = await usar(f.identificar_titular);
  expect(enviar).toHaveBeenCalledExactlyOnceWith(atraso.cobranca);
  expect(registrar).toHaveBeenCalledWith(consulta);
  expect(r).toMatchObject({ aviso_de_atraso: "enviada", bloqueio_informado: true, orientacao: expect.stringContaining("Retome a primeira demanda") });
  expect(JSON.stringify(r)).not.toContain(PIX);
  expect((await usar(f.enviar_cobranca, pedido)).resultado).toBe("ja_enviada");
});
it("sem PDF a oferecer, o modelo segue com o pedido", async () => {
  m.identificar.mockResolvedValue(pedro);
  m.atraso.mockResolvedValue({ ...atraso, cobranca: { ...atraso.cobranca, pergunta: null } });
  expect((await usar(montar().identificar_titular)).orientacao).toMatch(/Retome a primeira demanda/);
});
it("duas identificações ao mesmo tempo mandam um aviso só", async () => {
  m.identificar.mockResolvedValue(pedro); m.atraso.mockResolvedValue(atraso);
  const f = montar();
  await Promise.all([usar(f.identificar_titular), usar(f.identificar_titular)]);
  expect(enviar).toHaveBeenCalledOnce();
});
it("identificado de novo no mesmo atendimento: não repete o aviso", async () => {
  m.identificar.mockResolvedValue({ ...pedro, repetido: true }); m.atraso.mockResolvedValue(atraso);
  expect(await usar(montar().identificar_titular)).toMatchObject({ orientacao: expect.stringContaining("Não repita") });
  expect(enviar).not.toHaveBeenCalled();
});
it("em dia, sem resposta e bloqueio sem atraso não enviam nada", async () => {
  m.identificar.mockResolvedValue(pedro);
  for (const [resultado, dito] of [["em_dia", "Sem fatura em atraso"], ["sem_resposta", "não respondeu"], ["bloqueado_sem_atraso", "pessoa"]]) {
    m.atraso.mockResolvedValue({ resultado, consulta: null });
    expect(await usar(montar().identificar_titular)).toMatchObject({ resultado: "identificado", orientacao: expect.stringContaining(dito!) });
  }
  expect(enviar).not.toHaveBeenCalled();
});
it("aviso que não saiu libera o envio pelo modelo, e aviso sem código vai para uma pessoa", async () => {
  m.identificar.mockResolvedValue(pedro); m.atraso.mockResolvedValue(atraso);
  enviar.mockResolvedValueOnce("nao_enviada");
  const f = montar();
  expect(await usar(f.identificar_titular)).toMatchObject({ aviso_de_atraso: "nao_enviada" });
  expect((await usar(f.enviar_cobranca, pedido)).resultado).toBe("enviada");
  m.atraso.mockResolvedValue({ ...atraso, forma: null });
  expect(await usar(montar().identificar_titular)).toMatchObject({ aviso_de_atraso: "sem_codigo", orientacao: expect.stringContaining("pessoa") });
});
it("documento não encontrado não consulta o financeiro", async () => {
  m.identificar.mockResolvedValue({ resultado: "conferir_documento" });
  expect(await usar(montar().identificar_titular)).toMatchObject({ resultado: "conferir_documento" });
  expect(m.atraso).not.toHaveBeenCalled();
});

it("a consulta do direito diz ao modelo o que fazer e não libera", async () => {
  const c = (situacao: string) => ({ contrato: "7", plano: "P", situacao, ultima_liberacao: null });
  m.confianca.mockResolvedValueOnce({ resultado: "consulta_ao_vivo", contratos: [c("tem_direito"), c("usada_no_mes")] });
  const r = await usar(montar().consultar_confianca);
  expect(r.contratos).toMatchObject([
    { orientacao: expect.stringContaining("pergunte se quer que libere") }, { orientacao: expect.stringContaining("uma vez por mês") },
  ]);
  expect(m.liberar).not.toHaveBeenCalled();
  expect(m.audit).not.toHaveBeenCalled();
});
it.each(["usada_no_mes", "nao_permitido"])("sem direito (%s) explica primeiro e só passa se o cliente insistir", async (situacao) => {
  m.liberar.mockResolvedValue({ resultado: "sem_direito", situacao });
  m.confianca.mockResolvedValueOnce({ resultado: "consulta_ao_vivo", contratos: [{ contrato: "7", plano: "P", situacao, ultima_liberacao: null }] });
  const f = montar();
  const textos = [(await usar(f.consultar_confianca)).contratos[0].orientacao, (await usar(f.liberar_confianca)).orientacao];
  for (const texto of textos) {
    expect(texto).toMatch(/^Não tem direito/);
    expect(texto).toMatch(/Não passe ainda para uma pessoa\. .*insiste na liberação, não libere: .*passe para ela/);
  }
  expect(m.audit).not.toHaveBeenCalled();
});
it("duas chamadas no mesmo turno fazem uma liberação só, auditada uma vez", async () => {
  m.liberar.mockResolvedValue({ resultado: "liberada", contrato: "7" });
  const f = montar();
  const r = await Promise.all([usar(f.liberar_confianca), usar(f.liberar_confianca)]);
  expect(r.map((x) => x.resultado)).toEqual(["liberada", "liberada"]);
  expect(m.liberar).toHaveBeenCalledOnce();
  expect(m.audit).toHaveBeenCalledOnce();
  expect(m.audit.mock.calls[0]![0]).toMatchObject({ action: "isp.trust_unlock_requested", metadata: { contrato: "7", resultado: "liberada" } });
});
it.each([
  [{ resultado: "incerta", contrato: "7" }, "incerta"],
  [{ resultado: "desligada", contrato: "7" }, "nao_liberada"],
  [{ resultado: "sem_direito", situacao: "conferir" }, "sem_direito"],
  [{ resultado: "indisponivel" }, "indisponivel"],
])("sem confirmação o modelo não diz que liberou: %o", async (volta, resultado) => {
  m.liberar.mockResolvedValue(volta);
  const r = await usar(montar().liberar_confianca);
  expect(r).toMatchObject({ resultado, orientacao: expect.stringContaining("pessoa") });
  expect(r.orientacao).not.toContain("Liberado agora");
  expect(m.audit).toHaveBeenCalledTimes(resultado === "incerta" ? 1 : 0);
});
