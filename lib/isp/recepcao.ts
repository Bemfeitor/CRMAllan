/**
 * O QUE O AGENTE DE ATENDIMENTO FAZ NO PROVEDOR: identificar o titular pelo documento que o cliente
 * escreveu, ler o financeiro na hora e separar a cobrança para envio.
 *
 * O modelo não escolhe cliente nem recebe documento, código do cliente, endereço, linha digitável ou
 * código Pix. Toda consulta confere o turno antes e depois do HTTP: se uma pessoa assumiu ou o
 * atendimento mudou no meio, a resposta é descartada.
 */
import type pg from "pg";
import { z } from "zod";

import {
  acessoDoTurno, escopoSql, identificarSql, papelDoTurno, parametrosDoTurno, turnoSql, type Turno,
} from "@/lib/isp/agentes";
import { assinante, cobranca, vencida, type Fatura } from "@/lib/isp/assinante";
import { documentosNoTexto } from "@/lib/isp/documento";
import { contrato } from "@/lib/isp/ficha";
import { motivoDaFalha, NadaNoLeitor, perguntarAoLeitor } from "@/lib/isp/leitor";
import { logger } from "@/lib/logger";
import { ehCodigoPix, valorDoCodigoPix } from "@/lib/messaging/codigo-pix";
import { formatCentsBRL } from "@/lib/money";

/** Documentos diferentes por atendimento. Acima disso é consulta de terceiros, não identificação. */
const MAX_DOCUMENTOS = 3;
const FUSO = "America/Sao_Paulo";
const codigo = /^[1-9]\d{0,14}$/;

const titular = z.discriminatedUnion("resultado", [
  z.object({ resultado: z.literal("encontrado"), cliente: z.string().regex(codigo), nome: z.string().max(60) }).strict(),
  z.object({ resultado: z.enum(["nao_encontrado", "mais_de_um"]) }).strict(),
]);

const financeiro = z.object({
  consulta: z.string().datetime(),
  // Sem o endereço: a ponte não manda, e o contrato estrito recusa se mandar.
  contratos: z.array(contrato.omit({ local: true })).max(100).nullable(),
  faturas: assinante.shape.faturas,
}).strict();

const INDISPONIVEL = { resultado: "indisponivel" } as const;
const IDENTIFICAR = { resultado: "identificar_primeiro" } as const;

function falhou(t: Turno, passo: string, causa: unknown) {
  logger.warn("isp.recepcao_indisponivel", {
    organization_id: t.org, conversation_id: t.conversa, passo, motivo: motivoDaFalha(causa),
  });
  return INDISPONIVEL;
}

async function umaLinha<T>(pool: pg.Pool, sql: string, t: Turno): Promise<T | null> {
  const { rows } = await pool.query(sql, parametrosDoTurno(t, false));
  return rows.length === 1 ? (rows[0] as T) : null;
}

type Vinculo = { customer_id: string };
const lerVinculo = async (pool: pg.Pool, t: Turno) => {
  const v = await umaLinha<Vinculo>(pool, escopoSql, t);
  return v && codigo.test(v.customer_id) ? v : null;
};
const mesmo = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export type Identificacao =
  | { resultado: "identificado"; primeiro_nome: string }
  | { resultado: "pedir_documento" | "conferir_documento" | "passar_para_pessoa" | "indisponivel" };

export async function identificarTitular(
  pool: pg.Pool, t: Turno, aoIdentificar?: () => void,
): Promise<Identificacao> {
  if (papelDoTurno(t) !== "resumo") return INDISPONIVEL;
  try {
    const cfg = acessoDoTurno(t);
    const turno = await umaLinha<{ service_revision: string }>(pool, turnoSql, t);
    if (!turno) return falhou(t, "identificar", new Error("turno"));
    // Só o que o CLIENTE escreveu ou falou neste atendimento. Texto extraído de imagem não identifica ninguém.
    const { rows } = await pool.query<{ texto: string | null }>(
      `select concat_ws(' ', m.body, case when m.type='audio' then m.media_derived_text end) as texto
         from messages m join conversations c on c.organization_id=m.organization_id and c.id=m.conversation_id
        where m.organization_id=$1 and m.conversation_id=$2 and m.direction='inbound' and m.revoked_at is null
          and m.sent_at>=c.service_started_at
        order by m.sent_at desc, m.id desc limit 200`,
      [t.org, t.conversa],
    );
    // Do mais antigo ao mais novo; o repetido vale pela última vez em que apareceu.
    const lidos = rows.reverse().flatMap((r) => documentosNoTexto(r.texto ?? ""));
    const documento = lidos.at(-1);
    if (!documento) return { resultado: "pedir_documento" };
    const diferentes = new Set(lidos).size;
    if (diferentes > MAX_DOCUMENTOS) return { resultado: "passar_para_pessoa" };

    const achado = await perguntarAoLeitor(cfg, "agente/identificar", { "X-Document": documento }, titular);
    if (achado.resultado !== "encontrado") {
      const conferir = achado.resultado === "nao_encontrado" && diferentes === 1;
      return { resultado: conferir ? "conferir_documento" : "passar_para_pessoa" };
    }
    const gravado = await pool.query(identificarSql, [
      ...parametrosDoTurno(t, false), achado.cliente, turno.service_revision,
    ]);
    if (gravado.rows.length !== 1) return INDISPONIVEL;
    aoIdentificar?.();
    return { resultado: "identificado", primeiro_nome: achado.nome };
  } catch (causa) {
    return falhou(t, "identificar", causa);
  }
}

/** Contratos e faturas lidos na hora, com a prova de que o titular e o turno não mudaram durante a leitura. */
async function lerFinanceiro(pool: pg.Pool, t: Turno) {
  const cfg = acessoDoTurno(t);
  const vinculo = await lerVinculo(pool, t);
  if (!vinculo) return null;
  const dados = await perguntarAoLeitor(cfg, "agente/financeiro", { "X-Customer": vinculo.customer_id }, financeiro);
  if (!mesmo(await lerVinculo(pool, t), vinculo)) throw new Error("turno");
  return { cfg, vinculo, dados };
}

const diaBr = (iso: string) => iso.split("-").reverse().join("/");
const hojeEm = (agora: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: FUSO }).format(agora);

function situacao(vencimento: string | null, hoje: string) {
  if (vencimento === null) return "sem_vencimento" as const;
  if (vencida(vencimento, hoje)) return "vencida" as const;
  return vencimento === hoje ? ("vence_hoje" as const) : ("a_vencer" as const);
}

export async function consultarFinanceiro(pool: pg.Pool, t: Turno, agora = new Date()) {
  if (papelDoTurno(t) !== "resumo") return INDISPONIVEL;
  try {
    const lido = await lerFinanceiro(pool, t);
    if (!lido) return IDENTIFICAR;
    const { contratos, faturas, consulta } = lido.dados;
    const hoje = hojeEm(agora);
    const planoDe = new Map((contratos ?? []).map((c) => [c.id, c.plano]));
    return {
      resultado: "consulta_ao_vivo" as const,
      consultado_em: consulta,
      // `null` num bloco = o sistema do provedor não respondeu àquela parte.
      contratos: contratos && contratos.map(({ plano, status, internet }) => ({ plano, status, internet })),
      faturas_em_aberto: faturas && {
        total: faturas.total,
        lista: faturas.itens.map((f) => ({
          fatura: f.id,
          vencimento: f.vencimento && diaBr(f.vencimento),
          situacao: situacao(f.vencimento, hoje),
          valor: formatCentsBRL(f.valor_cents),
          plano: (f.contrato && planoDe.get(f.contrato)) || null,
          tem_pix: f.pix,
          tem_boleto: f.boleto || f.linha_digitavel !== null,
        })),
      },
    };
  } catch (causa) {
    return falhou(t, "financeiro", causa);
  }
}
export type ConsultaFinanceira = Awaited<ReturnType<typeof consultarFinanceiro>>;

export type CobrancaPronta = {
  resultado: "pronta";
  /** A primeira mensagem, ou a legenda do PDF. */
  texto: string;
  /** Pix copia e cola ou linha digitável: vai sozinho numa mensagem, para o cliente copiar inteiro. */
  codigo: string | null;
  pdf: { nome: string; base64: string } | null;
};

function textoDoPix(f: Fatura, codigo: string, hoje: string) {
  const doCodigo = valorDoCodigoPix(codigo);
  const venc = f.vencimento ? ` com vencimento em ${diaBr(f.vencimento)}` : "";
  // O valor anunciado é o que o banco vai cobrar. Sem ele no código, a fatura vencida pode ter acréscimo.
  const valor = doCodigo !== null && doCodigo !== f.valor_cents ? "no valor atualizado de" : "no valor de";
  const acrescimo = doCodigo === null && vencida(f.vencimento, hoje)
    ? " Se houver multa e juros, o total aparece no aplicativo do seu banco antes de confirmar." : "";
  return `Pix da fatura${venc}, ${valor} ${formatCentsBRL(doCodigo ?? f.valor_cents)}.${acrescimo} Copie o código abaixo:`;
}

function textoDoBoleto(f: Fatura, temCodigo: boolean) {
  const venc = f.vencimento ? ` com vencimento em ${diaBr(f.vencimento)}` : "";
  const copie = temCodigo ? " Código de barras para copiar abaixo:" : "";
  return `Boleto da fatura${venc}, no valor de ${formatCentsBRL(f.valor_cents)}.${copie}`;
}

export async function prepararCobranca(
  pool: pg.Pool, t: Turno, pedido: { fatura: string; forma: "pix" | "boleto" }, agora = new Date(),
): Promise<CobrancaPronta | { resultado: "indisponivel" | "identificar_primeiro" | "fatura_nao_encontrada" | "forma_indisponivel" }> {
  if (papelDoTurno(t) !== "resumo") return INDISPONIVEL;
  try {
    const lido = await lerFinanceiro(pool, t);
    if (!lido) return IDENTIFICAR;
    if (!lido.dados.faturas) return INDISPONIVEL;
    // O número da fatura vem do modelo: só vale se estiver entre as abertas do titular conferido.
    const f = lido.dados.faturas.itens.find((x) => x.id === pedido.fatura);
    if (!f) return { resultado: "fatura_nao_encontrada" };
    let via: z.infer<typeof cobranca> | null = null;
    let semResposta = false;
    if (pedido.forma === "pix" ? f.pix : f.boleto) {
      try {
        via = await perguntarAoLeitor(lido.cfg, "agente/cobranca", {
          "X-Customer": lido.vinculo.customer_id, "X-Invoice": f.id, "X-Kind": pedido.forma,
        }, cobranca);
      } catch (causa) {
        // Segunda via desligada ou PDF fora do ar: no boleto, a linha digitável que acabou de ser lida resolve.
        semResposta = !(causa instanceof NadaNoLeitor);
        if (semResposta) falhou(t, "cobranca", causa);
      }
      if (via && via.forma !== pedido.forma) return INDISPONIVEL;
      // O leitor recusa (404) quando o banco não gera o Pix; qualquer outra falha é falta de resposta.
      if (via?.forma === "pix" && !ehCodigoPix(via.codigo)) return INDISPONIVEL;
      if (semResposta && pedido.forma === "pix") return INDISPONIVEL;
    }
    const pdf = via?.forma === "boleto" ? { nome: via.nome, base64: via.pdf } : null;
    const codigoDaCobranca = pedido.forma === "pix" ? (via?.forma === "pix" ? via.codigo : null) : f.linha_digitavel;
    if (!pdf && !codigoDaCobranca) return { resultado: "forma_indisponivel" };
    if (!mesmo(await lerVinculo(pool, t), lido.vinculo)) return INDISPONIVEL;
    const texto = pedido.forma === "pix" && codigoDaCobranca
      ? textoDoPix(f, codigoDaCobranca, hojeEm(agora)) : textoDoBoleto(f, codigoDaCobranca !== null);
    return { resultado: "pronta", texto, codigo: codigoDaCobranca, pdf };
  } catch (causa) {
    return falhou(t, "cobranca", causa);
  }
}
