/**
 * O IDIOMA DA JANELA DO CHAT NO SITE.
 *
 * Quem abre a janela é o visitante do site do cliente, sem sessão e sem escolha de idioma: a
 * janela fala o idioma da ORGANIZAÇÃO (`organizations.locale`). Uma loja em Portugal atende em
 * português europeu ("Escreva a sua mensagem"), não no do Brasil ("Digite sua mensagem").
 *
 * Duas metades, e as duas passam por `traduzir`:
 *
 *   - o HTML que `montarJanela` escreve (aviso, campo de texto, botão);
 *   - as frases do script `public/webchat-janela.js`, que não tem como importar o dicionário. O
 *     servidor manda as traduções em `#webchat-config.textos`, com a frase em português do Brasil
 *     como chave, e o script as lê por `t("…")`. A lista abaixo é a mesma do script: o teste
 *     `tests/unit/webchat-janela-idioma.test.ts` lê o arquivo e reprova quando uma `t("…")` nova
 *     não está aqui, ou quando uma daqui não está lá.
 *
 * `pt-BR` devolve a frase igual, e `textos` sai vazio: a janela de quem não é de outro idioma não
 * muda em nada.
 */
import { traduzir } from "@/lib/i18n/dicionario";
import type { Idioma } from "@/lib/i18n/idiomas";

/**
 * As frases que o script passa por `t("…")`, escritas como estão lá. Tabela, e não lista, para
 * `traduzir(FRASES[id])` ser resolvida pela catraca de tradução (`i18n-espanhol-cobre-a-tela`),
 * que então exige a tradução em espanhol de cada uma.
 */
const FRASES = {
  obrigatorio: "(obrigatório)",
  mensagemLonga: "A mensagem passou de {limite} caracteres. Encurte o texto para enviar.",
  aceitar: "Aceitar e continuar",
  avisoDeDados: "Ao enviar a primeira mensagem, você concorda com o tratamento dos seus dados por",
  indisponivel: "Chat indisponível",
  conectando: "Conectando…",
  confiraOsDados: "Confira os dados e tente de novo.",
  continuar: "Continuar",
  mensagemVazia: "Digite uma mensagem para enviar.",
  emailInvalido: "E-mail em formato inválido.",
  foraDoHorario: "Estamos fora do horário de atendimento. Deixe sua mensagem que respondemos assim que voltarmos.",
  foraDoHorarioComVolta: "Estamos fora do horário de atendimento. Voltamos às {hora} de {data} (no horário do seu aparelho).",
  fechar: "Fechar chat",
  faltaEmail: "Informe seu e-mail.",
  faltaNome: "Informe seu nome.",
  faltaTelefone: "Informe seu telefone.",
  muitasMensagens: "Muitas mensagens em pouco tempo. Vou tentar de novo em instantes.",
  nomeLongo: "Nome muito longo: máximo de 120 caracteres.",
  falhaNoEnvio: "Não consegui enviar. Tente de novo.",
  politica: "Política de privacidade",
  semAgente: "Recebemos sua mensagem. Nossa equipe responde por aqui.",
  reconectando: "Reconectando…",
  semConexao: "Sem conexão. Tente de novo.",
  rotuloEmail: "Seu e-mail",
  rotuloNome: "Seu nome",
  rotuloTelefone: "Seu telefone",
  telefoneBrInvalido: "Confira o telefone: DDD e número, por exemplo (11) 99999-9999.",
  telefoneBrDica: "Com DDD. De outro país? Comece com + e o código do país.",
  telefoneInvalido: "Use o telefone com + e o código do país, por exemplo +55 11 99999-9999.",
  enviada: "enviada",
  enviando: "enviando",
  naoEnviada: "não enviada — tentar de novo",
  responsavel: "o responsável por este site",
  arquivo: "Arquivo",
  baixar: "Baixar",
  falhaNoArquivo: "Não consegui abrir o arquivo. Tente de novo.",
} as const;

export const FRASES_DO_SCRIPT_DA_JANELA: readonly string[] = Object.values(FRASES);

/**
 * As traduções que o script recebe: só as frases que mudam no idioma. Em `pt-BR`, e em idioma sem
 * nenhuma tradução destas frases, sai vazio.
 */
export function textosDoScriptDaJanela(idioma: Idioma): Record<string, string> {
  const textos: Record<string, string> = {};
  for (const id of Object.keys(FRASES) as (keyof typeof FRASES)[]) {
    const traduzida = traduzir(FRASES[id], idioma);
    if (traduzida !== FRASES[id]) textos[FRASES[id]] = traduzida;
  }
  return textos;
}

/** As frases que só `public/webchat-mensageiro.js` usa, na ordem alfabética. O teste confere com o script. */
const FRASES_DO_MENSAGEIRO = {
  m1: "Abrir imagem",
  m3: "Atendimento aberto",
  m5: "Copiar código Pix",
  m7: "Código copiado. Cole no aplicativo do seu banco.",
  m8: "Documento",
  m9: "Este link já foi usado ou venceu. Peça outro ao atendente ou continue por aqui.",
  m10: "Este tipo de arquivo não é aceito aqui.",
  m11: "Fora do horário de atendimento",
  m12: "Hoje",
  m30: "Fatura",
  m31: "Nº da cobrança:",
  m32: "Pagar com",
  m33: "Quantidade: 1",
  m34: "Total",
  m13: "Imagem",
  m15: "Não consegui copiar. Toque e segure no código para copiar.",
  m16: "Não consegui tocar o áudio. Tente de novo.",
  m17: "Não enviada. Toque para tentar de novo.",
  m18: "O arquivo passa de 10 MB. Escolha um menor.",
  m19: "Ontem",
  m20: "Pausar áudio",
  m21: "Posição do áudio",
  m22: "Sem acesso ao microfone. Libere o microfone para esta página nas configurações do navegador.",
  m23: "Tocar vídeo",
  m24: "Tocar áudio",
  m25: "Velocidade",
  m26: "Você:",
  m27: "Vídeo",
  m28: "não enviada",
  m29: "Áudio muito curto. Grave de novo.",
} as const;

export const FRASES_DO_SCRIPT_DO_MENSAGEIRO: readonly string[] = Object.values(FRASES_DO_MENSAGEIRO);

export function textosDoMensageiro(idioma: Idioma): Record<string, string> {
  const textos: Record<string, string> = {};
  for (const id of Object.keys(FRASES_DO_MENSAGEIRO) as (keyof typeof FRASES_DO_MENSAGEIRO)[]) {
    const traduzida = traduzir(FRASES_DO_MENSAGEIRO[id], idioma);
    if (traduzida !== FRASES_DO_MENSAGEIRO[id]) textos[FRASES_DO_MENSAGEIRO[id]] = traduzida;
  }
  return textos;
}
