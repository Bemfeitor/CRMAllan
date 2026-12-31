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

// O Dell lê o cadastro a cada 15 minutos e a cópia leva até 10 para chegar aqui: a ficha tem até 25 minutos
// quando a próxima a substitui. Com 20 ela vencia antes, e a tela caía na consulta ao vivo sem precisar.
const VALIDADE_MS = 35 * 60_000;
// Os títulos têm leitura própria, de hora em hora. Vencido o prazo, o bloco sai como não respondido.
const VALIDADE_DO_FINANCEIRO_MS = 2 * 60 * 60_000;

const recente = (s: string, limite = VALIDADE_MS) => { const n = Date.parse(s); return Number.isFinite(n) && Date.now() >= n && Date.now() - n <= limite; };
const contrato = (c: Linha["contratos"][number]) => ({
  id: c.id, local: "", plano: (c.plano ?? "").slice(0, 80),
  status: c.status === "A" ? "ativo" as const : c.status === "I" ? "inativo" as const : "outro" as const,
  internet: c.internet === "A" ? "ativa" as const : ["CA", "CM"].includes(c.internet ?? "") ? "bloqueada" as const : "indefinida" as const,
  bloqueio: c.internet === "CA" ? "atraso" as const : c.internet === "CM" ? "manual" as const : null,
});

/** Valor do ERP em centavos. O que não for número vira NaN, a ficha é recusada e a consulta vai ao provedor. */
function centavos(valor: string | null): number {
  const texto = (valor ?? "").trim();
  if (!texto) return NaN;
  return Math.round(Number(texto.includes(",") ? texto.replace(/\./g, "").replace(",", ".") : texto) * 100);
}

function faturas(f: Linha["financeiro"]) {
  if (f.titulos_abertos === null || f.titulos_abertos < 0 || f.atualizado === null) return null;
  if (!recente(new Date(f.atualizado * 1000).toISOString(), VALIDADE_DO_FINANCEIRO_MS)) return null;
  const itens = f.faturas.map((x) => ({
    id: x.id,
    contrato: x.contrato && /^[1-9]\d{0,14}$/.test(x.contrato) ? x.contrato : null,
    vencimento: x.vencimento && /^\d{4}-\d{2}-\d{2}$/.test(x.vencimento) ? x.vencimento : null,
    valor_cents: centavos(x.valor), linha_digitavel: null, boleto: false, pix: false,
  }));
  return { total: f.titulos_abertos, itens: itens.sort((a, b) => (a.vencimento ?? "9999").localeCompare(b.vencimento ?? "9999")) };
}

export async function fichaEspelhada(admin: SupabaseClient, org: string, customerId: string): Promise<Assinante | null> {
  const { data, error } = await admin.from("isp_espelho").select("customer_id,nome,documento_mascarado,contratos,financeiro,rede,coletado_em")
    .eq("organization_id", org).eq("customer_id", customerId).maybeSingle();
  if (error || !data) return null;
  const p = linha.safeParse(data);
  if (!p.success || !recente(p.data.coletado_em)) return null;
  const x = p.data;
  const lidas = faturas(x.financeiro);
  // A hora mostrada é a da parte mais antiga: a ficha nunca parece mais nova do que é.
  const consulta = lidas ? Math.min(Date.parse(x.coletado_em), x.financeiro.atualizado! * 1000) : Date.parse(x.coletado_em);
  const ficha = assinante.safeParse({
    cliente: { nome: x.nome.slice(0, 120), documento: x.documento_mascarado },
    contratos: x.contratos.map(contrato),
    faturas: lidas, chamados: null, ordens: null, consulta: new Date(consulta).toISOString(),
  });
  // Linha que não cabe no contrato da tela não derruba a ficha: quem chama consulta o provedor.
  return ficha.success ? ficha.data : null;
}

export async function sugestoesEspelhadas(admin: SupabaseClient, org: string, telefone: string): Promise<Achado[] | null> {
  const n = telefone.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
  if (!/^\d{10,11}$/.test(n)) return null;
  const { data, error } = await admin.from("isp_espelho").select("customer_id,nome,documento_mascarado,contratos,financeiro,rede,coletado_em")
    .eq("organization_id", org).contains("telefones", [n]).limit(6);
  // Nenhuma linha não prova que o número não existe: a cópia pode estar vazia ou ser anterior ao cadastro.
  if (error || !data?.length || data.length > 5) return null;
  const validas = data.map(d => linha.safeParse(d));
  if (validas.some(p => !p.success || !recente(p.data.coletado_em))) return null;
  const lista = achados.safeParse({ clientes: validas.map(p => { const d = (p as { success: true; data: Linha }).data;
    return { id: d.customer_id, nome: d.nome.slice(0, 120), documento: d.documento_mascarado, contratos: d.contratos.map(contrato) }; }), consulta: new Date().toISOString() });
  return lista.success ? lista.data.clientes : null;
}
