// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { AssinanteDoProvedor, type EnviosDeCobranca } from "./AssinanteDoProvedor";
import { SecaoDaFichaContext } from "./TrilhoDoContato";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { timezone: "America/Sao_Paulo" } }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));
vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));

const instante = new Date().toISOString();
const contrato = { id: "70", local: "Centro", plano: "Fibra 500", status: "ativo", internet: "ativa" };
const candidato = { recibo: "r1", nome: "Maria Exemplo", documento: "***.982.247-**", contratos: [contrato] };
const identificado = {
  estado: "identificado", origem: "provedor",
  assinante: {
    cliente: { nome: "Maria Exemplo", documento: "***.982.247-**" }, contratos: [contrato],
    faturas: { total: 2, itens: [
      { id: "1", contrato: "70", vencimento: "2020-01-10", valor_cents: 9990, linha_digitavel: "1".repeat(47), boleto: true, pix: true },
      { id: "2", contrato: null, vencimento: "2999-01-10", valor_cents: 9990, linha_digitavel: null, boleto: false, pix: false },
    ] },
    chamados: [{ id: "5", protocolo: "P1", titulo: "Sem sinal", status: "em_andamento", aberto_em: instante }],
    ordens: null, consulta: instante,
  },
};
const semVinculo = (extra = {}) => ({ estado: "nao_identificado", sugestoes: [], respondeu: true, ...extra });
let estado: unknown;

beforeEach(() => {
  estado = semVinculo();
  vi.mocked(apiClient.get).mockImplementation(async (url: string) =>
    ({ data: url.endsWith("/instalacao") ? { contratos: [contrato], leitura: null, consulta: instante } : estado }) as never);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const montar = (secao: React.ContextType<typeof SecaoDaFichaContext>, envios?: EnviosDeCobranca) => {
  const cache = new QueryClient();
  const tela = (s: typeof secao) => (
    <QueryClientProvider client={cache}>
      <SecaoDaFichaContext.Provider value={s}>
        <AssinanteDoProvedor conversationId="c" contactId="k" revisao={1} envios={envios} />
      </SecaoDaFichaContext.Provider>
    </QueryClientProvider>
  );
  const { rerender } = render(tela(secao));
  return (s: typeof secao) => rerender(tela(s));
};

it("sem achar pelo número pede o CPF, confere quem é e salva", async () => {
  vi.mocked(apiClient.post).mockResolvedValue({ data: { candidatos: [candidato] } });
  vi.mocked(apiClient.put).mockImplementation(async () => { estado = identificado; return {} as never; });
  montar("financeiro");
  expect(await screen.findByText("Cliente não identificado")).toBeTruthy();
  const campo = screen.getByLabelText("Informe o CPF ou CNPJ") as HTMLInputElement;
  fireEvent.change(campo, { target: { value: "11111111111" } });
  fireEvent.click(screen.getByRole("button", { name: "Identificar cliente" }));
  expect(screen.getByText("CPF ou CNPJ inválido. Confira os números.")).toBeTruthy();
  expect(apiClient.post).not.toHaveBeenCalled();
  fireEvent.change(campo, { target: { value: "52998224725" } });
  expect(campo.value).toBe("529.982.247-25");
  fireEvent.click(screen.getByRole("button", { name: "Identificar cliente" }));
  expect(await screen.findByRole("heading", { name: "Confirme o cliente" })).toBeTruthy();
  expect(screen.queryByLabelText("Informe o CPF ou CNPJ")).toBeNull();
  expect(screen.getByRole("button", { name: "Buscar outro documento" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Confirmar cliente e abrir ficha" }));
  expect(await screen.findByText("Faturas em aberto")).toBeTruthy();
  expect(vi.mocked(apiClient.put).mock.calls[0]![1]).toEqual({ recibo: "r1" });
});

it("mostra contratos distintos, prioriza os ativos e recolhe o histórico", async () => {
  const contratos = [
    contrato, { ...contrato, id: "71" },
    ...Array.from({ length: 6 }, (_, i) => ({ ...contrato, id: String(72 + i), status: "inativo" })),
  ];
  estado = semVinculo({ sugestoes: [{ ...candidato, contratos }] });
  montar("financeiro");
  expect(await screen.findByText("Contratos ativos (2)")).toBeTruthy();
  expect(screen.getByText("Outros contratos (6)")).toBeTruthy();
  expect(screen.getByText("#70 · Fibra 500")).toBeTruthy();
  expect(screen.getByText("#71 · Fibra 500")).toBeTruthy();
  expect(screen.getByRole("button", { name: "Confirmar cliente e abrir ficha" })).toBeTruthy();
});

it("o número achado é sugestão: não abre fatura sem confirmação", async () => {
  estado = semVinculo({ sugestoes: [candidato] });
  montar("financeiro");
  expect(await screen.findByText("Confirme o cliente")).toBeTruthy();
  expect(screen.queryByText("Faturas em aberto")).toBeNull();
  expect(screen.getByLabelText("Informe o CPF ou CNPJ")).toBeTruthy();
});

it("documento sem cadastro e provedor mudo são avisos diferentes", async () => {
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { candidatos: [] } });
  estado = semVinculo({ respondeu: false });
  montar("cliente");
  expect(await screen.findByText(/O sistema do provedor \(IXC\) não respondeu/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Informe o CPF ou CNPJ"), { target: { value: "52998224725" } });
  fireEvent.click(screen.getByRole("button", { name: "Identificar cliente" }));
  expect(await screen.findByText(/Nenhum assinante com este documento/)).toBeTruthy();
});

it("com o cliente salvo, falha do ERP oferece tentar de novo e não pede o CPF outra vez", async () => {
  vi.mocked(apiClient.get).mockRejectedValue(new ApiError(503, "isp_unavailable", undefined, "r", "Provedor mudo."));
  montar("financeiro");
  expect(await screen.findByText("Provedor mudo.")).toBeTruthy();
  expect(screen.queryByLabelText("Informe o CPF ou CNPJ")).toBeNull();
  expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeTruthy();
});

it("cada aba mostra o seu recorte da mesma consulta", async () => {
  estado = identificado;
  const trocar = montar("nenhuma");
  expect(apiClient.get).toHaveBeenCalledTimes(1);
  trocar("financeiro");
  expect(await screen.findByText("1 fatura vencida")).toBeTruthy();
  expect(screen.getByText("Vencida")).toBeTruthy();
  expect(screen.getByText("Sem boleto nem Pix registrado no ERP.")).toBeTruthy();
  trocar("suporte");
  expect(screen.getByText("Sem sinal")).toBeTruthy();
  expect(screen.getByText(/O provedor não devolveu esta parte/)).toBeTruthy();
  expect(screen.queryByText("Faturas em aberto")).toBeNull();
  trocar("rede");
  await waitFor(() => expect(vi.mocked(apiClient.get).mock.calls.filter(([u]) => u.endsWith("/assinante"))).toHaveLength(1));
});

const daCopia = (vencimento = "2999-01-10", total = 1) => ({
  estado: "identificado", origem: "espelho",
  assinante: { ...identificado.assinante, chamados: null, ordens: null, faturas: { total, itens: [
    { id: "1", contrato: "70", vencimento, valor_cents: 9990, linha_digitavel: null, boleto: false, pix: false },
  ] } },
});
const responder = (copia: unknown, aoVivo: () => Promise<unknown>) =>
  vi.mocked(apiClient.get).mockImplementation(async (url: string) =>
    ({ data: url.endsWith("/instalacao") ? { contratos: [contrato], leitura: null, consulta: instante }
      : url.endsWith("?ao_vivo=1") ? await aoVivo() : copia }) as never);
const aoVivo = () => vi.mocked(apiClient.get).mock.calls.filter(([u]) => u.endsWith("?ao_vivo=1")).length;

it("em dia, a cópia basta; abrir o Financeiro busca Pix e boleto no provedor", async () => {
  let entregar!: (v: unknown) => void;
  responder(daCopia(), () => new Promise((ok) => { entregar = ok; }));
  const trocar = montar("cliente", { onCodigo: vi.fn(), onFatura: vi.fn() });
  expect(await screen.findByText("Identificado")).toBeTruthy();
  expect(aoVivo()).toBe(0);
  trocar("financeiro");
  expect(await screen.findByText("Buscando Pix e boleto…")).toBeTruthy();
  expect(screen.queryByText("Sem boleto nem Pix registrado no ERP.")).toBeNull();
  entregar(identificado);
  expect(await screen.findByRole("button", { name: "Enviar Pix" })).toBeTruthy();
  trocar("suporte");
  expect(screen.getByText("Sem sinal")).toBeTruthy();
  expect(aoVivo()).toBe(1);
});

it("com fatura vencida, ou sem saber se há, consulta o provedor ao abrir a conversa", async () => {
  for (const copia of [daCopia("2020-01-10"), daCopia("2999-01-10", 30)]) {
    responder(copia, async () => identificado);
    montar("cliente");
    await waitFor(() => expect(aoVivo()).toBe(1));
    cleanup();
    vi.mocked(apiClient.get).mockClear();
  }
});

it("provedor mudo: mantém a cópia, diz de quando é e não afirma que falta Pix", async () => {
  responder(daCopia("2020-01-10"), async () => { throw new ApiError(503, "isp_unavailable", undefined, "r", "mudo"); });
  montar("financeiro");
  expect(await screen.findByText(/O sistema do provedor não respondeu agora/)).toBeTruthy();
  expect(screen.getByText("1 fatura vencida")).toBeTruthy();
  expect(screen.getByText("Atualize para buscar o Pix e o boleto.")).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Atualizar" }));
  await waitFor(() => expect(aoVivo()).toBe(2));
});

it("trocado o cliente, a consulta do anterior não reaparece", async () => {
  const outro = daCopia();
  outro.assinante = { ...outro.assinante, cliente: { nome: "João Outro", documento: "***.111.222-**" } };
  let copia: unknown = daCopia("2020-01-10");
  vi.mocked(apiClient.get).mockImplementation(async (url: string) =>
    ({ data: url.endsWith("/instalacao") ? { contratos: [contrato], leitura: null, consulta: instante }
      : url.endsWith("?ao_vivo=1") ? identificado : copia }) as never);
  vi.mocked(apiClient.delete).mockImplementation(async () => { copia = semVinculo({ sugestoes: [candidato] }); return {} as never; });
  vi.mocked(apiClient.put).mockImplementation(async () => { copia = outro; return {} as never; });
  montar("cliente");
  await waitFor(() => expect(aoVivo()).toBe(1));
  fireEvent.click(screen.getByRole("button", { name: "Alterar cliente" }));
  fireEvent.click(await screen.findByRole("button", { name: "Confirmar cliente e abrir ficha" }));
  expect(await screen.findByText("João Outro")).toBeTruthy();
  expect(screen.queryByText("Maria Exemplo")).toBeNull();
  expect(aoVivo()).toBe(1);
});

it("a segunda via vai para a mensagem; nada sai sozinho", async () => {
  estado = identificado;
  const envios = { onCodigo: vi.fn(() => true), onFatura: vi.fn(() => true) };
  montar("financeiro", envios);
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { forma: "pix", codigo: "PIX-FICTICIO" } });
  fireEvent.click(await screen.findByRole("button", { name: "Enviar Pix" }));
  await waitFor(() => expect(envios.onCodigo).toHaveBeenCalledWith(expect.objectContaining({ tipo: "pix", codigo: "PIX-FICTICIO" })));
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { forma: "boleto", nome: "fatura-1.pdf", pdf: btoa("%PDF") } });
  await waitFor(() => expect((screen.getByRole("button", { name: "Enviar boleto" }) as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(screen.getByRole("button", { name: "Enviar boleto" }));
  await waitFor(() => expect(envios.onFatura).toHaveBeenCalled());
  const [arquivo] = (envios.onFatura.mock.calls as unknown as [File[]][])[0]![0];
  expect([arquivo!.name, arquivo!.type, arquivo!.size]).toEqual(["fatura-1.pdf", "application/pdf", 4]);
  fireEvent.click(screen.getByRole("button", { name: "Enviar linha digitável" }));
  expect(envios.onCodigo).toHaveBeenLastCalledWith(expect.objectContaining({ tipo: "boleto", codigo: "1".repeat(47) }));
});

it("fatura que chega depois de trocar de conversa não cai na mensagem do outro cliente", async () => {
  estado = identificado;
  const envios = { onCodigo: vi.fn(() => true), onFatura: vi.fn(() => true) };
  let responder!: (v: unknown) => void;
  vi.mocked(apiClient.post).mockReturnValueOnce(new Promise((ok) => { responder = ok; }) as never);
  montar("financeiro", envios);
  fireEvent.click(await screen.findByRole("button", { name: "Enviar Pix" }));
  await waitFor(() => expect(apiClient.post).toHaveBeenCalled());
  cleanup();
  responder({ data: { forma: "pix", codigo: "PIX-FICTICIO" } });
  await new Promise((r) => setTimeout(r, 20));
  expect(envios.onCodigo).not.toHaveBeenCalled();
});

it("quem só lê vê a ficha carregada ao abrir a conversa, sem botão de envio", async () => {
  estado = identificado;
  montar("tudo");
  expect(apiClient.get).toHaveBeenCalledTimes(1);
  expect(await screen.findByText("Faturas em aberto")).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Enviar boleto" })).toBeNull();
  expect(screen.getByRole("button", { name: "Copiar linha digitável" })).toBeTruthy();
});
