/**
 * POST /api/v1/webchat/midia — o visitante envia um arquivo ou um áudio gravado.
 *
 * Pública, com o token de visitante no `Authorization: Bearer`. Multipart: `arquivo` e `dados`
 * (o mesmo JSON de `mensagens`, com `texto` como legenda opcional). O tipo sai dos BYTES, não do
 * que o navegador declara; o que não está na lista é recusado. Nada é convertido aqui: ffmpeg em
 * entrada pública seria trabalho caro à mão de qualquer um.
 */
import { randomUUID } from "node:crypto";

import { checkRateLimit } from "@/lib/ai/dispatcher/rate-limit";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { fail, ok } from "@/lib/api/wrappers";
import { midiaDoVisitanteSchema } from "@/lib/channels/webchat/entrada-do-visitante";
import { descreverErro } from "@/lib/channels/webchat/entrada-publica";
import { ingerirMensagemDoChat } from "@/lib/channels/webchat/ingest";
import { assinarTokenDeVisitante } from "@/lib/channels/webchat/token";
import { JANELA_SEGUNDOS, recusaPorLimite, visitanteDaRota } from "@/lib/channels/webchat/visitante-da-rota";
import { ipDoCliente } from "@/lib/http/ip-do-cliente";
import { logger } from "@/lib/logger";
import { nomeDeArquivoLimpo } from "@/lib/messaging/media/nome-de-arquivo";
import { tipoPelosBytes } from "@/lib/messaging/media/tipo-pelos-bytes";
import { extFromMime } from "@/lib/messaging/media/types";
import { BUCKET_DA_MIDIA_OUTBOUND as BUCKET } from "@/lib/messaging/media/upload-da-conversa";
import { kindFromMime } from "@/lib/messaging/media/upload-validation";

export const dynamic = "force-dynamic";

const TETO_DO_ARQUIVO = 10 * 1024 * 1024;
/** Folga do multipart: cabeçalhos das partes e o campo `dados`. */
const FOLGA = 64 * 1024;

const LIMITE_POR_VISITANTE = 8;
const LIMITE_POR_CONEXAO = 120;
/** Por IP, por hora: quem troca de visitante a cada envio para aqui. */
const LIMITE_POR_IP_NA_HORA = 60;
const HORA_SEGUNDOS = 3600;

/** O nome com a extensão do tipo REAL: um `boleto.exe` com bytes de PDF desce como PDF. */
function nomeComExtensao(bruto: string, mime: string): string | null {
  const nome = nomeDeArquivoLimpo(bruto.split(/[\\/]/).at(-1) ?? "");
  if (!nome) return null;
  const ext = extFromMime(mime);
  const atual = nome.split(".").at(-1)?.toLowerCase();
  return atual === ext || (ext === "jpg" && atual === "jpeg") ? nome : `${nome.slice(0, 240)}.${ext}`;
}

function lerJson(valor: FormDataEntryValue | null): unknown {
  if (typeof valor !== "string" || valor.length > 8192) return null;
  try {
    return JSON.parse(valor);
  } catch {
    return null;
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const agora = new Date();
    const ip = ipDoCliente(req.headers) ?? "sem-ip";
    const v = await visitanteDaRota(req, "midia", LIMITE_POR_VISITANTE, agora);
    if (!v.ok) return v.resposta;
    const porIp = await checkRateLimit(`webchat:midia:ip:${ip}`, LIMITE_POR_IP_NA_HORA, HORA_SEGUNDOS);
    if (!porIp.allowed) return recusaPorLimite(HORA_SEGUNDOS);
    const porConexao = await checkRateLimit(`webchat:midia:conexao:${v.conexao.id}`, LIMITE_POR_CONEXAO, JANELA_SEGUNDOS);
    if (!porConexao.allowed) return recusaPorLimite();

    const corpo = await lerCorpoComTeto(req, TETO_DO_ARQUIVO + FOLGA, { requestId: randomUUID() });
    if (!corpo.ok) return corpo.response;
    const form = await corpo.corpo.formData().catch(() => null);
    const arquivo = form?.get("arquivo");
    const dados = midiaDoVisitanteSchema.safeParse(lerJson(form?.get("dados") ?? null));
    if (!(arquivo instanceof File) || !dados.success) return fail("validation_failed", "Dados inválidos.", 422);
    if (arquivo.size > TETO_DO_ARQUIVO) return fail("payload_too_large", "Payload too large.", 413);

    const bytes = Buffer.from(await arquivo.arrayBuffer());
    const mime = tipoPelosBytes(bytes, arquivo.type);
    const tipo = mime ? kindFromMime(mime) : null;
    if (!mime || !tipo) return fail("unsupported_media_type", "Unsupported media type.", 415);

    const organizationId = v.conexao.organizationId;
    let caminho: string | null = null;
    const d = dados.data;
    const resultado = await ingerirMensagemDoChat(v.admin, {
      organizationId,
      channelSessionId: v.conexao.id,
      visitanteId: v.visitanteId,
      mensagemId: d.mensagem_id,
      texto: d.texto ?? "",
      midia: {
        tipo,
        mime,
        tamanho: bytes.length,
        nome: nomeComExtensao(arquivo.name, mime),
        gravar: async (conversationId) => {
          caminho = `${organizationId}/${conversationId}/in-${randomUUID()}.${extFromMime(mime)}`;
          const { error } = await v.admin.storage.from(BUCKET).upload(caminho, bytes, { contentType: mime, upsert: false });
          if (error) throw new Error("webchat_midia_upload_failed");
          return caminho;
        },
      },
      agora,
      ...(d.aceite ? { aceite: { versao: d.aceite.versao, em: agora.toISOString() } } : {}),
      ...(d.contato ? { contato: d.contato } : {}),
      ...(d.contexto ? { contexto: d.contexto } : {}),
      coleta: v.conexao.config.coleta,
    });
    if (resultado.status === "recusada") return fail("validation_failed", "Dados inválidos.", 422);
    // Dois envios do mesmo id ao mesmo tempo: o arquivo de quem perdeu não fica órfão.
    if (resultado.status === "duplicate" && caminho) await v.admin.storage.from(BUCKET).remove([caminho]);

    return ok(
      {
        mensagem_id: d.mensagem_id,
        status: resultado.status,
        id: resultado.messageId,
        ...(v.renovar
          ? { token_novo: assinarTokenDeVisitante({ channelSessionId: v.conexao.id, visitanteId: v.visitanteId, agora }) }
          : {}),
      },
      { status: 201 },
    );
  } catch (erro) {
    logger.error("webchat: erro na rota pública de mídia", { rota: "midia", ...descreverErro(erro) });
    return fail("internal_error", "Internal error.", 500);
  }
}
