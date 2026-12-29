import Link from "next/link";

import type { Idioma } from "@/lib/i18n/idiomas";
import { traduzir } from "@/lib/i18n/dicionario";

export interface FunilDoResumo {
  id: string;
  name: string;
  abertos: number;
  etapas: Array<{ id: string; name: string; abertos: number }>;
}

/** Os funis de um departamento na tela de CRM: quantos estão abertos em cada etapa. */
export function ResumoDoDepartamento({
  funis,
  atende,
  idioma,
}: {
  funis: FunilDoResumo[];
  atende: boolean;
  idioma: Idioma;
}) {
  const t = (texto: string) => traduzir(texto, idioma);
  if (funis.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-border p-4 text-sm text-muted-foreground">
        {t("Este departamento ainda não tem funil. Em Funis, crie um ou ligue um existente a ele.")}{" "}
        <Link href="/app/kanban?lista=1" className="underline">
          {t("Funis")}
        </Link>
      </p>
    );
  }
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {funis.map((funil) => (
        <li key={funil.id} className="rounded-md border border-border p-4">
          <div className="flex items-baseline justify-between gap-3">
            <Link href={`/app/pipelines/${funil.id}`} className="font-medium hover:underline">
              {funil.name}
            </Link>
            <span className="text-sm text-muted-foreground tabular-nums">
              {funil.abertos} {t(atende ? "atendimentos abertos" : "negócios abertos")}
            </span>
          </div>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
            {funil.etapas.map((etapa) => (
              <div key={etapa.id} className="flex justify-between gap-2">
                <dt className="truncate text-muted-foreground">{etapa.name}</dt>
                <dd className="tabular-nums">{etapa.abertos}</dd>
              </div>
            ))}
          </dl>
        </li>
      ))}
    </ul>
  );
}
