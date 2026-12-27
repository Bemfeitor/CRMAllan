/**
 * Confere a operação de atendimento de um provedor contra a proposta versionada em
 * `integrations/isp`. Função pura: não lê rede, não grava e não aplica nada. O corpo
 * sugerido passa pelo MESMO schema da rota e é aplicado por uma pessoa.
 */
import { z } from "zod";

import {
  ROUTING_MODES,
  atendimentoConfigPatchSchema,
  availabilityScheduleSchema,
  sectorCreateSchema,
} from "@/lib/schemas/routing";

export const propostaSchema = z.object({
  roteamento: atendimentoConfigPatchSchema,
  setores: z.array(z.object({
    ref: z.string(), name: z.string(), description: z.string(),
  }).strict()).min(1),
}).strict();
export type Proposta = z.infer<typeof propostaSchema>;

// Só o que a conferência usa das respostas dos três GETs. Campo a mais é ignorado.
export const estadoSchema = z.object({
  roteamento: z.object({
    mode: z.enum(ROUTING_MODES),
    max_retries: z.number(),
    backoff_seconds: z.number(),
    handoff_return_after_minutes: z.number().nullable(),
    unanswered_return_minutes: z.number().nullable(),
  }),
  // null = módulo Setores desligado (a rota responde 404).
  setores: z.array(z.object({
    id: z.string(), name: z.string(), member_count: z.number(),
    schedule: availabilityScheduleSchema.nullish(),
  })).nullable(),
  canais: z.array(z.object({
    id: z.string(), display_name: z.string().nullable(),
    mode: z.enum(["legacy_unconfigured", "restricted", "restricted_empty"]),
    distribution_mode: z.enum(ROUTING_MODES).nullable(),
    default_assignee_user_id: z.string().nullable(),
    sector_id: z.string().nullish(),
  })),
});
export type EstadoAtual = z.infer<typeof estadoSchema>;

export interface Achado {
  /** ajustar = difere da proposta; decidir = falta decisão da equipe; ok = confere. */
  nivel: "ok" | "ajustar" | "decidir";
  ref: string;
  texto: string;
  sugestao?: { metodo: "POST" | "PATCH"; rota: string; corpo: unknown };
}

const chave = (nome: string) =>
  nome.normalize("NFD").replace(/\p{M}/gu, "").trim().replace(/\s+/g, " ").toLowerCase();

export function conferirOperacao(proposta: Proposta, atual: EstadoAtual): Achado[] {
  const achados: Achado[] = [];
  const add = (nivel: Achado["nivel"], ref: string, texto: string, sugestao?: Achado["sugestao"]) =>
    achados.push({ nivel, ref, texto, ...(sugestao ? { sugestao } : {}) });

  // Distribuição. A rota preenche tentativas e intervalo omitidos com o padrão de fábrica,
  // então a sugestão repete os valores em vigor para não apagar um ajuste da equipe.
  const { roteamento: r } = atual;
  const devolucao = proposta.roteamento.handoff_return_after_minutes ?? null;
  const difere = [
    ...(r.mode !== proposta.roteamento.mode ? [`modo ${r.mode}, proposto ${proposta.roteamento.mode}`] : []),
    ...(r.handoff_return_after_minutes !== devolucao
      ? [`retorno automático à IA em ${r.handoff_return_after_minutes ?? "nunca"}, proposto ${devolucao ?? "nunca"}`] : []),
  ];
  if (difere.length) {
    add("ajustar", "ISP-04", `Distribuição difere: ${difere.join("; ")}.`, {
      metodo: "PATCH", rota: "/api/v1/settings/routing",
      corpo: {
        mode: proposta.roteamento.mode, max_retries: r.max_retries,
        backoff_seconds: r.backoff_seconds, handoff_return_after_minutes: devolucao,
      },
    });
  } else add("ok", "ISP-04", `Distribuição em ${r.mode}, retorno automático à IA conforme a proposta.`);
  if (r.unanswered_return_minutes === null)
    add("decidir", "ISP-05", "Sem prazo para devolver ao rodízio a conversa que ninguém respondeu. O supervisor define o tempo.");

  if (!atual.setores) {
    add("ajustar", "ISP-03", "Módulo Setores desligado. Ligue nas configurações da instalação antes de cadastrar as filas.");
  } else {
    for (const s of proposta.setores) {
      const existente = atual.setores.find(x => chave(x.name) === chave(s.name));
      if (!existente) {
        add("ajustar", s.ref, `Setor ${s.name} não cadastrado.`, {
          metodo: "POST", rota: "/api/v1/attendants/sectors",
          corpo: sectorCreateSchema.parse({ name: s.name, description: s.description }),
        });
        continue;
      }
      // Fila sem equipe não distribui: ninguém é elegível e a conversa fica esperando.
      if (existente.member_count === 0)
        add("ajustar", s.ref, `Setor ${s.name} sem atendentes. Conversas dessa fila não são distribuídas.`);
      else add("ok", s.ref, `Setor ${s.name} com ${existente.member_count} atendente(s).`);
      if (!existente.schedule?.windows.length)
        add("decidir", "ISP-05", `Setor ${s.name} sem horário definido, equivale a 24 horas. Confirme com a equipe.`);
    }
  }

  if (!atual.canais.length)
    add("decidir", "ISP-01", "Nenhum canal nesta organização. Associe somente canais de teste na homologação.");
  for (const [i, c] of atual.canais.entries()) {
    // Sem telefone no relatório: o nome de exibição basta para achar o canal na tela.
    const nome = c.display_name?.trim() || `canal ${i + 1}`;
    if (c.mode === "restricted_empty")
      add("ajustar", "ISP-04", `${nome}: restrito a responsáveis, mas sem nenhum ativo. Nada é distribuído.`);
    if (c.distribution_mode && c.distribution_mode !== proposta.roteamento.mode)
      add("decidir", "ISP-04", `${nome}: regra própria ${c.distribution_mode} vence o modo da organização.`);
    if (c.default_assignee_user_id)
      add("decidir", "ISP-04", `${nome}: entrega direta a uma pessoa. A menor carga não se aplica, salvo se ela não for da fila.`);
    if (atual.setores && !c.sector_id)
      add("decidir", "ISP-02", `${nome}: sem fila de entrada. Defina o setor que recebe quem não passou por triagem.`);
  }
  return achados;
}
