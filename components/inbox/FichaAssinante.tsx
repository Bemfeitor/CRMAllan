"use client";

import { useEffect, useRef, useState } from "react";
import { copyToClipboard } from "@/lib/clipboard";
import { orientacao, recente, resumoParaTransferencia, rotuloColetivo, situacaoColetiva, type Ficha } from "@/lib/isp/ficha";

export type ConsultaIsp = (id: string | null, signal: AbortSignal) => Promise<Ficha>;

function hora(iso: string | null) {
  return iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "sem horário";
}

export function FichaAssinante({ consultar }: { consultar: ConsultaIsp }) {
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
    }, 120000);
    return () => { clearInterval(timer); clearTimeout(expira); };
  }, [fase, dados]);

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

  async function copiar() {
    const texto = dados && resumoParaTransferencia(dados, Date.now());
    const copiou = Boolean(texto) && await copyToClipboard(texto as string);
    setCopia(copiou ? "ok" : "erro");
  }

  const linha = dados?.contratos.find(c => c.id === escolha);
  const rede = dados?.leitura;
  const sessaoAtual = rede && recente(rede.atualizacao, agora);
  const rxAtual = rede && recente(rede.sinal_em, agora) && rede.rx !== null;
  const botao = "rounded-md border border-border bg-surface px-3 py-1.5 font-medium hover:underline disabled:opacity-50";
  return <section aria-label="Ficha do assinante" className="space-y-3 rounded-lg border border-border p-3 text-xs text-text">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">Ficha do assinante</h3>
      <span className="text-muted-foreground">IXC · Somente leitura</span>
    </div>
    {dados && dados.contratos.length > 0 && <label className="block">
      Instalação
      <select className="mt-1 block w-full min-w-0 rounded-md border border-border bg-background p-2"
        value={escolha} onChange={e => void ler(e.target.value)}>
        <option disabled value="">Selecione o contrato</option>
        {dados.contratos.map(c => <option key={c.id} value={c.id}>#{c.id} · {c.local}</option>)}
      </select>
    </label>}
    <div aria-live="polite">
      {fase === "inicio" && <p>Confirme a identidade do assinante antes de consultar.</p>}
      {fase === "busca" && <p>Consultando o IXC…</p>}
      {fase === "erro" && <p>Consulta indisponível. Confira o acesso e o vínculo do contato. Falha de leitura não confirma queda.</p>}
      {fase === "expirou" && <p>Consulta expirada. Consulte novamente.</p>}
      {fase === "ok" && dados && <>
        {!dados.contratos.length && <p>Nenhum contrato autorizado encontrado.</p>}
        {linha && rede && rede.contrato === linha.id && <>
          <dl className="grid grid-cols-2 gap-2 break-words">
            <dt>Contrato</dt><dd>{linha.status}</dd>
            <dt>Plano cadastrado</dt><dd>{linha.plano || "Não informado"}</dd>
            <dt>Acesso no ERP</dt><dd>{linha.internet}</dd>
            <dt>Sessão</dt><dd>{sessaoAtual ? rede.sessao : "Sem leitura recente"}<br/><small>{hora(rede.atualizacao)}</small></dd>
            <dt>Potência RX</dt><dd>{rxAtual ? rede.rx + " dBm" : "Sem leitura recente"}<br/><small>{hora(rede.sinal_em)}</small></dd>
            <dt>Porta óptica</dt><dd>{rotuloColetivo(dados, agora)}{["suspeita","recuperacao"].includes(situacaoColetiva(dados, agora)) && dados.coletivo
              ? <><br/><small>{dados.coletivo.afetados} acessos na porta · {dados.coletivo.portas} porta(s) · desde {hora(dados.coletivo.inicio)}</small></> : null}</dd>
          </dl>
          <p className="mt-2 rounded-md border border-border p-2">{orientacao(dados, agora)}</p>
          <button type="button" className={"mt-2 " + botao} onClick={() => void copiar()}>
            Copiar resumo para transferência
          </button>
          {copia && <p className="mt-1">{copia === "ok" ? "Resumo copiado. Cole no motivo da transferência." : "Não foi possível copiar."}</p>}
        </>}
        <p className="mt-2 text-muted-foreground">Consulta em {hora(dados.consulta)} · Horário local</p>
      </>}
    </div>
    <button type="button" className={botao} disabled={fase === "busca"} onClick={() => void ler(escolha)}>
      {dados ? "Atualizar consulta" : "Consultar contratos"}
    </button>
  </section>;
}
