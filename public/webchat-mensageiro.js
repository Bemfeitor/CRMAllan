/*
 * A janela do chat com a aparência de um aplicativo de mensagens. O HTML sai de
 * `lib/channels/webchat/mensageiro-html.ts`; as regras comuns (token, coleta, leitura do fluxo,
 * idioma) vêm de `webchat-janela.js`, carregado antes.
 *
 * Todo texto da conversa entra por `textContent`: nada que o visitante ou o atendente escreva vira
 * HTML. Arquivo é baixado com o token no cabeçalho e mostrado por `blob:`, nunca por link direto.
 */
(function () {
  "use strict";

  const LIMITE_DO_ARQUIVO = 10 * 1024 * 1024;
  const LADO_MAXIMO_DA_FOTO = 1920;
  const FOTO_QUE_ENCOLHE = 1024 * 1024;
  const AUDIO_MAXIMO_MS = 5 * 60 * 1000;
  const AUDIO_MINIMO_MS = 700;
  const RITMOS = [1, 1.5, 2];
  const EMOJIS =
    "😀 😁 😂 🤣 😊 😍 😘 😉 😎 🤔 😅 😢 😭 😡 😱 😴 🙄 😬 🤗 🤝 👍 👎 👏 🙏 💪 👋 👌 ✌️ ❤️ 💙 💚 💔 🔥 ⭐ 🎉 ✅ ❌ ⚠️ 📶 📱 💻 📺 🏠 🔌 🔧 📄 💰 📅 ⏰ 📍";
  const PIX = /000201[\x20-\x7e]{20,1000}?6304[0-9A-Fa-f]{4}/g;
  const ENLACE = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

  /* ---------- regras puras ---------- */

  function sistemaDoAparelho(navegador) {
    const ua = String((navegador && navegador.userAgent) || "");
    if (/iPhone|iPad|iPod/.test(ua)) return "ios";
    // O iPad pede a página de computador: diz que é Mac, mas tem toque.
    if (/Macintosh/.test(ua) && navegador.maxTouchPoints > 1) return "ios";
    return "android";
  }

  function crc16(texto) {
    let crc = 0xffff;
    for (let i = 0; i < texto.length; i++) {
      crc ^= texto.charCodeAt(i) << 8;
      for (let bit = 0; bit < 8; bit++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
    return crc.toString(16).toUpperCase().padStart(4, "0");
  }

  /** O valor (campo 54) de um Pix copia e cola, ou nulo quando quem paga é que digita. */
  function valorDoPix(codigo) {
    let i = 0;
    while (i + 4 <= codigo.length) {
      const tamanho = parseInt(codigo.slice(i + 2, i + 4), 10);
      if (!isFinite(tamanho)) return null;
      if (codigo.slice(i, i + 2) === "54") {
        const valor = Number(codigo.slice(i + 4, i + 4 + tamanho));
        return isFinite(valor) && valor > 0 ? valor : null;
      }
      i += 4 + tamanho;
    }
    return null;
  }

  /** O código Pix dentro da mensagem, conferido pelo CRC, e o texto que sobra. */
  function acharPix(texto) {
    for (const achado of String(texto).matchAll(PIX)) {
      const codigo = achado[0];
      if (crc16(codigo.slice(0, -4)) !== codigo.slice(-4).toUpperCase()) continue;
      return { codigo: codigo, valor: valorDoPix(codigo), resto: texto.replace(codigo, "").trim() };
    }
    return null;
  }

  /** O texto em pedaços: normal, `*negrito*` e endereço da web. */
  function pedacosDoTexto(texto) {
    const pedacos = [];
    const comNegrito = (trecho) => {
      trecho.split(/(\*[^\s*](?:[^*\n]*[^\s*])?\*)/).forEach((parte, i) => {
        if (parte !== "") pedacos.push(i % 2 ? { tipo: "negrito", texto: parte.slice(1, -1) } : { tipo: "texto", texto: parte });
      });
    };
    let fim = 0;
    for (const achado of String(texto).matchAll(ENLACE)) {
      comNegrito(texto.slice(fim, achado.index));
      pedacos.push({ tipo: "enlace", texto: achado[0] });
      fim = achado.index + achado[0].length;
    }
    comNegrito(String(texto).slice(fim));
    return pedacos;
  }

  function relogio(segundos) {
    const s = isFinite(segundos) && segundos > 0 ? Math.floor(segundos) : 0;
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }

  function tamanhoLegivel(bytes, idioma) {
    if (typeof bytes !== "number" || !(bytes > 0)) return "";
    const mega = bytes >= 1024 * 1024;
    const valor = mega ? bytes / 1024 / 1024 : Math.max(1, Math.round(bytes / 1024));
    return valor.toLocaleString(idioma, { maximumFractionDigits: 1 }) + (mega ? " MB" : " KB");
  }

  function rotuloDoDia(data, agora, idioma, t) {
    const dia = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dias = Math.round((dia(agora) - dia(data)) / 86400000);
    if (dias === 0) return t("Hoje");
    if (dias === 1) return t("Ontem");
    return data.toLocaleDateString(idioma, { day: "numeric", month: "long", year: "numeric" });
  }

  /**
   * Há conversa a mostrar ao abrir? Quem veio por link pessoal tem, mesmo sem ter escrito nada ainda:
   * o link abre uma vez só, então ao voltar é o aparelho que precisa lembrar.
   */
  function temConversaAnterior(aceito, convidado, convite) {
    return aceito || convidado || convite === "aceito" || convite === "ja_e_seu";
  }

  /** O que ainda se pede ao visitante. Vazio = a conversa abre direto, com o aviso de privacidade no topo. */
  function camposDaColeta(base, coleta, convidado) {
    return convidado ? [] : ["nome", "telefone", "email"].filter((c) => base.modoDaColeta(coleta, c) !== "oculto");
  }

  /** O token do link pessoal, que vem no fragmento (`#c=…`) e por isso não chega a log nenhum. */
  function conviteDoFragmento(fragmento) {
    const achado = /^#c=([A-Za-z0-9_-]{43})$/.exec(String(fragmento || ""));
    return achado ? achado[1] : null;
  }

  function tipoDoArquivo(mime) {
    const familia = String(mime || "").split("/")[0];
    return familia === "image" || familia === "video" || familia === "audio" ? familia : "document";
  }

  const PURAS = {
    sistemaDoAparelho,
    acharPix,
    valorDoPix,
    pedacosDoTexto,
    relogio,
    tamanhoLegivel,
    rotuloDoDia,
    conviteDoFragmento,
    temConversaAnterior,
    camposDaColeta,
    tipoDoArquivo,
  };

  /* ---------- a tela ---------- */

  function iniciar(base) {
    const t = base.t;
    const $ = (id) => document.getElementById(id);
    const raiz = document.documentElement;
    raiz.setAttribute("data-sistema", sistemaDoAparelho(navigator));

    const config = base.lerConfig($("webchat-config")) || {};
    base.definirIdioma(config);
    const idioma = config.idioma || "pt-BR";
    const chave = base.chaveDoCaminho(location.pathname);
    const memoria = base.armazenamentoDoNavegador();
    const pai = window.parent !== window ? window.parent : null;
    const avisarOPai = (dados) => pai && pai.postMessage(dados, "*");
    const lista = $("mensagens");
    const texto = $("texto");
    const tituloDaPagina = document.title;

    let token = null;
    let convite = conviteDoFragmento(location.hash);
    let convidado = false;
    let encerrado = false;
    let aceito = false;
    let contato = null;
    let contexto = null;
    let atendimento = null;
    let fluxoAberto = false;
    let avisouSemAgente = false;
    let naoLidas = 0;
    let ultimoDia = null;
    let ultimoLado = null;
    let fila = Promise.resolve();
    const vistas = new Set();
    const audios = new Set();

    /* ----- peças ----- */

    function no(tag, classe, conteudo) {
      const e = document.createElement(tag);
      if (classe) e.className = classe;
      if (conteudo !== undefined) e.textContent = conteudo;
      return e;
    }

    function icone(nome) {
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "icone");
      svg.setAttribute("aria-hidden", "true");
      const uso = document.createElementNS("http://www.w3.org/2000/svg", "use");
      uso.setAttribute("href", "#i-" + nome);
      svg.appendChild(uso);
      return svg;
    }

    function botao(classe, rotulo, nomeDoIcone) {
      const b = no("button", classe);
      b.type = "button";
      if (rotulo) b.setAttribute("aria-label", rotulo);
      if (nomeDoIcone) b.appendChild(icone(nomeDoIcone));
      return b;
    }

    let relogioDoAviso = 0;
    function avisar(frase) {
      const caixa = $("aviso-curto");
      caixa.textContent = frase;
      caixa.hidden = false;
      clearTimeout(relogioDoAviso);
      relogioDoAviso = setTimeout(() => (caixa.hidden = true), 5000);
    }

    const pertoDoFim = () => lista.scrollHeight - lista.scrollTop - lista.clientHeight < 120;
    const irParaOFim = () => (lista.scrollTop = lista.scrollHeight);

    /* ----- rede ----- */

    function requisitar(url, opcoes) {
      const cabecalhos = Object.assign({}, opcoes && opcoes.headers);
      if (token) cabecalhos.Authorization = "Bearer " + token;
      return fetch(url, Object.assign({ credentials: "omit", cache: "no-store" }, opcoes, { headers: cabecalhos }));
    }

    const postar = (url, corpo) =>
      requisitar(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) });

    const esperar = (ms) => new Promise((pronto) => setTimeout(pronto, ms));

    function trocarToken(novo) {
      if (typeof novo !== "string" || novo === "") return;
      token = novo;
      base.guardarTokenNo(memoria, chave, novo);
    }

    function indisponivel() {
      encerrado = true;
      $("situacao").textContent = t("Chat indisponível");
      for (const id of ["compositor", "entrada-de-dados", "rapidas", "gravador"]) $(id).hidden = true;
      lista.appendChild(no("p", "sistema", t("Chat indisponível")));
    }

    function semSessao() {
      base.apagarTokenNo(memoria, chave);
      token = null;
      indisponivel();
    }

    /* ----- arquivos ----- */

    async function baixar(m, formato) {
      if (m.url) return m.url;
      for (let tentativa = 0; ; tentativa++) {
        const resp = await requisitar("/api/v1/webchat/midia/" + m.id + (formato ? "?formato=" + formato : ""));
        if (resp.ok) {
          m.url = URL.createObjectURL(await resp.blob());
          return m.url;
        }
        if ((resp.status !== 429 && resp.status !== 503) || tentativa === 2) throw new Error("midia");
        await esperar(Math.min(base.esperaDoRetryAfter(resp), 15000));
      }
    }

    function salvar(m) {
      baixar(m).then(
        (url) => {
          const a = no("a");
          a.href = url;
          a.download = (m.midia && m.midia.nome) || t("Arquivo");
          document.body.appendChild(a);
          a.click();
          a.remove();
        },
        () => avisar(t("Não consegui abrir o arquivo. Tente de novo.")),
      );
    }

    /** Foto e áudio só descem quando entram na tela. */
    const vigia = new IntersectionObserver(
      (entradas) => {
        for (const e of entradas) {
          if (!e.isIntersecting) continue;
          vigia.unobserve(e.target);
          e.target.aoAparecer();
        }
      },
      { root: lista, rootMargin: "200px" },
    );
    function quandoAparecer(elemento, acao) {
      elemento.aoAparecer = acao;
      vigia.observe(elemento);
    }

    function pecaDaFoto(m) {
      const b = botao("foto", t("Abrir imagem"));
      const img = no("img");
      img.alt = m.texto || t("Imagem");
      b.appendChild(img);
      const mostrar = () =>
        baixar(m).then(
          (url) => {
            const noFim = pertoDoFim();
            img.onload = () => noFim && irParaOFim();
            img.src = url;
          },
          () => (img.alt = t("Não consegui abrir o arquivo. Tente de novo.")),
        );
      quandoAparecer(b, mostrar);
      b.addEventListener("click", () => {
        if (!m.url) return void mostrar();
        $("imagem-do-visor").src = m.url;
        abrirTela("visor", "fechar-visor");
      });
      return b;
    }

    function pecaDoVideo(m) {
      const caixa = no("div");
      const video = no("video");
      video.controls = true;
      video.playsInline = true;
      video.preload = "metadata";
      if (m.url) video.src = m.url;
      else {
        const b = botao("arquivo", t("Tocar vídeo"), "tocar");
        b.appendChild(no("span", "", t("Vídeo") + " " + tamanhoLegivel(m.midia && m.midia.tamanho, idioma)));
        b.addEventListener("click", () =>
          baixar(m).then(
            (url) => {
              video.src = url;
              b.replaceWith(video);
              video.play().catch(() => {});
            },
            () => avisar(t("Não consegui abrir o arquivo. Tente de novo.")),
          ),
        );
        caixa.appendChild(b);
        return caixa;
      }
      caixa.appendChild(video);
      return caixa;
    }

    function pecaDoAudio(m) {
      const caixa = no("div", "voz");
      const audio = new Audio();
      audios.add(audio);
      const tocar = botao("acao", t("Tocar áudio"), "tocar");
      const barra = no("input");
      barra.type = "range";
      barra.min = "0";
      barra.max = "1000";
      barra.value = "0";
      barra.setAttribute("aria-label", t("Posição do áudio"));
      const tempo = no("span", "tempo", "0:00");
      const ritmo = botao("ritmo", t("Velocidade"));
      ritmo.textContent = "1×";
      const mime = (m.midia && m.midia.mime) || "";
      const duracao = () => (isFinite(audio.duration) ? audio.duration : m.segundos || 0);
      const preparar = async () => {
        if (audio.src) return;
        const precisaDeAac = /ogg|opus|webm/.test(mime) && audio.canPlayType(mime.split(";")[0] + '; codecs="opus"') === "";
        audio.src = await baixar(m, precisaDeAac ? "aac" : "");
      };
      quandoAparecer(caixa, () => preparar().catch(() => {}));
      tocar.addEventListener("click", async () => {
        try {
          await preparar();
          if (!audio.paused) return audio.pause();
          for (const outro of audios) if (outro !== audio) outro.pause();
          await audio.play();
        } catch (erro) {
          if (!erro || erro.name !== "AbortError") avisar(t("Não consegui tocar o áudio. Tente de novo."));
        }
      });
      const desenhar = () => {
        tocar.replaceChildren(icone(audio.paused ? "tocar" : "pausar"));
        tocar.setAttribute("aria-label", audio.paused ? t("Tocar áudio") : t("Pausar áudio"));
      };
      const andar = () => {
        tempo.textContent = relogio(audio.currentTime || duracao());
        if (duracao()) barra.value = String((audio.currentTime / duracao()) * 1000);
      };
      audio.addEventListener("play", desenhar);
      audio.addEventListener("pause", desenhar);
      audio.addEventListener("timeupdate", andar);
      audio.addEventListener("loadedmetadata", andar);
      audio.addEventListener("ended", () => {
        audio.currentTime = 0;
        andar();
      });
      barra.addEventListener("input", () => {
        if (duracao()) audio.currentTime = (Number(barra.value) / 1000) * duracao();
      });
      ritmo.addEventListener("click", () => {
        const proximo = RITMOS[(RITMOS.indexOf(audio.playbackRate) + 1) % RITMOS.length];
        audio.playbackRate = proximo;
        ritmo.textContent = proximo.toLocaleString(idioma) + "×";
      });
      caixa.append(tocar, barra, tempo, ritmo);
      if (m.url) audio.src = m.url;
      andar();
      return caixa;
    }

    function pecaDoDocumento(m) {
      const midia = m.midia || {};
      const nome = midia.nome || t("Documento");
      const b = botao("arquivo", t("Baixar") + " " + nome, "arquivo");
      const meio = no("span");
      meio.appendChild(no("b", "", nome));
      const extensao = nome.indexOf(".") > 0 ? nome.split(".").pop().toUpperCase() : "";
      meio.appendChild(no("small", "", [extensao, tamanhoLegivel(midia.tamanho, idioma)].filter(Boolean).join(" · ")));
      b.append(meio, icone("baixar"));
      b.addEventListener("click", () => salvar(m));
      return b;
    }

    /** A cobrança em cartão: o número e o total vêm do servidor; sem eles, vale o que o código diz. */
    function pecaDoPix(pix, cobranca) {
      const caixa = no("div", "pix");
      const resumo = no("div", "resumo");
      const linha = (classe, rotulo, valor) => {
        const p = no("p", classe);
        p.append(no("span", "", rotulo), typeof valor === "string" ? no("b", "", valor) : valor);
        resumo.appendChild(p);
      };
      if (cobranca) {
        resumo.appendChild(no("small", "", t("Nº da cobrança:") + " " + cobranca.numero));
        const item = no("p", "item");
        item.append(no("span", "", t("Fatura")), no("small", "", t("Quantidade: 1")));
        resumo.appendChild(item);
      }
      linha("", t("Pagar com"), no("b", "selo", "Pix"));
      const total = cobranca ? cobranca.total_cents / 100 : pix.valor;
      if (total !== null) linha("total", t("Total"), total.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }));
      caixa.append(resumo, no("code", "", pix.codigo));
      const b = botao("", "", "copiar");
      b.appendChild(no("span", "", t("Copiar código Pix")));
      b.addEventListener("click", () =>
        copiar(pix.codigo).then(
          () => avisar(t("Código copiado. Cole no aplicativo do seu banco.")),
          () => avisar(t("Não consegui copiar. Toque e segure no código para copiar.")),
        ),
      );
      caixa.appendChild(b);
      return caixa;
    }

    async function copiar(valor) {
      try {
        await navigator.clipboard.writeText(valor);
      } catch {
        // Dentro do site do cliente a área de transferência pode estar bloqueada: o caminho antigo.
        const campo = no("textarea");
        campo.value = valor;
        campo.style.cssText = "position:fixed;opacity:0";
        document.body.appendChild(campo);
        campo.select();
        const copiou = document.execCommand("copy");
        campo.remove();
        if (!copiou) throw new Error("copiar");
      }
    }

    /** As respostas prontas valem até o visitante escrever: depois disso a pergunta já passou. */
    function pecaDasOpcoes(opcoes) {
      const caixa = no("div", "opcoes");
      for (const opcao of opcoes) {
        const b = botao();
        b.textContent = opcao;
        b.addEventListener("click", () => enviarTexto(opcao));
        caixa.appendChild(b);
      }
      return caixa;
    }

    function corpoDoTexto(conteudo) {
      const corpo = no("span", "corpo");
      for (const p of pedacosDoTexto(conteudo)) {
        if (p.tipo === "negrito") corpo.appendChild(no("strong", "", p.texto));
        else if (p.tipo === "enlace") {
          const a = no("a", "", p.texto);
          a.href = p.texto;
          a.target = "_blank";
          a.rel = "noopener noreferrer";
          corpo.appendChild(a);
        } else corpo.appendChild(document.createTextNode(p.texto));
      }
      return corpo;
    }

    /* ----- balões ----- */

    function mostrar(m) {
      const seguir = m.de === "visitante" || pertoDoFim();
      if (m.de === "visitante") for (const antigas of lista.querySelectorAll(".opcoes")) antigas.remove();
      const em = m.em ? new Date(m.em) : null;
      if (em) {
        const dia = em.toDateString();
        if (dia !== ultimoDia) {
          lista.appendChild(no("p", "data", rotuloDoDia(em, new Date(), idioma, t)));
          ultimoDia = dia;
          ultimoLado = null;
        }
      }
      const balao = no("div", "balao " + m.de + (ultimoLado === m.de ? "" : " primeira"));
      ultimoLado = m.de;
      const autor = no("span", "simbolos", m.de === "visitante" ? t("Você:") : config.marca + ":");
      autor.style.cssText = "clip-path:inset(50%);width:1px;height:1px;overflow:hidden";
      balao.appendChild(autor);
      if (m.tipo === "image") balao.appendChild(pecaDaFoto(m));
      else if (m.tipo === "video") balao.appendChild(pecaDoVideo(m));
      else if (m.tipo === "audio") balao.appendChild(pecaDoAudio(m));
      else if (m.tipo === "document") balao.appendChild(pecaDoDocumento(m));
      const pix = acharPix(m.texto || "");
      if (pix) balao.appendChild(pecaDoPix(pix, m.cobranca));
      const sobra = pix ? pix.resto : m.texto;
      if (sobra) balao.appendChild(corpoDoTexto(sobra));
      if (em) {
        const pe = no("span", "pe");
        const hora = no("time", "", em.toLocaleTimeString(idioma, { hour: "2-digit", minute: "2-digit" }));
        hora.dateTime = em.toISOString();
        pe.appendChild(hora);
        if (m.de === "visitante") {
          m.marca = no("span");
          pe.appendChild(m.marca);
        }
        balao.appendChild(pe);
      }
      m.balao = balao;
      if (m.de === "visitante") marcar(m, m.estado || "entregue");
      lista.appendChild(balao);
      if (m.de !== "visitante" && m.opcoes) lista.appendChild(pecaDasOpcoes(m.opcoes));
      if (seguir) irParaOFim();
      else $("descer").hidden = false;
    }

    function marcar(m, estado) {
      m.estado = estado;
      const rotulos = { enviando: t("enviando"), entregue: t("enviada"), alerta: t("não enviada") };
      m.marca.replaceChildren(icone(estado));
      m.marca.setAttribute("role", "img");
      m.marca.setAttribute("aria-label", rotulos[estado]);
      if (m.repetir) m.repetir.remove();
      m.repetir = null;
      if (estado !== "alerta") return;
      m.repetir = botao("repetir");
      m.repetir.textContent = t("Não enviada. Toque para tentar de novo.");
      m.repetir.addEventListener("click", () => enfileirar(m));
      m.balao.appendChild(m.repetir);
      if (pertoDoFim()) irParaOFim();
    }

    const doAtendente = (frase) => mostrar({ de: "atendente", texto: frase });

    function receber(dados) {
      if (!dados || typeof dados.id !== "string" || vistas.has(dados.id)) return;
      vistas.add(dados.id);
      mostrar(Object.assign({ de: "atendente" }, dados));
    }

    /* ----- envio ----- */

    /** Uma por vez, na ordem em que foram escritas. */
    function enfileirar(m) {
      marcar(m, "enviando");
      fila = fila.then(() => enviar(m)).catch(() => marcar(m, "alerta"));
    }

    async function enviar(m) {
      if (encerrado) return marcar(m, "alerta");
      const corpo = { mensagem_id: m.id };
      if (m.texto) corpo.texto = m.texto;
      const comoPrimeira = () => {
        corpo.aceite = { versao: config.versaoDoAviso };
        if (contato) corpo.contato = contato;
        const paraEnvio = base.contextoParaEnvio(contexto);
        if (paraEnvio) corpo.contexto = paraEnvio;
      };
      if (!aceito) comoPrimeira();
      for (;;) {
        let resp;
        if (m.arquivo) {
          const form = new FormData();
          form.append("dados", JSON.stringify(corpo));
          form.append("arquivo", m.arquivo, m.midia.nome || "arquivo");
          resp = await requisitar("/api/v1/webchat/midia", { method: "POST", body: form });
        } else {
          resp = await postar("/api/v1/webchat/mensagens", corpo);
        }
        if (resp.ok) {
          const lido = await resp.json().catch(() => null);
          trocarToken(lido && lido.data && lido.data.token_novo);
          aceito = true;
          base.gravarFlagIniciada(memoria, chave);
          marcar(m, "entregue");
          m.arquivo = null;
          if (atendimento && atendimento.estado === "sem_agente" && !avisouSemAgente) {
            avisouSemAgente = true;
            doAtendente(t("Recebemos sua mensagem. Nossa equipe responde por aqui."));
          }
          return;
        }
        if (resp.status === 429) {
          avisar(t("Muitas mensagens em pouco tempo. Vou tentar de novo em instantes."));
          await esperar(Math.min(base.esperaDoRetryAfter(resp), 60000));
          continue;
        }
        if (resp.status === 422 && !corpo.aceite && camposDaColeta(base, config.coleta, convidado).length === 0) {
          // O aparelho lembrava de uma conversa que o servidor já não tem. Sem dado a pedir e com o
          // aviso na tela, a mensagem segue como a primeira.
          comoPrimeira();
          continue;
        }
        marcar(m, "alerta");
        if (resp.status === 401) return semSessao();
        if (resp.status === 404) return indisponivel();
        if (resp.status === 413) return avisar(t("O arquivo passa de 10 MB. Escolha um menor."));
        if (resp.status === 415) return avisar(t("Este tipo de arquivo não é aceito aqui."));
        if (resp.status === 422) {
          // A primeira mensagem foi recusada: pede o aceite e os dados outra vez.
          base.apagarFlagIniciada(memoria, chave);
          aceito = false;
          pedirDados();
          return avisar(t("Confira os dados e tente de novo."));
        }
        return avisar(t("Não consegui enviar. Tente de novo."));
      }
    }

    function novaMensagem(dados) {
      $("rapidas").hidden = true;
      const m = Object.assign({ id: base.gerarUuid(), de: "visitante", em: new Date().toISOString(), estado: "enviando" }, dados);
      vistas.add(m.id);
      mostrar(m);
      enfileirar(m);
    }

    function enviarTexto(conteudo) {
      const lido = base.montarMensagem(conteudo, null);
      if (lido.ok) novaMensagem({ texto: lido.texto });
    }

    function enviarArquivo(arquivo, nome, legenda, extra) {
      const mime = arquivo.type || "application/octet-stream";
      novaMensagem(
        Object.assign(
          {
            tipo: tipoDoArquivo(mime),
            texto: legenda || "",
            arquivo: arquivo,
            url: URL.createObjectURL(arquivo),
            midia: { nome: nome, mime: mime, tamanho: arquivo.size },
          },
          extra,
        ),
      );
    }

    /* ----- compositor ----- */

    function ajustarCampo(campo) {
      campo.style.height = "auto";
      campo.style.height = campo.scrollHeight + "px";
    }

    const podeGravar = Boolean(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

    function atualizarCompositor() {
      const vazio = texto.value.trim() === "";
      $("gravar").hidden = !vazio || !podeGravar;
      $("enviar").hidden = vazio && podeGravar;
      $("camera").hidden = !vazio;
      ajustarCampo(texto);
    }

    texto.addEventListener("input", atualizarCompositor);
    texto.addEventListener("keydown", (evento) => {
      // No celular, Enter quebra a linha, como nos aplicativos; no computador, envia.
      if (evento.key !== "Enter" || evento.shiftKey || evento.isComposing || matchMedia("(pointer: coarse)").matches) return;
      evento.preventDefault();
      $("compositor").requestSubmit();
    });
    $("compositor").addEventListener("submit", (evento) => {
      evento.preventDefault();
      if (texto.value.trim() === "") return;
      enviarTexto(texto.value);
      texto.value = "";
      atualizarCompositor();
      texto.focus();
    });

    function alternarPainel(id, botoes) {
      const abrir = $(id).hidden;
      for (const painel of ["painel-anexos", "painel-emojis"]) $(painel).hidden = true;
      for (const b of ["anexar", "anexar-ios", "emojis"]) $(b).setAttribute("aria-expanded", "false");
      $(id).hidden = !abrir;
      for (const b of botoes) $(b).setAttribute("aria-expanded", String(abrir));
    }
    const fecharPaineis = () => {
      $("painel-anexos").hidden = false;
      alternarPainel("painel-anexos", ["anexar", "anexar-ios"]);
    };
    for (const id of ["anexar", "anexar-ios"]) {
      $(id).addEventListener("click", () => alternarPainel("painel-anexos", ["anexar", "anexar-ios"]));
    }
    $("emojis").addEventListener("click", () => alternarPainel("painel-emojis", ["emojis"]));
    for (const emoji of EMOJIS.split(" ")) {
      const b = botao("", "");
      b.textContent = emoji;
      b.addEventListener("click", () => {
        texto.setRangeText(emoji, texto.selectionStart, texto.selectionEnd, "end");
        atualizarCompositor();
      });
      $("painel-emojis").appendChild(b);
    }
    texto.addEventListener("focus", fecharPaineis);

    /* ----- anexo com prévia ----- */

    let escolhido = null;
    let focoAnterior = null;

    function abrirTela(id, foco) {
      focoAnterior = document.activeElement;
      $(id).hidden = false;
      $(foco).focus();
    }
    function fecharTela(id) {
      $(id).hidden = true;
      if (focoAnterior) focoAnterior.focus();
    }
    function cancelarPrevia() {
      if (escolhido) URL.revokeObjectURL(escolhido.url);
      escolhido = null;
      $("conteudo-da-previa").replaceChildren();
      fecharTela("previa");
    }

    /** Foto de câmera moderna passa de 10 MB: encolhe para o tamanho de tela, como os aplicativos fazem. */
    async function encolherFoto(arquivo) {
      if (!/^image\/(jpeg|png|webp)$/.test(arquivo.type) || arquivo.size <= FOTO_QUE_ENCOLHE) return arquivo;
      const url = URL.createObjectURL(arquivo);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const escala = Math.min(1, LADO_MAXIMO_DA_FOTO / Math.max(img.naturalWidth, img.naturalHeight));
        const tela = no("canvas");
        tela.width = Math.round(img.naturalWidth * escala);
        tela.height = Math.round(img.naturalHeight * escala);
        const pincel = tela.getContext("2d");
        pincel.fillStyle = "#fff";
        pincel.fillRect(0, 0, tela.width, tela.height);
        pincel.drawImage(img, 0, 0, tela.width, tela.height);
        const menor = await new Promise((pronto) => tela.toBlob(pronto, "image/jpeg", 0.85));
        if (!menor || menor.size >= arquivo.size) return arquivo;
        return new File([menor], arquivo.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" });
      } catch {
        return arquivo;
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    async function escolher(original) {
      fecharPaineis();
      if (!original) return;
      const arquivo = await encolherFoto(original);
      if (arquivo.size > LIMITE_DO_ARQUIVO) return avisar(t("O arquivo passa de 10 MB. Escolha um menor."));
      escolhido = { arquivo: arquivo, url: URL.createObjectURL(arquivo) };
      const tipo = tipoDoArquivo(arquivo.type);
      const peca = no("div");
      if (tipo === "image" || tipo === "video") {
        const visual = no(tipo === "image" ? "img" : "video");
        if (tipo === "image") visual.alt = arquivo.name;
        else visual.controls = visual.playsInline = true;
        visual.src = escolhido.url;
        $("conteudo-da-previa").replaceChildren(visual);
      } else {
        peca.append(icone("arquivo"), no("p", "", arquivo.name), no("small", "", tamanhoLegivel(arquivo.size, idioma)));
        $("conteudo-da-previa").replaceChildren(peca);
      }
      $("legenda").value = texto.value;
      abrirTela("previa", "legenda");
    }

    for (const [botaoId, entradaId] of [
      ["documento", "arquivo-documento"],
      ["galeria", "arquivo-galeria"],
      ["camera", "arquivo-camera"],
      ["camera-do-painel", "arquivo-camera"],
    ]) {
      $(botaoId).addEventListener("click", () => $(entradaId).click());
    }
    for (const id of ["arquivo-documento", "arquivo-galeria", "arquivo-camera"]) {
      $(id).addEventListener("change", (evento) => {
        const arquivo = evento.target.files[0];
        evento.target.value = "";
        void escolher(arquivo);
      });
    }
    texto.addEventListener("paste", (evento) => {
      const arquivo = evento.clipboardData && evento.clipboardData.files[0];
      if (!arquivo) return;
      evento.preventDefault();
      void escolher(arquivo);
    });
    $("cancelar-previa").addEventListener("click", cancelarPrevia);
    $("fechar-visor").addEventListener("click", () => fecharTela("visor"));
    $("legenda-form").addEventListener("submit", (evento) => {
      evento.preventDefault();
      if (!escolhido) return;
      const arquivo = escolhido.arquivo;
      enviarArquivo(arquivo, arquivo.name, $("legenda").value.trim());
      texto.value = "";
      atualizarCompositor();
      cancelarPrevia();
    });

    /* ----- gravador ----- */

    let gravacao = null;

    async function gravar() {
      if (gravacao) return;
      gravacao = {};
      fecharPaineis();
      let som;
      try {
        som = await navigator.mediaDevices.getUserMedia({ audio: true });
      } catch {
        gravacao = null;
        return avisar(t("Sem acesso ao microfone. Libere o microfone para esta página nas configurações do navegador."));
      }
      for (const audio of audios) audio.pause();
      const formato = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find((f) => MediaRecorder.isTypeSupported(f));
      const gravador = new MediaRecorder(som, formato ? { mimeType: formato, audioBitsPerSecond: 32000 } : undefined);
      const partes = [];
      const g = { gravador: gravador, inicio: Date.now(), mandar: false };
      gravacao = g;
      gravador.addEventListener("dataavailable", (e) => e.data.size && partes.push(e.data));
      gravador.addEventListener("stop", () => {
        som.getTracks().forEach((trilha) => trilha.stop());
        clearInterval(g.relogio);
        gravacao = null;
        $("gravador").hidden = true;
        $("compositor").hidden = encerrado;
        $("gravar").focus();
        const duracao = Date.now() - g.inicio;
        if (!g.mandar) return;
        if (duracao < AUDIO_MINIMO_MS || partes.length === 0) return avisar(t("Áudio muito curto. Grave de novo."));
        const mime = (gravador.mimeType || formato || "audio/webm").split(";")[0];
        const extensao = mime === "audio/mp4" ? "m4a" : mime.split("/")[1];
        enviarArquivo(new Blob(partes, { type: mime }), "audio." + extensao, "", { segundos: duracao / 1000 });
      });
      $("tempo-da-gravacao").textContent = "0:00";
      g.relogio = setInterval(() => {
        const passou = Date.now() - g.inicio;
        $("tempo-da-gravacao").textContent = relogio(passou / 1000);
        // No teto, manda o que gravou: descartar cinco minutos de fala seria pior.
        if (passou >= AUDIO_MAXIMO_MS) pararGravacao(true);
      }, 250);
      gravador.start(1000);
      $("compositor").hidden = true;
      $("gravador").hidden = false;
      $("enviar-audio").focus();
    }

    function pararGravacao(mandar) {
      if (!gravacao || !gravacao.gravador || gravacao.gravador.state === "inactive") return;
      gravacao.mandar = mandar;
      gravacao.gravador.stop();
    }

    $("gravar").addEventListener("click", () => void gravar());
    $("descartar-audio").addEventListener("click", () => pararGravacao(false));
    $("enviar-audio").addEventListener("click", () => pararGravacao(true));

    /* ----- aceite e dados ----- */

    function avisoDePrivacidade(tag, classe) {
      const p = no(tag, classe);
      const controlador = config.controlador || {};
      const nome = controlador.razaoSocial || config.marca || t("o responsável por este site");
      p.append(t("Ao enviar a primeira mensagem, você concorda com o tratamento dos seus dados por") + " ", no("strong", "", nome));
      if (!nome.endsWith(".")) p.append(".");
      if (/^https?:\/\/\S+$/i.test(controlador.politicaUrl || "")) {
        const a = no("a", "", t("Política de privacidade"));
        a.href = controlador.politicaUrl;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        p.append(" ", a);
      }
      return p;
    }

    function pedirDados() {
      const form = $("entrada-de-dados");
      $("compositor").hidden = true;
      $("rapidas").hidden = true;
      form.replaceChildren(avisoDePrivacidade("p"));
      const entradas = {};
      const campos = camposDaColeta(base, config.coleta, convidado);
      for (const campo of campos) {
        const obrigatorio = base.modoDaColeta(config.coleta, campo) === "obrigatorio";
        const rotulo = no("label", "", base.rotuloDoCampo(campo) + (obrigatorio ? " " + t("(obrigatório)") : ""));
        const entrada = no("input");
        entrada.type = { nome: "text", telefone: "tel", email: "email" }[campo];
        entrada.autocomplete = { nome: "name", telefone: "tel", email: "email" }[campo];
        entrada.maxLength = { nome: 120, telefone: 30, email: 200 }[campo];
        entrada.value = (contato && contato[campo]) || "";
        const erro = no("span", "erro");
        erro.setAttribute("role", "alert");
        if (campo === "telefone" && config.paisDoTelefone === "BR") {
          entrada.placeholder = "(11) 99999-9999";
          entrada.addEventListener("input", () => base.aplicarMascara(entrada));
        }
        rotulo.append(entrada, erro);
        form.appendChild(rotulo);
        entradas[campo] = { entrada: entrada, erro: erro };
      }
      const continuar = no("button", "", t("Aceitar e continuar"));
      continuar.type = "submit";
      form.appendChild(continuar);
      form.onsubmit = (evento) => {
        evento.preventDefault();
        if (campos.length > 0) {
          const valores = {};
          for (const campo of campos) valores[campo] = entradas[campo].entrada.value;
          const lido = base.validarColeta(valores, config.coleta, config.paisDoTelefone);
          for (const campo of campos) {
            entradas[campo].erro.textContent = lido.erros[campo] || "";
            entradas[campo].entrada.setAttribute("aria-invalid", String(Boolean(lido.erros[campo])));
          }
          if (!lido.ok) {
            entradas[campos.find((campo) => lido.erros[campo])].entrada.focus();
            return;
          }
          contato = lido.contato;
        }
        conversar();
        texto.focus();
      };
      form.hidden = false;
      irParaOFim();
    }

    function conversar() {
      $("entrada-de-dados").hidden = true;
      $("compositor").hidden = false;
      atualizarCompositor();
      if (!aceito && vistas.size === 0 && (config.respostasRapidas || []).length > 0) {
        $("rapidas").replaceChildren(
          ...config.respostasRapidas.map((frase) => {
            const b = botao("", "");
            b.textContent = frase;
            b.addEventListener("click", () => enviarTexto(frase));
            return b;
          }),
        );
        $("rapidas").hidden = false;
      }
      if (!fluxoAberto) {
        fluxoAberto = true;
        void ouvir();
      }
      irParaOFim();
    }

    /* ----- respostas ao vivo ----- */

    async function ouvir() {
      let espera = 1000;
      while (!encerrado) {
        try {
          const resp = await requisitar("/api/v1/webchat/eventos");
          if (resp.status === 401) return semSessao();
          if (resp.status === 429) {
            await esperar(base.esperaDoRetryAfter(resp));
            continue;
          }
          if (resp.status >= 400 && resp.status < 500) return indisponivel();
          if (!resp.ok || !resp.body) throw new Error("eventos");
          situar();
          espera = 1000;
          await base.lerEventos(resp.body.getReader(), (evento) => {
            if (evento.evento !== "mensagem") return;
            let dados = null;
            try {
              dados = JSON.parse(evento.dados);
            } catch {
              return;
            }
            if (!dados || vistas.has(dados.id)) return;
            receber(dados);
            avisarOPai({ tipo: "resposta" });
            if (document.hidden) document.title = "(" + ++naoLidas + ") " + tituloDaPagina;
          });
          await esperar(1000);
        } catch {
          $("situacao").textContent = t("Reconectando…");
          await esperar(espera);
          espera = Math.min(espera * 2, 30000);
        }
      }
    }

    function situar() {
      const estado = atendimento && atendimento.estado;
      $("situacao").textContent =
        estado === "aberto" ? t("Atendimento aberto") : estado === "fechado" ? t("Fora do horário de atendimento") : "";
    }

    /* ----- abertura ----- */

    const chaveDoConvidado = "webchat:" + chave + ":convidado";
    const lembrar = (acao) => {
      try {
        return acao();
      } catch {
        return null;
      }
    };

    async function abrirSessao() {
      let espera = 1000;
      for (;;) {
        try {
          const resp = await postar("/api/v1/webchat/sessao", convite ? { chave: chave, convite: convite } : { chave: chave });
          if (resp.status === 429) {
            await esperar(base.esperaDoRetryAfter(resp));
            continue;
          }
          if (resp.status >= 400 && resp.status < 500) return null;
          const lido = resp.ok ? await resp.json() : null;
          if (lido && lido.data && typeof lido.data.token === "string") return lido.data;
        } catch {
          // Sem rede: tenta de novo abaixo.
        }
        $("situacao").textContent = t("Reconectando…");
        await esperar(espera);
        espera = Math.min(espera * 2, 30000);
      }
    }

    async function abrir() {
      $("situacao").textContent = t("Conectando…");
      token = base.lerTokenGuardado(memoria, chave);
      const dados = await abrirSessao();
      if (!dados) return semSessao();
      // Uma sessão nova (link pessoal, ou token vencido) não herda o aceite da anterior.
      const mesmaSessao = token !== null && dados.convite !== "aceito";
      trocarToken(dados.token);
      if (location.hash) history.replaceState(null, "", location.pathname + location.search);
      if (dados.convite === "aceito") {
        base.apagarFlagIniciada(memoria, chave);
        lembrar(() => memoria.setItem(chaveDoConvidado, "1"));
      }
      convidado = lembrar(() => memoria.getItem(chaveDoConvidado)) === "1";
      aceito = mesmaSessao && base.lerFlagIniciada(memoria, chave);
      atendimento = base.lerAtendimento(dados.atendimento);
      situar();

      if (temConversaAnterior(aceito, convidado, dados.convite)) {
        const resp = await requisitar("/api/v1/webchat/historico").catch(() => null);
        const lido = resp && resp.ok ? await resp.json().catch(() => null) : null;
        for (const m of (lido && lido.data) || []) {
          vistas.add(m.id);
          mostrar(m);
        }
      }
      const direto = aceito || camposDaColeta(base, config.coleta, convidado).length === 0;
      if (direto) lista.prepend(avisoDePrivacidade("p", "sistema"));
      if (vistas.size === 0 && config.saudacao) doAtendente(String(config.saudacao));
      if (dados.convite === "invalido") {
        lista.appendChild(no("p", "sistema", t("Este link já foi usado ou venceu. Peça outro ao atendente ou continue por aqui.")));
      }
      if (atendimento && atendimento.estado === "fechado") {
        doAtendente(atendimento.aviso !== null ? atendimento.aviso : base.textoDaVolta(atendimento.abreEm));
      }
      if (direto) conversar();
      else pedirDados();
    }

    /* ----- página ----- */

    lista.addEventListener("scroll", () => {
      if (pertoDoFim()) $("descer").hidden = true;
    });
    $("descer").addEventListener("click", irParaOFim);
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) return;
      naoLidas = 0;
      document.title = tituloDaPagina;
    });
    document.addEventListener("keydown", (evento) => {
      if (evento.key !== "Escape") return;
      if (!$("visor").hidden) fecharTela("visor");
      else if (!$("previa").hidden) cancelarPrevia();
      else if (!$("painel-anexos").hidden || !$("painel-emojis").hidden) fecharPaineis();
      else if (gravacao) pararGravacao(false);
      else avisarOPai({ tipo: "fechar" });
    });
    // O teclado do iPhone cobre a página sem mudar `100dvh`: a altura visível é a de `visualViewport`.
    if (window.visualViewport) {
      visualViewport.addEventListener("resize", () => {
        const seguir = pertoDoFim();
        raiz.style.setProperty("--altura", visualViewport.height + "px");
        scrollTo(0, 0);
        if (seguir) irParaOFim();
      });
    }
    window.addEventListener("message", (evento) => {
      if (base.aceitarMensagemDoPai(evento, pai)) contexto = base.normalizarContexto(evento.data);
    });
    if (pai) {
      $("fechar").hidden = false;
      $("fechar").addEventListener("click", () => avisarOPai({ tipo: "fechar" }));
      avisarOPai({ tipo: "pronto" });
      avisarOPai({ tipo: "ajustes", autoAbrirSegundos: config.autoAbrirSegundos || 0, som: config.som === true });
    }
    if (!chave || !config.chave) return indisponivel();
    void abrir();
  }

  if (typeof module !== "undefined" && module.exports) module.exports = PURAS;
  else if (window.webchatBase) iniciar(window.webchatBase);
})();
