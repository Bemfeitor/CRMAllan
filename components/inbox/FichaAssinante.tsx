"use client";

import { useContext, useEffect, useRef, useState } from "react";
import { SecaoDaFichaContext } from "@/components/inbox/atendimento/TrilhoDoContato";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { copyToClipboard } from "@/lib/clipboard";
import { internetDoContrato, partesDaOrientacao, recente, resumoParaTransferencia, rotuloColetivo, sessaoNaHora, situacaoColetiva, type Bloqueio, type Ficha } from "@/lib/isp/ficha";

export type ConsultaIsp = (id: string | null, signal: AbortSignal) => Promise<Ficha>;

const VALIDADE_MANUAL_MS = 2 * 60_000;
// Com o cliente confirmado, a ficha acompanha o atendimento. A idade de cada leitura segue conferida à parte.
const VALIDADE_AUTOMATICA_MS = 10 * 60_000;

interface Props {
  consultar: ConsultaIsp;
  /** O cliente já foi confirmado: consulta ao montar e abre sozinha o contrato único. */
  automatico?: boolean;
  /** Motivo do bloqueio por contrato, quando a consulta não o traz. */
  bloqueios?: Record<string, Bloqueio>;
}

export function FichaAssinante({ consultar, automatico = false, bloqueios }: Props) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const hora = (iso: string | null) =>
    iso ? new Date(iso).toLocaleString(idioma, { dateStyle: "short", timeStyle: "short" }) : t("sem horário");
  // Na janela de atendimento a mesma consulta aparece recortada por aba.
  const secao = useContext(SecaoDaFichaContext);
  const mostra = (...secoes: (typeof secao)[]) => secao === "tudo" || secoes.includes(secao);
  const [dados, setDados] = useState<Ficha | null>(null);
  const [escolha, setEscolha] = useState("");
  const [fase, setFase] = useState<"inicio" | "busca" | "ok" | "erro" | "expirou">("inicio");
  const [copia, setCopia] = useState<"ok" | "erro" | null>(null);
  const pendente = useRef<AbortController | null>(null);
  const [agora, setAgora] = useState(Date.now);
  useEffect(() => () => pendente.current?.abort(), []);
  useEffect(() => {
    if (fase !== "ok") return;
    const timer = setInterval(() => setAgora(Date.now()), 15000);
    const expira = setTimeout(() => {
      setDados(null);
      setEscolha("");
      setFase("expirou");
    }, automatico ? VALIDADE_AUTOMATICA_MS : VALIDADE_MANUAL_MS);
    return () => { clearInterval(timer); clearTimeout(expira); };
  }, [fase, dados, automatico]);

  async function ler(id: string) {
    pendente.current?.abort();
    const atual = new AbortController();
    pendente.current = atual;
    setEscolha(id);
    setDados(old => old && id ? { ...old, leitura: null } : null);
    setFase("busca");
    setCopia(null);
    try {
      const ficha = await consultar(id || null, atual.signal);
      if (atual.signal.aborted) return;
      const unico = automatico && !id && ficha.contratos.length === 1 ? ficha.contratos[0]!.id : null;
      if (unico) return void ler(unico);
      setDados(ficha);
      setAgora(Date.now());
      setFase("ok");
    } catch {
      if (atual.signal.aborted) return;
      setDados(null);
      setEscolha("");
      setFase("erro");
    }
  }

  const aoMontar = useRef(ler);
  useEffect(() => {
    if (!automatico) return;
    const inicio = setTimeout(() => void aoMontar.current(""), 0);
    return () => clearTimeout(inicio);
  }, [automatico]);

  async function copiar() {
    const texto = dados && resumoParaTransferencia(dados, Date.now(), idioma, bloqueios?.[escolha]);
    const copiou = Boolean(texto) && await copyToClipboard(texto as string);
    setCopia(copiou ? "ok" : "erro");
  }

  const linha = dados?.contratos.find(c => c.id === escolha);
  const rede = dados?.leitura;
  const sessaoAtual = dados ? sessaoNaHora(rede, dados.consulta, agora) : null;
  const rxAtual = rede && recente(rede.sinal_em, agora) && rede.rx !== null;
  const botao = "rounded-md border border-border bg-surface px-3 py-1.5 font-medium hover:underline disabled:opacity-50";
  return <section aria-label={t("Ficha do assinante")} className="space-y-3 rounded-lg border border-border bg-surface p-3 text-xs text-text">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{t("Ficha do assinante")}</h3>
      <span className="text-muted-foreground">{t("IXC e OLT · Somente leitura")}</span>
    </div>
    {dados && dados.contratos.length > 0 && <label className="block">
      {t("Instalação")}
      <select className="mt-1 block w-full min-w-0 rounded-md border border-border bg-background p-2"
        value={escolha} onChange={e => void ler(e.target.value)}>
        <option disabled value="">{t("Selecione o contrato")}</option>
        {dados.contratos.map(c => <option key={c.id} value={c.id}>#{c.id} · {c.local}</option>)}
      </select>
    </label>}
    <div aria-live="polite">
      {fase === "inicio" && <p>{t("Confirme a identidade do assinante antes de consultar.")}</p>}
      {fase === "busca" && <p>{t("Consultando o IXC…")}</p>}
      {fase === "erro" && <p>{t("Consulta indisponível. Confira o acesso e o vínculo do contato. Falha de leitura não confirma queda.")}</p>}
      {fase === "expirou" && <p>{t("Consulta expirada. Consulte novamente.")}</p>}
      {fase === "ok" && dados && <>
        {!dados.contratos.length && <p>{t("Nenhum contrato autorizado encontrado.")}</p>}
        {linha && rede && rede.contrato === linha.id && <>
          <dl className="grid grid-cols-2 gap-2 break-words">
            {mostra("cliente") && <>
              <dt>{t("Contrato")}</dt><dd>{t(linha.status)}</dd>
              <dt>{t("Plano cadastrado")}</dt><dd>{linha.plano || t("Não informado")}</dd>
            </>}
            {mostra("cliente", "rede", "suporte") && <><dt>{t("Internet no IXC")}</dt><dd>{t(internetDoContrato(linha, bloqueios?.[linha.id]))}</dd></>}
            {mostra("rede", "suporte") && <>
            <dt>{t("Sessão")}</dt><dd>{sessaoAtual && rede ? t(rede.sessao) : t("Sem leitura recente")}<br/><small>{hora(rede.atualizacao)}</small></dd>
            <dt>{t("Potência RX")}</dt><dd>{rede.rx != null ? <><strong>{rede.rx.toLocaleString("pt-BR")} dBm</strong>{!rxAtual && <><br/><small className="text-muted-foreground">{t("Último registro")}</small></>}</> : t("Sem leitura recente")}<br/><small>{hora(rede.sinal_em)}</small></dd>
            </>}
            {mostra("rede", "suporte") && <>
            <dt>{t("Porta óptica")}</dt><dd>{dados.porta ? <>
              <strong>OLT {dados.porta.olt} · PON {dados.porta.pon}</strong><br/>
              <small>Slot {dados.porta.slot} · ONU {dados.porta.onu}</small>
              {dados.porta.total != null && dados.porta.fora != null && <><br/><small>{dados.porta.fora} {t("de")} {dados.porta.total} {t("fora nas últimas 2 h")}</small></>}
            </> : t("Sem identificação")}</dd>
            <dt>{t("Situação da porta")}</dt><dd>{t(rotuloColetivo(dados, agora))}{["suspeita","recuperacao"].includes(situacaoColetiva(dados, agora)) && dados.coletivo
              ? <><br/><small>{dados.coletivo.afetados} {t("acessos na porta")} · {dados.coletivo.portas} {t("porta(s)")} · {t("desde")} {hora(dados.coletivo.inicio)}</small></> : null}</dd>
            </>}
          </dl>
          {mostra("rede", "suporte") && <p className="mt-2 rounded-md border border-border p-2">{partesDaOrientacao(dados, agora).map(p => t(p)).join(" ")}</p>}
          <button type="button" className={"mt-2 " + botao} onClick={() => void copiar()}>
            {t("Copiar resumo para transferência")}
          </button>
          {copia && <p className="mt-1">{copia === "ok" ? t("Resumo copiado. Cole no motivo da transferência.") : t("Não foi possível copiar.")}</p>}
        </>}
        <p className="mt-2 text-muted-foreground">{t("Consulta em")} {hora(dados.consulta)} · {t("Horário local")}</p>
      </>}
    </div>
    <button type="button" className={botao} disabled={fase === "busca"} onClick={() => void ler(escolha)}>
      {dados ? t("Atualizar consulta") : t("Consultar contratos")}
    </button>
  </section>;
}
