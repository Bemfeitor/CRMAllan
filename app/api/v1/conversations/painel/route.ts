/**
 * GET /api/v1/conversations/painel — os números do Painel de atendimento.
 *
 * A conta é do banco (`fn_painel_de_atendimento`, service role), e por isso o
 * recorte é feito aqui: ela mostra a organização inteira, com o desempenho de cada
 * pessoa. Atendente só a lê quando a organização deixa todos verem tudo; no modo
 * restrito, é de gestor para cima.
 *
 * O dia começa à meia-noite do fuso da organização. Só leitura, sem auditoria.
 */
import { randomUUID } from "node:crypto";

import { fail, ok } from "@/lib/api/wrappers";
import type { LinhaDoPainel, NumerosDoPainel, RespostaDoPainel } from "@/lib/atendimento/numeros-do-painel";
import { lerRegrasDoAtendimento } from "@/lib/atendimento/regras-do-atendimento";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { inicioDoDia, modoDeVisibilidade } from "@/lib/notifications/push-de-venda";
import { createAdminClient } from "@/lib/supabase/admin";
import { nomesDosAtendentes } from "@/lib/users/nome-do-atendente";

export const dynamic = "force-dynamic";

type DoBanco = NumerosDoPainel & {
  atendentes: Array<LinhaDoPainel & { dono: string }>;
  departamentos: Array<LinhaDoPainel & { setor: string | null }>;
};

export async function GET(): Promise<Response> {
  const requestId = randomUUID();
  const authz = await requireRole("agent", { requestId, resource: "conversations" });
  if (!authz.ok) return authz.response;
  const t = (texto: string) => traduzir(texto, authz.user.idioma);
  const orgId = authz.org.orgId;
  const admin = createAdminClient();
  if (!(await moduloLigado(admin, "painel_atendimento"))) {
    return fail("not_found", "Not found.", 404, { requestId });
  }

  const { data: org, error: erroDaOrg } = await admin
    .from("organizations")
    .select("settings, timezone")
    .eq("id", orgId)
    .maybeSingle();
  if (erroDaOrg) return fail("internal_error", erroDaOrg.message, 500, { requestId });
  const settings = (org?.settings ?? {}) as Record<string, unknown>;
  const todosVeem = modoDeVisibilidade(settings) === "all";
  if (!todosVeem && !roleAtLeast(authz.org.role, "manager")) {
    return fail("forbidden", t("Os números da equipe são vistos por gestores."), 403, { requestId });
  }

  const usaDepartamentos = await moduloLigado(admin, "setores", orgId);
  const [painel, setores] = await Promise.all([
    admin.rpc("fn_painel_de_atendimento", {
      p_org: orgId,
      p_inicio: inicioDoDia(new Date(), org?.timezone).toISOString(),
    }),
    usaDepartamentos
      ? admin.from("attendant_sectors").select("id, name").eq("organization_id", orgId).order("name")
      : null,
  ]);
  if (painel.error) return fail("internal_error", painel.error.message, 500, { requestId });
  const { atendentes, departamentos, ...numeros } = painel.data as unknown as DoBanco;
  const nomes = await nomesDosAtendentes(orgId, atendentes.map((a) => a.dono));

  const vazia: LinhaDoPainel = { em_andamento: 0, em_espera: 0, encerrados_hoje: 0, tempo_medio_s: null };
  const semDepartamento = departamentos.find((d) => d.setor === null);
  const resposta: RespostaDoPainel = {
    ...numeros,
    meta_espera_min: lerRegrasDoAtendimento(settings).meta_espera_min,
    atendentes: atendentes.map(({ dono, ...linha }) => ({ ...linha, id: dono, nome: nomes.get(dono) ?? null })),
    departamentos: usaDepartamentos
      ? [
          ...(setores?.data ?? []).map((s) => {
            const { em_andamento, em_espera, encerrados_hoje, tempo_medio_s } =
              departamentos.find((d) => d.setor === s.id) ?? vazia;
            return { id: s.id, nome: s.name, em_andamento, em_espera, encerrados_hoje, tempo_medio_s };
          }),
          ...(semDepartamento
            ? [
                {
                  id: null,
                  nome: null,
                  em_andamento: semDepartamento.em_andamento,
                  em_espera: semDepartamento.em_espera,
                  encerrados_hoje: semDepartamento.encerrados_hoje,
                  tempo_medio_s: semDepartamento.tempo_medio_s,
                },
              ]
            : []),
        ]
      : [],
  };
  return ok(resposta, { requestId });
}
