/** O que `fn_painel_de_atendimento` (migration 9816) devolve, e as contas da tela. */
export interface LinhaDoPainel {
  em_andamento: number;
  em_espera: number;
  encerrados_hoje: number;
  /** Segundos; `null` = nada encerrado hoje. */
  tempo_medio_s: number | null;
}

export interface LinhaNomeada extends LinhaDoPainel {
  id: string | null;
  nome: string | null;
}

export interface NumerosDoPainel {
  em_espera: number;
  em_andamento: number;
  na_automacao: number;
  encerrados_hoje: { atendentes: number; automacao: number; outros: number };
  iniciados_hoje: number;
  espera_media_s: number | null;
  maior_espera_s: number | null;
  ultima_atividade: string | null;
}

export interface RespostaDoPainel extends NumerosDoPainel {
  meta_espera_min: number;
  atendentes: LinhaNomeada[];
  /** Vazio quando a organização não usa departamentos. */
  departamentos: LinhaNomeada[];
}

/** Do que está com a linha hoje, quanto já se encerrou (0 a 100). Sem nada, `null`. */
export function resolucaoDaLinha(linha: LinhaDoPainel): number | null {
  const total = linha.encerrados_hoje + linha.em_andamento;
  return total === 0 ? null : Math.round((linha.encerrados_hoje / total) * 100);
}

/**
 * Encerrados sobre iniciados no dia. Passa de 100% quando se fecha hoje o que veio
 * de ontem, e a tela para em 100: a barra diz "em dia", não uma façanha.
 */
export function resolucaoDoDia(numeros: NumerosDoPainel): number | null {
  if (numeros.iniciados_hoje === 0) return null;
  return Math.min(100, Math.round((totalEncerrado(numeros) / numeros.iniciados_hoje) * 100));
}

export function totalEncerrado({ encerrados_hoje: e }: NumerosDoPainel): number {
  return e.atendentes + e.automacao + e.outros;
}

/** Quem mais encerrou hoje; empate vai para o menor tempo médio. Ninguém encerrou, ninguém ganha. */
export function campeao(linhas: readonly LinhaNomeada[]): LinhaNomeada | null {
  const [primeira] = linhas
    .filter((l) => l.id !== null && l.encerrados_hoje > 0)
    .sort(
      (a, b) =>
        b.encerrados_hoje - a.encerrados_hoje || (a.tempo_medio_s ?? Infinity) - (b.tempo_medio_s ?? Infinity),
    );
  return primeira ?? null;
}

export const COLUNAS_DO_PAINEL = ["nome", "em_andamento", "em_espera", "encerrados_hoje", "resolucao", "tempo_medio_s"] as const;
export type ColunaDoPainel = (typeof COLUNAS_DO_PAINEL)[number];

/** Ordena sem mexer na lista original. Vazio vai para o fim nos dois sentidos. */
export function ordenarLinhas(
  linhas: readonly LinhaNomeada[],
  coluna: ColunaDoPainel,
  crescente: boolean,
): LinhaNomeada[] {
  const valor = (l: LinhaNomeada) => (coluna === "resolucao" ? resolucaoDaLinha(l) : l[coluna]);
  return [...linhas].sort((a, b) => {
    const [x, y] = [valor(a), valor(b)];
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    const ordem = typeof x === "string" ? x.localeCompare(String(y)) : x - Number(y);
    return crescente ? ordem : -ordem;
  });
}

/** "45 s", "12 min", "1 h 05 min". */
export function duracao(segundos: number | null): string | null {
  if (segundos === null) return null;
  const s = Math.max(0, Math.round(segundos));
  if (s < 60) return `${s} s`;
  const min = Math.floor(s / 60);
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;
}
