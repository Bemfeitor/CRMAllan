// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import type { DocumentoNaConversa } from "@/lib/isp/assinante";
import type { Painel } from "@/lib/isp/painel";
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
let naConversa: DocumentoNaConversa;
let painel: Painel;
const semDocumento: DocumentoNaConversa = { em: null, pendente: false, aguardar_agente: false, vinculado_em: null };

// Ficha identificada sempre tem a data da identificação.
const documentoCoerente = () => (naConversa !== semDocumento || (estado as { estado?: string }).estado !== "identificado"
  ? naConversa : { ...semDocumento, vinculado_em: instante });

beforeEach(() => {
  estado = semVinculo();
  naConversa = semDocumento;
  painel = {
    contrato: "70", internet: "bloqueada", confianca: null, pagas: null, quedas: null, wifi: null, regiao: null, consulta: instante,
    rede: { sessao: "online", atualizacao: instante, rx: -19.8, sinal_em: instante },
  };
  vi.mocked(apiClient.get).mockImplementation(async (url: string) =>
    ({ data: url.endsWith("/instalacao") ? { contratos: [contrato], leitura: null, consulta: instante }
      : url.endsWith("/documento") ? documentoCoerente() : url.endsWith("/painel") ? painel : estado }) as never);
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

it("o copiloto exibe o boleto do contrato e aguarda o clique do humano", async () => {
  estado = identificado;
  painel.consulta = new Date().toISOString();
  painel.internet = "ativa";
  const onCodigo = vi.fn(() => true);
  vi.mocked(apiClient.get).mockImplementation(async (url: string) =>
    ({data: url.endsWith("/documento") ? documentoCoerente() : url.endsWith("/painel") ? painel :
      url.endsWith("/incidentes") ? {itens:[]} : url.endsWith("/copiloto") ? {tema:"financeiro",fonte:"Jev"} : identificado}) as never);
  render(<QueryClientProvider client={new QueryClient()}>
    <SecaoDaFichaContext.Provider value="inicio">
      <AssinanteDoProvedor conversationId="c" contactId="k" revisao={1} recebidaEm={painel.consulta} envios={{onCodigo,onFatura:vi.fn()}} />
    </SecaoDaFichaContext.Provider>
  </QueryClientProvider>);
  expect(await screen.findByText("Faturas e pagamentos")).toBeTruthy();
  expect(await screen.findByRole("button",{name:"Enviar boleto"})).toBeTruthy();
  expect(apiClient.post).not.toHaveBeenCalled();
  expect(onCodigo).not.toHaveBeenCalled();
  vi.mocked(apiClient.post).mockResolvedValueOnce({data:{forma:"pix",codigo:"teste"}});
  fireEvent.click(screen.getByRole("button",{name:"Enviar Pix"}));
  await waitFor(()=>expect(onCodigo).toHaveBeenCalledTimes(1));
  expect(vi.mocked(apiClient.post).mock.calls[0]?.[1]).toEqual({fatura:"1",forma:"pix"});
});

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

it("mostra a porta e a medição histórica no suporte e mantém a instalação ao abrir Rede", async () => {
  estado = identificado;
  vi.mocked(apiClient.get).mockImplementation(async (url: string) =>
    ({ data: url.endsWith("/instalacao") ? { contratos: [contrato], consulta: instante,
      leitura: { contrato: contrato.id, sessao: "online", atualizacao: instante, rx: -16.54,
        sinal_em: "2020-01-01T00:00:00Z", vinculo: "unico" },
      porta: { olt: 1, slot: 0, pon: 12, onu: 26, total: 74, fora: 0 } }
      : url.endsWith("/documento") ? documentoCoerente() : estado }) as never);
  const trocar = montar("suporte");
  await screen.findByText("OLT 1 · PON 12");
  expect(screen.getByText("OLT 1 · PON 12").closest("[hidden]")).toBeNull();
  expect(screen.getByText("Slot 0 · ONU 26").closest("[hidden]")).toBeNull();
  expect(screen.getByText("Último registro").closest("[hidden]")).toBeNull();
  expect(screen.getByText("Sem sinal").closest("[hidden]")).toBeNull();
  trocar("rede");
  expect(screen.getByText("OLT 1 · PON 12").closest("[hidden]")).toBeNull();
  expect(vi.mocked(apiClient.get).mock.calls.filter(([u]) => u.endsWith("/instalacao"))).toHaveLength(2);
});

it("cada aba mostra o seu recorte da mesma consulta", async () => {
  estado = identificado;
  const trocar = montar("nenhuma");
  expect(vi.mocked(apiClient.get).mock.calls.map(([u]) => u)).toEqual([expect.stringMatching(/assinante$/)]);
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
const responder = (copia: unknown, aoVivo: () => Promise<unknown>) => {
  estado = copia;
  vi.mocked(apiClient.get).mockImplementation(async (url: string) =>
    ({ data: url.endsWith("/instalacao") ? { contratos: [contrato], leitura: null, consulta: instante }
      : url.endsWith("?ao_vivo=1") ? await aoVivo() : url.endsWith("/documento") ? documentoCoerente() : url.endsWith("/painel") ? painel : copia }) as never);
};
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

it("o CPF escrito na conversa abre a ficha sem o atendente digitar", async () => {
  naConversa = { ...semDocumento, em: instante, pendente: true };
  vi.mocked(apiClient.post).mockImplementation(async () => {
    estado = identificado;
    naConversa = { ...semDocumento, em: instante, vinculado_em: instante };
    return { data: { resultado: "identificado" } } as never;
  });
  montar("inicio");
  expect(await screen.findByRole("region", { name: "Resumo do assinante" })).toBeTruthy();
  expect(vi.mocked(apiClient.post).mock.calls).toEqual([["/api/v1/conversations/c/assinante/documento", {}, expect.anything()]]);
});

it("com o agente atendendo, a tela espera e acompanha quem ele identificou", async () => {
  naConversa = { ...semDocumento, em: instante, pendente: true, aguardar_agente: true };
  const cache = new QueryClient();
  const tela = (recebidaEm: string) => (
    <QueryClientProvider client={cache}><AssinanteDoProvedor conversationId="c" contactId="k" revisao={1} recebidaEm={recebidaEm} /></QueryClientProvider>
  );
  const { rerender } = render(tela("1"));
  expect(await screen.findByText(/O agente está identificando/)).toBeTruthy();
  estado = identificado;
  naConversa = { ...semDocumento, em: instante, vinculado_em: instante };
  rerender(tela("2"));
  expect(await screen.findByText("Identificado")).toBeTruthy();
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("documento com dois cadastros mostra os dois; fora do cadastro, avisa", async () => {
  naConversa = { ...semDocumento, em: instante, pendente: true };
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { resultado: "escolher", candidatos: [candidato, { ...candidato, recibo: "r2" }] } });
  montar("inicio");
  expect(await screen.findAllByRole("button", { name: "Confirmar cliente e abrir ficha" })).toHaveLength(2);
  cleanup();
  vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { resultado: "nao_encontrado" } });
  montar("inicio");
  expect(await screen.findByText(/não está no cadastro do provedor/)).toBeTruthy();
  expect(screen.getByLabelText("Informe o CPF ou CNPJ")).toBeTruthy();
});

it("Alterar cliente não religa o documento que já estava na conversa", async () => {
  estado = identificado;
  naConversa = { ...semDocumento, em: instante, vinculado_em: instante };
  vi.mocked(apiClient.delete).mockImplementation(async () => {
    estado = semVinculo();
    naConversa = { ...semDocumento, em: instante, pendente: true };
    return {} as never;
  });
  montar("cliente");
  fireEvent.click(await screen.findByRole("button", { name: "Alterar cliente" }));
  expect(await screen.findByText("Cliente não identificado")).toBeTruthy();
  await new Promise((ok) => setTimeout(ok, 50));
  expect(apiClient.post).not.toHaveBeenCalled();
});

it("resumo: motivo do bloqueio pela cópia, e o que falta sai como sem leitura", async () => {
  const comMotivo = { ...contrato, internet: "bloqueada", bloqueio: "atraso" };
  estado = { ...identificado, assinante: { ...identificado.assinante, contratos: [comMotivo] } };
  montar("inicio");
  expect(await screen.findByText("Bloqueada por atraso")).toBeTruthy();
  const celula = (nome: string) => screen.getByRole("rowheader", { name: nome }).parentElement!.textContent;
  expect(celula("Internet")).toContain("Online");
  expect(celula("Potência óptica")).toContain("-19,8 dBm");
  expect(celula("Faturas em atraso")).toContain("1");
  expect(celula("Próximo vencimento")).toContain("10/01/2999");
  for (const nome of ["Qualidade do Wi-Fi", "Dispositivos conectados", "Quedas nas últimas 24 horas", "Incidente na região"]) {
    expect(celula(nome)).toContain("Sem leitura");
  }
  expect(screen.queryByText("Ficha do assinante")).toBeNull();
});

it("sem a lista de contratos, o resumo avisa em vez de quebrar", async () => {
  estado = { ...identificado, assinante: { ...identificado.assinante, contratos: null } };
  montar("inicio");
  const resumo = await screen.findByRole("region", { name: "Resumo do assinante" });
  expect(resumo.textContent).toContain("O provedor não devolveu esta parte");
});

it("quem caiu há horas aparece Offline, sem afirmar a hora da queda", async () => {
  estado = identificado;
  const queda = new Date(Date.now() - 4 * 3_600_000).toISOString();
  painel = { ...painel, internet: "ativa", consulta: new Date().toISOString(), rede: { sessao: "offline", atualizacao: queda, rx: null, sinal_em: null } };
  montar("inicio");
  expect(await screen.findByText("Offline")).toBeTruthy();
  expect(screen.getByRole("rowheader", { name: "Internet" }).parentElement!.textContent).toContain("Último registro no IXC em");
  // No diagnóstico e no copiloto.
  expect(screen.getAllByText(/A conexão está offline/).length).toBeGreaterThan(0);
});
