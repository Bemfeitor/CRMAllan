/**
 * GET /api/v1/webchat/midia/<id da mensagem> — o arquivo de uma mensagem da conversa do visitante.
 *
 * Pública, com o token de visitante no `Authorization: Bearer`. A mensagem só sai se for da
 * conversa DESTE visitante; qualquer outra é o mesmo 404. Os bytes passam por aqui, sem link
 * assinado: um link copiado abriria a fatura do cliente para quem o recebesse.
 *
 * `?formato=aac`: o iPhone antigo não toca ogg/opus.
 */
import { z } from "zod";

import { comIdDaRequisicao, fail } from "@/lib/api/wrappers";
import { descreverErro } from "@/lib/channels/webchat/entrada-publica";
import { conversaDoVisitante, TIPOS_DA_JANELA } from "@/lib/channels/webchat/eventos";
import { visitanteDaRota } from "@/lib/channels/webchat/visitante-da-rota";
import { logger } from "@/lib/logger";
import { cabecalhosDoArquivo } from "@/lib/messaging/media/midia-no-navegador";
import { baixarMidiaExterna } from "@/lib/messaging/media/nota-de-voz-por-url";
import { MAX_MEDIA_BYTES } from "@/lib/messaging/media/types";
import { BUCKET_DA_MIDIA_OUTBOUND as BUCKET } from "@/lib/messaging/media/upload-da-conversa";
import { isMediaPathInOrganization } from "@/lib/messaging/media/upload-validation";
import { ConversorOcupado, paraReproducaoAac, TETO_REPRODUCAO_BYTES } from "@/lib/messaging/media/voice-transcode";

export const dynamic = "force-dynamic";

const LIMITE_POR_MINUTO = 60;
const ESPERA_CONVERSOR_OCUPADO_S = 5;
const AUDIO_CONVERTIVEL = /^audio\/(ogg|webm|opus)/;
const formatoSchema = z.enum(["aac"]).nullable();

interface Linha {
  media_storage_path: string | null;
  media_url: string | null;
  media_mime: string | null;
}

const naoEncontrada = () => fail("not_found", "Not found.", 404);

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  try {
    const { id } = await params;
    if (!z.string().uuid().safeParse(id).success) return naoEncontrada();
    const formato = formatoSchema.safeParse(new URL(req.url).searchParams.get("formato"));
    if (!formato.success) return fail("validation_failed", "Dados inválidos.", 422);

    const v = await visitanteDaRota(req, "arquivo", LIMITE_POR_MINUTO, new Date());
    if (!v.ok) return v.resposta;
    const organizationId = v.conexao.organizationId;
    const conversationId = await conversaDoVisitante(v.admin, {
      organizationId,
      channelSessionId: v.conexao.id,
      visitanteId: v.visitanteId,
    });
    if (!conversationId) return naoEncontrada();

    const { data, error } = await v.admin
      .from("messages")
      .select("media_storage_path, media_url, media_mime")
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversationId)
      .eq("id", id)
      .in("type", [...TIPOS_DA_JANELA])
      .in("status", ["sent", "delivered", "read"])
      .maybeSingle();
    if (error) throw new Error("webchat_midia_lookup_failed");
    const m = data as Linha | null;
    if (!m) return naoEncontrada();

    let bytes: Buffer;
    if (m.media_storage_path) {
      if (!isMediaPathInOrganization(m.media_storage_path, organizationId)) return naoEncontrada();
      const baixado = await v.admin.storage.from(BUCKET).download(m.media_storage_path);
      if (baixado.error || !baixado.data) return naoEncontrada();
      bytes = Buffer.from(await baixado.data.arrayBuffer());
    } else if (m.media_url) {
      bytes = await baixarMidiaExterna(m.media_url, MAX_MEDIA_BYTES);
    } else {
      return naoEncontrada();
    }

    let mime = m.media_mime;
    if (formato.data === "aac" && AUDIO_CONVERTIVEL.test(mime ?? "")) {
      if (bytes.length > TETO_REPRODUCAO_BYTES) return fail("payload_too_large", "Payload too large.", 413);
      bytes = await paraReproducaoAac(bytes, organizationId);
      mime = "audio/mp4";
    }
    return comIdDaRequisicao(
      new Response(new Uint8Array(bytes), {
        headers: {
          ...cabecalhosDoArquivo(mime),
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": "default-src 'none'; sandbox",
        },
      }),
      req,
    );
  } catch (erro) {
    if (erro instanceof ConversorOcupado) {
      return fail("conversor_ocupado", "Busy.", 503, { headers: { "Retry-After": String(ESPERA_CONVERSOR_OCUPADO_S) } });
    }
    logger.error("webchat: erro na rota pública de arquivo", { rota: "arquivo", ...descreverErro(erro) });
    return fail("internal_error", "Internal error.", 500);
  }
}
