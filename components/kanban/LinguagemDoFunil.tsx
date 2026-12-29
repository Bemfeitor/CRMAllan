"use client";
import { createContext, useCallback, useContext, type ReactNode } from "react";

import { useT } from "@/hooks/i18n/useT";
import { naLinguagemDoFunil } from "@/lib/kanban/linguagem-de-atendimento";

/** Sem provider, o funil vende: é o que toda tela supunha antes de haver departamento. */
const FunilVende = createContext(true);

export function LinguagemDoFunil({ vende, children }: { vende: boolean; children: ReactNode }) {
  return <FunilVende.Provider value={vende}>{children}</FunilVende.Provider>;
}

/** `false` no funil de um departamento de atendimento: nada de valor, venda ou perda. */
export function useFunilVende(): boolean {
  return useContext(FunilVende);
}

/** O `useT` do funil: troca a palavra de venda pela de atendimento e só então traduz. */
export function useTDoFunil(): (texto: string) => string {
  const t = useT();
  const vende = useFunilVende();
  return useCallback((texto: string) => t(naLinguagemDoFunil(texto, vende)), [t, vende]);
}
