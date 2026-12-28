import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { assinante, achados, type Assinante, type Achado } from "./assinante";

const linha = z.object({
  customer_id: z.string().regex(/^[1-9]\d{0,14}$/),
  nome: z.string(), documento_mascarado: z.string(),
  contratos: z.array(z.object({ id: z.string(), plano: z.string().nullable(), status: z.string().nullable(), internet: z.string().nullable() })),
  financeiro: z.object({ titulos_abertos: z.number().int().nullable(), atualizado: z.number().nullable(), faturas: z.array(z.object({ id: z.string(), contrato: z.string().nullable(), vencimento: z.string().nullable(), valor: z.string().nullable(), boleto: z.boolean(), pix: z.boolean() })) }),
  rede: z.object({ logins_ativos: z.number(), online: z.number(), atualizado: z.number() }),
  coletado_em: z.string(),
});
type Linha = z.infer<typeof linha>;
const recente = (s: string, limite = 20 * 60_000) => { const n = Date.parse(s); return Number.isFinite(n) && Date.now() >= n && Date.now() - n <= limite; };
const contrato = (c: Linha["contratos"][number]) => ({
  id: c.id, local: "", plano: (c.plano ?? "").slice(0, 80),
  status: c.status === "A" ? "ativo" as const : c.status === "I" ? "inativo" as const : "outro" as const,
  internet: c.internet === "A" ? "ativa" as const : ["CA", "CM"].includes(c.internet ?? "") ? "bloqueada" as const : "indefinida" as const,
});

export async function fichaEspelhada(admin: SupabaseClient, org: string, customerId: string): Promise<Assinante | null> {
  const { data, error } = await admin.from("isp_espelho").select("customer_id,nome,documento_mascarado,contratos,financeiro,rede,coletado_em")
    .eq("organization_id", org).eq("customer_id", customerId).maybeSingle();
  if (error || !data) return null;
  const p = linha.safeParse(data);
  if (!p.success || !recente(p.data.coletado_em)) return null;
  const x = p.data;
  return assinante.parse({
    cliente: { nome: x.nome.slice(0, 120), documento: x.documento_mascarado },
    contratos: x.contratos.map(contrato),
    faturas: x.financeiro.titulos_abertos !== null && x.financeiro.titulos_abertos >= 0 ? { total: x.financeiro.titulos_abertos,
      itens: x.financeiro.faturas.map(f => ({ id: f.id, contrato: f.contrato && /^[1-9]\d{0,14}$/.test(f.contrato) ? f.contrato : null,
        vencimento: f.vencimento && /^\d{4}-\d{2}-\d{2}$/.test(f.vencimento) ? f.vencimento : null,
        valor_cents: Math.max(0, Math.round(Number((f.valor ?? "0").replace(",", ".")) * 100)), linha_digitavel: null, boleto: f.boleto, pix: f.pix })) } : null,
    chamados: null, ordens: null, consulta: x.coletado_em,
  });
}

export async function sugestoesEspelhadas(admin: SupabaseClient, org: string, telefone: string): Promise<Achado[] | null> {
  const n = telefone.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (!/^\d{10,11}$/.test(n)) return null;
  const { data, error } = await admin.from("isp_espelho").select("customer_id,nome,documento_mascarado,contratos,financeiro,rede,coletado_em")
    .eq("organization_id", org).contains("telefones", [n]).limit(6);
  if (error || !data || data.length > 5) return null;
  const validas = data.map(d => linha.safeParse(d));
  if (validas.some(p => !p.success || !recente(p.data.coletado_em))) return null;
  return achados.parse({ clientes: validas.map(p => { const d = (p as { success: true; data: Linha }).data;
    return { id: d.customer_id, nome: d.nome.slice(0, 120), documento: d.documento_mascarado, contratos: d.contratos.map(contrato) }; }), consulta: new Date().toISOString() }).clientes;
}
