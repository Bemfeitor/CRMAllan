"use client";

/**
 * O CLIENTE DO PROVEDOR na ficha do atendimento: quem é, o que deve, o que pediu e como está a rede.
 *
 * O CPF ou CNPJ que o cliente escreve na conversa identifica sozinho: o servidor o lê e, com um titular só,
 * a ficha abre. O campo abaixo é para quando ele não foi escrito ou deixou dúvida.
 *
 * Três momentos. Sem vínculo, a tela mostra o que o telefone achou no ERP e sempre o campo de CPF ou
 * CNPJ. Achado, o atendente confere e salva. Salvo, cada aba mostra o seu recorte da mesma consulta.
 * O documento digitado não é guardado, nem aqui nem no CRM.
 */

import { useContext, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { AcoesDoAtendimento } from "./AcoesDoAtendimento";
import { ColunaDeAcoesContext } from "./coluna-de-acoes";
import {Copiloto} from "./Copiloto";
import type {Triagem} from "@/lib/isp/copiloto";
import { FichaLimpa } from "./FichaLimpa";
import { IncidentesExternos } from "./IncidentesExternos";
import { IncidentesLimpos } from "./IncidentesLimpos";
import { LateralLimpaContext } from "./lateral-limpa";
import { FichaAssinante } from "@/components/inbox/FichaAssinante";
import { PainelDoAssinante } from "@/components/inbox/atendimento/PainelDoAssinante";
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
  formatarDocumento, vencida, type Assinante, type Candidato, type Cobranca, type DocumentoNaConversa,
  type EstadoDoAssinante, type Fatura, type IdentificacaoAutomatica,
} from "@/lib/isp/assinante";
import { internetDoContrato, type Bloqueio, type Ficha } from "@/lib/isp/ficha";
import type { Painel } from "@/lib/isp/painel";
import { Barcode, FileText, IdentificationCard, MagnifyingGlass, QrCode } from "@/lib/ui/icons";

/** Levam a cobrança ao compositor; quem envia é a pessoa. `false` = a conversa não aceita resposta agora. */
export interface EnviosDeCobranca {
  onCodigo: (cobranca: CobrancaPronta) => boolean;
  onFatura: (arquivos: File[]) => boolean;
  onTexto?: (texto: string) => boolean;
}

interface Props {
  conversationId: string;
  contactId: string;
  revisao: number;
  /** Última mensagem do cliente: a conversa é relida na hora em que chega outra. */
  recebidaEm?: string | null;
  envios?: EnviosDeCobranca;
}

const PRAZO_MS = 14_000;
const ABAS_DA_INSTALACAO = ["cliente", "rede", "suporte"] as const;
const CARTAO = "flex flex-col gap-3 rounded-lg border border-border bg-surface p-3 text-sm text-text";

const CHAMADO: Record<string, string> = {
  novo: "Novo", pendente: "Pendente", em_andamento: "Em andamento", solucionado: "Solucionado", cancelado: "Cancelado", outro: "Sem status",
};
const ORDEM: Record<string, string> = {
  aberta: "Aberta", em_analise: "Em análise", encaminhada: "Encaminhada", assumida: "Assumida", agendada: "Agendada",
  reagendar: "Aguardando reagendamento", deslocamento: "Técnico a caminho", execucao: "Em execução", finalizada: "Finalizada", outro: "Sem status",
};
const CONTRATO = { ativo: "Contrato ativo", inativo: "Contrato inativo", outro: "Contrato em outra situação" } as const;
const PROCURA_MS = 8_000;
const ACOMPANHA_MS = 30_000;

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
              <span className="text-text-muted">{t(internetDoContrato(k))}</span>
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

export function AssinanteDoProvedor(props: Props) {
  const aba=useContext(SecaoDaFichaContext);
  const central=aba==="incidentes";
  const limpa=useContext(LateralLimpaContext);
  if (limpa) return <>
    <IncidentesLimpos key={props.conversationId+":"+props.revisao} id={props.conversationId} contato={props.contactId}
      revisao={String(props.revisao)} mensagem={props.recebidaEm} escrever={props.envios?.onTexto}/>
    <div className={central?"hidden":"contents"} hidden={central}><FichaDoProvedor {...props}/></div>
  </>;
  return <>
    {(central || ((aba==="inicio"||aba==="suporte") && props.recebidaEm)) &&
      <IncidentesExternos key={props.conversationId+":"+props.revisao} id={props.conversationId} contato={props.contactId}
        revisao={String(props.revisao)} mensagem={props.recebidaEm} compacto={!central}/>}
    <div className={central?"hidden":"contents"} hidden={central}><FichaDoProvedor {...props}/></div>
  </>;
}

function FichaDoProvedor({ conversationId, contactId, revisao, recebidaEm = null, envios }: Props) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const fuso = useAuth().activeOrg?.timezone ?? "America/Sao_Paulo";
  const campo = useId();
  const secao = useContext(SecaoDaFichaContext);
  // A coluna de ações fica à vista em qualquer aba: o painel que a alimenta não pode desmontar.
  const coluna = useContext(ColunaDeAcoesContext);
  const limpa = useContext(LateralLimpaContext);
  const mostra = (...abas: (typeof secao)[]) => secao === "tudo" || abas.includes(secao);
  const cache = useQueryClient();
  const base = `/api/v1/conversations/${conversationId}/assinante`;
  const cabecalhos = { "x-isp-contato": contactId, "x-isp-revisao": String(revisao) };
  const opcoes = { headers: cabecalhos, timeoutMs: PRAZO_MS };

  // Começa em segundo plano assim que a conversa é aberta.
  const [aberta, setAberta] = useState(true);
  const pedida = aberta || (secao !== "tudo" && secao !== "nenhuma");
  if (pedida && !aberta) setAberta(true);

  const [fichaVista, setFichaVista] = useState(false);
  if (!fichaVista && mostra(...(limpa ? (["cliente", "rede"] as const) : ABAS_DA_INSTALACAO))) setFichaVista(true);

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
  const intencao=useQuery({
    queryKey:[...chave,"copiloto",recebidaEm],enabled:!!recebidaEm&&secao!=="tudo"&&secao!=="nenhuma",
    staleTime:120000,gcTime:120000,retry:false,refetchOnWindowFocus:false,
    queryFn:async({signal})=>(await apiClient.get<{data:Triagem}>(base+"/copiloto",{...opcoes,signal,timeoutMs:4500})).data
  });
  const financeiro=!!intencao.data&&["financeiro","confianca","pagamento"].includes(intencao.data.tema);
  const querAoVivo = consulta.data?.estado === "identificado" &&
    (atualizacaoPedida || financeiro || podeDever || (!!copia && ["financeiro", "suporte", "tudo"].includes(secao)));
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

  // Sem identificação a conversa é relida em segundos; com ela, só para notar outro documento ou quem o agente achou.
  const identificado = consulta.data?.estado === "identificado";
  const chaveDoDocumento = [...chave, "documento"];
  const naConversa = useQuery<DocumentoNaConversa>({
    queryKey: [...chaveDoDocumento, recebidaEm],
    enabled: !consulta.isPending,
    retry: false,
    gcTime: 0,
    refetchInterval: (q) => (identificado || q.state.status === "error" ? ACOMPANHA_MS : PROCURA_MS),
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => (await apiClient.get<{ data: DocumentoNaConversa }>(`${base}/documento`, { ...opcoes, signal })).data,
  });
  const automatica = useMutation({
    // `em` só para a tela saber de qual mensagem é o resultado: o servidor relê a conversa.
    mutationFn: async (_em: string) =>
      (await apiClient.post<{ data: IdentificacaoAutomatica }>(`${base}/documento`, {}, opcoes)).data,
    retry: 1,
    retryDelay: 4_000,
    onSuccess: async (r) => {
      if (r.resultado === "identificado") {
        busca.reset();
        toast.success(t("Cliente identificado pelo documento informado na conversa."));
      }
      if (r.resultado === "identificado" || r.resultado === "nada") await cache.invalidateQueries({ queryKey: chaveDoDocumento });
    },
  });
  const { em, pendente, aguardar_agente: aguardarAgente, vinculado_em: vinculadoEm } = naConversa.data ?? {};
  const tentado = useRef<string | null>(null);
  const { mutate: identificarSozinho } = automatica;
  useEffect(() => {
    if (!em || !pendente || aguardarAgente || tentado.current === em) return;
    tentado.current = em;
    identificarSozinho(em);
  }, [em, pendente, aguardarAgente, identificarSozinho]);

  // O agente, ou outra pessoa, também identifica: a ficha aberta acompanha.
  const visto = useRef<string | null | undefined>(undefined);
  const chaveDaFicha = chave.join(":");
  useEffect(() => {
    if (vinculadoEm === undefined || visto.current === vinculadoEm) return;
    const primeira = visto.current === undefined;
    visto.current = vinculadoEm;
    if (!primeira || (vinculadoEm !== null) !== identificado) {
      void cache.invalidateQueries({ predicate: (q) => q.queryKey.join(":") === chaveDaFicha });
    }
  }, [vinculadoEm, identificado, cache, chaveDaFicha]);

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
    onSuccess: async () => {
      // O documento que já estava na conversa não religa o cliente que a pessoa acabou de tirar.
      tentado.current = em ?? null;
      automatica.reset();
      await cache.invalidateQueries({ queryKey: chave, exact: true });
    },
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
    const daConversa = automatica.data?.resultado === "escolher" ? automatica.data.candidatos : undefined;
    const achadosPeloDocumento = busca.data ?? daConversa;
    const procurandoSozinho = automatica.isPending || (!!pendente && !!aguardarAgente);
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
        {procurandoSozinho && (
          <p role="status" className="rounded-md bg-accent-soft p-2 text-xs font-medium text-accent">
            {aguardarAgente ? t("O cliente informou o documento. O agente está identificando…") : t("O cliente informou o documento. Identificando…")}
          </p>
        )}
        {!busca.data && automatica.data?.resultado === "nao_encontrado" && (
          <p role="alert" className="text-xs text-destructive">{t("O documento que o cliente informou não está no cadastro do provedor. Confira os números.")}</p>
        )}
        {!busca.data && automatica.isError && (
          <p role="alert" className="text-xs text-destructive">{mensagemDe(automatica.error, t("O sistema do provedor não respondeu. Tente de novo em instantes."))}</p>
        )}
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
          <Button size="sm" variant="outline" className="self-start" onClick={() => { busca.reset(); automatica.reset(); setDocumento(""); }}>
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
  // Leitor antigo diz só "bloqueada". A cópia do CRM traz o motivo.
  const bloqueios: Record<string, Bloqueio> = Object.fromEntries(
    [...(a.contratos ?? []), ...((consulta.data?.estado === "identificado" && consulta.data.assinante.contratos) || [])]
      .flatMap((c) => (c.bloqueio ? [[c.id, c.bloqueio]] : [])));
  const buscando = daCopia && aoVivo.isFetching;
  const vencidas = a.faturas?.itens.filter((f) => vencida(f.vencimento, hoje)).length ?? 0;
  const falhou = buscando
    ? <p role="status" className="text-xs text-text-muted">{t("Buscando no sistema do provedor…")}</p>
    : <p role="alert" className="text-xs">{t("O provedor não devolveu esta parte. Atualize a consulta antes de informar o cliente.")}</p>;
  const semMeio = t(!daCopia ? "Sem boleto nem Pix registrado no ERP." : buscando ? "Buscando Pix e boleto…" : "Atualize para buscar o Pix e o boleto.");
  const pedirAtualizacao = () => { if (querAoVivo) void aoVivo.refetch(); else setAtualizacaoPedida(true); };
  const atualizar = (
    <Button size="sm" variant="ghost" disabled={aoVivo.isFetching} onClick={pedirAtualizacao}>
      {aoVivo.isFetching ? t("Atualizando…") : t("Atualizar")}
    </Button>
  );

  const consultarPainel = async (contrato: string, signal: AbortSignal) =>
    (await apiClient.get<{ data: Painel }>(`${base}/painel`, {
      signal, timeoutMs: PRAZO_MS, headers: { ...cabecalhos, "x-isp-contrato": contrato },
    })).data;
  // Aberta uma vez, fica montada: trocar de aba não pode refazer a consulta nem perder o contrato escolhido.
  const instalacao = fichaVista && (
    <FichaAssinante
      automatico
      bloqueios={bloqueios}
      consultar={async (id, signal) =>
        (await apiClient.get<{ data: Ficha }>(`/api/v1/conversations/${conversationId}/instalacao`, {
          signal, timeoutMs: PRAZO_MS, headers: { ...cabecalhos, ...(id ? { "x-isp-contrato": id } : {}) },
        })).data}
    />
  );

  if (limpa) {
    return (
      <FichaLimpa
        key={[contactId, revisao].join(":")} a={a} daCopia={daCopia} buscando={buscando} semResposta={aoVivo.isError} bloqueios={bloqueios} hoje={hoje}
        hora={hora} dia={dia} dinheiro={dinheiro} nomeDoChamado={(s) => t(CHAMADO[s]!)} nomeDaOrdem={(s) => t(ORDEM[s]!)}
        tema={intencao.data?.tema ?? "geral"} mensagem={recebidaEm} base={base} headers={cabecalhos} chave={chave} consultar={consultarPainel}
        reler={() => void consulta.refetch()} atualizar={pedirAtualizacao} atualizando={aoVivo.isFetching} envios={envios} pedir={envios && pedirSegundaVia}
        pedindo={segundaVia.isPending} onAlterar={() => alterar.mutate()} alterando={alterar.isPending} instalacao={instalacao}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {(coluna || mostra("inicio","financeiro","suporte","rede")) && (
        <div hidden={!mostra("inicio","financeiro","suporte","rede")}>
        <PainelDoAssinante
          mensagem={recebidaEm}
          compacto={!mostra("inicio") || coluna?.modelo === "situacao"}
          copiloto={secao==="tudo"?undefined:(p,id,agora,reler,confirmado,pendente)=>{
            const fs=a.faturas?.itens.filter(f=>f.contrato===id);
            const permitir=!daCopia&&!aoVivo.isError&&!aoVivo.isFetching&&intencao.data?.tema==="financeiro";
            const noCopiloto = coluna?.modelo === "copiloto";
            const copiloto = <Copiloto key={[id,contactId,revisao,recebidaEm].join(":")} p={p} alvo={id} agora={agora} intencao={intencao.data}
             base={base} headers={cabecalhos} confirmado={confirmado} pendente={pendente}
             reler={()=>{reler();void consulta.refetch()}}
             cobranca={secao==="financeiro"&&!noCopiloto?<p>Confira os títulos abaixo.</p>:!fs?.length?<p>Confira os títulos na aba Financeiro.</p>:
             <details open={financeiro}><summary className="cursor-pointer font-semibold">{fs.length} em aberto neste contrato</summary>
             <ul className="mt-2 space-y-2">{fs.map(f=><LinhaDaFatura key={f.id} f={f} dinheiro={dinheiro} dia={dia} hoje={hoje} ocupada={segundaVia.isPending}
              semMeio={semMeio} envios={permitir?envios:undefined} onPedir={pedirSegundaVia}/>)}</ul></details>}/>;
            if (!coluna) return copiloto;
            return <>
              {!noCopiloto && copiloto}
              {coluna.alvo && createPortal(
                <AcoesDoAtendimento
                  key={[id, contactId, revisao].join(":")} coluna={coluna} p={p} contrato={id} agora={agora} hoje={hoje} confirmado={confirmado}
                  pendente={pendente} tema={intencao.data?.tema ?? "geral"} copiloto={copiloto} faturas={fs ?? []}
                  faturasAoVivo={!daCopia && !aoVivo.isError} chamados={a.chamados} ordens={a.ordens} base={base} headers={cabecalhos} chave={chave}
                  reler={() => { reler(); void consulta.refetch(); }} pedir={envios && pedirSegundaVia} pedindo={segundaVia.isPending} escrever={envios?.onTexto}
                />, coluna.alvo)}
            </>;
          }}
          chave={chave} cliente={a.cliente} contratos={a.contratos} faturas={a.faturas} bloqueios={bloqueios} hoje={hoje}
          consultar={consultarPainel}
        />
        </div>
      )}
      {secao !== "inicio" && <section aria-label={t("Cliente identificado")} className={CARTAO}>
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
      </section>}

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

      {instalacao && <div hidden={!mostra(...ABAS_DA_INSTALACAO)}>{instalacao}</div>}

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


      <p className="text-xs text-text-muted">{t("Dados do IXC em")} {hora(a.consulta)} · {t("somente leitura")}</p>
    </div>
  );
}
