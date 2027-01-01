import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * A INBOX NO FORMATO `trilho` (template da Aparência): as três colunas de sempre,
 * na própria página, com a ficha em menu vertical. Nunca uma janela por cima. O
 * quadro é a pedido (`?ver=quadro`). Sem o formato, a ficha é a de sempre: é o
 * caso de toda organização que não escolheu esse template.
 */

const get = vi.hoisted(() => vi.fn());
const url = vi.hoisted(() => ({ busca: "" }));

const ORG = "00000000-0000-4000-8000-0000000005aa";
const CONTATO = "c0000000-0000-4000-8000-000000000001";
const CONVERSA = "cv-1";

const conversa = {
  id: CONVERSA,
  organization_id: ORG,
  contact_id: CONTATO,
  channel_session_id: "cs-1",
  status: "open",
  tags: [],
  assigned_to_user_id: null,
  bot_silenced_until: null,
  service_revision: 1,
  current_demanda_id: null,
  last_inbound_at: "2026-09-15T12:00:00Z",
  unread_count_for_assignee: 0,
  channel_sessions: { provider: "waha" },
  contacts: {
    id: CONTATO,
    display_name: "Fulana",
    name: null,
    phone_number: "5511999",
    tags: [],
    is_anonymized: false,
  },
};

const resumo = {
  data: {
    leads: [],
    orders: [],
    activities: [],
    demandas: [],
    fatos: [],
    historico: [],
  },
};

get.mockImplementation(async (url?: string) => {
  const bruto = url ?? "";
  if (bruto === "/api/v1/ai/automatico-ativo") return { data: { ativo: false } };
  if (bruto.includes("crm-summary")) return resumo;
  return { data: [] };
});

vi.mock("@/lib/api/client", () => ({
  apiClient: {
    get: (...args: unknown[]) => get(...args),
    post: vi.fn(),
    patch: vi.fn(),
  },
}));
vi.mock("@/hooks/inbox/useConversationsRealtime", () => ({
  useConversationsRealtime: () => ({
    data: { pages: [{ data: [conversa] }] },
    realtimeStatus: "ok",
    seguranca: { divergencias: 0 },
  }),
  // O bloco CONTATOS da busca (#6569): sem busca na tela, não há bloco.
  useContatosDaBusca: () => ({ data: undefined, isPending: false, hasNextPage: false }),
}));
vi.mock("@/components/feedback/ApiErrorToast", () => ({ showApiError: vi.fn() }));
vi.mock("@/lib/supabase/browser", () => ({
  prepareRealtimeAuthentication: vi.fn().mockResolvedValue(undefined),
  createClient: () => ({
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: () => {},
  }),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/app/inbox",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(url.busca),
}));
vi.mock("@/components/inbox/TarefasDaDemanda", () => ({ TarefasDaDemanda: () => null }));
vi.mock("@/hooks/auth/AuthProvider", () => ({
  useAuth: () => ({
    user: { id: "u-1", role: "admin", support: null, is_platform_admin: false },
    activeOrg: { orgId: ORG, name: "Org", role: "admin" },
  }),
  usePermission: () => true,
}));
vi.mock("@/hooks/inbox/useMarkAsRead", () => ({ useMarkAsRead: () => undefined }));
vi.mock("@/hooks/inbox/useClaimConversation", () => ({
  useClaimConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/hooks/inbox/useCloseConversation", () => ({
  useCloseConversation: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/components/inbox/ConversationList", () => ({ ConversationList: () => <p>lista de sempre</p> }));
vi.mock("@/components/inbox/InboxFilters", () => ({ InboxFilters: () => null }));
vi.mock("@/components/inbox/ChatThread", () => ({ ChatThread: () => null }));
vi.mock("@/components/inbox/Composer", () => ({ Composer: () => null }));
vi.mock("@/components/inbox/ConversationHeader", () => ({ ConversationHeader: () => null }));
vi.mock("@/components/inbox/RetentionNotice", () => ({ RetentionNotice: () => null }));
vi.mock("@/components/inbox/InboxKeyboardShortcuts", () => ({ InboxKeyboardShortcuts: () => null }));
vi.mock("@/components/inbox/ShortcutsHelpDialog", () => ({ ShortcutsHelpDialog: () => null }));
vi.mock("@/components/inbox/JanelaFechadaAviso", () => ({ JanelaFechadaAviso: () => null }));
vi.mock("@/components/inbox/NumeroForaDoAr", () => ({ NumeroForaDoAr: () => null }));
vi.mock("@/components/inbox/PainelIniciarConversa", () => ({ BotaoIniciarConversa: () => null }));
vi.mock("@/hooks/pipelines/useDefaultPipeline", () => ({
  useDefaultPipeline: () => ({ data: null, isError: false, isLoading: false }),
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("@/hooks/inbox/useConversationTags", () => ({
  useUpdateConversationTags: () => ({ mutate: vi.fn(), isPending: false }),
  useConversationTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useContactTagVocabulary", () => ({
  useContactTagVocabulary: () => ({ data: [] }),
}));
vi.mock("@/hooks/contacts/useUpdateContact", () => ({
  useUpdateContact: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock("@/components/contacts/RoteirosDoContato", () => ({ RoteirosDoContato: () => null }));

import { InboxLayout } from "@/components/inbox/InboxLayout";

beforeAll(() => {
  Object.defineProperty(window, "innerWidth", { value: 1440, configurable: true, writable: true });
  Element.prototype.getBoundingClientRect = function (): DOMRect {
    return {
      width: 1040,
      left: 0,
      right: 1040,
      top: 0,
      bottom: 800,
      x: 0,
      y: 0,
      height: 800,
      toJSON: () => ({}),
    } as DOMRect;
  };
  window.HTMLElement.prototype.setPointerCapture = vi.fn();
  window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  window.HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
  window.HTMLElement.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  url.busca = "";
  window.history.replaceState(null, "", "/app/inbox");
});

function montar(formatoDeAtendimento: "trilho" | null, selecionada: string | null = null) {
  window.matchMedia = vi.fn().mockReturnValue({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <InboxLayout initialSelectedId={selecionada} formatoDeAtendimento={formatoDeAtendimento} />
    </QueryClientProvider>,
  );
}

const quadro = () => screen.queryByTestId("quadro-de-atendimento");
const grade = () => screen.getByText("lista de sempre").closest(".grid")!;

describe("Inbox no formato trilho", () => {
  it("sem o formato, a ficha é a de sempre e não há quadro", () => {
    url.busca = "ver=quadro";
    montar(null, CONVERSA);
    expect(quadro()).toBeNull();
    expect(screen.queryByRole("link", { name: "Ver em quadro" })).toBeNull();
    expect(screen.getByTestId("inbox-abas-do-contato")).toBeTruthy();
  });

  it("sem conversa escolhida mostra a lista, com a ida ao quadro", () => {
    montar("trilho");
    expect(quadro()).toBeNull();
    expect(grade().className).not.toContain("md:hidden");
    expect(screen.getByRole("link", { name: "Ver em quadro" }).getAttribute("href")).toBe("/app/inbox?ver=quadro");
  });

  it("a conversa abre na própria página, com a lista ao lado e a ficha em menu lateral", () => {
    montar("trilho", CONVERSA);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(grade().className).not.toContain("fixed");
    expect(grade().querySelector('[data-aba-do-trilho="financeiro"]')).toBeTruthy();
    expect(screen.queryByTestId("inbox-abas-do-contato")).toBeNull();
  });

  it("?ver=quadro mostra o quadro até alguém abrir uma conversa", () => {
    url.busca = "ver=quadro";
    montar("trilho");
    expect(quadro()).toBeTruthy();
    expect(grade().className).toContain("md:hidden");
    expect(screen.getByRole("link", { name: "Ver em lista" }).getAttribute("href")).toBe("/app/inbox");
    cleanup();
    montar("trilho", CONVERSA);
    expect(quadro()).toBeNull();
    expect(grade().className).not.toContain("md:hidden");
  });

  it("a conversa aberta pelo quadro traz as colunas dele à esquerda, com a saída para a lista", () => {
    url.busca = "ver=quadro";
    montar("trilho", CONVERSA);
    const menu = screen.getByTestId("lista-de-atendimentos");
    expect(menu.closest('[data-coluna="lista"]')).toBeTruthy();
    expect(screen.getByText("lista de sempre").parentElement!.className).toContain("md:hidden");
    expect(screen.getByRole("link", { name: "Ver em lista" }).getAttribute("href")).toBe(`/app/inbox?id=${CONVERSA}`);
    cleanup();
    url.busca = "";
    montar("trilho", CONVERSA);
    expect(screen.queryByTestId("lista-de-atendimentos")).toBeNull();
  });
});
