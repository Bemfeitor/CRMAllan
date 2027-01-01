// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FichaAssinante } from "@/components/inbox/FichaAssinante";
import { apiClient } from "@/lib/api/client";
import { MODULOS_DA_LATERAL, modulosPadrao, type IdModuloDaLateral } from "@/lib/inbox/modulos-da-lateral";
import type { Ficha } from "@/lib/isp/ficha";
import { QuadroDeAtendimento } from "./QuadroDeAtendimento";
import { TrilhoDoContato } from "./TrilhoDoContato";

vi.mock("@/lib/api/client", () => ({ apiClient: { get: vi.fn() } }));
vi.mock("@/hooks/auth/AuthProvider", () => ({ useAuth: () => ({ activeOrg: { orgId: "org-a", timezone: "America/Sao_Paulo" } }) }));
vi.mock("@/hooks/ai/useAutomaticoAtivo", () => ({ useAutomaticoAtivo: () => ({ data: true }) }));
vi.mock("@/hooks/channels/useChannelSessions", () => ({ useChannelSessions: () => ({ data: [] }), channelLabel: () => "n" }));
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (texto: string) => texto }));

afterEach(cleanup);

describe("QuadroDeAtendimento", () => {
  const recente = new Date(Date.now() - 60_000).toISOString();
  const linha = (id: string, nome: string, extra = {}) => ({
    id, status: "open", created_at: recente, last_inbound_at: recente, last_outbound_at: null, last_message_at: recente,
    last_message_preview: "oi", unread_count_for_assignee: 0, contacts: { id: `c-${id}`, name: nome, phone_number: "+5500900001234" }, ...extra,
  });
  beforeEach(() => {
    vi.mocked(apiClient.get).mockImplementation(async (caminho: string) => {
      if (!caminho.includes("exclude_finished")) return { data: [] };
      return { data: [
        linha("1", "Cliente Um", { assigned_to_user_id: "u1", assigned_to_user_name: "Atendente A", sector_id: "s1" }),
        linha("2", "Cliente Dois"),
        linha("3", "Cliente Três", { comando_da_conversa: "automatico" }),
      ] };
    });
  });
  const abrir = (selecionada: string | null = null) => {
    const onAbrir = vi.fn();
    const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={cache}>
        <QuadroDeAtendimento selecionada={selecionada} onAbrir={onAbrir} filas={[{ id: "s1", name: "Financeiro" }]} />
      </QueryClientProvider>,
    );
    return onAbrir;
  };
  const coluna = (nome: string) => within(screen.getByRole("region", { name: nome }));

  it("põe cada conversa na sua coluna e abre pelo id", async () => {
    const onAbrir = abrir();
    await screen.findByText("Cliente Um");
    expect(coluna("Em andamento").getByText("Atendente A")).toBeTruthy();
    expect(coluna("Em andamento").getByText("Financeiro")).toBeTruthy();
    expect(coluna("Em espera").getByText("Cliente Dois")).toBeTruthy();
    fireEvent.click(coluna("Na automação").getByText("Cliente Três"));
    expect(onAbrir).toHaveBeenCalledWith("3");
  });

  it("a busca filtra por nome e a contagem acompanha", async () => {
    abrir();
    await screen.findByText("Cliente Um");
    fireEvent.change(screen.getByLabelText("Buscar por nome ou telefone"), { target: { value: "dois" } });
    await waitFor(() => expect(screen.queryByText("Cliente Um")).toBeNull());
    expect(screen.getByRole("button", { name: "Todos os atendimentos (1)" })).toBeTruthy();
  });

  it("com a janela aberta o quadro fica inerte", () => {
    abrir("1");
    expect(screen.getByTestId("quadro-de-atendimento").hasAttribute("inert")).toBe(true);
  });
});

describe("TrilhoDoContato", () => {
  const instante = new Date().toISOString();
  const ficha: Ficha = {
    contratos: [{ id: "10", local: "Local de teste", plano: "Plano de teste", status: "ativo", internet: "ativa" }],
    consulta: instante,
    leitura: { contrato: "10", sessao: "online", atualizacao: instante, rx: -20, sinal_em: instante, vinculo: "unico" },
    coletivo: null,
  };
  const conteudo = (instalacao: React.ReactNode) =>
    Object.fromEntries(MODULOS_DA_LATERAL.map((id) => [id, id === "instalacao" ? instalacao : <p key={id}>bloco {id}</p>])) as Record<IdModuloDaLateral, React.ReactNode>;
  const aba = (nome: string) => fireEvent.click(screen.getByRole("button", { name: nome }));
  const montar = (props: Partial<React.ComponentProps<typeof TrilhoDoContato>> = {}) =>
    render(<TrilhoDoContato identidade={<p>Cliente fictício</p>} modulos={modulosPadrao()} conteudo={conteudo(null)} provedor {...props} />);

  it("a consulta do assinante sobrevive à troca de aba, com o recorte de cada uma", async () => {
    const consultar = vi.fn(async (id: string | null) => (id ? ficha : { ...ficha, leitura: null }));
    montar({ conteudo: conteudo(<FichaAssinante consultar={consultar} />) });
    aba("Cliente");
    fireEvent.click(screen.getByRole("button", { name: "Consultar contratos" }));
    fireEvent.change(await screen.findByRole("combobox"), { target: { value: "10" } });
    expect(await screen.findByText("Plano cadastrado")).toBeTruthy();
    expect(screen.queryByText("Potência RX")).toBeNull();
    aba("Rede");
    expect(screen.getByText("Potência RX")).toBeTruthy();
    expect(screen.getByText("Porta óptica")).toBeTruthy();
    expect(screen.queryByText("Plano cadastrado")).toBeNull();
    aba("Incidentes");
    expect(screen.queryByText("Potência RX")).toBeNull();
    expect(consultar).toHaveBeenCalledTimes(2);
  });

  it("sem atendimento aberto, toda aba do provedor diz por que está vazia, e a identidade não sai da tela", () => {
    montar();
    for (const nome of ["Cliente", "Financeiro", "Suporte", "Incidentes", "Rede"]) {
      aba(nome);
      expect(screen.getByText(/só pode ser consultada com o atendimento aberto/), nome).toBeTruthy();
      expect(screen.getByText("Cliente fictício")).toBeTruthy();
    }
    aba("Agendar");
    expect(screen.queryByText(/só pode ser consultada com o atendimento aberto/)).toBeNull();
  });

  it("a coluna de ações só existe para provedor e fora do painel atual", () => {
    const { unmount } = montar({ modelo: "copiloto" });
    expect(screen.getByRole("region", { name: "Ações do atendimento" }).textContent).toContain("Identifique o cliente");
    // Na largura estreita as ações abrem primeiro, e tocar numa aba mostra os dados.
    const acoes = screen.getByRole("button", { name: "Ações" });
    expect(acoes.getAttribute("aria-current")).toBe("true");
    aba("Financeiro");
    expect(acoes.getAttribute("aria-current")).toBeNull();
    unmount();
    const atual = montar();
    expect(screen.queryByTestId("coluna-de-acoes")).toBeNull();
    atual.unmount();
    montar({ modelo: "atalhos", provedor: false });
    expect(screen.queryByTestId("coluna-de-acoes")).toBeNull();
  });

  it("fora de provedor não há Rede, Incidentes nem aviso da ficha", () => {
    montar({ provedor: false });
    expect(screen.queryByRole("button", { name: "Rede" })).toBeNull();
    aba("Financeiro");
    expect(screen.queryByText(/só pode ser consultada com o atendimento aberto/)).toBeNull();
  });

  it("a abertura fica no alto da aba Início, antes da ficha, e só nela", () => {
    montar({ abertura: <p>Dados do atendimento aqui</p>, conteudo: conteudo(<p>ficha do assinante</p>) });
    const abertura = screen.getByText("Dados do atendimento aqui");
    expect(abertura.compareDocumentPosition(screen.getByText("ficha do assinante")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(abertura.parentElement!.hidden).toBe(false);
    aba("Rede");
    expect(abertura.parentElement!.hidden).toBe(true);
  });

  it("recolhido, escolher uma aba reabre o painel", () => {
    const alternar = vi.fn();
    montar({ recolhido: true, onAlternarRecolhido: alternar });
    aba("Suporte");
    expect(alternar).toHaveBeenCalledOnce();
  });
});
