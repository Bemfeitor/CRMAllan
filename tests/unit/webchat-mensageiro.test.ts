/** A janela com aparência de aplicativo de mensagens: regras do script, textos, HTML e política. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { montarMensageiro } from "@/lib/channels/webchat/mensageiro-html";
import { FRASES_DO_SCRIPT_DA_JANELA, FRASES_DO_SCRIPT_DO_MENSAGEIRO } from "@/lib/channels/webchat/textos-da-janela";
import { DICIONARIO } from "@/lib/i18n/dicionario";
import { ehCodigoPix } from "@/lib/messaging/codigo-pix";

vi.mock("@/lib/env", () => ({ env: { NEXT_PUBLIC_APP_URL: "https://crm.example.com" } }));
vi.mock("@/lib/webhooks/url-publica", () => ({ enderecoDaPropriaMaquina: () => false }));

const CAMINHO = resolve(process.cwd(), "public/webchat-mensageiro.js");
const FONTE = readFileSync(CAMINHO, "utf8");
const m = createRequire(CAMINHO)(CAMINHO) as {
  sistemaDoAparelho: (n: { userAgent: string; maxTouchPoints?: number }) => string;
  acharPix: (t: string) => { codigo: string; valor: number | null; resto: string } | null;
  pedacosDoTexto: (t: string) => Array<{ tipo: string; texto: string }>;
  relogio: (s: number) => string;
  rotuloDoDia: (d: Date, agora: Date, idioma: string, t: (f: string) => string) => string;
  conviteDoFragmento: (f: string) => string | null;
  camposDaColeta: (base: unknown, coleta: unknown, convidado: boolean) => string[];
};

/** Pix fictício com CRC calculado pela régua do servidor. */
function pix(valor: string | null): string {
  const corpo = `00020126360014BR.GOV.BCB.PIX0114teste@exemplos52040000530398${valor ? `654${String(valor.length).padStart(2, "0")}${valor}` : "6"}5802BR5912PROVEDOR FIC6006MANAUS62070503***6304`;
  for (let i = 0; i < 65536; i++) {
    const codigo = corpo + i.toString(16).toUpperCase().padStart(4, "0");
    if (ehCodigoPix(codigo)) return codigo;
  }
  throw new Error("sem crc");
}

const html = (extra: Record<string, unknown> = {}) =>
  montarMensageiro({
    chave: "wck_teste",
    marca: { nome: 'Provedor "X" <b>', logoUrl: null, accent: "#506d48", accentFg: "#ffffff", origens: { nome: "padrao", cor: "padrao" } },
    config: extra as never,
    controlador: { razaoSocial: "Provedor X Ltda", politicaUrl: "https://x.exemplo/privacidade" },
    origens: ["https://site.exemplo"],
  });

describe("regras do script", () => {
  it("reconhece iPhone, iPad que se diz Mac, Android e computador", () => {
    expect(m.sistemaDoAparelho({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 20_0 like Mac OS X)" })).toBe("ios");
    expect(m.sistemaDoAparelho({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", maxTouchPoints: 5 })).toBe("ios");
    expect(m.sistemaDoAparelho({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)", maxTouchPoints: 0 })).toBe("android");
    expect(m.sistemaDoAparelho({ userAgent: "Mozilla/5.0 (Linux; Android 17)" })).toBe("android");
  });

  it("acha o Pix sozinho ou no meio do texto, com valor, e ignora código adulterado", () => {
    const codigo = pix("89.90");
    expect(m.acharPix(codigo)).toEqual({ codigo, valor: 89.9, resto: "" });
    expect(m.acharPix(`Segue:\n${codigo}\nObrigado`)).toMatchObject({ codigo, resto: "Segue:\n\nObrigado" });
    expect(m.acharPix(pix(null))?.valor).toBeNull();
    expect(m.acharPix(codigo.replace("89.90", "99.90"))).toBeNull();
    expect(m.acharPix("bom dia")).toBeNull();
  });

  it("só http(s) vira link, e nada vira HTML", () => {
    expect(m.pedacosDoTexto("*Ana:* veja https://a.exemplo/b?c=1. javascript:alert(1) <i>")).toEqual([
      { tipo: "negrito", texto: "Ana:" },
      { tipo: "texto", texto: " veja " },
      { tipo: "enlace", texto: "https://a.exemplo/b?c=1" },
      { tipo: "texto", texto: ". javascript:alert(1) <i>" },
    ]);
    expect(FONTE).not.toMatch(/innerHTML|insertAdjacentHTML|document\.write/);
  });

  it("data, relógio e convite", () => {
    const t = (f: string) => f;
    const agora = new Date(2026, 11, 27, 0, 10);
    expect(m.rotuloDoDia(new Date(2026, 11, 27, 0, 1), agora, "pt-BR", t)).toBe("Hoje");
    expect(m.rotuloDoDia(new Date(2026, 11, 26, 23, 59), agora, "pt-BR", t)).toBe("Ontem");
    expect(m.rotuloDoDia(new Date(2026, 11, 1), agora, "pt-BR", t)).toBe("1 de dezembro de 2026");
    expect(m.relogio(65.9)).toBe("1:05");
    expect(m.relogio(Infinity)).toBe("0:00");
    expect(m.conviteDoFragmento(`#c=${"a".repeat(43)}`)).toBe("a".repeat(43));
    expect(m.conviteDoFragmento("#c=curto")).toBeNull();
  });

  it("quem veio pelo link pessoal e saiu sem escrever revê a conversa ao voltar", () => {
    expect(m.temConversaAnterior(false, true, undefined)).toBe(true);
    expect(m.temConversaAnterior(true, false, undefined)).toBe(true);
    expect(m.temConversaAnterior(false, false, "ja_e_seu")).toBe(true);
    // Visitante novo, ou link vencido: nada a buscar.
    expect(m.temConversaAnterior(false, false, undefined)).toBe(false);
    expect(m.temConversaAnterior(false, false, "invalido")).toBe(false);
    // A regra é a que a abertura usa, com o que o aparelho lembrou.
    expect(FONTE).toContain("if (temConversaAnterior(aceito, convidado, dados.convite)) {");
  });
});

describe("abertura da conversa", () => {
  const base = { modoDaColeta: (coleta: Record<string, string> | undefined, campo: string) => coleta?.[campo] ?? "opcional" };
  const oculta = { nome: "oculto", telefone: "oculto", email: "oculto" };

  it("sem campo a pedir, ou com link pessoal, a conversa abre direto", () => {
    expect(m.camposDaColeta(base, oculta, false)).toEqual([]);
    expect(m.camposDaColeta(base, undefined, true)).toEqual([]);
    expect(m.camposDaColeta(base, { ...oculta, telefone: "obrigatorio" }, false)).toEqual(["telefone"]);
    expect(m.camposDaColeta(base, undefined, false)).toEqual(["nome", "telefone", "email"]);
  });

  it("abrindo direto, o aviso de privacidade fica na conversa e a primeira mensagem leva o aceite", () => {
    expect(FONTE).toContain('if (direto) lista.prepend(avisoDePrivacidade("p", "sistema"));');
    expect(FONTE).toContain("if (!aceito) comoPrimeira();");
  });

  it("no celular a letra da conversa é maior que no computador", () => {
    const { html: pagina } = html();
    expect(pagina).toContain("body{font:16px/1.35");
    expect(pagina).toMatch(/@media \(max-width:640px\)\{\s*body\{font-size:18px\}/);
  });
});

describe("textos", () => {
  it("as frases do script e da lista são as mesmas, todas com espanhol", () => {
    const doScript = new Set([...FONTE.matchAll(/\bt\("([^"]+)"/g)].map((a) => a[1]!));
    const conhecidas = new Set([...FRASES_DO_SCRIPT_DA_JANELA, ...FRASES_DO_SCRIPT_DO_MENSAGEIRO]);
    expect([...doScript].filter((f) => !conhecidas.has(f))).toEqual([]);
    expect(FRASES_DO_SCRIPT_DO_MENSAGEIRO.filter((f) => !doScript.has(f))).toEqual([]);
    const dicionario = DICIONARIO as Record<string, { es?: string }>;
    expect(FRASES_DO_SCRIPT_DO_MENSAGEIRO.filter((f) => !dicionario[f]?.es)).toEqual([]);
  });
});

describe("HTML", () => {
  it("escapa a marca, tem todo id que o script procura e não cita aplicativo de terceiro", () => {
    const { html: h } = html();
    expect(h).toContain("Provedor &quot;X&quot; &lt;b&gt;");
    const ids = new Set([...FONTE.matchAll(/\$\("([^"]+)"\)/g)].map((a) => a[1]!));
    expect(ids.size).toBeGreaterThan(20);
    expect([...ids].filter((id) => !h.includes(`id="${id}"`))).toEqual([]);
    expect(h).not.toMatch(/whatsapp|ponta a ponta/i);
  });

  it("a política deixa tocar o que o script baixou, e não abre script nem mídia de fora", () => {
    const { csp } = html();
    expect(csp).toContain("media-src 'self' blob:");
    expect(csp).toMatch(/img-src [^;]*blob:/);
    expect(csp).toMatch(/script-src 'self'(;|$)/);
    expect(csp).toContain("https://site.exemplo");
  });

  it("a cor da conexão, quando há, vale nos botões; o som e as respostas rápidas chegam ao script", () => {
    expect(html().html).not.toContain("--acento: #");
    const { html: h } = html({ cor: "#ff6600", respostas_rapidas: ["2ª via"] });
    expect(h).toContain("--acento: #ff6600");
    expect(h).toContain("2ª via");
  });
});
