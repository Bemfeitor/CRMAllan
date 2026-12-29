/**
 * O CPF NA CONVERSA COM O AGENTE: o servidor lê o número direto da mensagem do cliente, e o texto
 * que segue para o modelo de IA leva um marcador no lugar dele.
 *
 * Vale só para a organização configurada em `ISP_AGENTES_JSON`: noutra organização o agente pode ter
 * um roteiro que guarda o CPF num campo do contato, e esconder o número quebraria esse roteiro.
 * O CNPJ é lido, mas não escondido: é dado público de empresa, e o da própria operadora precisa
 * chegar ao agente. Foto de documento e áudio ainda não transcrito não passam por aqui.
 */
import { isValidCnpj } from "@/lib/cobranca/documento";
import { isValidCpf } from "@/lib/legal/perfil-do-pais";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const CNPJ = String.raw`(?<!\d)\d{2}[. ]?\d{3}[. ]?\d{3}[/ ]?\d{4}[- ]?\d{2}(?!\d)`;
const CPF = String.raw`(?<!\d)\d{3}[. -]?\d{3}[. -]?\d{3}[-. /]?\d{2}(?!\d)`;
/** O UUID entra primeiro para ser pulado inteiro: um pedaço dele pode parecer um CPF. */
const NUMEROS = new RegExp(`${UUID}|${CNPJ}|${CPF}`, "gi");
const EH_UUID = new RegExp(`^${UUID}$`, "i");
const PONTUADO = /^\d{3}\.\d{3}\.\d{3}-\d{2}$/;

export const MARCADOR_DO_CPF = "[CPF informado, protegido pelo sistema]";
export const MARCADOR_DO_CPF_ERRADO = "[CPF com número errado, pedir para conferir]";

const soDigitos = (texto: string) => texto.replace(/\D/g, "");

/** CPF e CNPJ válidos, na ordem em que aparecem, só com os dígitos. */
export function documentosNoTexto(texto: string): string[] {
  return [...texto.matchAll(NUMEROS)].map((m) => m[0]).filter((v) => !EH_UUID.test(v))
    .map(soDigitos).filter((d) => (d.length === 11 ? isValidCpf(d) : d.length === 14 && isValidCnpj(d)));
}

/** Número pontuado como CPF é escondido mesmo com dígito errado; sem pontuação, 11 dígitos podem ser um telefone. */
export function mascararCpf(texto: string): string {
  return texto.replace(NUMEROS, (v) => {
    const d = soDigitos(v);
    if (d.length !== 11 || EH_UUID.test(v)) return v;
    if (isValidCpf(d)) return MARCADOR_DO_CPF;
    return PONTUADO.test(v) ? MARCADOR_DO_CPF_ERRADO : v;
  });
}

function mascararValor(valor: unknown): unknown {
  if (typeof valor === "string") return mascararCpf(valor);
  if (Array.isArray(valor)) return valor.map(mascararValor);
  if (valor === null || typeof valor !== "object") return valor;
  const prototipo = Object.getPrototypeOf(valor);
  // Bytes, datas e afins passam como estão.
  if (prototipo !== Object.prototype && prototipo !== null) return valor;
  return Object.fromEntries(Object.entries(valor).map(([k, v]) => [k, mascararValor(v)]));
}

/** Só texto, argumentos e resultados de ferramenta. Mídia e raciocínio assinado pelo provedor não podem mudar. */
function mascararParte(parte: unknown): unknown {
  if (parte === null || typeof parte !== "object") return parte;
  const p = parte as Record<string, unknown>;
  if (p.type === "text" && typeof p.text === "string") return { ...p, text: mascararCpf(p.text) };
  if (p.type === "tool-call") return { ...p, input: mascararValor(p.input) };
  if (p.type === "tool-result") return { ...p, output: mascararValor(p.output) };
  return parte;
}

export function organizacaoProtegida(organizationId: string, raw = process.env.ISP_AGENTES_JSON): boolean {
  if (!raw) return false;
  try {
    return (JSON.parse(raw) as { organization_id?: unknown }).organization_id === organizationId;
  } catch {
    return false;
  }
}

type Mensagem = { content: unknown };
type Ferramenta = { execute?: unknown };

/**
 * A entrada de uma chamada ao modelo sem CPF: instruções, mensagens e o que cada ferramenta devolver durante a
 * chamada (o laço de ferramentas entrega esse resultado ao modelo sem voltar por aqui).
 */
export function protegerCpfNaChamada<T extends { tenantId: string; system?: string; messages: readonly Mensagem[]; tools?: unknown }>(
  input: T, raw = process.env.ISP_AGENTES_JSON,
): T {
  if (!organizacaoProtegida(input.tenantId, raw)) return input;
  const messages = input.messages.map((m) => ({
    ...m,
    content: typeof m.content === "string" ? mascararCpf(m.content)
      : Array.isArray(m.content) ? m.content.map(mascararParte) : m.content,
  }));
  const semCpf = { ...input, messages, ...(input.system ? { system: mascararCpf(input.system) } : {}) };
  if (!input.tools) return semCpf;
  const tools = Object.fromEntries(Object.entries(input.tools as Record<string, Ferramenta>).map(([nome, f]) => {
    if (typeof f.execute !== "function") return [nome, f];
    const original = f.execute.bind(f) as (...args: unknown[]) => unknown;
    return [nome, { ...f, execute: async (...args: unknown[]) => mascararValor(await original(...args)) }];
  }));
  return { ...semCpf, tools };
}
