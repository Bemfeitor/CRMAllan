import { z } from "zod";

const config = z.array(z.object({
  organization_id: z.string().uuid(),
  // Ausente = toda a equipe que atende. Preenchido, só as pessoas da lista (piloto).
  users: z.array(z.string().uuid()).min(1).optional(),
  port: z.number().int().min(1024).max(65535),
  secret: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
}).strict());

export type AcessoIsp = z.infer<typeof config>[number];

// Configuração exclusiva do servidor. Nunca serializar o objeto no layout.
export function acessoIsp(org: string, user: string, raw = process.env.ISP_LEITURA_JSON): AcessoIsp | null {
  if (!raw) return null;
  try {
    const entries = config.parse(JSON.parse(raw));
    const selected = entries.filter(e => e.organization_id === org);
    const unica = selected.length === 1 ? selected[0]! : null;
    return unica && (!unica.users || unica.users.includes(user)) ? unica : null;
  } catch { return null; }
}

/**
 * Quem vê o que é do provedor: a equipe que atende, na empresa configurada, e nunca a sessão de suporte.
 * O menu, o hub de Configurações e a tela do modelo perguntam aqui: réguas separadas já esconderam do hub uma tela que abria.
 */
export function atendeNoProvedor(org: { orgId: string; role: string }, user: { id: string; support?: unknown }): boolean {
  return !user.support && ["agent", "manager", "admin"].includes(org.role) && !!acessoIsp(org.orgId, user.id);
}
