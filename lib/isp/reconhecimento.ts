/**
 * QUEM ESTÁ CHAMANDO, antes da primeira resposta: o número do contato comparado com a cópia do cadastro
 * do provedor (`isp_espelho`). Serve para cumprimentar pelo nome e decidir se já pede o CPF.
 *
 * Reconhecer não é identificar: número troca de dono. Fatura, bloqueio e conexão continuam exigindo o
 * documento do titular (`identificar_titular`).
 */
import type pg from "pg";

import { PROVIDERS_DE_TELEFONE } from "@/lib/channels/capabilities";
import { phoneLookupVariants } from "@/lib/channels/phone-variants";
import { papelDoTurno, type Turno } from "@/lib/isp/agentes";
import { logger } from "@/lib/logger";

export type Reconhecimento =
  | { situacao: "ja_identificado" }
  | { situacao: "cliente" | "ex_cliente"; nome: string | null }
  | { situacao: "desconhecido" };

/** Só a primeira palavra e só letras: o que vem do cadastro ou do formulário não leva instrução ao modelo. */
export function primeiroNome(nome: string | null | undefined): string | null {
  const p = /^\p{L}{2,20}(?=\s|$)/u.exec((nome ?? "").trim())?.[0];
  return p ? p[0]!.toLocaleUpperCase("pt-BR") + p.slice(1).toLocaleLowerCase("pt-BR") : null;
}

/** O telefone como o espelho guarda: sem o 55, com e sem o nono dígito. */
export function telefonesDoEspelho(telefone: string | null): string[] {
  const d = (telefone ?? "").replace(/\D/g, "");
  if (!d) return [];
  // Com "+" o código do país já veio: 11 dígitos ali podem ser de fora do Brasil.
  const semPais = /^\d{10,11}$/.test(d) && !telefone!.trim().startsWith("+");
  return phoneLookupVariants(semPais ? `55${d}` : d)
    .map((v) => v.replace(/\D/g, "")).filter((v) => /^55\d{10,11}$/.test(v)).map((v) => v.slice(2));
}

type Contato = { telefone: string | null; nome: string | null; provider: string | null; identificado: boolean };
type Cadastro = { nome: string; pessoa: boolean; ativo: boolean };

export const contatoSql = `select p.phone_number as telefone, p.name as nome, s.provider,
    exists(select 1 from isp_vinculos v where v.organization_id=c.organization_id and v.contact_id=p.id
      and v.confirmed_at>=c.service_started_at) as identificado
  from conversations c
  join contacts p on p.organization_id=c.organization_id and p.id=c.contact_id
  join channel_sessions s on s.organization_id=c.organization_id and s.id=c.channel_session_id
 where c.organization_id=$1 and c.id=$2 and c.contact_id=$3 and c.channel_session_id=$4 and not p.is_anonymized`;

export const cadastrosSql = `select e.nome, e.documento_mascarado not like '%/%' as pessoa,
    exists(select 1 from jsonb_array_elements(e.contratos) k where k->>'status'='A') as ativo
  from isp_espelho e
 where e.organization_id=$1 and e.telefones && $2::text[] and e.coletado_em>now()-interval '24 hours'
 limit 20`;

/** `null` = não deu para saber; a conversa segue sem afirmar nada sobre o número. */
export async function reconhecerNumero(pool: pg.Pool, t: Turno): Promise<Reconhecimento | null> {
  if (papelDoTurno(t) !== "resumo") return null;
  try {
    const contato = (await pool.query<Contato>(contatoSql, [t.org, t.conversa, t.contato, t.canal])).rows[0];
    if (!contato) return null;
    if (contato.identificado) return { situacao: "ja_identificado" };
    const telefones = telefonesDoEspelho(contato.telefone);
    if (!telefones.length) return { situacao: "desconhecido" };
    const { rows } = await pool.query<Cadastro>(cadastrosSql, [t.org, telefones]);
    if (!rows.length) return { situacao: "desconhecido" };
    const ativos = rows.filter((r) => r.ativo);
    const vale = ativos.length ? ativos : rows;
    // Onde a pessoa só DIGITA o telefone, o nome do cadastro não sai: qualquer um leria o nome de qualquer número.
    const provado = (PROVIDERS_DE_TELEFONE as readonly string[]).includes(contato.provider ?? "");
    const nomes = provado
      ? new Set(vale.map((r) => (r.pessoa ? primeiroNome(r.nome) : null)))
      : new Set([primeiroNome(contato.nome)]);
    return { situacao: ativos.length ? "cliente" : "ex_cliente", nome: nomes.size === 1 ? [...nomes][0]! : null };
  } catch (causa) {
    logger.warn("isp.reconhecimento_indisponivel", {
      organization_id: t.org, conversation_id: t.conversa, motivo: causa instanceof Error ? causa.name : "desconhecido",
    });
    return null;
  }
}

/** O bloco que o agente lê na abertura do turno. */
export function blocoDoReconhecimento(r: Reconhecimento | null): string {
  if (!r) return "";
  const titulo = "## Quem está chamando (conferido pelo sistema)\n";
  if (r.situacao === "ja_identificado") {
    return `${titulo}O titular já foi identificado neste atendimento. Não peça o CPF de novo.`;
  }
  if (r.situacao === "desconhecido") {
    return `${titulo}Este número não está no cadastro de clientes. Isso não prova que a pessoa não é cliente. ` +
      "No primeiro contato, cumprimente e pergunte em que pode ajudar, sem pedir CPF. Se o pedido mostrar que ela já é " +
      "cliente, peça o CPF ou CNPJ do titular.";
  }
  const nome = r.nome ? ` Nome: ${r.nome}. Cumprimente pelo nome.` : " Sem nome seguro: cumprimente sem usar nome.";
  return r.situacao === "cliente"
    ? `${titulo}Este número está no cadastro de um cliente.${nome} No primeiro contato, cumprimente e já peça para ` +
      "confirmar o CPF ou CNPJ do titular. O número sozinho não libera informação da conta."
    : `${titulo}Este número está em um cadastro sem contrato ativo.${nome} No primeiro contato, cumprimente e pergunte ` +
      "em que pode ajudar, sem supor que ainda é cliente.";
}
