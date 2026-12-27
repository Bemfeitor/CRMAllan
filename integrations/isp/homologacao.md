# Pendências de homologação

Nada desta lista foi validado com dados reais. As verificações feitas até aqui usam dados fictícios.

## Decisões da equipe Prata

| Tema | O que falta decidir | Referência |
|---|---|---|
| Marcas | Prata e Premier em organizações separadas ou na mesma. | ISP-01 |
| Setores | Quem atende em cada setor e em que horário. Setor sem horário vale 24 horas. Setor sem equipe não distribui. | ISP-03 |
| Prazos | Tempo para devolver ao rodízio uma conversa sem resposta. | ISP-05 |
| Distribuição | Capacidade por atendente. Menor carga está proposta, rodízio é a alternativa. | ISP-04 |
| Encerramento | Motivos por setor. O CRM ainda não obriga classificação ao encerrar a conversa: exige desenvolvimento. | ISP-06 |
| Upcall | Contrato, destino e comportamento em falha. | Plano de atendimento |
| Incidentes | Quem recebe o aviso de suspeita coletiva. O alerta ao supervisor não foi implementado. | Suporte proativo |

## Ambiente e acesso

- [ ] Supabase de teste com duas organizações fictícias e módulo Setores ligado.
- [ ] Canais de teste. Nenhum número real.
- [ ] Token `config:read` da organização de teste para o conferidor.
- [ ] Credencial IXC exclusiva, somente listagem, nas três tabelas descritas em README.md.
- [ ] Renovação das credenciais expostas anteriormente, antes de qualquer leitura real.
- [ ] Túnel com destino fixo entre o CRM e o leitor.

## Dados reais, em leitura

- [ ] Conferir contrato por contrato o vínculo com a porta (`olt:pon`). Vínculo errado indica incidente na porta errada.
- [ ] Confirmar estados, horários, fuso e unidades do IXC.
- [ ] Rodar `incidentes.py` sobre uma cópia do histórico e comparar o episódio de 26/12 com o relato da operação.
- [ ] Observar por 7 dias e registrar falsos positivos e incidentes perdidos. Só então confirmar os limiares.
- [ ] Confirmar a validade de cada fonte: ficha e sinal em 30 minutos, porta em 15 minutos (proposta).
- [ ] Definir quem executa `incidentes.py` e com que frequência. O agendamento não foi criado.
- [ ] Definir o procedimento para equipamento removido ou trocado durante um incidente. Quem deixa de ser lido conta como pendente. Com dois ou mais na mesma porta, a suspeita não encerra sozinha.
- [ ] Se o leitor rodar em Windows, tratar a troca de `coletivo.json` enquanto ele é lido: a gravação pode falhar e precisa ser repetida.

## Provas no CRM

- [ ] Usuário sem autorização e usuário da outra organização não veem a ficha.
- [ ] Três atendentes com cargas distintas recebem conforme a menor carga.
- [ ] Transferência entre setores preserva o histórico e o motivo colado.
- [ ] Canal com setor sem equipe: a conversa espera visível na fila.
- [ ] Conferência visual da ficha nos estados suspeita, recuperação, sem leitura e bloqueio, em tela estreita e larga.
- [ ] Testes de banco e ponta a ponta do projeto.
- [ ] Suíte unitária e verificação de tipos completas. Nesta fase rodaram só os testes e tipos do módulo, por falta de memória na máquina.
- [ ] Execução do conferidor contra o CRM de teste. Até aqui, só testes com respostas simuladas.
- [ ] Textos da ficha nos demais idiomas. Hoje só em português.
- [ ] Atualização da branch com a `main` do projeto de origem, que avançou depois da criação desta branch.

## Fora do escopo desta fase

Segunda via, Pix, desbloqueio de confiança, abertura de OS, comandos em OLT ou roteador e avisos a assinantes. Cada um exige autorização, adaptador e testes próprios.
