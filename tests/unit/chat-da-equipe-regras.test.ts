import { describe, expect, it } from "vitest";

import { previaDaConversa, tituloDaConversa } from "@/components/team-chat/apresentacao";
import {
  chaveDaDireta,
  codificarCursor,
  decodificarCursor,
  mensagensEmOrdem,
  podeGerenciarGrupo,
  type ConversaDaEquipe,
  type MensagemDaEquipe,
} from "@/lib/team-chat/regras";

const ANA = "11111111-1111-4111-8111-111111111111";
const BIA = "22222222-2222-4222-8222-222222222222";

const mensagem = (id: string): MensagemDaEquipe => ({
  id,
  author_user_id: ANA,
  author_name: "Ana",
  body: id,
  media_mime: null,
  media_name: null,
  media_size_bytes: null,
  created_at: "2026-12-27T10:00:00Z",
  deleted: false,
});

const direta: ConversaDaEquipe = {
  id: "c",
  kind: "direct",
  name: null,
  created_by: ANA,
  members: [
    { user_id: ANA, full_name: "Ana Prado", active: true },
    { user_id: BIA, full_name: "Bia Lima", active: true },
  ],
  unread: 0,
  can_manage: false,
  last_message: null,
};

describe("regras do chat da equipe", () => {
  it("a chave da direta é a mesma seja quem for que a abra", () => {
    expect(chaveDaDireta(ANA, BIA)).toBe(chaveDaDireta(BIA.toUpperCase(), ANA));
  });

  it("só o criador ou a gerência administra grupo, e direta ninguém administra", () => {
    const grupo = { kind: "group", created_by: ANA };
    expect(podeGerenciarGrupo(grupo, { userId: ANA, role: "agent" })).toBe(true);
    expect(podeGerenciarGrupo(grupo, { userId: BIA, role: "agent" })).toBe(false);
    expect(podeGerenciarGrupo(grupo, { userId: BIA, role: "manager" })).toBe(true);
    expect(podeGerenciarGrupo({ kind: "direct", created_by: ANA }, { userId: ANA, role: "admin" })).toBe(false);
  });

  it("o cursor vai e volta, e o que foi adulterado não chega ao filtro", () => {
    const cursor = { created_at: "2026-12-27T10:00:00.123456+00:00", id: ANA };
    expect(decodificarCursor(codificarCursor(cursor))).toEqual(cursor);
    expect(decodificarCursor(codificarCursor({ ...cursor, id: "x),organization_id.neq.(1" }))).toBeNull();
    expect(decodificarCursor(codificarCursor({ ...cursor, created_at: "agora" }))).toBeNull();
    expect(decodificarCursor("%%%")).toBeNull();
  });

  it("as páginas viram uma conversa em ordem, sem repetir mensagem", () => {
    const paginas = [{ data: [mensagem("3"), mensagem("2")] }, { data: [mensagem("2"), mensagem("1")] }];
    expect(mensagensEmOrdem(paginas).map((m) => m.id)).toEqual(["1", "2", "3"]);
  });

  it("a lista diz com quem é e quem falou por último", () => {
    const t = (texto: string) => texto;
    expect(tituloDaConversa(direta, ANA, t)).toBe("Bia Lima");
    expect(previaDaConversa(direta, ANA, t)).toBe("Nenhuma mensagem ainda");
    const ultima = { author_user_id: BIA, body: "Oi", media_mime: null, deleted: false, created_at: "2026-12-27T10:00:00Z" };
    expect(previaDaConversa({ ...direta, last_message: ultima }, ANA, t)).toBe("Oi");
    expect(previaDaConversa({ ...direta, last_message: ultima }, BIA, t)).toBe("Você: Oi");
    expect(previaDaConversa({ ...direta, kind: "group", name: "Vendas", last_message: ultima }, ANA, t)).toBe("Bia Lima: Oi");
    expect(previaDaConversa({ ...direta, last_message: { ...ultima, body: null, deleted: true } }, ANA, t)).toBe("Mensagem apagada");
    expect(previaDaConversa({ ...direta, last_message: { ...ultima, body: null, media_mime: "audio/mp4" } }, ANA, t)).toBe("Áudio");
  });
});
