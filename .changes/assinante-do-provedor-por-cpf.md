---
impacto: capacidade_nova
secao: adicionado
titulo: Provedor de internet acha o assinante pelo CPF e vê faturas, chamados e conexão na conversa
---

Para provedores de internet que usam o IXC: na janela de atendimento, o CRM procura o assinante pelo
número da conversa. Quando não acha, o atendente digita o CPF ou CNPJ, confere quem é e salva. A partir
daí as abas Cliente, Financeiro, Suporte e Rede mostram contratos, faturas em aberto, chamados, ordens
de serviço e a situação da conexão. O boleto, o Pix e a linha digitável vão para a mensagem com um
clique, e só saem quando a pessoa envia.

Tudo é somente leitura: o CRM não dá baixa, não abre chamado e não mexe em equipamento. O documento
digitado não é guardado, só o código do cliente no IXC. O recurso segue desligado de fábrica; para
ligar, rode `integrations/isp/configurar-ixc.sh` no servidor. Quem já usava a ficha com pessoas
autorizadas uma a uma não perde a configuração.

O primeiro passo do CRM também ganhou um quadro pronto para provedor, de **Novo contato** a
**Cliente ativo**.
