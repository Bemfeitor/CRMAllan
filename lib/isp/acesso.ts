import { z } from "zod";

const config = z.array(z.object({
  organization_id: z.string().uuid(),
  users: z.array(z.string().uuid()).min(1),
  port: z.number().int().min(1024).max(65535),
  secret: z.string().regex(/^[A-Za-z0-9_-]{43,128}$/),
}).strict());

// Configuração exclusiva do servidor. Nunca serializar o objeto no layout.
export function acessoIsp(org: string, user: string, raw = process.env.ISP_LEITURA_JSON) {
  if (!raw) return null;
  try {
    const entries = config.parse(JSON.parse(raw));
    const selected = entries.filter(e => e.organization_id === org);
    return selected.length === 1 && selected[0]?.users.includes(user) ? selected[0] : null;
  } catch { return null; }
}
