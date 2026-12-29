/**
 * As ferramentas do agente de atendimento do provedor, montadas por turno. O motor entrega o envio e
 * o registro da prova; aqui ficam o vocabulário que o modelo lê e o que ele recebe de volta.
 */
import { tool } from "ai";
import type pg from "pg";
import { z } from "zod";

import { audit } from "@/lib/audit";
import type { Turno } from "@/lib/isp/agentes";
import {
  consultarFinanceiro, identificarTitular, prepararCobranca, type CobrancaPronta, type ConsultaFinanceira,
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

const comOrientacao = <R extends keyof typeof ORIENTACAO>(resultado: R) => ({ resultado, orientacao: ORIENTACAO[resultado] });

export function ferramentasDaRecepcao({ pool, turno, registrar, enviar }: MotorDaRecepcao) {
  const enviadas = new Set<string>();
  const auditar = (action: "isp.subscriber_linked" | "isp.invoice_copy_read", metadata: Record<string, unknown>) =>
    void audit({
      action, organizationId: turno.org, resourceType: "contact", resourceId: turno.contato,
      metadata: { conversation_id: turno.conversa, agent_id: turno.agente, origem: "agente_ia", ...metadata },
    });

  return {
    identificar_titular: tool({
      description:
        "Localiza o cadastro do titular pelo CPF ou CNPJ que o cliente já escreveu na conversa. O sistema lê o número " +
        "direto da mensagem: não repita nem peça de novo se ele já veio. Confirme com o cliente só o primeiro nome.",
      inputSchema: semArgumentos,
      execute: async () => {
        const r = await identificarTitular(pool, turno, () => auditar("isp.subscriber_linked", {}));
        return r.resultado === "identificado" ? r : comOrientacao(r.resultado);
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
    enviar_cobranca: tool({
      description:
        "Busca agora e ENVIA ao cliente o Pix ou o boleto de uma fatura em aberto. O sistema escreve a mensagem com " +
        "vencimento e valor e manda o código: não escreva código Pix nem código de barras. Use quando o cliente " +
        "quiser pagar. Sem preferência, use pix se a fatura tiver; senão, boleto. O Pix é gerado na hora no banco e tem " +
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
          return { resultado: desfecho, orientacao: "O cliente escreveu de novo ou uma pessoa assumiu. Não envie mais nada e encerre agora." };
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
