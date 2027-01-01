import { createContext } from "react";

import type { ModeloDoPainel } from "@/lib/inbox/modelo-do-painel";
import type { AbaDoTrilho } from "@/lib/inbox/trilho-do-contato";

export interface ColunaDeAcoes {
  modelo: Exclude<ModeloDoPainel, "atual">;
  /** Onde a coluna desenha. Nulo até o painel montar. */
  alvo: HTMLElement | null;
  irPara: (aba: AbaDoTrilho) => void;
}

/** A coluna de ações do painel de atendimento. Ausente = o modelo de sempre, sem coluna. */
export const ColunaDeAcoesContext = createContext<ColunaDeAcoes | null>(null);
