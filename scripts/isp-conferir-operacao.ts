/**
 * Compara a operação de atendimento de uma organização com a proposta da Prata.
 * SOMENTE LEITURA: três GETs no CRM, nenhuma gravação. Uso em integrations/isp/README.md.
 *
 *   ISP_CRM_TOKEN=dsk_...  (escopo config:read)  pnpm exec tsx scripts/isp-conferir-operacao.ts http://127.0.0.1:3000
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { conferirOperacao, estadoSchema, propostaSchema, type Achado } from "@/lib/isp/operacao";

const PASTA = join(__dirname, "..", "integrations", "isp");

export function lerProposta() {
  const ler = (nome: string) => JSON.parse(readFileSync(join(PASTA, nome), "utf8")) as Record<string, unknown>;
  return propostaSchema.parse({ roteamento: ler("atendimento-prata.json"), ...ler("operacao-prata.json") });
}

/** Só loopback: esta fase não consulta o CRM de produção. */
export function baseLocal(bruta: string | undefined): string {
  const url = new URL(bruta ?? "");
  if (url.protocol !== "http:" || !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username || url.password)
    throw new Error("Use o endereço local da homologação, por exemplo http://127.0.0.1:3000.");
  return url.origin;
}

export async function lerEstado(base: string, token: string, buscar: typeof fetch = fetch) {
  async function get(rota: string, ausente = false): Promise<unknown> {
    const res = await buscar(base + rota, {
      method: "GET", redirect: "error", cache: "no-store",
      headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000),
    });
    if (ausente && res.status === 404) return null;
    if (!res.ok) throw new Error(`${rota} respondeu ${res.status}`);
    return ((await res.json()) as { data: unknown }).data;
  }
  const roteamento = await get("/api/v1/settings/routing");
  const setores = await get("/api/v1/attendants/sectors", true);
  const canais = (await get("/api/v1/settings/routing/channels")) as { channels: unknown };
  return estadoSchema.parse({ roteamento, setores, canais: canais.channels });
}

export function formatar(achados: Achado[]): string {
  return achados.map(a => `[${a.nivel}] ${a.ref} ${a.texto}` + (a.sugestao
    ? `\n    ${a.sugestao.metodo} ${a.sugestao.rota} ${JSON.stringify(a.sugestao.corpo)}` : "")).join("\n");
}

async function main() {
  const token = process.env.ISP_CRM_TOKEN;
  if (!token?.startsWith("dsk_")) throw new Error("Defina ISP_CRM_TOKEN com um token de leitura (config:read).");
  const achados = conferirOperacao(lerProposta(), await lerEstado(baseLocal(process.argv[2]), token));
  process.stdout.write(formatar(achados) + "\n\nNada foi gravado. Revise antes de aplicar qualquer sugestão.\n");
  if (achados.some(a => a.nivel === "ajustar")) process.exitCode = 2;
}

if (require.main === module) {
  main().catch((erro: unknown) => {
    process.stderr.write((erro instanceof Error ? erro.message : "Falha na conferência") + "\n");
    process.exitCode = 1;
  });
}
