import { describe, expect, it } from "vitest";
import { atendimentoConfigPatchSchema, sectorCreateSchema } from "@/lib/schemas/routing";
import { lerProposta } from "../../scripts/isp-conferir-operacao";
import { conferirOperacao, estadoSchema, type EstadoAtual } from "./operacao";

const horario = { timezone: "America/Sao_Paulo", windows: [{ dow: 1, start: "08:00", end: "18:00" }] };
const proposta = lerProposta();
const pronto = (): EstadoAtual => estadoSchema.parse({
  roteamento: { mode: "load", max_retries: 9, backoff_seconds: 30, handoff_return_after_minutes: null, unanswered_return_minutes: 15 },
  setores: proposta.setores.map((s, i) => ({ id: String(i), name: s.name, member_count: 2, schedule: horario })),
  canais: [{ id: "c", display_name: "Teste", mode: "legacy_unconfigured", distribution_mode: null, default_assignee_user_id: null, sector_id: "0" }],
});
const textos = (e: EstadoAtual) => conferirOperacao(proposta, e).filter(a => a.nivel !== "ok").map(a => a.texto).join("\n");

describe("conferência da operação", () => {
  it("proposta usa os três setores e operação conforme não gera ajuste", () => {
    expect(proposta.setores.map(s => s.name)).toEqual(["Comercial", "Suporte Técnico", "Financeiro"]);
    expect(conferirOperacao(proposta, pronto()).every(a => a.nivel === "ok")).toBe(true);
  });
  it("sugestão de distribuição preserva tentativas e intervalo em vigor", () => {
    const e = pronto();
    e.roteamento.mode = "manual";
    const corpo = conferirOperacao(proposta, e).find(a => a.sugestao)!.sugestao!.corpo;
    expect(corpo).toEqual({ mode: "load", max_retries: 9, backoff_seconds: 30, handoff_return_after_minutes: null });
    expect(atendimentoConfigPatchSchema.parse(corpo)).toMatchObject({ max_retries: 9, backoff_seconds: 30 });
  });
  it("aponta setor ausente, vazio e sem horário, ignorando acento e caixa", () => {
    const e = pronto();
    e.setores = [
      { id: "1", name: "SUPORTE  TECNICO", member_count: 0, schedule: null },
      { id: "2", name: "Financeiro", member_count: 1, schedule: horario },
    ];
    const achados = conferirOperacao(proposta, e);
    const criar = achados.filter(a => a.sugestao?.metodo === "POST");
    expect(criar).toHaveLength(1);
    expect(sectorCreateSchema.parse(criar[0]!.sugestao!.corpo).name).toBe("Comercial");
    expect(textos(e)).toMatch(/Suporte Técnico sem atendentes/);
    expect(textos(e)).toMatch(/Suporte Técnico sem horário/);
  });
  it("módulo desligado não sugere cadastro que a rota recusaria", () => {
    const e = { ...pronto(), setores: null };
    expect(textos(e)).toMatch(/Módulo Setores desligado/);
    expect(conferirOperacao(proposta, e).some(a => a.sugestao)).toBe(false);
  });
  it("aponta canal que não distribui, que diverge ou que entrega direto", () => {
    const e = pronto();
    e.canais = [{ id: "c", display_name: null, mode: "restricted_empty", distribution_mode: "manual", default_assignee_user_id: "u", sector_id: null }];
    expect(textos(e)).toMatch(/Nada é distribuído[\s\S]*regra própria manual[\s\S]*entrega direta[\s\S]*sem fila de entrada/);
  });
});
