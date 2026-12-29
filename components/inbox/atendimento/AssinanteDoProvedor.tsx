"use client";

/**
 * O CLIENTE DO PROVEDOR na janela de atendimento: quem é, o que deve, o que pediu e como está a rede.
 *
 * Três momentos. Sem vínculo, a tela mostra o que o telefone achou no ERP e sempre o campo de CPF ou
 * CNPJ. Achado, o atendente confere e salva. Salvo, cada aba mostra o seu recorte da mesma consulta.
 * O documento digitado não é guardado, nem aqui nem no CRM.
 */

import { useContext, useId, useState, type FormEvent, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { FichaAssinante } from "@/components/inbox/FichaAssinante";
import { SecaoDaFichaContext } from "@/components/inbox/atendimento/TrilhoDoContato";
import type { CobrancaPronta } from "@/components/inbox/composer/CobrancaPronta";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/hooks/auth/AuthProvider";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { apiClient } from "@/lib/api/client";
import { ApiError } from "@/lib/api/types";
import { copyToClipboard } from "@/lib/clipboard";
import { documentoDoPagador } from "@/lib/cobranca/documento";
import {
  formatarDocumento, vencida, type Assinante, type Candidato, type Cobranca, type EstadoDoAssinante, type Fatura,
} from "@/lib/isp/assinante";
import type { Ficha } from "@/lib/isp/ficha";
import { Barcode, FileText, IdentificationCard, MagnifyingGlass, QrCode } from "@/lib/ui/icons";

/** Levam a cobrança ao compositor; quem envia é a pessoa. `false` = a conversa não aceita resposta agora. */
export interface EnviosDeCobranca {
  onCodigo: (cobranca: CobrancaPronta) => boolean;
  onFatura: (arquivos: File[]) => boolean;
}

interface Props {
  conversationId: string;
  contactId: string;
  revisao: number;
  envios?: EnviosDeCobranca;
}

const PRAZO_MS = 14_000;
const CARTAO = "flex flex-col gap-3 rounded-lg border border-border bg-surface p-3 text-sm text-text";

const CHAMADO: Record<string, string> = {
  novo: "Novo", pendente: "Pendente", em_andamento: "Em andamento", solucionado: "Solucionado", cancelado: "Cancelado", outro: "Sem status",
};
const ORDEM: Record<string, string> = {
  aberta: "Aberta", em_analise: "Em análise", encaminhada: "Encaminhada", assumida: "Assumida", agendada: "Agendada",
  reagendar: "Aguardando reagendamento", deslocamento: "Técnico a caminho", execucao: "Em execução", finalizada: "Finalizada", outro: "Sem status",
};
const CONTRATO = { ativo: "Contrato ativo", inativo: "Contrato inativo", outro: "Contrato em outra situação" } as const;
const INTERNET = { ativa: "Internet liberada", bloqueada: "Internet bloqueada", indefinida: "Internet sem situação clara" } as const;

const mensagemDe = (erro: unknown, padrao: string) =>
  erro instanceof ApiError && !erro.semEnvelope && erro.message ? erro.message : padrao;

function Cartao({ titulo, acao, children }: { titulo: string; acao?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={titulo} className={CARTAO}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{titulo}</h3>
        {acao}
      </div>
      {children}
    </section>
  );
}

function Achado({ c, salvando, onSalvar }: { c: Candidato; salvando: boolean; onSalvar: () => void }) {
  const t = useT();
  const ativos = c.contratos.filter((k) => k.status === "ativo");
  const outros = c.contratos.filter((k) => k.status !== "ativo");
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border bg-background p-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-words text-xs">
        <dt className="text-text-muted">{t("Titular")}</dt><dd className="font-semibold">{c.nome || t("Sem nome no cadastro")}</dd>
        <dt className="text-text-muted">{t("Documento")}</dt><dd>{c.documento || t("Não informado")}</dd>
      </dl>
      <div className="text-xs">
        <p className="font-medium">{t("Contratos ativos")} ({ativos.length})</p>
        {ativos.length > 0 ? (
          <ul className="mt-1 flex flex-col gap-2">
            {ativos.map((k) => <li key={k.id} className="border-l-2 border-accent pl-2">
              <span className="block font-medium">#{k.id} · {k.plano || t("Plano não informado")}</span>
              <span className="text-text-muted">{t(INTERNET[k.internet])}</span>
            </li>)}
          </ul>
        ) : <p className="text-text-muted">{t("Nenhum contrato ativo neste cadastro.")}</p>}
      </div>
      {outros.length > 0 && <details className="text-xs">
        <summary className="cursor-pointer font-medium">{t("Outros contratos")} ({outros.length})</summary>
        <ul className="mt-2 flex flex-col gap-2">
          {outros.map((k) => <li key={k.id} className="border-l-2 border-border pl-2">
            <span className="block">#{k.id} · {k.plano || t("Plano não informado")}</span>
            <span className="text-text-muted">{t(CONTRATO[k.status])}</span>
          </li>)}
        </ul>
      </details>}
      <Button size="sm" className="self-end" disabled={salvando} onClick={onSalvar}>
        {salvando ? t("Confirmando…") : t("Confirmar cliente e abrir ficha")}
      </Button>
    </li>
  );
}

function LinhaDaFatura({ f, dinheiro, dia, hoje, ocupada, semMeio, envios, onPedir }: {
  f: Fatura; dinheiro: (cents: number) => string; dia: (iso: string | null) => string; hoje: string; ocupada: boolean;
  /** O que dizer quando a fatura não traz Pix, boleto nem linha digitável. */
  semMeio: string;
  envios?: EnviosDeCobranca; onPedir: (f: Fatura, forma: "boleto" | "pix") => void;
}) {
  const t = useT();
  const atrasada = vencida(f.vencimento, hoje);
  const acao = "gap-1.5";
  const linha = f.linha_digitavel;
  return (
    <li className="flex flex-col gap-2 border-t border-border pt-3 first:border-t-0 first:pt-0">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-base font-semibold tabular-nums">{dinheiro(f.valor_cents)}</p>
          <p className="text-xs text-text-muted">{t("Vencimento")} {dia(f.vencimento)}{f.contrato ? ` · ${t("Contrato")} #${f.contrato}` : ""}</p>
        </div>
        <Badge variant={atrasada ? "destructive" : "secondary"} className="shrink-0 whitespace-nowrap">{atrasada ? t("Vencida") : t("Em aberto")}</Badge>
      </div>
      <div className="flex flex-wrap gap-2">
        {envios && f.boleto && (
          <Button size="sm" variant="outline" className={acao} disabled={ocupada} onClick={() => onPedir(f, "boleto")}>
            <FileText size={16} aria-hidden />{t("Enviar boleto")}
          </Button>
        )}
        {envios && f.pix && (
          <Button size="sm" variant="outline" className={acao} disabled={ocupada} onClick={() => onPedir(f, "pix")}>
            <QrCode size={16} aria-hidden />{t("Enviar Pix")}
          </Button>
        )}
        {linha && (
          <Button
            size="sm" variant="outline" className={acao}
            onClick={async () => {
              if (envios) {
                if (!envios.onCodigo({ tipo: "boleto", codigo: linha, fatura: f })) toast.error(t("Esta conversa não aceita resposta agora."));
              } else if (await copyToClipboard(linha)) toast.success(t("Linha digitável copiada."));
              else toast.error(t("Não foi possível copiar."));
            }}
          >
            <Barcode size={16} aria-hidden />{envios ? t("Enviar linha digitável") : t("Copiar linha digitável")}
          </Button>
        )}
        {!f.boleto && !f.pix && !linha && <p className="text-xs text-text-muted">{semMeio}</p>}
      </div>
    </li>
  );
}

export function AssinanteDoProvedor({ conversationId, contactId, revisao, envios }: Props) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const fuso = useAuth().activeOrg?.timezone ?? "America/Sao_Paulo";
  const campo = useId();
  const secao = useContext(SecaoDaFichaContext);
  const mostra = (...abas: (typeof secao)[]) => secao === "tudo" || abas.includes(secao);
  const cache = useQueryClient();
  const base = `/api/v1/conversations/${conversationId}/assinante`;
  const cabecalhos = { "x-isp-contato": contactId, "x-isp-revisao": String(revisao) };
  const opcoes = { headers: cabecalhos, timeoutMs: PRAZO_MS };

  // Começa em segundo plano assim que a conversa é aberta.
  const [aberta, setAberta] = useState(true);
  const pedida = aberta || (secao !== "tudo" && secao !== "nenhuma");
  if (pedida && !aberta) setAberta(true);

  const chave = ["isp-assinante", conversationId, contactId, revisao];
  const consulta = useQuery({
    queryKey: chave,
    enabled: pedida,
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => (await apiClient.get<{ data: EstadoDoAssinante }>(base, { ...opcoes, signal })).data,
  });

  // A cópia do CRM abre a ficha na hora, mas não traz Pix, boleto nem chamados. O provedor é consultado
  // quando isso vai ser usado: há conta vencida (ou não dá para saber), a aba foi aberta ou alguém pediu.
  const hoje = new Date().toLocaleDateString("en-CA", { timeZone: fuso });
  const copia = consulta.data?.estado === "identificado" && consulta.data.origem === "espelho" ? consulta.data.assinante : null;
  const podeDever = !!copia && (!copia.faturas || copia.faturas.total > copia.faturas.itens.length ||
    copia.faturas.itens.some((f) => vencida(f.vencimento, hoje)));
  const [atualizacaoPedida, setAtualizacaoPedida] = useState(false);
  const querAoVivo = consulta.data?.estado === "identificado" &&
    (atualizacaoPedida || podeDever || (!!copia && ["financeiro", "suporte", "tudo"].includes(secao)));
  const aoVivo = useQuery({
    // A leitura vale só para a ficha que a pediu: trocado o cliente, a do anterior não reaparece.
    queryKey: [...chave, "ao-vivo", consulta.dataUpdatedAt],
    enabled: querAoVivo,
    retry: false,
    staleTime: 2 * 60_000,
    gcTime: 0,
    refetchOnWindowFocus: false,
    queryFn: async ({ signal }) => (await apiClient.get<{ data: EstadoDoAssinante }>(`${base}?ao_vivo=1`, { ...opcoes, signal })).data,
  });

  const [documento, setDocumento] = useState("");
  const [invalido, setInvalido] = useState(false);
  const busca = useMutation({
    mutationFn: async (doc: string) =>
      (await apiClient.post<{ data: { candidatos: Candidato[] } }>(base, { documento: doc }, opcoes)).data.candidatos,
  });
  const salvar = useMutation({
    mutationFn: (recibo: string) => apiClient.put(base, { recibo }, opcoes),
    onSuccess: async () => {
      setDocumento("");
      busca.reset();
      toast.success(t("Identificação salva."));
      await cache.invalidateQueries({ queryKey: chave, exact: true });
    },
    onError: (e) => toast.error(mensagemDe(e, t("Não foi possível salvar. Tente de novo."))),
  });
  const alterar = useMutation({
    mutationFn: () => apiClient.delete(base, undefined, opcoes),
    onSuccess: () => cache.invalidateQueries({ queryKey: chave, exact: true }),
    onError: (e) => toast.error(mensagemDe(e, t("Não foi possível salvar. Tente de novo."))),
  });
  const segundaVia = useMutation({
    mutationFn: async ({ f, forma }: { f: Fatura; forma: "boleto" | "pix" }) =>
      (await apiClient.post<{ data: Cobranca }>(`${base}/cobranca`, { fatura: f.id, forma }, { ...opcoes, timeoutMs: 18_000 })).data,
    onError: (e) => toast.error(mensagemDe(e, t("O sistema do provedor não respondeu. Tente de novo em instantes."))),
  });

  // Callback no `mutate`, não no `useMutation`: ele morre com a tela. O compositor é um só na página, e
  // a resposta que chega depois de trocar de conversa poria a fatura de um cliente na mensagem de outro.
  const pedirSegundaVia = (f: Fatura, forma: "boleto" | "pix") => segundaVia.mutate({ f, forma }, {
    onSuccess: (c) => {
      if (!envios) return;
      const levou = c.forma === "pix"
        ? envios.onCodigo({ tipo: "pix", codigo: c.codigo, fatura: f })
        : envios.onFatura([new File([Uint8Array.from(atob(c.pdf), (b) => b.charCodeAt(0))], c.nome, { type: "application/pdf" })]);
      if (!levou) toast.error(t("Esta conversa não aceita resposta agora."));
    },
  });

  function identificar(e: FormEvent) {
    e.preventDefault();
    const limpo = documentoDoPagador(documento);
    setInvalido(!limpo);
    if (limpo) busca.mutate(limpo);
  }

  const hora = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(idioma, { dateStyle: "short", timeStyle: "short" }) : t("sem horário");
  // Dia civil do ERP: sem fuso, senão o vencimento recua um dia.
  const dia = (iso: string | null) => (iso ? new Date(`${iso}T00:00:00Z`).toLocaleDateString(idioma, { timeZone: "UTC" }) : t("sem data"));
  const dinheiro = (cents: number) => (cents / 100).toLocaleString(idioma, { style: "currency", currency: "BRL" });

  if (secao === "nenhuma" && !consulta.data) return null;
  if (!pedida) {
    return (
      <Cartao titulo={t("Assinante do provedor")}>
        <Button size="sm" variant="outline" className="self-start" onClick={() => setAberta(true)}>{t("Consultar assinante")}</Button>
      </Cartao>
    );
  }
  if (consulta.isPending) return <p role="status" className={CARTAO}>{t("Consultando o sistema do provedor…")}</p>;

  // O vínculo aponta para um cadastro que saiu do ERP: a cópia ainda o conhece, e só a consulta ao vivo descobre.
  const sumiu = [consulta.error, aoVivo.error].some((e) => e instanceof ApiError && e.code === "isp_subscriber_not_found");
  const estado = sumiu ? undefined : aoVivo.data ?? consulta.data;
  if (estado?.estado !== "identificado") {
    const sugestoes = estado?.sugestoes ?? [];
    const achadosPeloDocumento = busca.data;
    const lista = achadosPeloDocumento ?? sugestoes;
    // O vínculo existe, mas o ERP não respondeu: pedir o CPF de novo trocaria um cliente já confirmado.
    if (consulta.isError && !sumiu) {
      return (
        <Cartao titulo={t("Cliente")}>
          <p role="alert" className="text-xs">{mensagemDe(consulta.error, t("O sistema do provedor não respondeu. Tente de novo em instantes."))}</p>
          <Button size="sm" variant="outline" className="self-start" onClick={() => void consulta.refetch()}>{t("Tentar de novo")}</Button>
        </Cartao>
      );
    }
    return (
      <Cartao titulo={lista.length > 0 ? t("Confirme o cliente") : t("Cliente não identificado")}>
        {!achadosPeloDocumento && sugestoes.length > 0 && (
          <p className="text-xs text-text-muted">{t("Este número está no cadastro do provedor. Confira com o cliente antes de salvar.")}</p>
        )}
        {achadosPeloDocumento && achadosPeloDocumento.length > 0 && (
          <p className="text-xs text-text-muted">{t("Documento localizado. Confirme o titular para abrir a ficha financeira e de suporte.")}</p>
        )}
        {sugestoes.length === 0 && !achadosPeloDocumento && (
          <p className="text-xs text-text-muted">
            {t("O número desta conversa não localizou um assinante. Peça o CPF ou CNPJ do titular para ver faturas, chamados e conexão.")}
          </p>
        )}
        {estado?.estado === "nao_identificado" && !estado.respondeu && (
          <p role="note" className="rounded-md border border-warning/40 bg-warning-bg p-2 text-xs text-warning-fg">
            {t("O sistema do provedor (IXC) não respondeu. Se ele ainda não foi ligado ao CRM, avise quem administra.")}
          </p>
        )}
        {lista.length > 0 && (
          <ul className="flex flex-col gap-2">
            {lista.map((c) => <Achado key={c.recibo} c={c} salvando={salvar.isPending} onSalvar={() => salvar.mutate(c.recibo)} />)}
          </ul>
        )}
        {achadosPeloDocumento?.length === 0 && (
          <p role="alert" className="text-xs text-destructive">{t("Nenhum assinante com este documento. Confira os números com o cliente.")}</p>
        )}
        {achadosPeloDocumento && achadosPeloDocumento.length > 0 ? (
          <Button size="sm" variant="outline" className="self-start" onClick={() => { busca.reset(); setDocumento(""); }}>
            {t("Buscar outro documento")}
          </Button>
        ) : <form onSubmit={identificar} autoComplete="off" className="flex flex-col gap-2">
          <label htmlFor={campo} className="text-xs font-medium">{t("Informe o CPF ou CNPJ")}</label>
          <Input
            id={campo} value={documento} maxLength={18} placeholder="000.000.000-00" autoComplete="off" spellCheck={false}
            aria-invalid={invalido} aria-describedby={`${campo}-erro`}
            onChange={(e) => { setDocumento(formatarDocumento(e.target.value)); setInvalido(false); if (busca.data || busca.error) busca.reset(); }}
          />
          <p id={`${campo}-erro`} role="alert" className="text-xs text-destructive empty:hidden">
            {invalido ? t("CPF ou CNPJ inválido. Confira os números.")
              : busca.isError ? mensagemDe(busca.error, t("O sistema do provedor não respondeu. Tente de novo em instantes.")) : ""}
          </p>
          <Button type="submit" size="sm" className="gap-1.5" disabled={busca.isPending || documento.trim() === ""}>
            <MagnifyingGlass size={16} aria-hidden />
            {busca.isPending ? t("Procurando…") : t("Identificar cliente")}
          </Button>
        </form>}
      </Cartao>
    );
  }

  const a: Assinante = estado.assinante;
  const daCopia = estado.origem === "espelho";
  const buscando = daCopia && aoVivo.isFetching;
  const vencidas = a.faturas?.itens.filter((f) => vencida(f.vencimento, hoje)).length ?? 0;
  const falhou = buscando
    ? <p role="status" className="text-xs text-text-muted">{t("Buscando no sistema do provedor…")}</p>
    : <p role="alert" className="text-xs">{t("O provedor não devolveu esta parte. Atualize a consulta antes de informar o cliente.")}</p>;
  const semMeio = t(!daCopia ? "Sem boleto nem Pix registrado no ERP." : buscando ? "Buscando Pix e boleto…" : "Atualize para buscar o Pix e o boleto.");
  const atualizar = (
    <Button size="sm" variant="ghost" disabled={aoVivo.isFetching} onClick={() => { if (querAoVivo) void aoVivo.refetch(); else setAtualizacaoPedida(true); }}>
      {aoVivo.isFetching ? t("Atualizando…") : t("Atualizar")}
    </Button>
  );

  return (
    <div className="flex flex-col gap-3">
      <section aria-label={t("Cliente identificado")} className={CARTAO}>
        <div className="flex items-start gap-2">
          <IdentificationCard size={20} aria-hidden className="mt-0.5 shrink-0 text-accent" />
          <div className="min-w-0 flex-1">
            <p className="break-words font-semibold">{a.cliente.nome || t("Sem nome no cadastro")}</p>
            <p className="text-xs text-text-muted">{a.cliente.documento}</p>
          </div>
          <Badge variant="secondary" className="shrink-0 whitespace-nowrap">{t("Identificado")}</Badge>
        </div>
        {mostra("cliente") && (
          <Button size="sm" variant="outline" className="self-start" disabled={alterar.isPending} onClick={() => alterar.mutate()}>
            {t("Alterar cliente")}
          </Button>
        )}
      </section>

      {aoVivo.isError && (
        <p role="alert" className="rounded-md border border-warning/40 bg-warning-bg p-2 text-xs text-warning-fg">
          {t("O sistema do provedor não respondeu agora. Os dados abaixo são de")} {hora(a.consulta)}.
        </p>
      )}

      {mostra("financeiro") && (
        <Cartao titulo={t("Faturas em aberto")} acao={atualizar}>
          {!a.faturas ? falhou : a.faturas.itens.length === 0 ? (
            <p className="text-xs text-text-muted">{t("Não há faturas em aberto.")}</p>
          ) : (
            <>
              {vencidas > 0 && <p className="text-xs font-medium text-destructive">{vencidas} {vencidas === 1 ? t("fatura vencida") : t("faturas vencidas")}</p>}
              <ul className="flex flex-col gap-3">
                {a.faturas.itens.map((f) => (
                  <LinhaDaFatura
                    key={f.id} f={f} dinheiro={dinheiro} dia={dia} hoje={hoje} ocupada={segundaVia.isPending} semMeio={semMeio} envios={envios}
                    onPedir={pedirSegundaVia}
                  />
                ))}
              </ul>
              {a.faturas.total > a.faturas.itens.length && (
                <p className="text-xs text-text-muted">{t("Mostrando as primeiras")} {a.faturas.itens.length} {t("de")} {a.faturas.total}.</p>
              )}
            </>
          )}
        </Cartao>
      )}

      {mostra("suporte") && (
        <>
          <Cartao titulo={t("Chamados no provedor")} acao={atualizar}>
            {!a.chamados ? falhou : a.chamados.length === 0 ? <p className="text-xs text-text-muted">{t("Nenhum chamado registrado.")}</p> : (
              <ul className="flex flex-col gap-3">
                {a.chamados.map((c) => (
                  <li key={c.id} className="flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="break-words font-medium">{c.titulo || `#${c.id}`}</p>
                      <p className="text-text-muted">{c.protocolo || `#${c.id}`} · {hora(c.aberto_em)}</p>
                    </div>
                    <Badge variant="secondary" className="shrink-0 whitespace-nowrap">{t(CHAMADO[c.status]!)}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Cartao>
          <Cartao titulo={t("Ordens de serviço")}>
            {!a.ordens ? falhou : a.ordens.length === 0 ? <p className="text-xs text-text-muted">{t("Nenhuma ordem de serviço.")}</p> : (
              <ul className="flex flex-col gap-3">
                {a.ordens.map((o) => (
                  <li key={o.id} className="flex items-start justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <p className="font-medium">#{o.id}</p>
                      <p className="text-text-muted">{t("Aberta em")} {hora(o.aberta_em)}{o.agenda ? ` · ${t("Visita em")} ${hora(o.agenda)}` : ""}</p>
                    </div>
                    <Badge variant="secondary" className="shrink-0 whitespace-nowrap">{t(ORDEM[o.status]!)}</Badge>
                  </li>
                ))}
              </ul>
            )}
          </Cartao>
        </>
      )}

      {/* Montada sempre: trocar de aba não pode refazer a consulta nem perder o contrato escolhido. */}
      <div hidden={!mostra("cliente", "rede", "incidentes")}>
        <FichaAssinante
          automatico
          consultar={async (id, signal) =>
            (await apiClient.get<{ data: Ficha }>(`/api/v1/conversations/${conversationId}/instalacao`, {
              signal, timeoutMs: PRAZO_MS, headers: { ...cabecalhos, ...(id ? { "x-isp-contrato": id } : {}) },
            })).data}
        />
      </div>
      <p className="text-xs text-text-muted">{t("Dados do IXC em")} {hora(a.consulta)} · {t("somente leitura")}</p>
    </div>
  );
}
