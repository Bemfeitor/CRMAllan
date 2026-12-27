/**
 * O que `mensagens` (texto) e `midia` (arquivo) aceitam do visitante. Uma régua só: as duas são
 * públicas e qualquer uma pode trazer a primeira mensagem, com aceite, contato e contexto.
 */
import { z } from "zod";

export const TEXTO_MAXIMO = 2000;
/**
 * Caracteres proibidos: controles C0 (menos tab e quebra de linha, que são texto normal),
 * DEL e C1, e os de direção (embedding e isolamento bidi, que trocam a ordem do que se lê).
 * U+200D não entra: emoji composto usa.
 */
const PROIBIDOS =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u202A-\u202E\u2066-\u2069]/;

/** Telefone só em formato internacional (+ e 8 a 15 dígitos), depois de tirar os separadores. */
const TELEFONE_INTERNACIONAL = /^\+[0-9]{8,15}$/;

/**
 * O que o visitante informa no primeiro contato. A hora do aceite não vem aqui: é a do servidor.
 * Formato inválido NÃO recusa aqui: vira vazio, e a ingestão decide. Campo `obrigatorio` que
 * ficou vazio recusa; campo opcional ou oculto segue sem ele. Só o nome acima do teto ou com caractere de controle/bidi dá 422.
 * Único tratamento de texto: tirar espaço, parênteses, hífen e ponto do telefone. Nenhum DDI é inventado.
 */
const contatoSchema = z.object({
  nome: z
    .string()
    .trim()
    .max(120)
    .refine((n) => !PROIBIDOS.test(n))
    .optional(),
  telefone: z
    .string()
    .trim()
    .max(30)
    .transform((t) => t.replace(/[\s().-]/g, ""))
    .transform((t) => (TELEFONE_INTERNACIONAL.test(t) ? t : ""))
    .optional(),
  email: z
    .string()
    .trim()
    .max(200)
    .transform((e) => (z.string().email().safeParse(e).success ? e : ""))
    .optional(),
});

/**
 * Onde o visitante estava quando mandou a primeira mensagem (a janela envia só na primeira).
 * Rótulo de origem, não permissão: nada aqui decide acesso. Texto acima de 200 caracteres dá 422.
 * A ingestão grava só as chaves de UTM da lista fechada (`normalizarUtm`).
 */
const contextoSchema = z
  .object({
    href: z.string().max(200).optional(),
    referrer: z.string().max(200).optional(),
    utm: z.record(z.string(), z.string().max(200)).optional(),
  })
  .strict();

/** O texto como o visitante o digitou, aparado, sem controle nem troca de direção. */
const textoLimpo = (minimo: number) =>
  z
    .string()
    .transform((t) => t.trim())
    .pipe(z.string().min(minimo).max(TEXTO_MAXIMO).refine((t) => !PROIBIDOS.test(t)));

const camposComuns = {
  mensagem_id: z.string().uuid(),
  // Só a versão do aviso. Qualquer `em` que o cliente mandar é descartado (não é schema estrito).
  aceite: z.object({ versao: z.string().trim().min(1).max(40) }).optional(),
  contato: contatoSchema.optional(),
  contexto: contextoSchema.optional(),
};

export const mensagemDoVisitanteSchema = z.object({ ...camposComuns, texto: textoLimpo(1) }).strict();

/** Os `dados` que acompanham um arquivo: o texto é a legenda, e pode faltar. */
export const midiaDoVisitanteSchema = z.object({ ...camposComuns, texto: textoLimpo(0).optional() }).strict();
