/**
 * O funil de um departamento de atendimento usa as MESMAS telas do funil de
 * vendas; o que muda são as palavras. Cada chave é o texto comercial como a tela
 * o escreve, e o valor é como se diz isso em atendimento. Os dois lados são
 * chaves do dicionário, então a troca vem antes da tradução.
 */
export const DE_VENDA_PARA_ATENDIMENTO: Readonly<Record<string, string>> = {
  "Negócio": "Atendimento",
  "Novo negócio": "Novo atendimento",
  "Editar negócio": "Editar atendimento",
  "Criar negócio": "Criar atendimento",
  "Negócio criado": "Atendimento criado",
  "Ações do negócio": "Ações do atendimento",
  "Atalhos do negócio": "Atalhos do atendimento",
  "Dados do negócio": "Dados do atendimento",
  "Tags do negócio": "Tags do atendimento",
  "Contato do negócio": "Contato do atendimento",
  "Fechamento previsto": "Prazo",
  "Ex: Pedido Maria — combo presente": "Ex: Internet lenta desde ontem",
  "Marcar como ganho": "Marcar como resolvido",
  "Abra um negócio para um contato neste funil.": "Abra um atendimento para um contato neste funil.",
  "Este contato já tem um negócio aberto neste funil.": "Este contato já tem um atendimento aberto neste funil.",
  "Sem contato, este negócio não recebe WhatsApp nem entra nas automações.":
    "Sem contato, este atendimento não recebe WhatsApp nem entra nas automações.",
  "Atualize os campos. Mover de etapa ou marcar ganho/perdido tem opções próprias.":
    "Atualize os campos. Mover de etapa ou marcar como resolvido tem opções próprias.",
  "Nenhum negócio neste funil ainda.": "Nenhum atendimento neste funil ainda.",
  "Nenhum negócio com este filtro.": "Nenhum atendimento com este filtro.",
  "Nenhum negócio nesta página.": "Nenhum atendimento nesta página.",
  "Nenhum negócio com este campo de data.": "Nenhum atendimento com este campo de data.",
  "Nenhum negócio com este campo de data neste período.":
    "Nenhum atendimento com este campo de data neste período.",
  "Não consegui carregar os negócios desta lista.": "Não consegui carregar os atendimentos desta lista.",
  "Nada aconteceu com este negócio ainda.": "Nada aconteceu com este atendimento ainda.",
  "Nenhuma tarefa neste negócio. Anote o próximo passo combinado, com prazo e responsável.":
    "Nenhuma tarefa neste atendimento. Anote o próximo passo combinado, com prazo e responsável.",
  "Este negócio não tem contato vinculado.": "Este atendimento não tem contato vinculado.",
  "Contato vinculado ao negócio.": "Contato vinculado ao atendimento.",
  "Contato desvinculado do negócio.": "Contato desvinculado do atendimento.",
  "O contato que já tinha este número foi ligado ao negócio.":
    "O contato que já tinha este número foi ligado ao atendimento.",
  "Telefone ligado ao negócio.": "Telefone ligado ao atendimento.",
  "Ligar ao negócio": "Ligar ao atendimento",
  "Este negócio parou de responder": "Este atendimento parou de responder",
  "Retomar contato com este negócio": "Retomar contato com este atendimento",
  "Encerrar: não retomar este negócio": "Encerrar: não retomar este atendimento",
  "Este é o único funil. Crie outro funil para poder levar o negócio até ele.":
    "Este é o único funil. Crie outro funil para poder levar o atendimento até ele.",
  "Sem escolha, o negócio entra na primeira etapa aberta do funil.":
    "Sem escolha, o atendimento entra na primeira etapa aberta do funil.",
  "Salve o negócio antes de anexar arquivos.": "Salve o atendimento antes de anexar arquivos.",
};

export function naLinguagemDoFunil(texto: string, vende: boolean): string {
  return vende ? texto : (DE_VENDA_PARA_ATENDIMENTO[texto] ?? texto);
}
