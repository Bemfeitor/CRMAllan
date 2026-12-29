---
impacto: capacidade_nova
secao: adicionado
titulo: Provedor de internet gera o Pix da fatura na hora, mesmo quando ela ainda não tem um
---

No IXC, a fatura só ganha um Pix quando alguém pede. O CRM esperava encontrar o código pronto e, sem
ele, não oferecia Pix. Agora o leitor do provedor pode pedir o código na hora, e o botão **Enviar Pix**
aparece nas faturas em aberto.

O recurso vem desligado. Para ligar, inclua `gerar_pix` no arquivo de configuração do leitor depois de
testar com uma fatura. O código passa por conferência antes de chegar ao cliente. A mensagem do agente
mostra o valor que está no próprio Pix. Se o banco recusar, comum em fatura vencida, o CRM sugere o boleto.
