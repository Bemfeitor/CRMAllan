"use client";
import Link from "next/link";

import { useT } from "@/hooks/i18n/useT";
import type { DepartamentoDoFunil } from "@/lib/pipelines/departamentos-do-funil";
import { cn } from "@/lib/utils";

/**
 * As abas de departamento de CRM e Funis. São links, e não estado: o recorte
 * fica no endereço, sobrevive ao recarregar e se compartilha.
 */
export function SeletorDeDepartamento({
  departamentos,
  atual,
  caminho,
}: {
  departamentos: DepartamentoDoFunil[];
  atual: string | null;
  /** O endereço da tela, com a query que não é do departamento. */
  caminho: string;
}) {
  const t = useT();
  if (departamentos.length === 0) return null;
  const juncao = caminho.includes("?") ? "&" : "?";
  const abas = [
    { id: null, nome: t("Todos os departamentos"), cor: null, href: caminho },
    ...departamentos.map((d) => ({
      id: d.id,
      nome: d.name,
      cor: d.color,
      href: `${caminho}${juncao}departamento=${d.id}`,
    })),
  ];
  return (
    <nav aria-label={t("Departamento")} className="flex flex-wrap gap-2" data-testid="seletor-de-departamento">
      {abas.map((aba) => (
        <Link
          key={aba.id ?? "todos"}
          href={aba.href}
          aria-current={aba.id === atual ? "page" : undefined}
          className={cn(
            "inline-flex min-h-9 items-center gap-2 rounded-full border px-3 text-sm transition-colors",
            aba.id === atual
              ? "border-primary bg-primary text-primary-foreground"
              : "border-border text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {aba.cor && (
            <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: aba.cor }} />
          )}
          {aba.nome}
        </Link>
      ))}
    </nav>
  );
}
