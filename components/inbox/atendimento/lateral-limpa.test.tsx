// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AssinanteDoProvedor } from "./AssinanteDoProvedor";
import { TrilhoLimpo } from "./TrilhoLimpo";
import { apiClient } from "@/lib/api/client";
import { MODULOS_DA_LATERAL, modulosPadrao, type IdModuloDaLateral } from "@/lib/inbox/modulos-da-lateral";
import type { LateralLimpa } from "@/lib/inbox/modelo-do-painel";
import { interpretar } from "@/lib/isp/incidentes";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { orgId: "org-a", timezone: "America/Sao_Paulo" } }) }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

const MODELOS: LateralLimpa[] = ["cartoes", "lista", "resposta"];
const agora = () => new Date().toISOString();
const contrato = (id: string) => ({ id, local: "", plano: `Plano ${id}`, status: "ativo", internet: "bloqueada", bloqueio: "atraso" });
const assinante = (contratos = [contrato("10")]) => ({
  cliente: { nome: "Cliente Fictício", documento: "***.000.000-**" }, contratos,
  faturas: { total: 1, itens: [{ id: "7", contrato: "10", vencimento: "2020-01-05", valor_cents: 9900, linha_digitavel: null, boleto: false, pix: true }] },
  chamados: [], ordens: [], consulta: agora(),
});
const painel = (extra = {}) => ({
  contrato: "10", consulta: agora(), internet: "bloqueio_atraso", confianca: { situacao: "tem_direito", ultima: "2026-11-03" }, pagas: [],
  rede: { sessao: "offline", atualizacao: agora(), rx: -20, sinal_em: agora() }, quedas: null, wifi: null, regiao: null, ...extra,
});
const servicos = interpretar({ prata: null, vps: null }).map((s, i) => (i === 0 ? { ...s, estado: "Incidente oficial", alerta: true } : s));

let estado: object;
let lido: object;
let manutencao: object;
const contar = (fim: string) => vi.mocked(apiClient.get).mock.calls.filter(([c]) => String(c).endsWith(fim)).length;

beforeEach(() => {
  estado = { estado: "identificado", origem: "provedor", assinante: assinante() };
  lido = painel();
  manutencao = { ligadas: ["reiniciar"], senha_definida: true, feitas: [] };
  vi.mocked(apiClient.get).mockImplementation(async (caminho: string) => {
    if (caminho.endsWith("/incidentes")) return { data: { itens: servicos, sugestao: null } };
    if (caminho.endsWith("/painel")) return { data: lido };
    if (caminho.endsWith("/manutencao")) return { data: manutencao };
    if (caminho.endsWith("/documento")) return { data: { em: null, pendente: false, aguardar_agente: false, vinculado_em: null } };
    if (caminho.endsWith("/copiloto")) return { data: { tema: "financeiro", fonte: "teste" } };
    if (caminho.endsWith("/instalacao")) return new Promise(() => {});
    return { data: estado };
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function montar(modelo: LateralLimpa) {
  const onTexto = vi.fn(() => true);
  const ficha = (
    <AssinanteDoProvedor conversationId="c1" contactId="p1" revisao={1} recebidaEm="2027-01-01T10:00:00Z" envios={{ onCodigo: () => true, onFatura: () => true, onTexto }} />
  );
  const conteudo = Object.fromEntries(MODULOS_DA_LATERAL.map((id) => [id, id === "instalacao" ? ficha : <p key={id}>bloco {id}</p>])) as Record<IdModuloDaLateral, React.ReactNode>;
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TrilhoLimpo modelo={modelo} identidade={<p>Contato fictício</p>} abertura={<p>dados do atendimento</p>} modulos={modulosPadrao()} conteudo={conteudo} />
    </QueryClientProvider>,
  );
  return { onTexto };
}
/** Abre a seção, seja aba ou linha da lista. A lista já nasce com o Financeiro aberto. */
function abrir(id: string) {
  const porta = document.querySelector<HTMLElement>(`[data-aba-do-trilho="${id}"]`)!;
  if (porta.getAttribute("aria-expanded") !== "true") fireEvent.click(porta);
}
const acao = (id: string) => document.querySelector<HTMLButtonElement>(`[data-acao="${id}"]`);

describe.each(MODELOS)("lateral %s", (modelo) => {
  it("libera em dois toques, e só o segundo executa", async () => {
    vi.mocked(apiClient.post).mockResolvedValueOnce({ data: { recibo: "r1" } }).mockResolvedValueOnce({ data: { resultado: "liberada" } });
    montar(modelo);
    abrir("financeiro");
    fireEvent.click(await screen.findByRole("button", { name: "Liberar por 2 dias" }));
    const confirmar = await screen.findByRole("button", { name: "Confirmar liberação" });
    expect(vi.mocked(apiClient.post).mock.calls.map((c) => c[1])).toEqual([{ contrato: "10" }]);
    fireEvent.click(confirmar);
    expect(await screen.findByText(/Liberação confirmada/)).toBeTruthy();
    expect(vi.mocked(apiClient.post).mock.calls[1]![1]).toEqual({ contrato: "10", confirmar: "r1" });
    expect(acao("desbloqueio")!.disabled).toBe(true);
  });

  it.each([
    ["usada_no_mes", "A liberação deste mês já foi usada."],
    ["nao_permitido", "O contrato não permite o desbloqueio de confiança."],
  ])("sem direito (%s) o botão trava, diz por quê e mostra o último uso", async (situacao, frase) => {
    lido = painel({ confianca: { situacao, ultima: "2026-12-03" } });
    montar(modelo);
    abrir("financeiro");
    expect((await screen.findAllByText(frase)).length).toBeGreaterThan(0);
    const botao = acao("desbloqueio")!;
    expect(botao.disabled).toBe(true);
    expect(botao.textContent).toBe("Não pode liberar agora");
    expect(screen.getByText("Último uso").nextElementSibling!.textContent).toMatch(/12/);
    fireEvent.click(botao);
    expect(apiClient.post).not.toHaveBeenCalled();
  });

  it("direito lido há mais de dois minutos não libera: pede nova leitura", async () => {
    lido = painel({ consulta: new Date(Date.now() - 3 * 60_000).toISOString() });
    montar(modelo);
    abrir("financeiro");
    expect(await screen.findByRole("button", { name: "Conferir o direito de novo" })).toBeTruthy();
    expect(acao("desbloqueio")).toBeNull();
  });

  it("com dois contratos nada executa antes da escolha", async () => {
    estado = { estado: "identificado", origem: "provedor", assinante: assinante([contrato("10"), contrato("11")]) };
    montar(modelo);
    abrir("financeiro");
    await waitFor(() => expect(acao("desbloqueio")?.textContent).toBe("Não pode liberar agora"));
    expect(acao("desbloqueio")!.disabled).toBe(true);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "10" } });
    expect(await screen.findByRole("button", { name: "Liberar por 2 dias" })).toBeTruthy();
  });

  it("a manutenção pede a senha, e o que o servidor não ligou fica travado com o motivo", async () => {
    vi.mocked(apiClient.post).mockResolvedValue({ data: { resultado: "feita", link: null } });
    montar(modelo);
    abrir("suporte");
    await waitFor(() => expect(acao("reiniciar")!.disabled).toBe(false));
    expect(acao("reconectar")!.disabled).toBe(true);
    expect(screen.getAllByText("Falta ligar no servidor").length).toBeGreaterThan(0);
    fireEvent.click(acao("reiniciar")!);
    const quadro = within(screen.getByRole("group", { name: "Confirmar ação" }));
    expect((quadro.getByRole("button", { name: "Confirmar" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(quadro.getByLabelText("Senha de manutenção"), { target: { value: "senha-de-teste" } });
    fireEvent.click(quadro.getByRole("button", { name: "Confirmar" }));
    await waitFor(() => expect(apiClient.post).toHaveBeenCalledWith(expect.stringMatching(/manutencao$/), { contrato: "10", acao: "reiniciar", senha: "senha-de-teste" }, expect.anything()));
  });

  it("tocar num incidente abre as informações dele; voltar devolve a lista", async () => {
    const { onTexto } = montar(modelo);
    abrir("incidentes");
    const nome = servicos[0]!.nome;
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(nome) }));
    expect(screen.getByText("Pela rede da Prata")).toBeTruthy();
    expect(screen.queryByRole("searchbox")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Explicar ao cliente" }));
    expect(onTexto).toHaveBeenCalledWith(expect.stringContaining(nome));
    fireEvent.click(screen.getByRole("button", { name: "Voltar aos serviços" }));
    expect(screen.getByRole("searchbox")).toBeTruthy();
  });

  it("trocar de seção não refaz as consultas", async () => {
    montar(modelo);
    abrir("financeiro");
    await screen.findByRole("button", { name: "Liberar por 2 dias" });
    // A abertura lê a cópia e depois o provedor: o que não pode crescer é a conta depois dela.
    await waitFor(() => expect(contar("/assinante")).toBe(2));
    const antes = ["/assinante", "/painel", "/incidentes"].map(contar);
    for (const id of ["suporte", "rede", "incidentes", "agendar", "cliente", "inicio", "financeiro"]) abrir(id);
    expect(await screen.findByRole("button", { name: "Liberar por 2 dias" })).toBeTruthy();
    expect(["/assinante", "/painel", "/incidentes"].map(contar)).toEqual(antes);
  });

  it("sem cliente identificado, o campo do CPF aparece logo na abertura", async () => {
    estado = { estado: "nao_identificado", sugestoes: [], respondeu: true };
    montar(modelo);
    expect(await screen.findByLabelText("Informe o CPF ou CNPJ")).toBeTruthy();
    expect(contar("/assinante")).toBe(1);
  });

  it("os blocos do CRM continuam na seção deles", async () => {
    montar(modelo);
    abrir("agendar");
    expect(screen.getByText("bloco tarefas").closest("[hidden]")).toBeNull();
    abrir("inicio");
    expect(screen.getByText("dados do atendimento").closest("[hidden]")).toBeNull();
    expect(screen.getByText("bloco tarefas").closest("[hidden]")).not.toBeNull();
  });
});
