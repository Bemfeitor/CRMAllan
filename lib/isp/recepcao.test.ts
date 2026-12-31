import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";

import { escopoSql, identificarSql, turnoSql } from "./agentes";
import { consultarFinanceiro, identificarTitular, jaLigadoSql, prepararAvisoDeAtraso, prepararCobranca } from "./recepcao";

const CPF = "52998224725";
const OUTRO = "11144477735";
const LINHA = "3".repeat(47);
const PIX = "00020101021226580014br.gov.bcb.pix2536pix.example.com/v2/cobv/teste-000001520400005303986540599.905802BR5905PRATA6008LONDRINA62070503***6304ACAE";
const t = {
  org: "00000000-0000-4000-8000-000000000001", agente: "00000000-0000-4000-8000-000000000002",
  canal: "a", conversa: "b", contato: "c", roteador: "r",
};
const suporte = "00000000-0000-4000-8000-000000000003";
const http = vi.fn();
let mensagens: string[];
let turnos: unknown[];
let vinculos: unknown[];
let gravou: boolean;
let jaLigado: boolean;
const query = vi.fn(async (sql: string, _params: unknown[]) => {
  if (sql === turnoSql) return { rows: turnos };
  if (sql === escopoSql) return { rows: vinculos.length > 1 ? [vinculos.shift()] : vinculos };
  if (sql === identificarSql) return { rows: gravou ? [{ contact_id: "c" }] : [] };
  if (sql === jaLigadoSql) return { rows: jaLigado ? [{}] : [] };
  // O banco devolve da mais nova para a mais antiga.
  return { rows: [...mensagens].reverse().map((texto) => ({ texto })) };
});
const db = { query } as unknown as pg.Pool;
const responder = (corpo: unknown, status = 200) =>
  http.mockResolvedValueOnce({ ok: status === 200, status, json: async () => corpo });
const chamadas = () => http.mock.calls.map(([url, o]) => ({ url: String(url), h: o.headers as Record<string, string> }));

const fatura = (mais: object = {}) => ({
  id: "9", contrato: "1", vencimento: "2026-12-10", valor_cents: 9990, linha_digitavel: LINHA, boleto: true, pix: false, ...mais,
});
const lido = (itens: object[] | null = [fatura()]) => ({
  consulta: "2026-12-28T12:00:00.000Z",
  contratos: [{ id: "1", plano: "Plano 500", status: "ativo", internet: "bloqueada" }],
  faturas: itens && { total: itens.length, itens },
});

beforeEach(() => {
  vi.stubEnv("ISP_AGENTES_JSON", JSON.stringify({ organization_id: t.org, atendimento: t.agente, suporte }));
  vi.stubEnv("ISP_LEITURA_JSON", JSON.stringify([{ organization_id: t.org, port: 18240, secret: "x".repeat(48) }]));
  vi.stubGlobal("fetch", http);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  mensagens = [`meu cpf ${CPF}`];
  turnos = [{ service_revision: "7" }];
  vinculos = [{ customer_id: "31" }];
  gravou = true;
  jaLigado = false;
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); http.mockReset(); query.mockClear();
});

describe("identificar o titular", () => {
  const maria = { resultado: "encontrado", cliente: "31", nome: "Maria" };
  it("usa o número da mensagem, grava o vínculo e devolve só o primeiro nome", async () => {
    responder(maria);
    const avisar = vi.fn();
    expect(await identificarTitular(db, t, avisar)).toEqual({
      resultado: "identificado", primeiro_nome: "Maria", vocativo: "Maria", repetido: false,
    });
    expect(chamadas()[0]!.url).toBe("http://127.0.0.1:18240/v1/agente/identificar");
    expect(chamadas()[0]!.h["X-Document"]).toBe(CPF);
    const gravacao = query.mock.calls.find(([sql]) => sql === identificarSql)!;
    expect(gravacao[1].slice(7)).toEqual(["31", "7"]);
    expect(avisar).toHaveBeenCalledOnce();
  });
  it("vale o último número escrito, mesmo repetido", async () => {
    mensagens = [CPF, OUTRO, CPF];
    responder(maria);
    await identificarTitular(db, t);
    expect(chamadas()[0]!.h["X-Document"]).toBe(CPF);
  });
  it("sem documento, pede e não consulta", async () => {
    mensagens = ["oi", "529.982.247-26"];
    expect(await identificarTitular(db, t)).toEqual({ resultado: "pedir_documento" });
    expect(http).not.toHaveBeenCalled();
  });
  it("não achou: confere na primeira vez e passa para pessoa na segunda", async () => {
    responder({ resultado: "nao_encontrado" });
    expect(await identificarTitular(db, t)).toEqual({ resultado: "conferir_documento" });
    mensagens = [CPF, OUTRO];
    responder({ resultado: "nao_encontrado" });
    expect(await identificarTitular(db, t)).toEqual({ resultado: "passar_para_pessoa" });
  });
  it("não serve para consultar terceiros em série", async () => {
    mensagens = [CPF, OUTRO, "12345678909", "11.222.333/0001-81"];
    expect(await identificarTitular(db, t)).toEqual({ resultado: "passar_para_pessoa" });
    expect(http).not.toHaveBeenCalled();
  });
  it("mais de um cadastro vai para pessoa e nada é gravado", async () => {
    responder({ resultado: "mais_de_um" });
    expect(await identificarTitular(db, t)).toEqual({ resultado: "passar_para_pessoa" });
    expect(query.mock.calls.some(([sql]) => sql === identificarSql)).toBe(false);
  });
  it("turno que mudou durante a consulta não identifica", async () => {
    gravou = false;
    responder(maria);
    const avisar = vi.fn();
    expect(await identificarTitular(db, t, avisar)).toEqual({ resultado: "indisponivel" });
    expect(avisar).not.toHaveBeenCalled();
  });
  it("sem turno válido, no papel de suporte ou com resposta a mais, recusa", async () => {
    expect(await identificarTitular(db, { ...t, agente: suporte })).toEqual({ resultado: "indisponivel" });
    turnos = [];
    expect(await identificarTitular(db, t)).toEqual({ resultado: "indisponivel" });
    expect(http).not.toHaveBeenCalled();
    turnos = [{ service_revision: "7" }];
    responder({ ...maria, documento: CPF });
    expect(await identificarTitular(db, t)).toEqual({ resultado: "indisponivel" });
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain(CPF);
  });
});

describe("financeiro na hora", () => {
  const agora = new Date("2026-12-11T02:30:00.000Z"); // 23h30 do dia 10 em São Paulo
  it("separa vencida, de hoje e a vencer pelo dia de São Paulo, sem código do cliente nem linha digitável", async () => {
    responder(lido([fatura({ id: "8", vencimento: "2026-12-09" }), fatura(), fatura({ id: "10", vencimento: "2026-12-11" })]));
    const r = await consultarFinanceiro(db, t, agora);
    if (r.resultado !== "consulta_ao_vivo") throw new Error(r.resultado);
    expect(r.faturas_em_aberto!.lista.map((f) => f.situacao)).toEqual(["vencida", "vence_hoje", "a_vencer"]);
    expect(r.faturas_em_aberto!.lista[1]).toMatchObject({
      fatura: "9", vencimento: "10/12/2026", plano: "Plano 500", tem_pix: false, tem_boleto: true,
    });
    expect(r.faturas_em_aberto!.lista[1]!.valor).toMatch(/^R\$\s99,90$/);
    expect(r.contratos).toEqual([{ plano: "Plano 500", status: "ativo", internet: "bloqueada" }]);
    expect(JSON.stringify(r)).not.toContain(LINHA);
    expect(JSON.stringify(r)).not.toContain('"31"');
  });
  it("sem resposta do provedor é null, nunca lista vazia", async () => {
    responder(lido(null));
    expect(await consultarFinanceiro(db, t)).toMatchObject({ resultado: "consulta_ao_vivo", faturas_em_aberto: null });
  });
  it("exige identificação e descarta quando o turno muda no meio", async () => {
    vinculos = [];
    expect(await consultarFinanceiro(db, t)).toEqual({ resultado: "identificar_primeiro" });
    expect(http).not.toHaveBeenCalled();
    vinculos = [{ customer_id: "31" }, { customer_id: "32" }];
    responder(lido());
    expect(await consultarFinanceiro(db, t)).toEqual({ resultado: "indisponivel" });
  });
  it("recusa endereço na resposta", async () => {
    responder({ ...lido(), contratos: [{ ...lido().contratos[0], local: "Rua" }] });
    expect(await consultarFinanceiro(db, t)).toEqual({ resultado: "indisponivel" });
  });
});

describe("preparar a cobrança", () => {
  // Fictícios, com dígito verificador válido: um com o valor da fatura e o exemplo do Banco Central, sem valor.
  const SEM_VALOR =
    "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D";
  const pedirPix = async (codigo: unknown, mais: object = {}, status = 200) => {
    responder(lido([fatura({ pix: true, ...mais })]));
    responder(status === 200 ? { forma: "pix", codigo } : {}, status);
    return prepararCobranca(db, t, { fatura: "9", forma: "pix" });
  };
  it("Pix: anuncia o valor que está no código", async () => {
    const r = await pedirPix(PIX, { valor_cents: 9500 });
    expect((r as { texto: string }).texto).toMatch(/no valor atualizado de \*R\$\s99,90\*\. Copie/);
  });
  it("Pix sem valor no código: anuncia o valor da fatura e não fala em multa nem juros", async () => {
    const { texto } = await pedirPix(SEM_VALOR) as { texto: string };
    expect(texto).toMatch(/no valor de \*R\$\s99,90\*\. Copie/);
    expect(texto).not.toMatch(/multa|juros/i);
  });
  it("banco recusou o Pix: oferece a outra forma; sem resposta ou código corrompido: não", async () => {
    expect(await pedirPix(PIX, {}, 404)).toEqual({ resultado: "forma_indisponivel" });
    expect(await pedirPix(PIX, {}, 503)).toEqual({ resultado: "indisponivel" });
    expect(await pedirPix(PIX.replace("PRATA", "PRETA"))).toEqual({ resultado: "indisponivel" });
  });
  it("Pix: texto com vencimento e valor, código separado", async () => {
    responder(lido([fatura({ pix: true })]));
    responder({ forma: "pix", codigo: PIX });
    const r = await prepararCobranca(db, t, { fatura: "9", forma: "pix" });
    expect(r).toMatchObject({ resultado: "pronta", codigo: PIX, pdf: null });
    expect((r as { texto: string }).texto).toMatch(/^Pix da fatura com vencimento em 10\/12\/2026, no valor de \*R\$\s99,90\*\. Copie/);
    expect(chamadas()[1]!.h).toMatchObject({ "X-Customer": "31", "X-Invoice": "9", "X-Kind": "pix" });
  });
  it("boleto com PDF e linha digitável", async () => {
    responder(lido());
    responder({ forma: "boleto", nome: "fatura-9.pdf", pdf: "JVBERg==" });
    expect(await prepararCobranca(db, t, { fatura: "9", forma: "boleto" })).toMatchObject({
      codigo: LINHA, pdf: { nome: "fatura-9.pdf", base64: "JVBERg==" },
    });
  });
  it.each([404, 503])("boleto sem PDF (%s) usa a linha lida agora", async (status) => {
    responder(lido());
    responder({}, status);
    expect(await prepararCobranca(db, t, { fatura: "9", forma: "boleto" })).toMatchObject({ resultado: "pronta", codigo: LINHA, pdf: null });
  });
  it("Pix sem registro não vira boleto nem consulta a segunda via", async () => {
    responder(lido());
    expect(await prepararCobranca(db, t, { fatura: "9", forma: "pix" })).toEqual({ resultado: "forma_indisponivel" });
    expect(http).toHaveBeenCalledOnce();
  });
  it("fatura que não é do titular não é buscada", async () => {
    responder(lido());
    expect(await prepararCobranca(db, t, { fatura: "77", forma: "boleto" })).toEqual({ resultado: "fatura_nao_encontrada" });
    expect(http).toHaveBeenCalledOnce();
  });
  it("não entrega se o titular mudou depois de buscar", async () => {
    vinculos = [{ customer_id: "31" }, { customer_id: "31" }, { customer_id: "32" }];
    responder(lido());
    responder({ forma: "boleto", nome: "fatura-9.pdf", pdf: "JVBERg==" });
    expect(await prepararCobranca(db, t, { fatura: "9", forma: "boleto" })).toEqual({ resultado: "indisponivel" });
  });
});

describe("aviso de atraso logo depois de identificar", () => {
  const agora = new Date("2026-12-30T15:00:00Z");
  const vencidaComPix = (mais: object = {}) => fatura({ pix: true, ...mais });
  const contratos = (internet: string) => [{ id: "1", plano: "Plano 500", status: "ativo", internet }];
  const avisar = (vocativo: string | null = "Pedro") => prepararAvisoDeAtraso(db, t, vocativo, agora);

  it("bloqueado: conta o motivo, a fatura e o Pix, com o código separado", async () => {
    responder(lido([vencidaComPix()])); responder({ forma: "pix", codigo: PIX });
    const r = await avisar();
    expect(r).toMatchObject({ resultado: "em_atraso", bloqueada: true, vencidas: 1, forma: "pix", cobranca: { codigo: PIX, pdf: null } });
    const texto = (r as { cobranca: { texto: string } }).cobranca.texto;
    expect(texto.replace(/\u00a0/g, " ")).toBe(
      "Oi, Pedro! Tudo bem? 😊\n\n" +
      "Acabei de consultar o seu cadastro aqui e notei que a sua conexão está temporariamente suspensa. " +
      "O nosso sistema faz esse bloqueio de forma automática quando uma fatura passa de 15 dias em aberto.\n\n" +
      "Encontrei esta fatura em aberto aqui:\nVencimento: 10/12/2026\nValor: *R$ 99,90*\n\n" +
      "Para facilitar e normalizar sua internet o quanto antes, já deixei o código Pix logo abaixo. " +
      "Assim que o pagamento cair, o sistema religa seu sinal automaticamente! ⚡\n\n" +
      "(Se você já fez o pagamento ou precisa falar sobre outro assunto, é só me avisar por aqui!)",
    );
    expect(r).toMatchObject({ cobranca: { cartao: { numero: "9", total_cents: 9990 }, pergunta: { opcoes: ["Sim", "Não precisa"] } } });
  });
  it("bloqueado antes dos 15 dias: não atribui à regra dos 15 dias", async () => {
    responder(lido([vencidaComPix({ vencimento: "2026-12-20" })])); responder({ forma: "pix", codigo: PIX });
    const r = await avisar() as { bloqueada: boolean; cobranca: { texto: string } };
    expect(r.bloqueada).toBe(true);
    expect(r.cobranca.texto).toContain("temporariamente suspensa.\n\nEncontrei");
    expect(r.cobranca.texto).not.toContain("15 dias");
  });
  it("vencida com a internet ativa: tranquiliza e só lembra do prazo", async () => {
    responder({ ...lido([vencidaComPix()]), contratos: contratos("ativa") }); responder({ forma: "pix", codigo: PIX });
    const r = await avisar() as { bloqueada: boolean; cobranca: { texto: string } };
    expect(r.bloqueada).toBe(false);
    expect(r.cobranca.texto.replace(/\u00a0/g, " ")).toBe(
      "Oi, Pedro! Localizei o seu cadastro por aqui. 😊\n\n" +
      "Aproveitando a consulta, vi que consta uma fatura em aberto com vencimento em 10/12/2026 no valor de *R$ 99,90*.\n\n" +
      "Sua internet continua funcionando normalmente, tá? Só deixo o lembrete amigo de que o nosso sistema faz o " +
      "bloqueio automático após 15 dias de atraso.\n\n" +
      "Caso você tenha entrado em contato justamente para pegar a 2ª via, já deixei o Pix aqui embaixo para facilitar. " +
      "Mas se precisar de ajuda com outro assunto, é só me dizer!",
    );
  });
  it("sem saber se a internet está ativa, não afirma que funciona; empresa não é chamada pelo nome", async () => {
    responder({ ...lido([vencidaComPix()]), contratos: null }); responder({ forma: "pix", codigo: PIX });
    const { cobranca } = await avisar(null) as { cobranca: { texto: string } };
    expect(cobranca.texto).toMatch(/^Oi! Localizei/);
    expect(cobranca.texto).not.toContain("funcionando");
  });
  it("várias vencidas: lista todas e só gera o Pix da mais antiga", async () => {
    responder(lido([vencidaComPix(), vencidaComPix({ id: "8", vencimento: "2026-11-10" }), vencidaComPix({ id: "10", vencimento: "2027-01-10" })]));
    responder({ forma: "pix", codigo: PIX });
    const r = await avisar() as { vencidas: number; fatura: string; cobranca: { texto: string } };
    expect(r).toMatchObject({ vencidas: 2, fatura: "8" });
    expect(r.cobranca.texto.replace(/\u00a0/g, " ")).toContain(
      "Encontrei estas faturas em aberto aqui:\n10/11/2026 | *R$ 99,90*\n10/12/2026 | *R$ 99,90*\n\n",
    );
    expect(r.cobranca.texto).toMatch(/código Pix da fatura de 10\/11\/2026, no valor de \*R\$\s99,90\*, logo abaixo\. Assim que os pagamentos/);
    expect(r.cobranca.texto).not.toContain("10/01/2027");
    expect(chamadas().filter((c) => c.url.endsWith("cobranca"))).toHaveLength(1);
  });
  it("bloqueio de um contrato não é atribuído ao atraso de outro", async () => {
    responder({ ...lido([vencidaComPix({ contrato: "2" })]), contratos: [...contratos("bloqueada"), { id: "2", plano: "Plano 100", status: "ativo", internet: "ativa" }] });
    responder({ forma: "pix", codigo: PIX });
    const r = await avisar();
    expect(r).toMatchObject({ resultado: "em_atraso", bloqueada: false });
    expect((r as { cobranca: { texto: string } }).cobranca.texto).not.toMatch(/suspensa|funcionando/);
  });
  it("sem Pix, manda a linha digitável e não baixa o PDF", async () => {
    responder(lido([fatura()]));
    const r = await avisar();
    expect(r).toMatchObject({ forma: "boleto", cobranca: { codigo: LINHA, cartao: null, pdf: null } });
    expect((r as { cobranca: { texto: string } }).cobranca.texto).toContain("já deixei o código de barras do boleto logo abaixo");
    expect(chamadas()).toHaveLength(1);
  });
  it("sem código nenhum, o aviso ainda sai", async () => {
    responder(lido([fatura({ linha_digitavel: null })]));
    const r = await avisar() as { cobranca: { texto: string } };
    expect(r).toMatchObject({ resultado: "em_atraso", forma: null, cobranca: { codigo: null, pergunta: null } });
    expect(r.cobranca.texto).not.toMatch(/Pix|código|abaixo/i);
  });
  it("fatura sem PDF não oferece o PDF", async () => {
    responder(lido([vencidaComPix({ boleto: false })])); responder({ forma: "pix", codigo: PIX });
    expect(await avisar()).toMatchObject({ cobranca: { codigo: PIX, pergunta: null } });
  });
  it("a vencer não é atraso, e bloqueio sem atraso é outro caso", async () => {
    const futura = fatura({ vencimento: "2026-12-30" });
    responder({ ...lido([futura]), contratos: contratos("ativa") });
    expect(await avisar()).toMatchObject({ resultado: "em_dia" });
    responder(lido([futura]));
    expect(await avisar()).toMatchObject({ resultado: "bloqueado_sem_atraso" });
  });
  it("financeiro sem resposta nunca vira em dia", async () => {
    responder(lido(null));
    expect(await avisar()).toMatchObject({ resultado: "sem_resposta" });
    responder({}, 503);
    expect(await avisar()).toEqual({ resultado: "sem_resposta", consulta: null });
  });
});
