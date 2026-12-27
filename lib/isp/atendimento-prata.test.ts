import { expect, it } from "vitest";
import { atendimentoConfigPatchSchema } from "@/lib/schemas/routing";
import preset from "../../integrations/isp/atendimento-prata.json";

it("valida a configuração de atendimento proposta para homologação", () => {
  const parsed = atendimentoConfigPatchSchema.parse(preset);
  expect(parsed.mode).toBe("load");
  expect(parsed.handoff_return_after_minutes).toBeNull();
  expect(preset).not.toHaveProperty("visibility_mode");
});
