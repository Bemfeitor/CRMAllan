/** Código de pagamento na resposta: sai como veio, sem edição, sem assinatura e só na conversa certa. */
import { createRef } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";

const sendMutate = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/i18n/useT", () => ({
  useT: () => (texto: string) => texto,
}));

vi.mock("@/hooks/inbox/useSendMessage", () => ({
  useSendMessage: () => ({ mutate: sendMutate, isPending: false }),
}));

vi.mock("@/hooks/inbox/useCreateNote", () => ({
  useCreateNote: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/hooks/inbox/useUploadMedia", () => ({
  useUploadMedia: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock("@/hooks/inbox/useRascunhoAssistido", () => ({
  useRascunhoAssistido: () => ({ sugestao: undefined, invalidar: () => {} }),
}));

vi.mock("@/hooks/inbox/useAssignableMembers", () => ({
  useAssignableMembers: () => ({ data: [] }),
}));

vi.mock("@/hooks/inbox/useMembrosDoGrupo", () => ({
  useMembrosDoGrupo: () => ({ data: undefined, isLoading: false }),
}));

vi.mock("@/hooks/inbox/useMessageTemplates", () => ({
  useMessageTemplates: () => ({ data: [], isLoading: false }),
  useGruposDeRespostas: () => ({ data: [] }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn(), warning: vi.fn() },
}));

vi.mock("@/lib/inbox/clipboard-image", () => ({
  imagemDoClipboard: vi.fn(() => null),
}));

vi.mock("@/lib/notifications/mentions", () => ({
  embutirMencoes: vi.fn((body: string) => body),
  podarMencoesDaEdicao: vi.fn((_antes: string, _depois: string, m: unknown) => m),
  podarMencoes: vi.fn((_texto: string, m: unknown) => m),
  resolverMencao: vi.fn(() => null),
}));

vi.mock("@/lib/messaging/contact-card", () => ({
  resolveSharedContact: vi.fn(),
}));

vi.mock("@/components/inbox/composer/ReplyReviewPanel", () => ({
  ReplyReviewPanel: () => null,
}));
vi.mock("@/components/inbox/composer/DraftReplyButton", () => ({
  DraftReplyButton: () => null,
}));
vi.mock("@/components/inbox/composer/TemplateMenu", () => ({
  resolveSlash: () => ({ open: false, query: "" }),
  TemplateMenu: () => null,
}));
vi.mock("@/components/inbox/composer/MentionMenu", () => ({
  resolverMencao: () => null,
  opcoesDeMencao: () => [],
  MentionMenu: () => null,
}));
vi.mock("@/components/inbox/composer/AttachMenu", () => ({
  AttachMenu: () => null,
}));
vi.mock("@/components/inbox/composer/AttachmentPreviewDialog", () => ({
  AttachmentPreviewDialog: () => null,
}));
vi.mock("@/components/inbox/composer/ContactPickerDialog", () => ({
  ContactPickerDialog: () => null,
}));
vi.mock("@/components/inbox/composer/AudioRecorder", () => ({
  AudioRecorder: () => null,
}));
vi.mock("@/components/inbox/composer/EmojiButton", () => ({
  EmojiButton: () => null,
}));

vi.mock("@/hooks/i18n/useLocaleDeData", () => ({ useTagDeIdioma: () => "pt-BR" }));

import { Composer, type ComposerHandle } from "./Composer";

const LINHA = "1".repeat(47);
const pronta = { tipo: "boleto" as const, codigo: LINHA, fatura: { valor_cents: 9900, vencimento: "2026-12-10" } };
const ref = createRef<ComposerHandle>();
const tela = (conversa = "conv-1") => <Composer ref={ref} conversationId={conversa} initialDraft="Segue o boleto" assinaHumanos />;
const cartao = () => screen.queryByTestId("cobranca-pronta");

beforeEach(() => vi.clearAllMocks());

it("mostra a fatura e o código sem campo de edição, e envia o código intacto", () => {
  render(tela());
  act(() => void ref.current!.cobrancaNaResposta!(pronta));
  expect(cartao()!.textContent).toMatch(/99,00.*10\/12\/2026/);
  expect(cartao()!.querySelector("input, textarea, [contenteditable]")).toBeNull();
  expect(sendMutate).not.toHaveBeenCalled();
  fireEvent.click(cartao()!.querySelector("button:last-of-type")!);
  expect(sendMutate).toHaveBeenCalledWith(
    { conversation_id: "conv-1", type: "text", body: LINHA, sem_assinatura: true },
    expect.anything(),
  );
  // Falhou: o cartão fica. Deu certo: some, e o rascunho está onde estava.
  act(() => sendMutate.mock.calls[0]![1].onError(new Error("rede")));
  expect(cartao()).toBeTruthy();
  act(() => sendMutate.mock.calls[0]![1].onSuccess());
  expect(cartao()).toBeNull();
  expect((screen.getByLabelText("Mensagem") as HTMLTextAreaElement).value).toBe("Segue o boleto");
});

it("cancelar não envia nem apaga o rascunho", () => {
  render(tela());
  act(() => void ref.current!.cobrancaNaResposta!(pronta));
  fireEvent.click(screen.getByRole("button", { name: "Cancelar" }));
  expect(cartao()).toBeNull();
  expect(sendMutate).not.toHaveBeenCalled();
  expect((screen.getByLabelText("Mensagem") as HTMLTextAreaElement).value).toBe("Segue o boleto");
});

it("trocar de conversa com o cartão aberto não leva o código para o outro cliente", () => {
  const { rerender } = render(tela());
  act(() => void ref.current!.cobrancaNaResposta!(pronta));
  rerender(tela("conv-2"));
  expect(cartao()).toBeNull();
});

it("resposta barrada recusa o código", () => {
  render(<Composer ref={ref} conversationId="conv-1" janelaFechada="fechada" />);
  expect(ref.current!.cobrancaNaResposta!(pronta)).toBe(false);
});
