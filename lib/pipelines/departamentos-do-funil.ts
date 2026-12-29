import type { SupabaseClient } from "@supabase/supabase-js";

import type { TipoDeDepartamento } from "@/lib/atendimento/departamento";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { logger } from "@/lib/logger";
import { createAdminClient } from "@/lib/supabase/admin";

export interface DepartamentoDoFunil {
  id: string;
  name: string;
  color: string | null;
  kind: TipoDeDepartamento;
}

/**
 * Os departamentos da organização para as telas de CRM e Funil. Lista vazia com
 * o módulo de setores desligado ou com a leitura fora do ar: sem departamento, as
 * telas são as de sempre, e uma falha aqui não pode derrubar o funil.
 */
export async function departamentosDaOrg(
  supabase: SupabaseClient,
  orgId: string,
): Promise<DepartamentoDoFunil[]> {
  if (!(await moduloLigado(createAdminClient(), "setores", orgId))) return [];
  const { data, error } = await supabase
    .from("attendant_sectors")
    .select("id, name, color, kind")
    .eq("organization_id", orgId)
    .order("name", { ascending: true });
  if (error) {
    logger.warn("[funil] departamentos indisponíveis", { organization_id: orgId, error_code: error.code });
    return [];
  }
  return (data ?? []) as DepartamentoDoFunil[];
}

/** Os funis vivos de um departamento, com os abertos por etapa (contados pelo banco). */
export async function resumoDoDepartamento(supabase: SupabaseClient, orgId: string, sectorId: string) {
  const { data: funis } = await supabase
    .from("crm_pipelines")
    .select("id, name")
    .eq("organization_id", orgId)
    .eq("sector_id", sectorId)
    .eq("is_archived", false)
    .order("position");
  const vivos = (funis ?? []) as Array<{ id: string; name: string }>;
  if (vivos.length === 0) return [];
  const { data: etapas } = await supabase
    .from("crm_stages")
    .select("id, name, pipeline_id")
    .eq("organization_id", orgId)
    .in("pipeline_id", vivos.map((f) => f.id))
    .eq("is_archived", false)
    .eq("is_won", false)
    .eq("is_lost", false)
    .order("position");
  const contadas = await Promise.all(
    ((etapas ?? []) as Array<{ id: string; name: string; pipeline_id: string }>).map(async (etapa) => {
      const { count } = await supabase
        .from("crm_leads")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", orgId)
        .eq("stage_id", etapa.id)
        .eq("status", "open");
      return { ...etapa, abertos: count ?? 0 };
    }),
  );
  return vivos.map((funil) => {
    const dele = contadas.filter((e) => e.pipeline_id === funil.id);
    return { ...funil, etapas: dele, abertos: dele.reduce((soma, e) => soma + e.abertos, 0) };
  });
}
