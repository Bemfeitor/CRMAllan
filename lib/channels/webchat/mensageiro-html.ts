/**
 * A janela do chat com a aparência de um aplicativo de mensagens (`config.visual: "mensageiro"`).
 *
 * Mesmos dados, mesma política e mesmas rotas de `montarJanela`; muda a tela. Ela tem voz, anexos,
 * câmera, histórico e o cartão do código Pix, e segue o sistema do aparelho: no iPhone, a barra e
 * os balões do iOS; no resto, os do Android. Quem escolhe é `public/webchat-mensageiro.js`, em
 * `data-sistema`. Claro e escuro seguem o aparelho.
 *
 * Não leva nome nem marca de aplicativo de terceiro, e não promete criptografia de ponta a ponta,
 * que este canal não tem: quem lê a conversa é a empresa.
 */
import { textosDoMensageiro } from "./textos-da-janela";
import {
  escaparHtml,
  jsonSeguro,
  montarCsp,
  origensValidas,
  partesDaJanela,
  type EntradaDaJanela,
  type JanelaMontada,
} from "./janela-html";
import { ESTILO_DO_MENSAGEIRO } from "./mensageiro-estilo";

/** Ícones próprios, em traço de 24×24. */
const ICONES: Record<string, string> = {
  mais: '<path d="M12 5v14M5 12h14"/>',
  clipe: '<path d="M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.500a3.3 3.3 0 0 1 4.7 4.700L9.7 17.200a1.7 1.7 0 0 1-2.4-2.400L15 7"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  microfone: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.500a6.5 6.5 0 0 0 13 0M12 18v3"/>',
  enviar: '<path d="M4 12l16-8-5 16-3.5-6.500z" fill="currentColor"/>',
  rosto: '<circle cx="12" cy="12" r="9"/><path d="M8.5 14.500a4.5 4.5 0 0 0 7 0M9 9.500v.5M15 9.500v.5"/>',
  lixeira: '<path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/>',
  fechar: '<path d="M6 6l12 12M18 6L6 18"/>',
  tocar: '<path d="M8 5l11 7-11 7z" fill="currentColor"/>',
  pausar: '<path d="M8 5v14M16 5v14" stroke-width="3.5"/>',
  arquivo: '<path d="M6 3h8l4 4v14H6zM14 3v4h4"/>',
  imagem: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 16l5-5 4 4 2-2 5 5"/><circle cx="15.5" cy="9" r="1.2"/>',
  baixar: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  copiar: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  descer: '<path d="M6 9l6 6 6-6"/>',
  enviando: '<circle cx="12" cy="12" r="8"/><path d="M12 7v5l3 2"/>',
  entregue: '<path d="M2 13l4 4L15 7M10 16l1.5 1L21 7"/>',
  alerta: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.500v.5"/>',
};

const icone = (nome: string) => `<svg class="icone" aria-hidden="true"><use href="#i-${nome}"/></svg>`;

const botao = (id: string, nome: string, rotulo: string, extra = "") =>
  `<button type="button" id="${id}" class="acao" aria-label="${escaparHtml(rotulo)}"${extra}>${icone(nome)}</button>`;

/** O que o servidor aceita (`tipo-pelos-bytes.ts`). HEIC fica de fora: assim o iPhone converte a foto. */
const TIPOS_DA_GALERIA = "image/jpeg,image/png,image/webp,image/gif,video/mp4";
const TIPOS_DE_DOCUMENTO = ".pdf,.docx,.xlsx,.pptx";

export function montarMensageiro(entrada: EntradaDaJanela): JanelaMontada {
  const { marca } = entrada;
  const { idioma, tag, t, titulo, corDaConfig, corTexto, logoUrl, dados } = partesDaJanela(entrada);
  const cores = corDaConfig ? ` style="--acento: ${corDaConfig}; --acento-texto: ${corTexto}"` : "";
  const foto = dados.avatar ?? logoUrl;
  const avatar = foto
    ? `<img src="${escaparHtml(foto)}" alt="">`
    : `<span aria-hidden="true">${escaparHtml((Array.from(titulo.trim())[0] ?? "").toUpperCase())}</span>`;
  const simbolos = Object.entries(ICONES)
    .map(([nome, desenho]) => `<symbol id="i-${nome}" viewBox="0 0 24 24">${desenho}</symbol>`)
    .join("");
  const configuracao = { ...dados, marca: marca.nome, textos: { ...dados.textos, ...textosDoMensageiro(idioma) } };

  const html = `<!doctype html>
<html lang="${escaparHtml(tag)}" data-visual="mensageiro" data-sistema="android"${cores}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="referrer" content="no-referrer">
<meta name="format-detection" content="telephone=no">
<meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)">
<meta name="theme-color" content="#0b141a" media="(prefers-color-scheme: dark)">
<title>${escaparHtml(titulo)}</title>
<style>${ESTILO_DO_MENSAGEIRO}</style>${entrada.folha ? `\n<style>${entrada.folha}</style>` : ""}
</head>
<body>
<svg width="0" height="0" class="simbolos" aria-hidden="true">${simbolos}</svg>
<div id="webchat-app">
<header class="cabecalho">
<div class="avatar">${avatar}</div>
<div class="marca"><strong>${escaparHtml(titulo)}</strong><span id="situacao" role="status"></span></div>
${botao("fechar", "fechar", t("Fechar chat"), " hidden")}
</header>
<main id="mensagens" role="log" aria-live="polite" tabindex="0" aria-label="${escaparHtml(t("Mensagens"))}"></main>
${botao("descer", "descer", t("Ir para a última mensagem"), " hidden")}
<p id="aviso-curto" role="alert" hidden></p>
<footer class="rodape">
<form id="entrada-de-dados" class="cartao" hidden novalidate></form>
<div id="rapidas" class="rapidas" hidden></div>
<form id="compositor" class="compositor" hidden>
${botao("anexar-ios", "mais", t("Anexar"), ' aria-haspopup="true" aria-expanded="false"')}
<div class="campo">
${botao("emojis", "rosto", t("Emojis"), ' aria-haspopup="true" aria-expanded="false"')}
<textarea id="texto" rows="1" maxlength="2000" autocomplete="off" placeholder="${escaparHtml(t("Mensagem"))}" aria-label="${escaparHtml(t("Mensagem"))}"></textarea>
${botao("anexar", "clipe", t("Anexar"), ' aria-haspopup="true" aria-expanded="false"')}
${botao("camera", "camera", t("Câmera"))}
</div>
${botao("gravar", "microfone", t("Gravar áudio"))}
<button type="submit" id="enviar" class="acao" aria-label="${escaparHtml(t("Enviar"))}" hidden>${icone("enviar")}</button>
</form>
<div id="gravador" class="compositor gravador" hidden>
${botao("descartar-audio", "lixeira", t("Descartar áudio"))}
<div class="campo"><span class="ponto" aria-hidden="true"></span><span id="tempo-da-gravacao" role="timer">0:00</span><span class="gravando">${escaparHtml(t("Gravando…"))}</span></div>
${botao("enviar-audio", "enviar", t("Enviar áudio"))}
</div>
<div id="painel-anexos" class="painel anexos" hidden>
<button type="button" id="documento">${icone("arquivo")}<span>${escaparHtml(t("Documento"))}</span></button>
<button type="button" id="galeria">${icone("imagem")}<span>${escaparHtml(t("Galeria"))}</span></button>
<button type="button" id="camera-do-painel">${icone("camera")}<span>${escaparHtml(t("Câmera"))}</span></button>
</div>
<div id="painel-emojis" class="painel emojis" hidden></div>
</footer>
<div id="previa" class="tela-cheia" role="dialog" aria-modal="true" aria-label="${escaparHtml(t("Enviar arquivo"))}" hidden>
${botao("cancelar-previa", "fechar", t("Cancelar"))}
<div id="conteudo-da-previa" class="conteudo"></div>
<form id="legenda-form" class="compositor"><div class="campo"><textarea id="legenda" rows="1" maxlength="2000" placeholder="${escaparHtml(t("Adicione uma legenda…"))}" aria-label="${escaparHtml(t("Legenda"))}"></textarea></div><button type="submit" id="enviar-arquivo" class="acao" aria-label="${escaparHtml(t("Enviar"))}">${icone("enviar")}</button></form>
</div>
<div id="visor" class="tela-cheia" role="dialog" aria-modal="true" aria-label="${escaparHtml(t("Imagem"))}" hidden>
${botao("fechar-visor", "fechar", t("Fechar"))}
<div class="conteudo"><img id="imagem-do-visor" alt="${escaparHtml(t("Imagem"))}"></div>
</div>
<input type="file" id="arquivo-documento" accept="${TIPOS_DE_DOCUMENTO}" hidden>
<input type="file" id="arquivo-galeria" accept="${TIPOS_DA_GALERIA}" hidden>
<input type="file" id="arquivo-camera" accept="image/jpeg" capture="environment" hidden>
</div>
<script type="application/json" id="webchat-config">${jsonSeguro(configuracao)}</script>
<script src="/webchat-janela.js" defer></script>
<script src="/webchat-mensageiro.js" defer></script>
</body>
</html>
`;

  return {
    html,
    // `blob:` é a foto, o áudio e o vídeo que o script baixou com o token do visitante.
    csp: montarCsp(origensValidas(entrada.origens), "'self' https: data: blob:", ["media-src 'self' blob:"]),
  };
}
