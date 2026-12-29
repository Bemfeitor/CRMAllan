"use client";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { iniciaisDe } from "@/components/agenda/paleta";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import {
  campeao,
  duracao,
  ordenarLinhas,
  resolucaoDaLinha,
  resolucaoDoDia,
  totalEncerrado,
  type ColunaDoPainel,
  type LinhaNomeada,
  type RespostaDoPainel,
} from "@/lib/atendimento/numeros-do-painel";
import { useLocaleDeData } from "@/hooks/i18n/useLocaleDeData";
import { CaretDown, CaretUp, Trophy } from "@/lib/ui/icons";
import { cn } from "@/lib/utils";

/** Cinco pessoas e "Outros": além disso a rosca vira confete. */
const CORES = ["#257de0", "#f47230", "#00a888", "#d28e05", "#e24d8b"];
const COR_DOS_OUTROS = "#7a7a7a";

function Foto({ nome, className }: { nome: string; className?: string }) {
  return (
    <Avatar className={cn("size-8", className)}>
      <AvatarFallback className="text-xs">{iniciaisDe(nome)}</AvatarFallback>
    </Avatar>
  );
}

function Cartao({
  titulo,
  valor,
  apoio,
  className,
}: {
  titulo: string;
  valor: number;
  apoio: React.ReactNode;
  className: string;
}) {
  return (
    <section className={cn("flex flex-col justify-between gap-2 rounded-lg p-4 text-white", className)}>
      <h2 className="text-sm font-medium">{titulo}</h2>
      <p className="text-4xl leading-none font-semibold tabular-nums">{valor}</p>
      <div className="text-xs">{apoio}</div>
    </section>
  );
}

function Medida({ titulo, valor, alerta }: { titulo: string; valor: string; alerta?: boolean }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{titulo}</dt>
      <dd className={cn("text-lg font-semibold tabular-nums", alerta && "text-error-fg")}>{valor}</dd>
    </div>
  );
}

function Barra({ valor, rotulo }: { valor: number; rotulo: string }) {
  return (
    <span
      role="progressbar"
      aria-label={rotulo}
      aria-valuenow={valor}
      aria-valuemin={0}
      aria-valuemax={100}
      className="block h-2 min-w-16 flex-1 overflow-hidden rounded-full bg-muted"
    >
      <span className="block h-full rounded-full bg-primary" style={{ width: `${valor}%` }} />
    </span>
  );
}

function Tabela({ linhas, titulo, semNome }: { linhas: LinhaNomeada[]; titulo: string; semNome: string }) {
  const t = useT();
  const [ordem, setOrdem] = useState<{ coluna: ColunaDoPainel; crescente: boolean }>({
    coluna: "em_andamento",
    crescente: false,
  });
  const colunas: Array<[ColunaDoPainel, string]> = [
    ["nome", titulo],
    ["em_andamento", t("Em andamento")],
    ["em_espera", t("Em espera")],
    ["encerrados_hoje", t("Encerrados hoje")],
    ["resolucao", t("Resolução")],
    ["tempo_medio_s", t("Tempo médio")],
  ];
  if (linhas.length === 0) {
    return <p className="p-6 text-center text-sm text-muted-foreground">{t("Nenhum atendimento hoje.")}</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-sm">
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            {colunas.map(([coluna, rotulo]) => {
              const ativa = ordem.coluna === coluna;
              return (
                <th
                  key={coluna}
                  scope="col"
                  className="p-0 font-medium"
                  aria-sort={ativa ? (ordem.crescente ? "ascending" : "descending") : "none"}
                >
                  <button
                    type="button"
                    className="flex min-h-9 w-full items-center gap-1 px-3 hover:text-foreground"
                    onClick={() => setOrdem({ coluna, crescente: ativa ? !ordem.crescente : coluna === "nome" })}
                  >
                    {rotulo}
                    {ativa && (ordem.crescente ? <CaretUp size={12} aria-hidden /> : <CaretDown size={12} aria-hidden />)}
                  </button>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {ordenarLinhas(linhas, ordem.coluna, ordem.crescente).map((linha) => {
            const nome = linha.nome ?? semNome;
            const resolucao = resolucaoDaLinha(linha);
            return (
              <tr key={linha.id ?? "sem"} className="border-t border-border">
                <th scope="row" className="px-3 py-2 text-left font-medium">
                  <span className="flex items-center gap-2">
                    <Foto nome={nome} />
                    {nome}
                  </span>
                </th>
                <td className="px-3 py-2 tabular-nums">{linha.em_andamento}</td>
                <td className="px-3 py-2 tabular-nums">{linha.em_espera}</td>
                <td className="px-3 py-2 tabular-nums">{linha.encerrados_hoje}</td>
                <td className="px-3 py-2">
                  {resolucao === null ? (
                    "—"
                  ) : (
                    <span className="flex items-center gap-2">
                      <Barra valor={resolucao} rotulo={`${t("Resolução")}: ${nome}`} />
                      <span className="w-10 text-right tabular-nums">{resolucao}%</span>
                    </span>
                  )}
                </td>
                <td className="px-3 py-2 tabular-nums">{duracao(linha.tempo_medio_s) ?? "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Campeao({ titulo, linha }: { titulo: string; linha: LinhaNomeada | null }) {
  const t = useT();
  return (
    <section className="flex items-center gap-3 rounded-lg border border-border bg-surface p-4">
      <Trophy size={24} weight="fill" className="shrink-0 text-warning-fg" aria-hidden />
      <div className="min-w-0">
        <h2 className="text-xs text-muted-foreground">{titulo}</h2>
        {linha?.nome ? (
          <p className="truncate text-sm">
            <span className="font-semibold">{linha.nome}</span> · {linha.encerrados_hoje} {linha.encerrados_hoje === 1 ? t("encerrado") : t("encerrados")}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">{t("Ninguém encerrou hoje ainda.")}</p>
        )}
      </div>
    </section>
  );
}

function Rosca({ atendentes, total }: { atendentes: LinhaNomeada[]; total: number }) {
  const t = useT();
  const comConversa = ordenarLinhas(atendentes, "em_andamento", false).filter((a) => a.em_andamento > 0);
  const cabe = comConversa.length <= CORES.length + 1 ? comConversa.length : CORES.length;
  const outros = comConversa.slice(cabe).reduce((soma, a) => soma + a.em_andamento, 0);
  // A cor é da pessoa (ordem do id), não da posição: subir na lista não troca a cor.
  const ids = comConversa.slice(0, cabe).map((a) => a.id).sort();
  const fatias = [
    ...comConversa.slice(0, cabe).map((a) => ({
      nome: a.nome ?? t("Atendente"),
      valor: a.em_andamento,
      cor: CORES[ids.indexOf(a.id)] ?? COR_DOS_OUTROS,
    })),
    ...(outros > 0 ? [{ nome: t("Outros"), valor: outros, cor: COR_DOS_OUTROS }] : []),
  ];
  const soma = fatias.reduce((s, f) => s + f.valor, 0);
  const inicios = fatias.map((_, i) => fatias.slice(0, i).reduce((s, f) => s + f.valor, 0));
  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <h2 className="text-sm font-semibold">{t("Em andamento por atendente")}</h2>
      {soma === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("Nenhuma conversa em andamento.")}</p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-4">
          <svg viewBox="0 0 42 42" className="size-32 shrink-0" role="img" aria-label={t("Em andamento por atendente")}>
            {fatias.map((fatia, i) => {
              const tamanho = (fatia.valor / soma) * 100;
              const folga = fatias.length > 1 ? 1 : 0;
              return (
                <circle
                  key={fatia.nome + i}
                  cx="21"
                  cy="21"
                  r="15.915"
                  fill="none"
                  stroke={fatia.cor}
                  strokeWidth="5"
                  strokeDasharray={`${Math.max(tamanho - folga, 0.5)} ${100 - Math.max(tamanho - folga, 0.5)}`}
                  strokeDashoffset={25 - ((inicios[i] ?? 0) / soma) * 100}
                >
                  <title>{`${fatia.nome}: ${fatia.valor}`}</title>
                </circle>
              );
            })}
            <text x="21" y="23.5" textAnchor="middle" className="fill-current text-[8px] font-semibold">
              {total}
            </text>
          </svg>
          <ul className="flex min-w-32 flex-1 flex-col gap-1 text-sm">
            {fatias.map((fatia, i) => (
              <li key={fatia.nome + i} className="flex items-center gap-2">
                <span aria-hidden className="size-2.5 rounded-full" style={{ backgroundColor: fatia.cor }} />
                <span className="min-w-0 flex-1 truncate">{fatia.nome}</span>
                <span className="tabular-nums">{fatia.valor}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

function Sobrecarregados({ atendentes }: { atendentes: LinhaNomeada[] }) {
  const t = useT();
  const lista = ordenarLinhas(atendentes, "em_andamento", false).filter((a) => a.em_andamento > 0).slice(0, 5);
  const maior = lista[0]?.em_andamento ?? 1;
  return (
    <section className="rounded-lg border border-border bg-surface p-4">
      <h2 className="text-sm font-semibold">{t("Mais sobrecarregados")}</h2>
      {lista.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("Nenhuma conversa em andamento.")}</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2 text-sm">
          {lista.map((a) => {
            const nome = a.nome ?? t("Atendente");
            return (
              <li key={a.id} className="flex items-center gap-2">
                <Foto nome={nome} className="size-7" />
                <span className="w-28 truncate">{nome}</span>
                <Barra valor={(a.em_andamento / maior) * 100} rotulo={nome} />
                <span className="w-6 text-right tabular-nums">{a.em_andamento}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** O painel da equipe: tudo sai de `/api/v1/conversations/painel`, a cada 15 segundos. */
export function NumerosDoAtendimento() {
  const t = useT();
  const locale = useLocaleDeData();
  const { activeOrg } = useAuth();
  const { data, error, isPending, dataUpdatedAt } = useQuery({
    queryKey: ["painel-de-atendimento", "numeros", activeOrg?.orgId],
    queryFn: () => apiClient.get<{ data: RespostaDoPainel }>("/api/v1/conversations/painel"),
    refetchInterval: 15_000,
    enabled: !!activeOrg,
  });

  if (error && !data) {
    return (
      <p className="text-sm text-muted-foreground" role="status">
        {error instanceof ApiError && error.status === 403
          ? t("Os números da equipe são vistos por gestores.")
          : t("Não deu para carregar os números agora.")}
      </p>
    );
  }
  if (isPending || !data) return <p className="text-sm text-muted-foreground">{t("Carregando…")}</p>;

  const n = data.data;
  const resolucao = resolucaoDoDia(n);
  const passou = (s: number | null) => s !== null && s > n.meta_espera_min * 60;
  const hora = (instante: string | number) =>
    new Date(instante).toLocaleTimeString(locale.code, {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: activeOrg?.timezone ?? undefined,
    });

  return (
    <div className="flex flex-col gap-4" data-testid="numeros-do-atendimento">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Cartao
          titulo={t("Em espera")}
          valor={n.em_espera}
          apoio={t("aguardando um atendente")}
          className="bg-emerald-700"
        />
        <Cartao titulo={t("Em andamento")} valor={n.em_andamento} apoio={t("no momento")} className="bg-blue-700" />
        <Cartao
          titulo={t("Encerrados hoje")}
          valor={totalEncerrado(n)}
          className="bg-teal-800"
          apoio={
            <span className="flex flex-wrap gap-x-3">
              <span>
                {t("Atendentes")}: {n.encerrados_hoje.atendentes}
              </span>
              <span>
                {t("Automação")}: {n.encerrados_hoje.automacao}
              </span>
              <span>
                {t("Outros")}: {n.encerrados_hoje.outros}
              </span>
            </span>
          }
        />
        <Cartao
          titulo={t("Na automação")}
          valor={n.na_automacao}
          apoio={t("sem atendente no comando")}
          className="bg-slate-700"
        />
      </div>

      <dl className="grid grid-cols-2 gap-4 rounded-lg border border-border bg-surface p-4 lg:grid-cols-4">
        <Medida titulo={t("Meta de espera")} valor={`${n.meta_espera_min} min`} />
        <Medida
          titulo={t("Espera atual (média)")}
          valor={duracao(n.espera_media_s) ?? "—"}
          alerta={passou(n.espera_media_s)}
        />
        <Medida titulo={t("Maior espera")} valor={duracao(n.maior_espera_s) ?? "—"} alerta={passou(n.maior_espera_s)} />
        <div>
          <dt className="text-xs text-muted-foreground">{t("Resolução do dia")}</dt>
          <dd className="flex items-center gap-2">
            <span className="text-lg font-semibold tabular-nums">{resolucao === null ? "—" : `${resolucao}%`}</span>
            {resolucao !== null && <Barra valor={resolucao} rotulo={t("Resolução do dia")} />}
          </dd>
          <dd className="text-xs text-muted-foreground">
            {n.iniciados_hoje} {t("iniciados")} · {totalEncerrado(n)} {totalEncerrado(n) === 1 ? t("encerrado") : t("encerrados")}
          </dd>
        </div>
      </dl>

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Campeao titulo={t("Atendente campeão do dia")} linha={campeao(n.atendentes)} />
            {n.departamentos.length > 0 && (
              <Campeao titulo={t("Departamento campeão do dia")} linha={campeao(n.departamentos)} />
            )}
          </div>
          <Tabs defaultValue="atendentes" className="rounded-lg border border-border bg-surface p-3">
            <TabsList>
              <TabsTrigger value="atendentes">{t("Atendentes")}</TabsTrigger>
              {n.departamentos.length > 0 && <TabsTrigger value="departamentos">{t("Departamentos")}</TabsTrigger>}
            </TabsList>
            <TabsContent value="atendentes">
              <Tabela linhas={n.atendentes} titulo={t("Atendente")} semNome={t("Atendente")} />
            </TabsContent>
            <TabsContent value="departamentos">
              <Tabela linhas={n.departamentos} titulo={t("Departamento")} semNome={t("Sem departamento")} />
            </TabsContent>
          </Tabs>
        </div>
        <div className="flex flex-col gap-4">
          <Rosca atendentes={n.atendentes} total={n.em_andamento} />
          <Sobrecarregados atendentes={n.atendentes} />
        </div>
      </div>

      <footer className="flex flex-wrap justify-between gap-2 rounded-lg bg-blue-800 px-4 py-2 text-xs text-white">
        <span>
          {t("Última atividade")}: {n.ultima_atividade ? hora(n.ultima_atividade) : t("nenhuma hoje")}
        </span>
        <span>
          {t("Atualizado às")} {hora(dataUpdatedAt)}
        </span>
      </footer>
    </div>
  );
}
