import { expect, it } from "vitest";

import { CHAVE_DO_MODELO, lerModeloDoPainel } from "./modelo-do-painel";

it("lê a escolha da pessoa e cai no painel atual quando não há uma válida", () => {
  expect(lerModeloDoPainel({ [CHAVE_DO_MODELO]: "copiloto" })).toBe("copiloto");
  for (const torto of [undefined, null, "x", {}, { [CHAVE_DO_MODELO]: "outro" }, { [CHAVE_DO_MODELO]: 3 }]) {
    expect(lerModeloDoPainel(torto)).toBe("atual");
  }
});
