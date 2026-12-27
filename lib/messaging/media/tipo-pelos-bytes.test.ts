import { describe, expect, it } from "vitest";

import { tipoPelosBytes } from "./tipo-pelos-bytes";

const de = (inicio: string, resto = "0000000000000000") => Buffer.from(inicio + resto, "latin1");

describe("tipoPelosBytes", () => {
  it.each([
    ["foto jpeg", de("\xff\xd8\xff\xe0"), "", "image/jpeg"],
    ["foto png", de("\x89PNG\r\n\x1a\n"), "", "image/png"],
    ["figurinha webp", de("RIFF1234WEBP"), "", "image/webp"],
    ["pdf", de("%PDF-1.7"), "", "application/pdf"],
    ["voz do Android", de("\x1a\x45\xdf\xa3"), "audio/webm;codecs=opus", "audio/webm"],
    ["voz do Firefox", de("OggS"), "audio/ogg", "audio/ogg"],
    ["voz do iPhone", de("\0\0\0\x1cftypiso5"), "audio/mp4", "audio/mp4"],
    ["vídeo", de("\0\0\0\x1cftypisom"), "video/mp4", "video/mp4"],
    ["docx", de("PK\x03\x04", "............word/document.xml"), "", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
  ])("reconhece %s", (_nome, bytes, declarado, esperado) => {
    expect(tipoPelosBytes(bytes, declarado)).toBe(esperado);
  });

  it.each([
    ["HTML dito PDF", de("<html><script>"), "application/pdf"],
    ["SVG dito PNG", de("<svg onload=x>"), "image/png"],
    ["executável", de("MZ"), "application/pdf"],
    ["zip comum", de("PK\x03\x04"), "application/zip"],
    ["docx com macro", de("PK\x03\x04", "word/vbaProject.bin"), ""],
    ["HEIC", de("\0\0\0\x1cftypheic"), "image/heic"],
    ["arquivo curto", Buffer.from("OggS"), "audio/ogg"],
  ])("recusa %s", (_nome, bytes, declarado) => {
    expect(tipoPelosBytes(bytes, declarado)).toBeNull();
  });
});
