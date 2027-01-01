/**
 * As ferramentas do agente de atendimento do provedor, montadas por turno. O motor entrega o envio e
 * o registro da prova; aqui ficam o vocabulário que o modelo lê e o que ele recebe de volta.
 */
import { tool } from "ai";
import type pg from "pg";
import { z } from "zod";

import { audit } from "@/lib/audit";
import type { Turno } from "@/lib/isp/agentes";
import { consultarConfianca, liberarConfianca, type Liberacao, type SituacaoDaConfianca } from "@/lib/isp/confianca";
import {
  consultarFinanceiro, identificarTitular, prepararAvisoDeAtraso, prepararCobranca, type CobrancaPronta, type ConsultaFinanceira,
} from "@/lib/isp/recepcao";

/**
 * `parcial` = o texto saiu e o código não: o cliente viu uma cobrança incompleta.
 * `interrompida` = o cliente escreveu de novo ou uma pessoa assumiu: o turno acabou.
 */
export type DesfechoDoEnvio = "enviada" | "parcial" | "nao_enviada" | "interrompida";

export interface MotorDaRecepcao {
  pool: pg.Pool;
  turno: Turno;
  /** O que o sistema do provedor respondeu, para as travas de promessa e de valor do turno. */
  registrar: (consulta: Extract<ConsultaFinanceira, { resultado: "consulta_ao_vivo" }>) => void;
  enviar: (cobranca: CobrancaPronta) => Promise<DesfechoDoEnvio>;
}

const semArgumentos = z.object({}).strict();

// "Só um instante" seguido da passagem deixa o cliente esperando sem saber quem vai responder.
const AVISAR_E_PASSAR =
  "Não diga que está verificando: diga que uma pessoa da equipe vai continuar por aqui e, em seguida, passe para ela.";

const ORIENTACAO = {
  pedir_documento: "Peça o CPF ou CNPJ do titular da internet, uma vez só.",
  conferir_documento: "Cadastro não encontrado. Peça para conferir o número ou informar o documento de quem assinou o contrato.",
  passar_para_pessoa: `Não dá para identificar com segurança. ${AVISAR_E_PASSAR}`,
  identificar_primeiro: "Use identificar_titular antes.",
  fatura_nao_encontrada: "Essa fatura não está em aberto. Use consultar_financeiro e escolha uma da lista.",
  forma_indisponivel: "Essa forma não está disponível nesta fatura; em fatura vencida o banco pode recusar o Pix. Ofereça a outra ou passe para uma pessoa.",
  indisponivel: `O sistema do provedor não respondeu. Não suponha a situação. ${AVISAR_E_PASSAR}`,
} as const;

const TESTAR =
  "Peça para testar. Se não voltar em alguns minutos: desligar da tomada os dois aparelhos, esperar 3 minutos e ligar de novo.";

// Sem direito não é motivo para passar na hora: a equipe só entra se o cliente insistir.
const SE_INSISTIR =
  "Ofereça o Pix, que libera a internet sozinho. Não passe ainda para uma pessoa. Se ele já ouviu isso nesta conversa e " +
  "insiste na liberação, não libere: avise que uma pessoa da equipe vai continuar por aqui e passe para ela.";

const DIREITO: Record<SituacaoDaConfianca, string> = {
  tem_direito:
    "Tem direito. Se o cliente já pediu para liberar, use liberar_confianca agora, sem passar para ninguém. " +
    "Se só perguntou, responda que tem direito, que são 2 dias e só uma vez por mês, e pergunte se quer que libere agora. Não diga que já liberou.",
  usada_no_mes:
    `Não tem direito: já usou neste mês, na data de ultima_liberacao. Explique que é uma vez por mês, sem prorrogação. ${SE_INSISTIR}`,
  ativa: `O desbloqueio de confiança já está valendo agora. ${TESTAR}`,
  sem_bloqueio: "Este contrato não está bloqueado: não há o que liberar. Se está sem internet, trate como problema técnico.",
  nao_permitido:
    "Não tem direito agora: o sistema do provedor está com restrição para este contrato, que só sai com o pagamento das faturas " +
    `em atraso. Explique isso sem julgar. ${SE_INSISTIR}`,
  conferir: `O sistema não confirma o direito. Não prometa nem diga que liberou. ${AVISAR_E_PASSAR}`,
};

const INTERROMPIDA = "O cliente escreveu de novo ou uma pessoa assumiu. Não envie mais nada e encerre agora.";
const RETOMAR_PEDIDO = "Retome a primeira demanda do cliente, mesmo que tenha informado o CPF depois dela. Não ofereça PDF nem repita a cobrança sem pedido. Se o motivo inicial foi técnico e o contrato está liberado, siga a triagem técnica agora.";

const comOrientacao = <R extends keyof typeof ORIENTACAO>(resultado: R) => ({ resultado, orientacao: ORIENTACAO[resultado] });

export function ferramentasDaRecepcao({ pool, turno, registrar, enviar }: MotorDaRecepcao) {
  const enviadas = new Set<string>();
  let avisou = false;
  const liberacoes = new Map<string, Promise<Liberacao>>();
  const auditar = (action: "isp.subscriber_linked" | "isp.invoice_copy_read" | "isp.trust_unlock_requested", metadata: Record<string, unknown>) =>
    void audit({
      action, organizationId: turno.org, resourceType: "contact", resourceId: turno.contato,
      metadata: { conversation_id: turno.conversa, agent_id: turno.agente, origem: "agente_ia", ...metadata },
    });

  return {
    identificar_titular: tool({
      description:
        "Localiza o cadastro do titular pelo CPF ou CNPJ que o cliente já escreveu na conversa. O sistema lê o número " +
        "direto da mensagem: não repita nem peça de novo se ele já veio. Use antes de escrever qualquer mensagem. Se houver " +
        "fatura vencida, o próprio sistema já ENVIA ao cliente o aviso com o Pix, e o bloqueio se houver: siga a orientação da resposta.",
      inputSchema: semArgumentos,
      execute: async () => {
        const r = await identificarTitular(pool, turno, () => auditar("isp.subscriber_linked", {}));
        if (r.resultado !== "identificado") return comOrientacao(r.resultado);
        const titular = { resultado: r.resultado, primeiro_nome: r.primeiro_nome };
        const a = await prepararAvisoDeAtraso(pool, turno, r.vocativo);
        if (a.consulta) registrar(a.consulta);
        const financeiro = a.consulta;
        if (a.resultado !== "em_atraso") {
          return { ...titular, financeiro, orientacao: {
            sem_resposta: "O financeiro não respondeu. Não diga que está em dia nem que há atraso.",
            em_dia: "Sem fatura em atraso. Confirme o primeiro nome e siga com o pedido do cliente. Não mencione fatura, vencimento ou pagamento sem ele perguntar. Retome a primeira demanda, mesmo que o CPF tenha vindo depois.",
            bloqueado_sem_atraso: `A internet consta bloqueada sem fatura vencida. ${AVISAR_E_PASSAR}`,
          }[a.resultado] };
        }
        const aviso = { bloqueio_informado: a.bloqueada, faturas_vencidas: a.vencidas, fatura_enviada: a.fatura, forma: a.forma };
        if (r.repetido || avisou) {
          return { ...titular, financeiro, orientacao: "O aviso de atraso já foi dado neste atendimento. Não repita; siga com o pedido." };
        }
        // Antes da espera, como em enviar_cobranca: duas chamadas na mesma etapa rodam ao mesmo tempo.
        avisou = true;
        const chave = a.forma && `${a.fatura}:${a.forma}`;
        if (chave) enviadas.add(chave);
        const desfecho = await enviar(a.cobranca).catch((causa: unknown) => {
          if (chave) enviadas.delete(chave);
          throw causa;
        });
        if (desfecho === "interrompida") return { ...titular, aviso_de_atraso: desfecho, orientacao: INTERROMPIDA };
        if (desfecho === "nao_enviada") {
          if (chave) enviadas.delete(chave);
          return { ...titular, financeiro, aviso_de_atraso: desfecho, orientacao:
            "O aviso não saiu. Informe você a fatura em atraso e envie a cobrança com enviar_cobranca." };
        }
        auditar("isp.invoice_copy_read", { forma: a.forma, desfecho, motivo: "aviso_de_atraso" });
        if (desfecho === "parcial" || a.forma === null) {
          return { ...titular, financeiro, aviso_de_atraso: "sem_codigo", ...aviso, orientacao:
            `O cliente recebeu o aviso do atraso, mas sem código para pagar. ${AVISAR_E_PASSAR}` };
        }
        return { ...titular, financeiro, aviso_de_atraso: desfecho, ...aviso, orientacao:
          `O cliente JÁ recebeu o aviso com vencimento, valor e código${a.bloqueada ? ", e já sabe do bloqueio" : ""}. ` +
          `Não repita nada disso. ${RETOMAR_PEDIDO}` };
      },
    }),
    consultar_financeiro: tool({
      description:
        "Consulta agora, no sistema do provedor, os contratos e as faturas em aberto do titular identificado. " +
        "Internet bloqueada significa bloqueio no contrato. Fatura a_vencer não é atraso. Fatura paga sai da lista " +
        "quando a baixa entra. Bloco null significa que o sistema não respondeu, nunca que não há nada. " +
        "O valor é o que consta em aberto: não calcule multa, juros nem desconto.",
      inputSchema: semArgumentos,
      execute: async () => {
        const r = await consultarFinanceiro(pool, turno);
        if (r.resultado !== "consulta_ao_vivo") return comOrientacao(r.resultado);
        registrar(r);
        return r;
      },
    }),
    consultar_confianca: tool({
      description:
        "Confere agora, no sistema do provedor, se o titular identificado tem direito ao desbloqueio de confiança: 2 dias de " +
        "internet para quem está bloqueado por atraso, uma vez por mês. Use sempre que o cliente perguntar por ele, pedir para " +
        "liberar ou desbloquear, ou disser que vai pagar depois. Não altera nada. Siga a orientação de cada contrato.",
      inputSchema: semArgumentos,
      execute: async () => {
        const r = await consultarConfianca(pool, turno);
        if (r.resultado !== "consulta_ao_vivo") return comOrientacao(r.resultado);
        if (r.contratos.length === 0) return { ...r, orientacao: DIREITO.conferir };
        return { ...r, contratos: r.contratos.map((c) => ({ ...c, orientacao: DIREITO[c.situacao] })) };
      },
    }),
    liberar_confianca: tool({
      description:
        "LIBERA a internet por 2 dias pelo desbloqueio de confiança. Gasta o direito do mês do cliente e não dá para desfazer. " +
        "Use só quando o cliente pediu a liberação ou respondeu que quer. Perguntar se tem direito não é pedir: nesse caso use " +
        "consultar_confianca. O sistema confere o direito de novo antes de liberar.",
      inputSchema: z.object({
        contrato: z.string().regex(/^[1-9]\d{0,14}$/).optional()
          .describe("Campo contrato de consultar_confianca. Só quando mais de um contrato tem direito e o cliente disse qual."),
      }).strict(),
      execute: async ({ contrato }) => {
        const chave = contrato ?? "";
        const pedida = liberacoes.get(chave);
        // Antes da espera: duas chamadas na mesma etapa rodam ao mesmo tempo e dividem a mesma resposta.
        const pedido = pedida ?? liberarConfianca(pool, turno, { contrato });
        liberacoes.set(chave, pedido);
        const r = await pedido;
        switch (r.resultado) {
          case "indisponivel":
          case "identificar_primeiro":
            return comOrientacao(r.resultado);
          case "escolher_contrato":
            return { ...r, orientacao: "Mais de um contrato tem direito. Pergunte qual, pelo plano, e chame de novo com o contrato." };
          case "sem_direito":
            return { ...r, orientacao: DIREITO[r.situacao] };
          case "desligada":
            return { resultado: "nao_liberada", orientacao: `Tem direito, mas quem libera é a equipe. Não diga que liberou. ${AVISAR_E_PASSAR}` };
        }
        if (!pedida) auditar("isp.trust_unlock_requested", { contrato: r.contrato, resultado: r.resultado });
        return r.resultado === "liberada"
          ? { resultado: r.resultado, orientacao:
            `Liberado agora. Diga que liberou por 2 dias e que essa liberação vale uma vez por mês. ${TESTAR}` }
          : { resultado: r.resultado, orientacao: `O pedido saiu, mas o sistema não confirmou. Não diga que liberou nem tente de novo. ${AVISAR_E_PASSAR}` };
      },
    }),
    enviar_cobranca: tool({
      description:
        "Busca agora e ENVIA ao cliente o Pix ou o boleto de uma fatura em aberto. O sistema escreve a mensagem com " +
        "vencimento e valor e manda o código: não escreva código Pix nem código de barras. Use quando o cliente " +
        "quiser pagar ou aceitar o PDF: a forma boleto manda o PDF da fatura. Sem preferência, use pix se a fatura tiver; senão, boleto. O Pix é gerado na hora no banco e tem " +
        "validade: se o cliente disser que o código venceu ou deu erro, envie de novo uma vez.",
      inputSchema: z.object({
        fatura: z.string().regex(/^[1-9]\d{0,14}$/).describe("Campo fatura devolvido por consultar_financeiro."),
        forma: z.enum(["pix", "boleto"]),
      }).strict(),
      execute: async ({ fatura, forma }) => {
        const chave = `${fatura}:${forma}`;
        if (enviadas.has(chave)) return { resultado: "ja_enviada" as const };
        // Antes da espera: duas chamadas na mesma etapa rodam ao mesmo tempo.
        enviadas.add(chave);
        const pronta = await prepararCobranca(pool, turno, { fatura, forma });
        if (pronta.resultado !== "pronta") {
          enviadas.delete(chave);
          return comOrientacao(pronta.resultado);
        }
        const desfecho = await enviar(pronta).catch((causa: unknown) => {
          enviadas.delete(chave);
          throw causa;
        });
        if (desfecho === "interrompida") {
          return { resultado: desfecho, orientacao: INTERROMPIDA };
        }
        if (desfecho === "nao_enviada") {
          enviadas.delete(chave);
          return { resultado: desfecho, orientacao: "A cobrança não saiu. Não diga que enviou; passe para uma pessoa da equipe." };
        }
        auditar("isp.invoice_copy_read", { forma, desfecho });
        return desfecho === "enviada"
          ? { resultado: desfecho, orientacao: "O cliente já recebeu. Informe só o prazo de baixa, sem repetir código nem valor." }
          : { resultado: desfecho, orientacao: "O texto saiu sem o código. Passe para uma pessoa da equipe." };
      },
    }),
  };
}
