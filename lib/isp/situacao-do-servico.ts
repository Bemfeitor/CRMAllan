import type { interpretar } from "./incidentes";
import type { Nivel } from "./painel";

type Servico = ReturnType<typeof interpretar>[number];

interface Leitura {
  etiqueta: string;
  nivel: Nivel;
  explica: string;
  /** Mensagem pronta para o cliente. Vai ao compositor; quem confere e envia é a pessoa. */
  mensagem?: (nome: string) => string;
}

const ACESSIVEL = (nome: string) =>
  `Consultei agora e o ${nome} está abrindo pela nossa rede. Por favor, feche o aplicativo, abra de novo e me diga se voltou a funcionar.`;

const LEITURAS: Record<string, Leitura> = {
  "Incidente oficial": {
    etiqueta: "Com falha", nivel: "ruim", explica: "A própria empresa avisou que o serviço está com problema.",
    mensagem: (nome) => `O ${nome} informou que está com um problema no próprio serviço neste momento. Assim que a empresa resolver, ele volta a funcionar.`,
  },
  "Manutenção": {
    etiqueta: "Em manutenção", nivel: "atencao", explica: "A própria empresa avisou que o serviço está em manutenção.",
    mensagem: (nome) => `O ${nome} está em manutenção neste momento, segundo a própria empresa. Quando ela terminar, ele volta a funcionar.`,
  },
  "Falha nos dois pontos": {
    etiqueta: "Com falha", nivel: "ruim", explica: "O serviço não abre pela rede da Prata nem por fora dela. Tudo indica falha no próprio serviço.",
    mensagem: (nome) => `Testamos o ${nome} agora e ele não está abrindo nem pela nossa rede, nem por fora dela. Tudo indica uma falha no próprio serviço.`,
  },
  "Falha na Prata": {
    etiqueta: "Falha na nossa rede", nivel: "ruim", explica: "O serviço abre por fora, mas não pela rede da Prata. Avise a operação de rede.",
    mensagem: (nome) => `Identificamos uma dificuldade para acessar o ${nome} pela nossa rede neste momento.`,
  },
  "Falha na VPS": {
    etiqueta: "Atenção", nivel: "atencao", explica: "O serviço abre pela rede da Prata. Só o teste de fora falhou.", mensagem: ACESSIVEL,
  },
  "Site acessível": { etiqueta: "Normal", nivel: "bom", explica: "O serviço abre pela rede da Prata e por fora dela.", mensagem: ACESSIVEL },
};
const SEM_LEITURA: Leitura = { etiqueta: "Sem leitura", nivel: "neutro", explica: "Faltam testes recentes para dizer como o serviço está." };

export const lerServico = (x: Pick<Servico, "estado">): Leitura => LEITURAS[x.estado] ?? SEM_LEITURA;
