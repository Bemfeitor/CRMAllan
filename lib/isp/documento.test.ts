import { describe, expect, it, vi } from "vitest";

import { documentosNoTexto, MARCADOR_DO_CPF, MARCADOR_DO_CPF_ERRADO, mascararCpf, protegerCpfNaChamada } from "./documento";

// Números de exemplo públicos, sem dono.
const CPF = "52998224725";
const ORG = "00000000-0000-4000-8000-000000000001";
const CONFIG = JSON.stringify({ organization_id: ORG });

describe("documento na conversa", () => {
  it.each([CPF, "529.982.247-25", "529 982 247 25", "meu cpf é 529982247-25, obrigado", `cpf${CPF}`, `CPF-${CPF}`])(
    "lê e esconde %s", (texto) => {
      expect(documentosNoTexto(texto)).toEqual([CPF]);
      expect(mascararCpf(texto)).toContain(MARCADOR_DO_CPF);
      expect(mascararCpf(texto).replace(/\D/g, "")).toBe("");
    });
  it("lê o CNPJ e não esconde", () => {
    expect(documentosNoTexto("11.222.333/0001-81")).toEqual(["11222333000181"]);
    expect(mascararCpf("11.222.333/0001-81")).toBe("11.222.333/0001-81");
  });
  it("pontuado com dígito errado é escondido e não identifica", () => {
    expect(documentosNoTexto("529.982.247-26")).toEqual([]);
    expect(mascararCpf("529.982.247-26")).toBe(MARCADOR_DO_CPF_ERRADO);
  });
  it.each([
    "41999992222", "5541999992222", "R$ 99,90 em 10/12/2026", "2026-12-28T10:00:00.000Z",
    `aaaaaaaa-bbbb-4ccc-8ddd-${CPF}a`, "34191790010104351004791020150008291070026000",
  ])("não mexe em %s", (texto) => {
    expect(mascararCpf(texto)).toBe(texto);
    expect(documentosNoTexto(texto)).toEqual([]);
  });
  it("guarda a ordem de vários", () => {
    expect(documentosNoTexto(`${CPF} e 111.444.777-35`)).toEqual([CPF, "11144477735"]);
  });
});

describe("chamada ao modelo", () => {
  const bytes = new Uint8Array([1, 2]);
  const entrada = () => ({
    tenantId: ORG,
    system: `memória: ${CPF}`,
    messages: [
      { role: "user", content: `cpf ${CPF}` },
      { role: "user", content: [{ type: "text", text: CPF }, { type: "file", data: bytes }] },
      { role: "assistant", content: [{ type: "reasoning", text: CPF, providerOptions: { a: { signature: CPF } } }] },
      { role: "tool", content: [{ type: "tool-result", output: { type: "json", value: { linhas: [CPF, 3, null] } } }] },
    ],
    tools: { ler: { description: "x", execute: vi.fn(async () => ({ mensagens: [{ body: CPF }], total: 1 })) }, semExecucao: {} },
  });
  it("não leva o CPF nas mensagens nem no que a ferramenta devolve", async () => {
    const original = entrada();
    const r = protegerCpfNaChamada(original, CONFIG);
    expect(r.system).toBe(`memória: ${MARCADOR_DO_CPF}`);
    expect(r.messages[0]!.content).toBe(`cpf ${MARCADOR_DO_CPF}`);
    expect(r.messages[1]!.content).toEqual([{ type: "text", text: MARCADOR_DO_CPF }, { type: "file", data: bytes }]);
    // Raciocínio assinado: mudar o texto invalida a assinatura.
    expect(r.messages[2]).toEqual(original.messages[2]);
    expect(JSON.stringify(r.messages[3])).not.toContain(CPF);
    expect(await (r.tools.ler.execute as () => Promise<unknown>)()).toEqual({ mensagens: [{ body: MARCADOR_DO_CPF }], total: 1 });
    expect(r.tools.semExecucao).toEqual({});
    expect(original.messages[0]!.content).toContain(CPF);
  });
  it.each(["", "{", JSON.stringify({ organization_id: "outra" })])("não toca nas demais organizações (%s)", (raw) => {
    const e = entrada();
    expect(protegerCpfNaChamada(e, raw)).toBe(e);
  });
});
