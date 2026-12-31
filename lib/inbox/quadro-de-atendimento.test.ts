import { describe, expect, it } from "vitest";

import { MODULOS_DA_LATERAL } from "./modulos-da-lateral";
import { montarQuadro, tempoDecorrido, type ConversaDoQuadro } from "./quadro-de-atendimento";
import { ABA_DO_BLOCO_NO_TRILHO, abasDoTrilho, secaoDaFicha } from "./trilho-do-contato";

const agora = new Date("2026-12-27T15:00:00Z");
const ha = (min: number) => new Date(agora.getTime() - min * 60_000).toISOString();
const conversa = (id: string, extra: Partial<ConversaDoQuadro> = {}): ConversaDoQuadro => ({
  id, status: "open", created_at: ha(60), last_inbound_at: ha(10), last_outbound_at: ha(5), last_message_at: ha(5), awaiting_since: null, ...extra,
});
const ids = (lista: { id: string }[]) => lista.map((c) => c.id);
const opcoes = { fuso: "America/Sao_Paulo", automaticoDaOrg: true, agora };

describe("montarQuadro", () => {
  it("separa por quem está com a conversa", () => {
    const q = montarQuadro([
      conversa("dona", { assigned_to_user_id: "u1", comando_da_conversa: "humano" }),
      conversa("solta"),
      conversa("robo", { comando_da_conversa: "automatico" }),
      conversa("fechada", { status: "closed", service_closed_at: ha(30) }),
      conversa("ontem", { status: "closed", service_closed_at: ha(60 * 30) }),
    ], opcoes);
    expect(ids(q.emAndamento)).toEqual(["dona"]);
    expect(ids(q.emEspera)).toEqual(["solta"]);
    expect(ids(q.naAutomacao)).toEqual(["robo"]);
    expect(ids(q.encerradosHoje)).toEqual(["fechada"]);
  });

  it("sem automático na organização, nada fica na coluna da automação", () => {
    const q = montarQuadro([conversa("robo", { comando_da_conversa: "automatico" })], { ...opcoes, automaticoDaOrg: false });
    expect(ids(q.naAutomacao)).toEqual([]);
    expect(ids(q.emEspera)).toEqual(["robo"]);
  });

  it("em espera: quem aguarda há mais tempo em cima, e quem não aguarda no fim", () => {
    const q = montarQuadro([
      conversa("respondida"),
      conversa("dois-min", { last_inbound_at: ha(2), last_outbound_at: ha(9) }),
      conversa("vinte-min", { last_inbound_at: ha(20), last_outbound_at: null }),
    ], opcoes);
    expect(ids(q.emEspera)).toEqual(["vinte-min", "dois-min", "respondida"]);
    expect(q.emEspera[2]!.esperandoDesde).toBeUndefined();
  });
});

describe("tempoDecorrido", () => {
  it("conta até agora e, encerrado, para no encerramento", () => {
    expect(tempoDecorrido("2026-12-26T12:49:45Z", null, agora)).toEqual({ d: 1, h: 2, m: 10, s: 15 });
    expect(tempoDecorrido("2026-12-27T14:00:00Z", "2026-12-27T14:01:05Z", agora)).toEqual({ d: 0, h: 0, m: 1, s: 5 });
  });

  it("sem início não inventa tempo; relógio adiantado não vira negativo", () => {
    expect(tempoDecorrido(null, null, agora)).toBeNull();
    expect(tempoDecorrido("nada", null, agora)).toBeNull();
    expect(tempoDecorrido("2026-12-27T15:00:09Z", null, agora)).toEqual({ d: 0, h: 0, m: 0, s: 0 });
  });
});

describe("o trilho", () => {
  it("todo bloco da lateral tem uma aba que existe também sem provedor", () => {
    const semProvedor = new Set<string>(abasDoTrilho(false).map((a) => a.id));
    for (const id of MODULOS_DA_LATERAL) {
      if (id === "instalacao") continue;
      expect(semProvedor.has(ABA_DO_BLOCO_NO_TRILHO[id]), id).toBe(true);
    }
  });

  it("Incidentes e Rede só para provedor; a ficha aparece em seis abas", () => {
    expect(abasDoTrilho(true).map((a) => a.id)).toEqual(["inicio", "cliente", "financeiro", "suporte", "incidentes", "agendar", "rede"]);
    expect(abasDoTrilho(false).map((a) => a.id)).not.toContain("rede");
    expect(abasDoTrilho(true).filter((a) => secaoDaFicha(a.id) !== "nenhuma").map((a) => a.id)).toEqual(["inicio", "cliente", "financeiro", "suporte", "incidentes", "rede"]);
  });
});
