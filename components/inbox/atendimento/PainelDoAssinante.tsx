"use client";

/**
 * O CLIENTE NUMA OLHADA: situação do financeiro, da conexão e uma análise curta do contrato.
 *
 * Só mostra o que foi lido. Fonte que não respondeu, ou que ainda não foi ligada, aparece como
 * "Sem leitura": o atendente não pode dizer ao cliente que está tudo bem por falta de dado.
 */

import { useEffect, useId, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";

import { Button } from "@/components/ui/button";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import type { Assinante } from "@/lib/isp/assinante";
import { sessaoNaHora, type Bloqueio } from "@/lib/isp/ficha";
import {
  analisar, CONFIANCA, INTERNET_NO_IXC, MUITAS_QUEDAS, nivelDoSinal, qualidadeDoWifi, resumoFinanceiro, type Nivel, type Painel,
} from "@/lib/isp/painel";
import { cn } from "@/lib/utils";

interface Props {
  copiloto?: (p:Painel|undefined,id:string,agora:number,reler:()=>void,confirmado:boolean,pendente:boolean)=>ReactNode;
  compacto?:boolean;
  mensagem?:string|null;
  chave: readonly unknown[];
  cliente: Assinante["cliente"];
  contratos: Assinante["contratos"];
  faturas: Assinante["faturas"];
  bloqueios: Record<string, Bloqueio>;
  hoje: string;
  consultar: (contrato: string, signal: AbortSignal) => Promise<Painel>;
}

const COR: Record<Nivel, string> = { bom: "bg-success", atencao: "bg-warning", ruim: "bg-error", neutro: "bg-text-muted" };
const AVISO: Record<Nivel, string> = {
  bom: "border-success/40 bg-success-bg", atencao: "border-warning/40 bg-warning-bg",
  ruim: "border-error/40 bg-error-bg", neutro: "border-border bg-background",
};

const Ponto = ({ nivel }: { nivel: Nivel }) => <span aria-hidden className={cn("mt-1 size-2 shrink-0 rounded-full", COR[nivel])} />;

function Quadro({ titulo, children }: { titulo: string; children: ReactNode }) {
  const t = useT();
  return (
    <table className="w-full table-fixed border-collapse text-xs">
      <thead>
        <tr className="border-b border-border text-left text-text-muted">
          <th scope="col" className="w-1/2 py-1.5 pr-2 font-semibold">{titulo}</th>
          <th scope="col" className="py-1.5 font-semibold">{t("Situação")}</th>
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

function Linha({ nome, nivel, detalhe, children }: { nome: string; nivel?: Nivel; detalhe?: string | null; children: ReactNode }) {
  return (
    <tr className="border-b border-border align-top last:border-b-0">
      <th scope="row" className="py-1.5 pr-2 text-left font-normal text-text-muted">{nome}</th>
      <td className="break-words py-1.5 font-medium">
        <span className="flex items-start gap-1.5">
          {nivel && <Ponto nivel={nivel} />}
          <span className="min-w-0">{children}{detalhe && <span className="block font-normal text-text-muted">{detalhe}</span>}</span>
        </span>
      </td>
    </tr>
  );
}

export function PainelDoAssinante({ chave, cliente, contratos, faturas, bloqueios, hoje, consultar, copiloto,compacto,mensagem }: Props) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const campo = useId();
  // Nulo é o provedor não ter devolvido a lista.
  const todos = contratos ?? [];
  const ativos = todos.filter((c) => c.status === "ativo");
  const opcoes = ativos.length > 0 ? ativos : todos;
  const [escolha, setEscolha] = useState<string | null>(null);
  const contrato = opcoes.find((c) => c.id === escolha) ?? opcoes[0];

  const leitura = useQuery({
    queryKey: [...chave, "painel", contrato?.id],
    enabled: !!contrato,
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: ({ signal }) => consultar(contrato!.id, signal),
  });
  useEffect(()=>{
    if(!mensagem||!contrato||!leitura.dataUpdatedAt||Date.now()-leitura.dataUpdatedAt<60000)return;
    void leitura.refetch();
  },[mensagem,contrato?.id]);
  // As leituras envelhecem com a tela aberta: "Online" de uma hora atrás não pode continuar verde.
  const [agora, setAgora] = useState(Date.now);
  useEffect(() => {
    const relogio = setInterval(() => setAgora(Date.now()), 30_000);
    return () => clearInterval(relogio);
  }, []);
  const quando = Math.max(agora, leitura.dataUpdatedAt);

  const dia = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(idioma, { timeZone: "UTC" }) : t("sem data"));
  const hora = (iso: string) => new Date(iso).toLocaleString(idioma, { dateStyle: "short", timeStyle: "short" });
  const dinheiro = (cents: number) => (cents / 100).toLocaleString(idioma, { style: "currency", currency: "BRL" });

  const p = leitura.data;
  const semLeitura = leitura.isFetching ? t("Consultando…") : t("Sem leitura");
  const internet = p && (p.internet === "bloqueada" && contrato && bloqueios[contrato.id]
    ? (`bloqueio_${bloqueios[contrato.id]!}` as const) : p.internet);
  const f = contrato && faturas ? resumoFinanceiro(faturas.itens, p?.pagas ?? null, contrato.id, hoje) : null;
  const incompleta = !!faturas && faturas.total > faturas.itens.length;
  const sessao = p ? sessaoNaHora(p.rede, p.consulta, quando) : null;
  const wifi = p ? qualidadeDoWifi(p.wifi, quando) : null;
  const analise = p ? analisar(p, quando) : null;
  const geral: Nivel = f && f.vencidas > 0 && analise?.nivel !== "ruim" ? "atencao" : analise?.nivel ?? "neutro";

  return (
    <section aria-label={t("Resumo do assinante")} className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-3 text-sm text-text">
      <div className="flex flex-wrap items-start gap-2">
        <span className="pt-0.5"><Ponto nivel={geral} /></span>
        <div className="min-w-36 flex-1">
          <h3 className="break-words font-semibold">{cliente.nome || t("Sem nome no cadastro")}</h3>
          <p className="text-xs text-text-muted">{cliente.documento}</p>
          {contrato && opcoes.length === 1 && (
            <p className="break-words text-xs text-text-muted">{t("Contrato")} {contrato.id} · {contrato.plano || t("Plano não informado")}</p>
          )}
        </div>
        <Button size="sm" variant="ghost" disabled={!contrato || leitura.isFetching} onClick={() => void leitura.refetch()}>
          {leitura.isFetching ? t("Atualizando…") : compacto ? "Atualizar diagnóstico" : t("Atualizar")}
        </Button>
      </div>
      {contrato && opcoes.length > 1 && (
        <label htmlFor={campo} className="text-xs">
          <span className="font-medium">{t("Contrato")}</span>
          <select
            id={campo} value={copiloto&&escolha!==contrato.id?"":contrato.id} onChange={(e) => setEscolha(e.target.value)}
            className="mt-1 block w-full min-w-0 rounded-md border border-border bg-background p-2"
          >
            {copiloto&&<option disabled value="">Confirmar contrato · prévia #{contrato.id}</option>}
            {opcoes.map((c) => <option key={c.id} value={c.id}>#{c.id} · {c.plano || t("Plano não informado")}</option>)}
          </select>
        </label>
      )}

      {contrato&&copiloto?.(leitura.isError?undefined:p,contrato.id,quando,()=>void leitura.refetch(),contrato.status==="ativo"&&(opcoes.length===1||escolha===contrato.id),leitura.isFetching)}
      {!compacto&&<>
      {leitura.isError && (
        <p role="alert" className="rounded-md border border-warning/40 bg-warning-bg p-2 text-xs text-warning-fg">
          {t("O sistema do provedor não respondeu. Tente de novo em instantes.")}
        </p>
      )}

      {!contrato && (
        <p role="status" className="text-xs text-text-muted">
          {t(contratos ? "Nenhum contrato no cadastro." : "O provedor não devolveu esta parte. Atualize a consulta antes de informar o cliente.")}
        </p>
      )}
      {contrato && (
        <>
          <Quadro titulo={t("Financeiro")}>
            <Linha nome={t("Mensalidade")}>{f?.mensalidade_cents != null ? dinheiro(f.mensalidade_cents) : semLeitura}</Linha>
            <Linha
              nome={t("Última fatura")} nivel={f?.ultima ? (f.ultima.paga ? "bom" : "ruim") : undefined}
              detalhe={f?.ultima ? (f.ultima.paga_em ? `${t("Paga em")} ${dia(f.ultima.paga_em)}` : `${t("Vencimento")} ${dia(f.ultima.vencimento)}`) : null}
            >
              {f?.ultima ? (f.ultima.paga ? t("Paga") : t("Em atraso")) : semLeitura}
            </Linha>
            <Linha nome={t("Próximo vencimento")}>{f?.proximo ? dia(f.proximo) : !f ? semLeitura : t("Sem fatura a vencer")}</Linha>
            <Linha
              nome={t("Faturas em atraso")} nivel={!f || (incompleta && f.vencidas === 0) ? undefined : f.vencidas > 0 ? "ruim" : "bom"}
              detalhe={f && f.vencidas > 0 ? dinheiro(f.vencidas_cents) : null}
            >
              {!f ? semLeitura : f.vencidas > 0 ? `${f.vencidas}${incompleta ? "+" : ""}` : incompleta ? t("Confira na aba Financeiro") : t("Nenhuma")}
            </Linha>
            <Linha nome={t("Internet no IXC")} nivel={internet ? INTERNET_NO_IXC[internet].nivel : undefined}>
              {internet ? t(INTERNET_NO_IXC[internet].rotulo) : semLeitura}
            </Linha>
            <Linha
              nome={t("Desbloqueio de confiança")} nivel={p?.confianca ? CONFIANCA[p.confianca.situacao].nivel : undefined}
              detalhe={p?.confianca?.ultima ? `${t("Último em")} ${dia(p.confianca.ultima)}` : null}
            >
              {p?.confianca ? t(CONFIANCA[p.confianca.situacao].rotulo) : semLeitura}
            </Linha>
          </Quadro>

          <Quadro titulo={t("Diagnóstico da conexão")}>
            <Linha
              nome={t("Internet")} nivel={sessao === "online" ? "bom" : sessao === "offline" ? "ruim" : undefined}
              detalhe={p?.rede?.atualizacao ? `${sessao === "offline" ? `${t("Último registro no IXC em")} ` : ""}${hora(p.rede.atualizacao)}` : null}
            >
              {sessao === "online" ? t("Online") : sessao === "offline" ? t("Offline") : semLeitura}
            </Linha>
            <Linha
              nome={t("Potência óptica")} nivel={p?.rede?.rx != null ? nivelDoSinal(p.rede, quando) : undefined}
              detalhe={p?.rede?.rx != null ? (p.rede.sinal_em ? hora(p.rede.sinal_em) : t("Sem a hora da leitura")) : null}
            >
              {p?.rede?.rx != null ? `${p.rede.rx.toLocaleString(idioma)} dBm` : semLeitura}
            </Linha>
            <Linha nome={t("Qualidade do Wi-Fi")} nivel={wifi?.nivel} detalhe={p?.wifi?.fracos ? `${p.wifi.fracos} ${t("com sinal fraco")}` : null}>
              {wifi ? t(wifi.rotulo) : semLeitura}
            </Linha>
            <Linha nome={t("Dispositivos conectados")} detalhe={p?.wifi?.atualizado ? hora(p.wifi.atualizado) : null}>
              {p?.wifi ? p.wifi.dispositivos : semLeitura}
            </Linha>
            <Linha
              nome={t("Quedas nas últimas 24 horas")} nivel={p?.quedas ? (p.quedas.total >= MUITAS_QUEDAS ? "atencao" : "bom") : undefined}
              detalhe={p?.quedas ? [
                p.quedas.ultima ? `${t("Última em")} ${hora(p.quedas.ultima)}` : null,
                p.quedas.fonte === "leituras" ? t("Quedas de poucos minutos podem não aparecer.") : null,
              ].filter(Boolean).join(" · ") || null : null}
            >
              {p?.quedas ? p.quedas.total : semLeitura}
            </Linha>
            <Linha
              nome={t("Incidente na região")} nivel={p?.regiao ? (p.regiao.estado === "suspeita" ? "ruim" : "bom") : undefined}
              detalhe={p?.regiao ? `${p.regiao.fora} ${t("de")} ${p.regiao.vizinhos} ${t("vizinhos sem conexão")}` : null}
            >
              {p?.regiao ? (p.regiao.estado === "suspeita" ? t("Suspeita na mesma porta") : t("Nenhum identificado")) : semLeitura}
            </Linha>
            <Linha nome={t("Última atualização")}>{p ? hora(p.consulta) : semLeitura}</Linha>
          </Quadro>

          {analise && (
            <div className={cn("rounded-md border p-2 text-xs text-text", AVISO[analise.nivel])}>
              <p className="flex items-start gap-1.5 font-semibold"><Ponto nivel={analise.nivel} />{t("Análise automática")}</p>
              <ul className="mt-1 flex flex-col gap-1">{analise.frases.map((_, i) => <li key={i}>{t(analise.frases[i]!)}</li>)}</ul>
            </div>
          )}
        </>
      )}
      </>}
    </section>
  );
}
