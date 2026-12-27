/**
 * O tipo de um arquivo pelos PRÓPRIOS bytes, para entrada pública (o visitante do chat no site).
 *
 * O `Content-Type` do upload é escrito por quem envia; aqui ele só desempata o que os bytes não
 * dizem (webm e mp4 servem a áudio e a vídeo). Lista de permissão: `null` = não aceito.
 */
const ZIP_DO_OFFICE: ReadonlyArray<readonly [string, string]> = [
  ["word/", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ["xl/", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
  ["ppt/", "application/vnd.openxmlformats-officedocument.presentationml.presentation"],
];

/** Marcas do `ftyp` que são foto (HEIC/AVIF), não vídeo. */
const MARCA_DE_FOTO = /^(hei|hev|mif|msf|avi)/;

export function tipoPelosBytes(bytes: Buffer, declarado: string): string | null {
  if (bytes.length < 12) return null;
  const texto = (de: number, ate: number) => bytes.toString("latin1", de, ate);
  const ehAudio = declarado.trim().toLowerCase().startsWith("audio/");

  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (texto(0, 8) === "\x89PNG\r\n\x1a\n") return "image/png";
  if (texto(0, 6) === "GIF87a" || texto(0, 6) === "GIF89a") return "image/gif";
  if (texto(0, 4) === "RIFF" && texto(8, 12) === "WEBP") return "image/webp";
  if (texto(0, 5) === "%PDF-") return "application/pdf";
  if (texto(0, 4) === "OggS") return "audio/ogg";
  if (texto(0, 4) === "\x1a\x45\xdf\xa3") return ehAudio ? "audio/webm" : null;
  if (texto(4, 8) === "ftyp") {
    const marca = texto(8, 12);
    if (MARCA_DE_FOTO.test(marca)) return null;
    return ehAudio || marca.startsWith("M4A") ? "audio/mp4" : "video/mp4";
  }
  if (texto(0, 3) === "ID3") return "audio/mpeg";
  if (ehAudio && bytes[0] === 0xff) {
    // Quadro ADTS (AAC) tem os dois bits de camada zerados; o de MP3, não.
    if ((bytes[1]! & 0xf6) === 0xf0) return "audio/aac";
    if ((bytes[1]! & 0xe0) === 0xe0) return "audio/mpeg";
  }
  if (texto(0, 4) === "PK\x03\x04" && !bytes.includes("vbaProject.bin")) {
    return ZIP_DO_OFFICE.find(([pasta]) => bytes.includes(pasta))?.[1] ?? null;
  }
  return null;
}
