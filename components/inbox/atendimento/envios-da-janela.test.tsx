import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const post = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/i18n/useT", () => ({ useT: () => (s: string) => s }));
vi.mock("@/lib/api/client", () => ({ apiClient: { post } }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

import { ApiError } from "@/lib/api/types";
import { toast } from "sonner";

import { EnviarCobranca } from "./EnviarCobranca";
import { LinkDoChatWeb } from "./LinkDoChatWeb";

// Exemplo do manual do Pix do Banco Central, com o CRC dele.
const PIX =
  "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***63041D3D";

beforeEach(() => vi.clearAllMocks());

describe("link do chat web", () => {
  it("gera só ao abrir e põe o link na mensagem, sem enviar", async () => {
    post.mockResolvedValue({ data: { url: "https://crm.exemplo/chat/wck_x#c=abc" } });
    const colocar = vi.fn(() => true);
    render(<LinkDoChatWeb conversaId="c1" onColocarNaMensagem={colocar} />);
    expect(post).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: /Continuar pelo chat web/ }));
    await screen.findByDisplayValue(/#c=abc/);
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith("/api/v1/conversations/c1/webchat-link", {});
    fireEvent.click(screen.getByRole("button", { name: "Colocar na mensagem" }));
    expect(colocar).toHaveBeenCalledWith(expect.stringContaining("https://crm.exemplo/chat/wck_x#c=abc"));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("mostra o motivo do servidor e, com a resposta barrada, mantém o link para copiar", async () => {
    post.mockRejectedValueOnce(Object.assign(Object.create(ApiError.prototype), { message: "O chat não está ativo." }));
    render(<LinkDoChatWeb conversaId="c1" onColocarNaMensagem={() => false} />);
    fireEvent.click(screen.getByRole("button", { name: /Continuar pelo chat web/ }));
    expect((await screen.findByRole("alert")).textContent).toBe("O chat não está ativo.");
    post.mockResolvedValue({ data: { url: "https://crm.exemplo/chat/wck_x#c=abc" } });
    fireEvent.click(screen.getByRole("button", { name: "Tentar de novo" }));
    await screen.findByDisplayValue(/#c=abc/);
    fireEvent.click(screen.getByRole("button", { name: "Colocar na mensagem" }));
    expect(toast.error).toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
  });
});

describe("envio de cobrança", () => {
  it("o Pix vai sozinho para a mensagem; código adulterado é recusado", () => {
    const onPix = vi.fn(() => true);
    render(<EnviarCobranca onPix={onPix} onFatura={() => true} />);
    fireEvent.click(screen.getByRole("button", { name: "Código Pix" }));
    const campo = screen.getByLabelText("Pix copia e cola");
    fireEvent.change(campo, { target: { value: PIX.replace("Fulano", "Fulana") } });
    fireEvent.click(screen.getByRole("button", { name: "Colocar na mensagem" }));
    expect(onPix).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toBeTruthy();
    fireEvent.change(campo, { target: { value: ` ${PIX}\n` } });
    fireEvent.click(screen.getByRole("button", { name: "Colocar na mensagem" }));
    expect(onPix).toHaveBeenCalledWith(PIX);
  });

  it("a fatura escolhida vai para a prévia de envio", () => {
    const onFatura = vi.fn(() => true);
    render(<EnviarCobranca onPix={() => true} onFatura={onFatura} />);
    const pdf = new File(["%PDF"], "fatura.pdf", { type: "application/pdf" });
    fireEvent.change(screen.getByLabelText("Fatura em PDF", { selector: "input" }), { target: { files: [pdf] } });
    expect(onFatura).toHaveBeenCalledWith([pdf]);
  });
});
