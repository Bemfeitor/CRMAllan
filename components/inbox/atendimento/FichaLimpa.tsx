"use client";

/**
 * O CLIENTE IDENTIFICADO nas laterais limpas: em cada seção, a situação e os botões que a resolvem, juntos.
 *
 * As consultas e as ações são as mesmas dos outros modelos; aqui só muda a arrumação. Fica montada uma vez
 * para todas as seções: trocar de seção não refaz consulta nem perde o contrato escolhido.
 */

import { useContext, useEffect, useId, type ReactNode } from "react";
import { toast } from "sonner";

import type { EnviosDeCobranca } from "./AssinanteDoProvedor";
import { Bloco, Botoes, BotaoPrincipal, Etiqueta, LateralLimpaContext, Manchete, Medidas } from "./lateral-limpa";
import { ICONE_DA_ACAO, useAcoesDoAtendimento } from "./useAcoesDoAtendimento";
import { useDesbloqueio } from "./useDesbloqueio";
import { usePainelDoContrato } from "./usePainelDoContrato";
import { SecaoDaFichaContext } from "@/components/inbox/atendimento/TrilhoDoContato";
import { Button } from "@/components/ui/button";
import { useTagDeIdioma } from "@/hooks/i18n/useLocaleDeData";
import { useT } from "@/hooks/i18n/useT";
import { copyToClipboard } from "@/lib/clipboard";
import { ACOES, ehDoProvedor, pedeSenha, sugerirAcoes, type AcaoId } from "@/lib/isp/acoes";
import { vencida, type Assinante, type Fatura } from "@/lib/isp/assinante";
import type { Tema } from "@/lib/isp/copiloto";
import { sessaoNaHora, type Bloqueio } from "@/lib/isp/ficha";
import { analisar, CONFIANCA, INTERNET_NO_IXC, MUITAS_QUEDAS, nivelDoSinal, qualidadeDoWifi, type Nivel, type Painel } from "@/lib/isp/painel";
import { explicarConfianca, situacoes } from "@/lib/isp/situacao";
import { ArrowsClockwise, Barcode, FileText, LockOpen, QrCode } from "@/lib/ui/icons";

const CONTRATO: Record<string, { texto: string; nivel: Nivel }> = {
  ativo: { texto: "Contrato ativo", nivel: "bom" }, inativo: { texto: "Contrato inativo", nivel: "neutro" },
  outro: { texto: "Contrato em outra situação", nivel: "atencao" },
};
const NA_REDE: AcaoId[] = ["leitura", "orientacao", "reconectar", "reiniciar", "senha_wifi"];
const FECHADOS: readonly string[] = ["solucionado", "cancelado", "finalizada"];

interface Props {
  a: Assinante;
  /** Os dados são a cópia do CRM: sem Pix, boleto, chamados nem ordens. */
  daCopia: boolean;
  buscando: boolean;
  /** O provedor não respondeu à consulta mais nova. */
  semResposta: boolean;
  bloqueios: Record<string, Bloqueio>;
  hoje: string;
  hora: (iso: string | null) => string;
  dia: (iso: string | null) => string;
  dinheiro: (cents: number) => string;
  nomeDoChamado: (status: string) => string;
  nomeDaOrdem: (status: string) => string;
  tema: Tema;
  mensagem: string | null;
  base: string;
  headers: Record<string, string>;
  chave: readonly unknown[];
  consultar: (contrato: string, signal: AbortSignal) => Promise<Painel>;
  reler: () => void;
  atualizar: () => void;
  atualizando: boolean;
  envios?: EnviosDeCobranca;
  pedir?: (f: Fatura, forma: "pix" | "boleto") => void;
  pedindo: boolean;
  onAlterar: () => void;
  alterando: boolean;
  /** A ficha técnica da instalação, recolhida nas seções de cliente e de rede. */
  instalacao: ReactNode;
}

export function FichaLimpa({
  a, daCopia, buscando, semResposta, bloqueios, hoje, hora, dia, dinheiro, nomeDoChamado, nomeDaOrdem, tema, mensagem, base, headers, chave,
  consultar, reler, atualizar, atualizando, envios, pedir, pedindo, onAlterar, alterando, instalacao,
}: Props) {
  const t = useT();
  const idioma = useTagDeIdioma();
  const campo = useId();
  const secao = useContext(SecaoDaFichaContext);
  const { modelo, irPara, relatar } = useContext(LateralLimpaContext)!;
  const { opcoes, contrato, escolha, setEscolha, leitura, agora, confirmado } = usePainelDoContrato({ chave, contratos: a.contratos, mensagem, consultar });
  const p = leitura.isError ? undefined : leitura.data;
  const consultando = leitura.isFetching;
  const relerTudo = () => { void leitura.refetch(); reler(); };

  const faturas = a.faturas?.itens ?? [];
  const internet = p && (p.internet === "bloqueada" && contrato && bloqueios[contrato.id] ? (`bloqueio_${bloqueios[contrato.id]!}` as const) : p.internet);
  const frases = situacoes({ t, dinheiro, dia, p, internet, faturas: a.faturas, hoje, agora, consultando });
  const { motivo, tocar, confirmar, resultado, feitas, ocupado } = useAcoesDoAtendimento({
    irPara, contrato: contrato?.id ?? "", confirmado, pendente: consultando, tema, faturas: faturas.filter((f) => f.contrato === contrato?.id),
    faturasAoVivo: !daCopia && !semResposta, base, headers, chave, reler: relerTudo, pedir, pedindo, escrever: envios?.onTexto,
  });
  const desbloqueio = useDesbloqueio({ p, alvo: contrato?.id ?? "", agora, base, headers, reler: relerTudo, confirmado, pendente: consultando });

  const sessao = p ? sessaoNaHora(p.rede, p.consulta, agora) : null;
  const conexao = { texto: sessao === "online" ? t("Online") : sessao === "offline" ? t("Offline") : consultando ? t("Consultando…") : t("Sem leitura"),
    nivel: (sessao === "online" ? "bom" : sessao === "offline" ? "ruim" : "neutro") as Nivel };
  const relato = {
    contrato: contrato && `${t("Contrato")} ${contrato.id} · ${contrato.plano || t("Plano não informado")}`,
    etiquetas: [
      ...(contrato ? [{ texto: t(CONTRATO[contrato.status]!.texto), nivel: CONTRATO[contrato.status]!.nivel }] : []),
      ...(internet && internet !== "ativa" ? [{ texto: t(INTERNET_NO_IXC[internet].rotulo), nivel: INTERNET_NO_IXC[internet].nivel }] : []),
      conexao,
    ],
    abas: {
      financeiro: { texto: frases.financeiro.titulo, nivel: frases.financeiro.nivel },
      suporte: { texto: frases.suporte.titulo, nivel: frases.suporte.nivel },
      rede: { texto: frases.rede.titulo, nivel: frases.rede.nivel },
      cliente: { texto: a.cliente.nome || t("Sem nome no cadastro"), nivel: "neutro" as const },
    },
  };
  const novidade = JSON.stringify(relato);
  useEffect(() => relatar("ficha", JSON.parse(novidade)), [relatar, novidade]);
  useEffect(() => () => relatar("ficha", null), [relatar]);

  const semLeitura = consultando ? t("Consultando…") : t("Sem leitura");
  const daAcao = (id: AcaoId) => ({
    acao: id, rotulo: t(ACOES[id].rotulo), icone: ICONE_DA_ACAO[id], travado: motivo(id), ocupado, senha: pedeSenha(id), onClick: () => tocar(id),
  });
  const naoDevolveu = buscando
    ? <p role="status" className="text-text-muted">{t("Buscando no sistema do provedor…")}</p>
    : <p role="alert">{t("O provedor não devolveu esta parte. Atualize a consulta antes de informar o cliente.")}</p>;
  const botaoDeAtualizar = (
    <Button type="button" size="sm" variant="ghost" className="h-7 gap-1.5 px-2" disabled={atualizando} onClick={atualizar}>
      <ArrowsClockwise size={14} aria-hidden />{atualizando ? t("Atualizando…") : t("Atualizar")}
    </Button>
  );
  const comMargem = modelo === "resposta" ? "px-5 py-3" : "";

  const alto = (
    <div className={`flex flex-col gap-3 text-sm text-text empty:hidden ${comMargem} ${modelo === "resposta" ? "has-[>:first-child]:border-b has-[>:first-child]:border-border" : ""}`}>
      {opcoes.length > 1 && (!confirmado || secao === "cliente") && (
        <label htmlFor={campo} className={confirmado ? "flex flex-col gap-1" : "flex flex-col gap-1 rounded-lg border border-warning/40 bg-warning-bg p-3 text-warning-fg"}>
          <span className="font-semibold">{confirmado ? t("Contrato") : t("Este cliente tem mais de um contrato.")}</span>
          <select
            id={campo} value={escolha === contrato?.id ? escolha : ""} onChange={(e) => setEscolha(e.target.value)}
            className="min-h-10 w-full min-w-0 rounded-md border border-border bg-background px-2 text-text"
          >
            <option disabled value="">{t("Escolha o contrato deste atendimento")}</option>
            {opcoes.map((c) => <option key={c.id} value={c.id}>#{c.id} · {c.plano || t("Plano não informado")}</option>)}
          </select>
        </label>
      )}
      {semResposta && (
        <p role="alert" className="rounded-lg border border-warning/40 bg-warning-bg p-3 text-xs text-warning-fg">
          {t("O sistema do provedor não respondeu agora. Os dados abaixo são de")} {hora(a.consulta)}.
        </p>
      )}
      {confirmar}
      {resultado}
    </div>
  );
  const rodape = <p className={`text-xs text-text-muted ${comMargem}`}>{t("Dados do IXC em")} {hora(a.consulta)}</p>;
  const casca = (conteudo: ReactNode) => <div className={modelo === "resposta" ? "flex flex-col" : "flex flex-col gap-3"}>{alto}{conteudo}{rodape}</div>;

  const instalacaoAberta = secao === "cliente" || secao === "rede";
  const tecnica = (
    <details hidden={!instalacaoAberta} className={modelo === "cartoes" ? "rounded-xl border border-border bg-surface p-4 text-sm" : `text-sm ${modelo === "resposta" ? "px-5 py-4" : "border-t border-border pt-4"}`}>
      <summary className="cursor-pointer font-semibold text-text">{t("Dados técnicos da instalação")}</summary>
      <div className="mt-3">{instalacao}</div>
    </details>
  );

  let conteudo: ReactNode = null;
  if (secao === "inicio") {
    const sugerida = sugerirAcoes(tema, p, agora).find((id) => !motivo(id));
    const analise = p ? analisar(p, agora) : null;
    const proximo = desbloqueio.comDireito
      ? <BotaoPrincipal rotulo={t("Ver o desbloqueio de confiança")} icone={LockOpen} onClick={() => irPara("financeiro")} />
      : sugerida && (
        <BotaoPrincipal
          acao={sugerida} rotulo={t(ACOES[sugerida].rotulo)} icone={ICONE_DA_ACAO[sugerida]} ocupado={ocupado}
          onClick={() => { tocar(sugerida); if (ehDoProvedor(sugerida)) irPara("suporte"); }}
        />
      );
    conteudo = modelo === "resposta"
      ? <Manchete {...frases.inicio}>{proximo}</Manchete>
      : (
        <Bloco titulo={t("O que está acontecendo")} lado={<Etiqueta nivel={frases.inicio.nivel}>{frases.inicio.titulo}</Etiqueta>}>
          <ul className="flex flex-col gap-1">{analise ? analise.frases.map((_, i) => <li key={i}>{t(analise.frases[i]!)}</li>) : <li>{semLeitura}</li>}</ul>
          {proximo}
        </Bloco>
      );
  } else if (secao === "financeiro") {
    const maisAntiga = faturas.find((f) => f.pix);
    const lista = (
      <Bloco titulo={t("Faturas em aberto")} lado={botaoDeAtualizar}>
        {!a.faturas ? naoDevolveu : faturas.length === 0 ? <p className="text-text-muted">{t("Não há faturas em aberto.")}</p> : (
          <ul className="flex flex-col gap-3">{faturas.map(fatura)}</ul>
        )}
        {a.faturas && a.faturas.total > faturas.length && (
          <p className="text-xs text-text-muted">{t("Mostrando as primeiras")} {faturas.length} {t("de")} {a.faturas.total}.</p>
        )}
      </Bloco>
    );
    conteudo = modelo === "lista" ? <>{lista}{blocoDoDesbloqueio()}</> : (
      <>
        {modelo === "resposta" && (
          <Manchete {...frases.financeiro}>
            {maisAntiga && pedir && (
              <BotaoPrincipal rotulo={t("Enviar o Pix da fatura mais antiga")} icone={QrCode} ocupado={pedindo} onClick={() => pedir(maisAntiga, "pix")} />
            )}
          </Manchete>
        )}
        {blocoDoDesbloqueio()}
        {lista}
      </>
    );
  } else if (secao === "suporte") {
    const historico = [
      ...(a.chamados ?? []).map((c) => ({ id: `c${c.id}`, nome: c.titulo || `#${c.id}`, sub: `${c.protocolo || `#${c.id}`} · ${hora(c.aberto_em)}`, estado: nomeDoChamado(c.status), fechado: FECHADOS.includes(c.status) })),
      ...(a.ordens ?? []).map((o) => ({
        id: `o${o.id}`, nome: `${t("Ordem de serviço")} #${o.id}`, sub: o.agenda ? `${t("Visita em")} ${hora(o.agenda)}` : `${t("Aberta em")} ${hora(o.aberta_em)}`,
        estado: nomeDaOrdem(o.status), fechado: FECHADOS.includes(o.status),
      })),
    ].sort((x, y) => Number(x.fechado) - Number(y.fechado));
    const regiao = p?.regiao;
    const wifi = p ? qualidadeDoWifi(p.wifi, agora) : null;
    conteudo = (
      <>
        {modelo === "resposta" && <Manchete {...frases.suporte} />}
        <Bloco titulo={t("Conexão")} lado={modelo === "resposta" ? undefined : <Etiqueta nivel={frases.suporte.nivel}>{frases.suporte.titulo}</Etiqueta>}>
          <Medidas itens={[
            { nome: t("Conexão"), valor: conexao.texto, nivel: conexao.nivel },
            {
              nome: t("Quedas em 24 horas"), valor: p?.quedas ? p.quedas.total : semLeitura, nivel: p?.quedas ? (p.quedas.total >= MUITAS_QUEDAS ? "atencao" : "neutro") : undefined,
              detalhe: p?.quedas?.fonte === "leituras" ? t("Quedas de poucos minutos podem não aparecer.") : null,
            },
            { nome: t("Sinal da fibra"), valor: p?.rede?.rx != null ? `${p.rede.rx.toLocaleString(idioma)} dBm` : semLeitura, nivel: p?.rede?.rx != null ? nivelDoSinal(p.rede, agora) : undefined },
            { nome: t("Wi-Fi"), valor: wifi ? t(wifi.rotulo) : semLeitura, nivel: wifi?.nivel },
            {
              nome: t("Problema na região"), valor: regiao ? (regiao.estado === "suspeita" ? t("Suspeita na mesma porta") : t("Nenhum identificado")) : semLeitura,
              nivel: regiao?.estado === "suspeita" ? "ruim" : undefined,
            },
          ]} />
          {leitura.isError && <p role="alert" className="text-xs text-warning-fg">{t("O sistema do provedor não respondeu. Tente de novo em instantes.")}</p>}
        </Bloco>
        <Bloco titulo={t("Ações na rede")}><Botoes itens={NA_REDE.map(daAcao)} /></Bloco>
        <Bloco titulo={t("Chamado de suporte")} lado={botaoDeAtualizar}>
          <Botoes itens={(["chamado", "visita"] as const).map(daAcao)} />
          {!a.chamados && !a.ordens ? naoDevolveu : historico.length === 0 ? <p className="text-text-muted">{t("Nenhum chamado registrado.")}</p> : (
            <ul aria-label={t("Histórico")} className="flex flex-col divide-y divide-border">
              {historico.map((h) => (
                <li key={h.id} className="flex items-center justify-between gap-3 py-2 first:pt-0 last:pb-0">
                  <div className="min-w-0"><p className="break-words font-medium">{h.nome}</p><p className="text-xs text-text-muted">{h.sub}</p></div>
                  <Etiqueta nivel={h.fechado ? "neutro" : "atencao"}>{h.estado}</Etiqueta>
                </li>
              ))}
            </ul>
          )}
        </Bloco>
        {feitas && <div className={comMargem}>{feitas}</div>}
      </>
    );
  } else if (secao === "rede") {
    const wifi = p?.wifi;
    const qualidade = p ? qualidadeDoWifi(p.wifi, agora) : null;
    conteudo = (
      <>
        {modelo === "resposta" && <Manchete {...frases.rede} />}
        <Bloco titulo={t("Wi-Fi e aparelhos")}>
          <Medidas itens={[
            { nome: t("Qualidade do Wi-Fi"), valor: qualidade ? t(qualidade.rotulo) : semLeitura, nivel: qualidade?.nivel },
            { nome: t("Dispositivos conectados"), valor: wifi ? wifi.dispositivos : semLeitura },
            { nome: t("Com sinal fraco"), valor: wifi?.fracos ?? semLeitura, nivel: wifi?.fracos ? "atencao" : undefined },
            { nome: t("Última leitura"), valor: wifi?.atualizado ? hora(wifi.atualizado) : semLeitura },
          ]} />
          <Botoes itens={(["orientacao", "senha_wifi"] as const).map(daAcao)} />
        </Bloco>
      </>
    );
  } else if (secao === "cliente") {
    conteudo = (
      <>
        {modelo === "resposta" && <Manchete titulo={a.cliente.nome || t("Sem nome no cadastro")} detalhe={a.cliente.documento} nivel="neutro" />}
        <Bloco
          titulo={t("Dados do cliente")}
          lado={<Button type="button" size="sm" variant="ghost" className="h-7 px-2" disabled={alterando} onClick={onAlterar}>{t("Alterar cliente")}</Button>}
        >
          <Medidas itens={[
            { nome: t("Titular"), valor: a.cliente.nome || t("Sem nome no cadastro") },
            { nome: t("Documento"), valor: a.cliente.documento || t("Não informado") },
            { nome: t("Plano"), valor: contrato?.plano || t("Plano não informado") },
            { nome: t("Internet no IXC"), valor: internet ? t(INTERNET_NO_IXC[internet].rotulo) : semLeitura, nivel: internet && INTERNET_NO_IXC[internet].nivel },
          ]} />
        </Bloco>
      </>
    );
  }

  return (
    <>
      {conteudo && casca(conteudo)}
      {/* Montada uma vez: a consulta técnica não se repete a cada troca de seção. */}
      {tecnica}
    </>
  );

  function fatura(f: Fatura) {
    const atrasada = vencida(f.vencimento, hoje);
    const linha = f.linha_digitavel;
    const meios = [
      ...(pedir && f.pix ? [{ acao: `pix-${f.id}`, rotulo: t("Pix"), icone: QrCode, ocupado: pedindo, onClick: () => pedir(f, "pix") }] : []),
      ...(linha ? [{
        acao: `codigo-${f.id}`, rotulo: t("Código de barras"), icone: Barcode,
        onClick: async () => {
          if (envios) {
            if (!envios.onCodigo({ tipo: "boleto", codigo: linha, fatura: f })) toast.error(t("Esta conversa não aceita resposta agora."));
          } else if (await copyToClipboard(linha)) toast.success(t("Linha digitável copiada."));
          else toast.error(t("Não foi possível copiar."));
        },
      }] : []),
      ...(pedir && f.boleto ? [{ acao: `boleto-${f.id}`, rotulo: t("PDF do boleto"), icone: FileText, ocupado: pedindo, onClick: () => pedir(f, "boleto") }] : []),
    ];
    return (
      <li key={f.id} className={modelo === "cartoes" ? "flex flex-col gap-3 rounded-lg border border-border p-3" : "flex flex-col gap-2 border-t border-border pt-3 first:border-t-0 first:pt-0"}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-lg font-semibold leading-tight tabular-nums">{dinheiro(f.valor_cents)}</p>
            <p className="text-xs text-text-muted">{t("Vencimento")} {dia(f.vencimento)}{opcoes.length > 1 && f.contrato ? ` · ${t("Contrato")} #${f.contrato}` : ""}</p>
          </div>
          <Etiqueta nivel={atrasada ? "ruim" : "neutro"}>{atrasada ? t("Vencida") : t("Em aberto")}</Etiqueta>
        </div>
        {meios.length > 0 && <Botoes itens={meios} />}
        {!f.pix && !f.boleto && !linha && (
          <p className="text-xs text-text-muted">{t(!daCopia ? "Sem boleto nem Pix registrado no ERP." : buscando ? "Buscando Pix e boleto…" : "Atualize para buscar o Pix e o boleto.")}</p>
        )}
      </li>
    );
  }

  function blocoDoDesbloqueio() {
    const { comDireito, permitido, recibo, ocupado: liberando, solicitar, cancelar } = desbloqueio;
    const confianca = p?.confianca;
    const frase = consultando && !p ? t("Consultando…") : t(explicarConfianca(p));
    const botao = recibo ? (
      <div role="group" aria-label={t("Confirmar liberação")} className="flex flex-col gap-2 rounded-lg border border-warning/50 bg-warning-bg p-3 text-warning-fg">
        <p>{t("O cliente pediu a liberação do contrato {n}? O benefício do mês será usado e não dá para desfazer. Confirme em até 60 segundos.").replace("{n}", contrato!.id)}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" size="sm" variant="outline" className="text-text" disabled={liberando} onClick={cancelar}>{t("Cancelar")}</Button>
          <Button type="button" size="sm" disabled={liberando} onClick={() => void solicitar()}>{liberando ? t("Consultando…") : t("Confirmar liberação")}</Button>
        </div>
      </div>
    ) : permitido && !desbloqueio.aviso ? (
      <BotaoPrincipal acao="desbloqueio" rotulo={liberando ? t("Consultando…") : t("Liberar por 2 dias")} icone={LockOpen} ocupado={liberando} onClick={() => void solicitar()} />
    ) : comDireito && confirmado && !consultando && !desbloqueio.aviso ? (
      // O direito foi lido há mais de dois minutos: lê de novo antes de oferecer.
      <BotaoPrincipal acao="conferir-direito" rotulo={t("Conferir o direito de novo")} icone={ArrowsClockwise} onClick={relerTudo} />
    ) : (
      <BotaoPrincipal
        acao="desbloqueio" icone={LockOpen} onClick={() => {}} motivoJaNaTela={confirmado}
        rotulo={consultando ? t("Consultando…") : t("Não pode liberar agora")} travado={confirmado ? frase : t("Confirme o contrato")}
      />
    );
    return (
      <Bloco
        titulo={t("Desbloqueio de confiança")}
        lado={<Etiqueta nivel={confianca ? CONFIANCA[confianca.situacao].nivel : "neutro"}>{confianca ? t(CONFIANCA[confianca.situacao].rotulo) : semLeitura}</Etiqueta>}
      >
        <p>{frase}</p>
        <Medidas itens={[
          { nome: t("Último uso"), valor: confianca ? (confianca.ultima ? dia(confianca.ultima) : t("Nenhum registrado")) : semLeitura },
          { nome: t("Regra"), valor: t("2 dias, uma vez por mês") },
        ]} />
        {desbloqueio.aviso && <p role="status" className="rounded-lg border border-border bg-surface-elevated p-3">{t(desbloqueio.aviso)}</p>}
        {botao}
      </Bloco>
    );
  }
}
