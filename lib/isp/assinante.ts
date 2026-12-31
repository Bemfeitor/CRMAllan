/**
 * O ASSINANTE NO ERP: o que a tela recebe depois que o contato é ligado a um cliente do provedor.
 *
 * Schemas estritos nos dois sentidos: o que o leitor (`integrations/isp/reader.py`) devolve passa
 * por aqui antes de chegar ao navegador, e campo a mais é recusa, não vazamento. O documento vem
 * mascarado do leitor; o código do cliente no ERP não desce para a tela.
 */
import { z } from "zod";

import { contrato } from "@/lib/isp/ficha";

const id = z.string().regex(/^[1-9]\d{0,14}$/);
const instante = z.string().datetime();

const pessoa = { nome: z.string().max(120), documento: z.string().max(20) };

/** `POST /v1/identificar` do leitor: quem tem este documento ou este telefone. */
export const achados = z.object({
  clientes: z.array(z.object({ id, ...pessoa, contratos: z.array(contrato).max(100) }).strict()).max(5),
  consulta: instante,
}).strict();
export type Achado = z.infer<typeof achados>["clientes"][number];

/** O mesmo achado na tela: no lugar do código do ERP, um recibo assinado que só serve para confirmar. */
export type Candidato = Omit<Achado, "id"> & { recibo: string };

export const STATUS_DO_CHAMADO = ["novo", "pendente", "em_andamento", "solucionado", "cancelado", "outro"] as const;
export const STATUS_DA_ORDEM = [
  "aberta", "em_analise", "encaminhada", "assumida", "agendada", "reagendar", "deslocamento", "execucao", "finalizada", "outro",
] as const;

const fatura = z.object({
  id,
  contrato: id.nullable(),
  vencimento: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  valor_cents: z.number().int().min(0),
  linha_digitavel: z.string().regex(/^\d{47,48}$/).nullable(),
  boleto: z.boolean(),
  pix: z.boolean(),
}).strict();
export type Fatura = z.infer<typeof fatura>;

// `null` num bloco = o ERP não respondeu àquela consulta. Nunca equivale a "não há".
export const assinante = z.object({
  cliente: z.object(pessoa).strict(),
  contratos: z.array(contrato).max(100).nullable(),
  faturas: z.object({ total: z.number().int().min(0), itens: z.array(fatura).max(12) }).strict().nullable(),
  chamados: z.array(z.object({
    id, protocolo: z.string().max(40), titulo: z.string().max(120), status: z.enum(STATUS_DO_CHAMADO), aberto_em: instante.nullable(),
  }).strict()).max(10).nullable(),
  ordens: z.array(z.object({
    id, status: z.enum(STATUS_DA_ORDEM), aberta_em: instante.nullable(), agenda: instante.nullable(),
  }).strict()).max(10).nullable(),
  consulta: instante,
}).strict();
export type Assinante = z.infer<typeof assinante>;

export type EstadoDoAssinante =
  /**
   * `origem: "espelho"` = cópia periódica no banco do CRM. Ela não traz chamados, ordens, linha digitável
   * nem diz se há Pix ou boleto: ali, `null` e `false` são "não copiado", e só a consulta ao provedor responde.
   */
  | { estado: "identificado"; origem: "espelho" | "provedor"; assinante: Assinante }
  /** `respondeu: false` = o ERP não atendeu à busca pelo telefone; o campo de documento continua valendo. */
  | { estado: "nao_identificado"; sugestoes: Candidato[]; respondeu: boolean };

/** O CPF ou CNPJ que o cliente escreveu. O número fica no servidor. */
export interface DocumentoNaConversa {
  em: string | null;
  pendente: boolean;
  /** A conversa está com o agente de IA, e a identificação é dele. */
  aguardar_agente: boolean;
  vinculado_em: string | null;
}
export type IdentificacaoAutomatica =
  | { resultado: "identificado" | "nada" | "nao_encontrado" }
  | { resultado: "escolher"; candidatos: Candidato[] };

export const cobranca = z.discriminatedUnion("forma", [
  z.object({ forma: z.literal("pix"), codigo: z.string().min(20).max(1000) }).strict(),
  z.object({ forma: z.literal("boleto"), nome: z.string().regex(/^fatura-\d{1,15}\.pdf$/), pdf: z.string().max(9_400_000) }).strict(),
]);
export type Cobranca = z.infer<typeof cobranca>;

/** A data de vencimento é dia civil: passou só quando o dia de hoje, no fuso de quem atende, é maior. */
export function vencida(vencimento: string | null, hoje: string): boolean {
  return vencimento !== null && vencimento < hoje;
}

/** Pontua o CPF ou CNPJ enquanto a pessoa digita. */
export function formatarDocumento(bruto: string): string {
  const d = bruto.replace(/[^0-9a-z]/gi, "").toUpperCase().slice(0, 14);
  if (/^\d{0,11}$/.test(d)) {
    return d.replace(/^(\d{3})(\d)/, "$1.$2").replace(/^(\d{3}\.\d{3})(\d)/, "$1.$2").replace(/^(\d{3}\.\d{3}\.\d{3})(\d)/, "$1-$2");
  }
  return [d.slice(0, 2), d.slice(2, 5), d.slice(5, 8)].filter(Boolean).join(".") +
    (d.length > 8 ? `/${d.slice(8, 12)}` : "") + (d.length > 12 ? `-${d.slice(12)}` : "");
}
