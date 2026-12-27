/**
 * Chat da equipe: regras puras e tipos, usados pelo servidor e pela tela.
 * Quem lê e quem escreve é decidido na rota e na RLS (migration 9811), não aqui.
 */
import { roleAtLeast } from "@/lib/auth/types";

export const TEXTO_MAXIMO = 4000;
export const NOME_DO_GRUPO_MAXIMO = 80;
export const MEMBROS_MAXIMO = 100;
export const ARQUIVO_MAXIMO_BYTES = 15 * 1024 * 1024;
export const MENSAGENS_POR_PAGINA = 50;
/** O teto da contagem no banco (`fn_team_chat_lista`): daqui para cima a tela mostra "99+". */
export const NAO_LIDAS_MAXIMO = 100;

export type TipoDeConversa = "direct" | "group";

export interface PessoaDaEquipe {
  user_id: string;
  full_name: string | null;
  /** `false` quando a pessoa já não pertence à organização. */
  active: boolean;
}

export interface ConversaDaEquipe {
  id: string;
  kind: TipoDeConversa;
  name: string | null;
  created_by: string | null;
  members: PessoaDaEquipe[];
  unread: number;
  /** A pessoa pode renomear o grupo e mudar quem participa. */
  can_manage: boolean;
  last_message: {
    author_user_id: string | null;
    body: string | null;
    media_mime: string | null;
    deleted: boolean;
    created_at: string;
  } | null;
}

export interface MensagemDaEquipe {
  id: string;
  author_user_id: string | null;
  author_name: string | null;
  body: string | null;
  media_mime: string | null;
  media_name: string | null;
  media_size_bytes: number | null;
  created_at: string;
  deleted: boolean;
}

/** A chave que torna a conversa direta única por par, seja quem for que a abra. */
export function chaveDaDireta(a: string, b: string): string {
  return [a.toLowerCase(), b.toLowerCase()].sort().join(":");
}

/** Só grupo se administra: por quem o criou, ou por gerente e administrador que participe dele. */
export function podeGerenciarGrupo(
  conversa: { kind: string; created_by: string | null },
  pessoa: { userId: string; role: string },
): boolean {
  if (conversa.kind !== "group") return false;
  return conversa.created_by === pessoa.userId || roleAtLeast(pessoa.role, "manager");
}

export interface CursorDeMensagem {
  created_at: string;
  id: string;
}

export function codificarCursor(c: CursorDeMensagem): string {
  return btoa(`${c.created_at}|${c.id}`).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

const INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `null` para tudo que não saiu daqui: o conteúdo vai para dentro de um filtro do PostgREST. */
export function decodificarCursor(bruto: string): CursorDeMensagem | null {
  try {
    const [created_at = "", id = "", ...resto] = atob(bruto.replace(/-/g, "+").replace(/_/g, "/")).split("|");
    if (resto.length > 0 || !INSTANTE.test(created_at) || !UUID.test(id)) return null;
    return { created_at, id };
  } catch {
    return null;
  }
}

/** A outra pessoa da conversa direta. */
export function outraPessoa(conversa: Pick<ConversaDaEquipe, "members">, eu: string): PessoaDaEquipe | null {
  return conversa.members.find((m) => m.user_id !== eu) ?? null;
}

/** O dia da mensagem no fuso do navegador, para o separador da conversa. */
export function chaveDoDia(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export interface PaginaDeMensagens {
  data: MensagemDaEquipe[];
  meta?: { cursor?: string | null; has_more?: boolean };
}

/**
 * As páginas chegam da mais nova para a mais velha; a tela desenha de cima para baixo.
 * A mesma mensagem pode vir em duas páginas depois de uma releitura: vale uma só.
 */
export function mensagensEmOrdem(paginas: readonly PaginaDeMensagens[]): MensagemDaEquipe[] {
  const vistas = new Set<string>();
  const saida: MensagemDaEquipe[] = [];
  for (const mensagem of paginas.flatMap((p) => p.data)) {
    if (vistas.has(mensagem.id)) continue;
    vistas.add(mensagem.id);
    saida.push(mensagem);
  }
  return saida.reverse();
}
