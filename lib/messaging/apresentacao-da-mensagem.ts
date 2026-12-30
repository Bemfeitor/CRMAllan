/**
 * Como a mensagem aparece onde o canal desenha mais que texto: a cobrança em cartão e as respostas em
 * botão. Mora em `messages.metadata`, e o corpo continua completo sozinho: canal que não lê isto entrega
 * a mesma conversa em texto, com o código Pix numa mensagem só dele.
 */
import { z } from "zod";

const cobranca = z.object({ numero: z.string().regex(/^\d{1,15}$/), total_cents: z.number().int().positive() });
/** Três é o teto de botões de resposta do WhatsApp oficial, e 20 o de letras em cada um. */
const opcoes = z.array(z.string().trim().min(1).max(20)).min(1).max(3);

export interface ApresentacaoDaMensagem {
  cobranca?: z.infer<typeof cobranca>;
  opcoes?: string[];
}

/** Nunca lança: `metadata` é jsonb aberto, e o que não confere fica de fora. */
export function lerApresentacao(metadata: unknown): ApresentacaoDaMensagem {
  const m = (metadata ?? {}) as Record<string, unknown>;
  const c = cobranca.safeParse(m.cobranca);
  const o = opcoes.safeParse(m.opcoes);
  return { ...(c.success ? { cobranca: c.data } : {}), ...(o.success ? { opcoes: o.data } : {}) };
}
