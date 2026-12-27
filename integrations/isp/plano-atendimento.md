# Atendimento Prata e Premier

Configuração proposta para homologação. O arquivo atendimento-prata.json contém o corpo base do PATCH de settings/routing. Revise a configuração existente antes de aplicar. A rota pode preencher valores padrão para campos omitidos. Preserve as opções atuais que a equipe já utiliza.

## Organização

| Área | Configuração proposta | Aceite |
|---|---|---|
| Marcas | Separar Prata e Premier por organização quando houver isolamento de dados. Associar números WhatsApp e webchat à marca correta. | Mesmo telefone nas duas marcas sem acesso cruzado. |
| Setores | Habilitar o módulo Setores. Criar Comercial, Suporte Técnico e Financeiro. Vincular equipe e horários. | Mensagem chega à equipe correta. |
| Distribuição | Usar menor carga (load). Testar round_robin como alternativa. | Três atendentes com cargas distintas recebem conforme disponibilidade. |
| Fila | Usar painel de atendimento e caixa de entrada. Definir prazo de resposta com o supervisor. | Fila sem responsável fica visível e preserva o protocolo. |
| Transferência | Retorno automático à IA desativado inicialmente. Configurar transferência humana por setor. | Uma única transferência, histórico preservado. |
| Classificação | Definir motivos de encerramento e exigir sintoma, ação e resultado no suporte. Validar a exigência na API antes de liberar. | Encerramento incompleto recusado no fluxo homologado. |
| Financeiro | Consulta de títulos IXC e segunda via dependem de integração própria. Manter encaminhamento humano até homologar. | Título e contrato corretos, baixa confirmada. |
| Suporte | Ficha do assinante opcional com leitura IXC. Manutenção automática desabilitada. | Seleção explícita do contrato e indicação de leitura antiga. |
| Qualidade | Pesquisa de satisfação após encerramento real. Relatórios por setor, canal e atendente. | Uma pesquisa por encerramento, sem duplicação por transferência. |
| Parceiro | Confirmar contrato e destino Upcall antes de ativar webhook. | Falha de entrega retorna à fila. |

## Aplicação em homologação

1. Usar Supabase de teste e uma organização fictícia. Habilitar Setores, Painel de atendimento e canais de teste nas configurações da instalação. Esses recursos dependem dos módulos disponíveis.
2. Cadastrar setores, membros e escalas. No painel de atendimento, conferir disponibilidade e capacidade dos atendentes.
3. Consultar GET /api/v1/settings/routing com sessão de gerente ou administrador da organização de teste. Guardar a resposta. Revisar o corpo e os padrões da rota antes de aplicar PATCH no mesmo endereço. O arquivo JSON é uma referência de configuração, sem credenciais.
   Rodar o conferidor descrito em README.md antes e depois. Ele aponta diferenças e não aplica nada.
4. Testar transferência, retorno manual à automação e encerramento. Criar regras de triagem por intenção com revisão humana quando a identidade ou o contrato forem ambíguos.
5. Homologar a ficha IXC conforme README.md desta pasta. Configurar o acesso nominal no servidor e o leitor local. Nunca colocar tokens no navegador.
6. Registrar os resultados antes de aplicar alterações em produção. Não habilitar canais reais, envios automáticos ou intervenções durante o teste.

## Pendências

Lista completa em [homologacao.md](homologacao.md). As regras de segunda via, desbloqueio de confiança e OS exigem adaptadores e testes próprios. A indicação de incidente coletivo existe na ficha em modo de observação. O módulo atual de ficha é somente leitura. Nenhum envio ao ChatMix ou ao IXC foi realizado por esta configuração.
