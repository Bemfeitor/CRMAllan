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
/** O mesmo titular já ligado a este contato neste atendimento, sem o prazo de 30 minutos. */
export const jaLigadoSql = `select 1 from isp_vinculos v join conversations c on c.organization_id=v.organization_id
   and c.contact_id=v.contact_id
 where v.organization_id=$1 and c.id=$2 and v.contact_id=$3 and v.customer_id=$4 and v.confirmed_at>=c.service_started_at`;
const mesmo = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export type Identificacao =
  | {
    resultado: "identificado"; primeiro_nome: string;
    /** Como chamar a pessoa. `null` para empresa: o nome é a razão social. */
    vocativo: string | null;
    /** O mesmo titular já tinha sido identificado neste atendimento: o aviso de atraso não se repete. */
    repetido: boolean;
  }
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
    const repetido = (await pool.query(jaLigadoSql, [t.org, t.conversa, t.contato, achado.cliente])).rows.length > 0;
    const gravado = await pool.query(identificarSql, [
      ...parametrosDoTurno(t, false), achado.cliente, turno.service_revision,
    ]);
    if (gravado.rows.length !== 1) return INDISPONIVEL;
    aoIdentificar?.();
    return { resultado: "identificado", primeiro_nome: achado.nome, vocativo: documento.length === 11 ? achado.nome || null : null, repetido };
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

function resumir({ contratos, faturas, consulta }: z.infer<typeof financeiro>, hoje: string) {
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
}

export async function consultarFinanceiro(pool: pg.Pool, t: Turno, agora = new Date()) {
  if (papelDoTurno(t) !== "resumo") return INDISPONIVEL;
  try {
    const lido = await lerFinanceiro(pool, t);
    if (!lido) return IDENTIFICAR;
    return resumir(lido.dados, hojeEm(agora));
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
  /** O código Pix em cartão, onde o canal desenha: número da cobrança e total. */
  cartao: { numero: string; total_cents: number } | null;
  pdf: { nome: string; base64: string } | null;
  /** Vai por último, sozinha, com as respostas prontas para tocar. */
  pergunta?: { texto: string; opcoes: string[] } | null;
};

/** O valor anunciado é o que o banco vai cobrar. Sem ele no código, a fatura vencida pode ter acréscimo. */
function valorDoPix(f: Fatura, codigo: string, hoje: string) {
  const doCodigo = valorDoCodigoPix(codigo);
  return {
    cents: doCodigo ?? f.valor_cents,
    atualizado: doCodigo !== null && doCodigo !== f.valor_cents,
    acrescimo: doCodigo === null && vencida(f.vencimento, hoje)
      ? "Multa e juros, se houver, aparecem no aplicativo do seu banco." : "",
  };
}

function textoDoPix(f: Fatura, codigo: string, hoje: string) {
  const v = valorDoPix(f, codigo, hoje);
  const venc = f.vencimento ? ` com vencimento em ${diaBr(f.vencimento)}` : "";
  return `Pix da fatura${venc}, no valor ${v.atualizado ? "atualizado " : ""}de ${formatCentsBRL(v.cents)}.` +
    `${v.acrescimo && ` ${v.acrescimo}`} Copie o código abaixo:`;
}

function textoDoBoleto(f: Fatura, temCodigo: boolean) {
  const venc = f.vencimento ? ` com vencimento em ${diaBr(f.vencimento)}` : "";
  const copie = temCodigo ? " Código de barras para copiar abaixo:" : "";
  return `Boleto da fatura${venc}, no valor de ${formatCentsBRL(f.valor_cents)}.${copie}`;
}

type Lido = NonNullable<Awaited<ReturnType<typeof lerFinanceiro>>>;

async function montarCobranca(
  pool: pg.Pool, t: Turno, lido: Lido, f: Fatura, forma: "pix" | "boleto", agora: Date,
): Promise<CobrancaPronta | { resultado: "indisponivel" | "forma_indisponivel" }> {
  let via: z.infer<typeof cobranca> | null = null;
  let semResposta = false;
  if (forma === "pix" ? f.pix : f.boleto) {
    try {
      via = await perguntarAoLeitor(lido.cfg, "agente/cobranca", {
        "X-Customer": lido.vinculo.customer_id, "X-Invoice": f.id, "X-Kind": forma,
      }, cobranca);
    } catch (causa) {
      // Segunda via desligada ou PDF fora do ar: no boleto, a linha digitável que acabou de ser lida resolve.
      semResposta = !(causa instanceof NadaNoLeitor);
      if (semResposta) falhou(t, "cobranca", causa);
    }
    if (via && via.forma !== forma) return INDISPONIVEL;
    // O leitor recusa (404) quando o banco não gera o Pix; qualquer outra falha é falta de resposta.
    if (via?.forma === "pix" && !ehCodigoPix(via.codigo)) return INDISPONIVEL;
    if (semResposta && forma === "pix") return INDISPONIVEL;
  }
  const pdf = via?.forma === "boleto" ? { nome: via.nome, base64: via.pdf } : null;
  const codigoDaCobranca = forma === "pix" ? (via?.forma === "pix" ? via.codigo : null) : f.linha_digitavel;
  if (!pdf && !codigoDaCobranca) return { resultado: "forma_indisponivel" };
  if (!mesmo(await lerVinculo(pool, t), lido.vinculo)) return INDISPONIVEL;
  if (forma === "pix" && codigoDaCobranca) {
    const hoje = hojeEm(agora);
    return {
      resultado: "pronta", texto: textoDoPix(f, codigoDaCobranca, hoje), codigo: codigoDaCobranca, pdf,
      cartao: { numero: f.id, total_cents: valorDoPix(f, codigoDaCobranca, hoje).cents },
    };
  }
  return { resultado: "pronta", texto: textoDoBoleto(f, codigoDaCobranca !== null), codigo: codigoDaCobranca, cartao: null, pdf };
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
    return await montarCobranca(pool, t, lido, f, pedido.forma, agora);
  } catch (causa) {
    return falhou(t, "cobranca", causa);
  }
}

export type Atraso =
  | { resultado: "em_dia" | "bloqueado_sem_atraso" | "sem_resposta"; consulta: ConsultaAoVivo | null }
  | {
    resultado: "em_atraso"; consulta: ConsultaAoVivo; bloqueada: boolean; vencidas: number; fatura: string;
    /** `null` = o aviso sai sem código, porque nem o Pix nem a linha digitável vieram. */
    forma: "pix" | "boleto" | null; cobranca: CobrancaPronta;
  };
type ConsultaAoVivo = Extract<ConsultaFinanceira, { resultado: "consulta_ao_vivo" }>;

const MAX_NA_LISTA = 5;
const PERGUNTA_DO_PDF = { texto: "Deseja o PDF da fatura?", opcoes: ["Sim", "Não precisa"] };

/**
 * O QUE O TITULAR PRECISA SABER LOGO DEPOIS DE IDENTIFICADO: fatura vencida e, se for o caso, o bloqueio que
 * ela causou, já com o Pix. O texto é do sistema: valor, data e bloqueio não passam pela redação do modelo.
 * Só a cobrança mais antiga ganha código aqui; gerar todas registraria no banco Pix que ninguém pediu.
 */
export async function prepararAvisoDeAtraso(
  pool: pg.Pool, t: Turno, vocativo: string | null, agora = new Date(),
): Promise<Atraso> {
  const semResposta = { resultado: "sem_resposta", consulta: null } as const;
  if (papelDoTurno(t) !== "resumo") return semResposta;
  try {
    const lido = await lerFinanceiro(pool, t);
    if (!lido) return semResposta;
    const hoje = hojeEm(agora);
    const consulta = resumir(lido.dados, hoje);
    const { contratos, faturas } = lido.dados;
    if (!faturas) return { resultado: "sem_resposta", consulta };
    const bloqueados = new Set((contratos ?? []).filter((c) => c.status === "ativo" && c.internet === "bloqueada").map((c) => c.id));
    const vencidas = faturas.itens.filter((f) => vencida(f.vencimento, hoje))
      .sort((a, b) => a.vencimento!.localeCompare(b.vencimento!));
    if (!vencidas.length) return { resultado: bloqueados.size ? "bloqueado_sem_atraso" : "em_dia", consulta };
    // O bloqueio só é explicado pelo atraso quando a fatura vencida é do contrato bloqueado.
    const doBloqueio = vencidas.filter((f) => bloqueados.size > 0 && (f.contrato === null || bloqueados.has(f.contrato)));
    const f = doBloqueio[0] ?? vencidas[0]!;
    const bloqueada = doBloqueio.length > 0;

    let forma: "pix" | "boleto" | null = null;
    let cobrada: CobrancaPronta | null = null;
    for (const tentativa of ["pix", "boleto"] as const) {
      // O PDF fica para quando a pessoa quiser: aqui o boleto vai só pela linha digitável.
      if (tentativa === "pix" ? !f.pix : f.linha_digitavel === null) continue;
      const r = await montarCobranca(pool, t, lido, tentativa === "boleto" ? { ...f, boleto: false } : f, tentativa, agora);
      if (r.resultado === "pronta") { forma = tentativa; cobrada = r; break; }
    }
    if (!mesmo(await lerVinculo(pool, t), lido.vinculo)) return semResposta;

    const codigo = cobrada?.codigo ?? null;
    const pix = forma === "pix" && codigo ? valorDoPix(f, codigo, hoje) : null;
    const dia = `${diaBr(f.vencimento!)}${codigo ? ", já está disponível" : ""}`;
    const linhas: string[] = [];
    if (bloqueada) {
      linhas.push(`${vocativo ? `${vocativo}, sua` : "Sua"} internet está bloqueada por causa do atraso no pagamento.`, "");
    }
    const comeco = vocativo && !bloqueada ? `${vocativo}, identificamos` : "Identificamos";
    if (vencidas.length === 1) linhas.push(`${comeco} uma fatura em aberto: ${dia}.`);
    else {
      linhas.push(
        `${comeco} ${vencidas.length} faturas em aberto:`,
        ...vencidas.slice(0, MAX_NA_LISTA).map((x) => `• ${diaBr(x.vencimento!)}: ${formatCentsBRL(x.valor_cents)}`),
        ...(vencidas.length > MAX_NA_LISTA ? [`• e mais ${vencidas.length - MAX_NA_LISTA}`] : []),
        "", `Fatura de ${dia}.`,
      );
    }
    linhas.push(`${pix?.atualizado ? "Valor atualizado" : "Valor"}: ${formatCentsBRL(pix?.cents ?? f.valor_cents)}`);
    if (pix?.acrescimo) linhas.push(pix.acrescimo);
    if (bloqueada) linhas.push("", "Assim que o pagamento for confirmado, a liberação é automática.");
    if (codigo) linhas.push("", pix ? "Copie o código Pix abaixo:" : "Código de barras para copiar abaixo:");
    return {
      resultado: "em_atraso", consulta, bloqueada, vencidas: vencidas.length, fatura: f.id, forma,
      cobranca: {
        resultado: "pronta", texto: linhas.join("\n"), codigo, cartao: cobrada?.cartao ?? null, pdf: null,
        // Sem código a conversa vai para uma pessoa: oferecer o PDF ali atrasaria a passagem.
        pergunta: codigo && f.boleto ? PERGUNTA_DO_PDF : null,
      },
    };
  } catch (causa) {
    falhou(t, "atraso", causa);
    return semResposta;
  }
}
