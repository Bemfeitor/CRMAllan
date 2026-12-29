import { expect, it } from "vitest";

import { DE_VENDA_PARA_ATENDIMENTO, naLinguagemDoFunil } from "./linguagem-de-atendimento";

it("o funil que vende não muda de palavra", () => {
  expect(naLinguagemDoFunil("Novo negócio", true)).toBe("Novo negócio");
});

it("o funil de atendimento não fala de venda, ganho, perda nem valor", () => {
  expect(naLinguagemDoFunil("Novo negócio", false)).toBe("Novo atendimento");
  expect(naLinguagemDoFunil("Etapa", false)).toBe("Etapa");
  for (const texto of Object.values(DE_VENDA_PARA_ATENDIMENTO)) {
    expect(texto).not.toMatch(/neg[óo]cio|venda|ganho|perdid|valor/i);
  }
});
