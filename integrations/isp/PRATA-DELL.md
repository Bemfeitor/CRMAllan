# Atendimento da Prata pelo Dell

## Espelho seletivo

O Dell lê o cadastro, os contratos e a rede no IXC em ciclos de 15 minutos, relê os títulos em aberto de hora em hora e guarda o cadastro completo na sua base privada. A VPS recebe somente nome, documento mascarado, telefones normalizados, contratos, títulos abertos resumidos e indicadores da sessão. Nenhuma senha, token, IP de gerência ou comando de equipamento entra em `isp_espelho`. A sincronização usa lotes de até 100 assinantes pela ponte já autenticada. Uma falha durante a varredura preserva os registros anteriores com horário visível.

O atendimento abre a ficha automaticamente ao selecionar a conversa. A busca por telefone mostra candidatos. A ficha financeira só abre com o titular identificado: pelo documento que ele escreveu na conversa ou pela confirmação do atendente. A cópia não traz Pix, boleto, linha digitável, chamados nem ordens. A tela busca isso no IXC, pelo Dell, quando há fatura vencida, quando não dá para saber se há, ou quando a aba Financeiro ou Suporte é aberta. O botão Atualizar repete essa consulta. Se o IXC não responder, a cópia continua na tela com o horário dela. A ficha espelhada vale 35 minutos e os títulos, duas horas. Os horários do espelho e da sessão precisam ser tratados separadamente.

Na VPS, `prata-espelho.timer` executa `/opt/prata-isp/sincronizar_vps.py` a cada 15 minutos. A tabela possui acesso exclusivo ao serviço do backend. Para conferir a carga, compare a contagem da tabela com o relatório da sincronização e teste contatos com número exclusivo e compartilhado. A instalação deve validar a migração 9813 antes de iniciar o temporizador.

O canal de atendimento e o processo dos agentes ficam na VPS. Só o Dell inicia a conexão SSH. As portas no endereço de loopback de cada processo são isoladas. A aplicação e o processo dos agentes têm listas diferentes de consultas permitidas. O segredo interno do CRM autentica a chamada local. O token do IXC fica no Dell.

## Operação

- Não execute configurar-ixc.sh nesta instalação. O domínio crm.prata.allanturing.com usa o serviço prata-isp no lugar do leitor Docker da VPS.
- Na VPS, confira systemctl is-active prata-isp. O supervisor observa os processos do CRM e dos agentes. A pasta de implantação é /opt/prata-isp. A chave restrita recebe apenas a sessão da ponte.
- No Dell, a conta atual usa ~/.prata-isp com permissões privadas. O cron verifica o processo a cada minuto e dispara a carga a cada 15 minutos. O bloqueio por arquivo impede rodadas simultâneas. O diário coleta.log registra contagens ou o tipo de falha por fonte. O piloto existente continua com seus próprios critérios e periodicidade.
- O arquivo de preparação local é prata-diagnostico/ponte/preparar_leitura.py no projeto privado Prata-Telecom. Ele lê a chave exclusiva no diretório SSH local, verifica a identidade do Dell, testa as listagens e inicia a carga. A chave não passa pelo CRM.
- Autorizar listagem de cliente, cliente_contrato, radusuarios, radpop_radio_cliente_fibra, fn_areceber, su_ticket e su_oss_chamado. Não habilitar edição ou comandos de equipamento. Segunda via e Pix ficam separados até a homologação (seção "Pix e boleto").
- O espelho do Dell usa índices HMAC para CPF e telefone. As projeções contêm informações pessoais e financeiras, inclusive nome e endereço. O banco exige proteção de acesso e de disco. A VPS já mantém o telefone da conversa e, após confirmação, guarda o código IXC do contato. Uma ficha exibida em navegador externo necessariamente atravessa a rede. A ponte transporta só a consulta individual. Não garante que mensagens livres do próprio cliente fiquem restritas à rede do provedor.
- Confira contagens por fonte, telefone único e compartilhado, mudança de titular, mais de um contrato, fatura já paga, falha do IXC e leitura antiga. O campo liberado em site.json abre a ficha humana após a conferência. Recarregar apenas o conector para aplicar a alteração. Os campos agentes e segunda_via têm liberação independente. Pausa imediata pela VPS com systemctl stop prata-isp. Para pausar somente a coleta, desabilitar a linha coleta marcada prata-isp-v1 na conta do Dell. Não mudar o cron do piloto.
- Se houver indisponibilidade, não programe retorno automático ao IXC pela VPS. Indique que a consulta não está disponível e encaminhe para a equipe.
- Na tela, o telefone apresenta candidatos com CPF mascarado. CPF ou telefone isolado não autoriza divulgação ao solicitante. O atendente valida o titular e confirma o vínculo. Com o agente de atendimento ligado, vale a decisão da operadora de 28/12/2026: o CPF ou CNPJ escrito pelo cliente identifica o titular para faturas, Pix e boleto. Quem souber o documento de outra pessoa vê o primeiro nome e as faturas dela; por isso o agente recusa mais de três documentos por atendimento.
- Verifique que o CPF digitado na ficha não caia em histórico de mensagens ou telemetria. O cliente pode enviar documentos no texto de uma conversa. Com `ISP_AGENTES_JSON` preenchido, o CPF escrito em texto ou transcrito de áudio é trocado por um marcador antes de cada chamada ao modelo de IA (`lib/isp/documento.ts`). Ficam fora: CNPJ, foto de documento e o áudio enviado para transcrição.

## Dois agentes

O ramo feat/prata-dell-leitura contém as ferramentas do processo de IA. Para usá-las, distribuir a versão revisada do processo, cadastrar versões dos dois agentes e o roteador no mesmo canal. Configurar ISP_AGENTES_JSON no processo dos agentes com organization_id, atendimento e suporte preenchidos com os UUIDs da organização e dos dois agentes publicados. Deixar em branco durante a montagem. A versão atual da VPS não contém essa alteração do motor.

**Atendimento** é o destino padrão. O modelo recebe seis ferramentas e nenhuma aceita documento ou código de cliente:

| Ferramenta | O que faz | O que o modelo recebe |
|---|---|---|
| `identificar_titular` | Lê o último CPF ou CNPJ válido que o cliente escreveu neste atendimento, procura no IXC e grava o vínculo do contato | Primeiro nome, ou o próximo passo |
| `consultar_financeiro` | Lê contratos e faturas em aberto na hora | Plano, bloqueio, vencimento, valor e situação de cada fatura |
| `enviar_cobranca` | Busca o Pix ou o boleto e envia ao cliente em mensagem própria | Se saiu ou não |
| `consultar_confianca` | Confere no IXC o direito ao desbloqueio de confiança | Situação de cada contrato e a última liberação |
| `liberar_confianca` | Pede o desbloqueio de confiança do contrato com direito | Se liberou, se não liberou ou se ficou sem confirmação |
| `consultar_resumo_do_acesso` | Resumo do espelho | Sessão recente e se há título aberto |

A identificação vale por 30 minutos e é refeita sozinha com o documento que já está na conversa. Uma pessoa que assume o atendimento interrompe as três. Com `segunda_via` desligada no Dell, o Pix é recusado e o boleto sai só com a linha digitável. Fatura em aberto não é atraso, e baixa só com a fatura fora da lista. Não peça senhas. Para problemas técnicos, registre o sintoma e transfira a conversa pelo recurso nativo transfer_to_agent ao suporte. O agente de suporte assume no próximo turno. Em caso de falha, faça a transferência humana.

Essas ferramentas usam `/v1/agente/identificar`, `/v1/agente/financeiro` e `/v1/agente/cobranca`. Elas precisam existir nos dois lados da ponte (`portal.py` na VPS e `dell.py` no Dell) antes de preencher `ISP_AGENTES_JSON`, e o campo `agentes` do Dell liga todas de uma vez.

**Suporte** recebe a conversa transferida e usa diagnosticar_acesso_atual. O CRM determina o contato e o Dell exige contrato ativo único. Não aceite do modelo IP, vínculo, dados de login, URL ou comando. A nova leitura do IXC pode conter uma amostra antiga. Se o horário não for confiável, evite inferir queda, peça confirmação do sintoma e encaminhe para o técnico. Reinicialização, alteração de canal e demais escritas ficam fora da lista permitida.

**Roteador** deve manter o agente de destino na conversa com sticky. O suporte exige transferência explícita, portanto a classificação inicial deve manter o primeiro atendimento. Classifique pedidos de suporte como triagem. Faça a passagem explícita antes do diagnóstico. Use o responsável humano para exceções. Com dois agentes sem router ativo ou versão publicada não ocorre passagem.

**Jev** é opcional. O cliente existente aceita a TypeSafe ou OpenRouter. A integração padrão pode enviar a mensagem higienizada e contexto comercial para fora da rede. Mantenha desligado com a exigência atual de privacidade. Para futura homologação use casos sintéticos em modo observação, avalie erros por classe e ambiguidade e revise o conjunto de dados enviados antes da ativação. O classificador não confere titularidade nem autoriza operações. A inferência generativa do próprio CRM também pode usar provedores externos.

## Identificação automática e resumo do assinante

Quando o cliente escreve um CPF ou CNPJ, ou o diz num áudio transcrito, a tela do atendimento identifica o titular sem ninguém digitar. O servidor relê as mensagens recebidas neste atendimento e usa o último documento válido. Com um titular só, ou um só com contrato ativo, o vínculo é gravado e auditado. Com mais de um, a tela mostra os cadastros para o atendente confirmar. Mais de três documentos no mesmo atendimento não identificam ninguém. Enquanto o agente atende, a identificação é dele; a tela acompanha e só age se ele não identificar em 90 segundos. "Alterar cliente" desfaz o vínculo, e o documento que já estava na conversa não o refaz. O número não sai do servidor nem entra na auditoria.

A aba Início mostra o resumo do contrato, pela rota `/v1/painel` (`painel.py` no Dell). Bloco sem resposta aparece como "Sem leitura".

| Informação | Fonte | Observação |
|---|---|---|
| Mensalidade, próximo vencimento, atraso | Faturas do IXC | A mensalidade é o valor da próxima fatura ou, sem ela, da última paga |
| Última fatura paga, desbloqueio de confiança | IXC, na hora | Exige `painel.py` no Dell |
| Internet no IXC | `status_internet` | `CA` é bloqueio por atraso; `CM`, bloqueio manual |
| Sessão e potência óptica | IXC, na hora | "Online" vale 30 minutos. "Offline" vale enquanto a consulta for recente e mostra o último registro do IXC, que nem sempre é a hora da queda. Potência vale um dia. Quando o IXC não a tem, entra a da OLT Cloud, sem hora e por isso sem cor |
| Quedas em 24 horas | OLT Cloud ou, sem ela, as leituras de 15 minutos do Dell | Pela leitura, queda curta pode não aparecer |
| Incidente na região | IXC e leituras do Dell | Suspeita com três ou mais clientes da mesma porta caindo juntos nas últimas duas horas |
| Wi-Fi e dispositivos | OLT Cloud | Só com o acesso ligado e o aparelho no ACS |

O acesso da OLT Cloud fica só no Dell, em `~/.prata-isp/oltcloud`. `python3 -sB painel.py ligar` pede usuário e senha, testa uma leitura e só então guarda. `python3 -sB painel.py desligar` apaga. O programa só autentica e lê três listagens; não há caminho de escrita. Os limites de sinal (-25 e -27 dBm) e de Wi-Fi estão em `lib/isp/painel.ts`.

Se o Dell ainda não tiver `painel.py`, a tela monta o resumo com o que a consulta da instalação já traz.

## Pix e boleto

O IXC gera o Pix sob demanda. A fatura só ganha `pix_txid` depois que alguém pede o código, na Central do Assinante ou pela chamada `get_pix`. Por isso uma fatura sem Pix registrado não é uma fatura sem Pix. A [ajuda do IXC](https://wiki-erp.ixcsoft.com.br/documentacao/guias-tutoriais/carteira-de-cobranca/configuracoes-carteira-de-cobranca/como-solicitar-o-pix-na-central-do-assinante.html) descreve a geração e exige título em carteira com Pix integrado. O banco pode negar o Pix de título vencido.

| Chave no `site.json` do Dell | Efeito |
|---|---|
| `segunda_via` | Libera o PDF do boleto e o Pix que já existe |
| `gerar_pix` | Com `segunda_via` ligada, permite registrar um Pix novo no banco |

Pedir o Pix registra uma cobrança no banco, mas não dá baixa nem altera a fatura. O leitor só pede para título em aberto, liberado e do próprio cliente. Ele confere o dígito verificador e recusa código expirado, pago ou retirado. O CRM confere de novo e anuncia o valor que está no código. Quando o código não traz valor e a fatura está vencida, a mensagem avisa que o total aparece no aplicativo do banco. Se o banco negar, o agente oferece o boleto. Se o provedor não responder, ele passa para uma pessoa.

O conector lê as chaves a cada consulta, então ligar e desligar vale na hora. Na conta do Dell, em `~/.prata-isp`:

1. `python3 -sB homologar.py testar` pede um CPF, mostra as faturas, gera o Pix depois da palavra SIM e relata valor, validade, repetição e formato da resposta.
2. Conferir recebedor e valor no aplicativo do banco, sem pagar.
3. `python3 -sB homologar.py ligar` ou `desligar`.

O formato da resposta de `get_pix` não aparece na documentação pública da API. O leitor aceita o que foi observado em outra instalação, então o teste acima é obrigatório antes de ligar.

## Desbloqueio de confiança

É a única operação do conector que altera o IXC. Fica em `confianca.py`, no Dell; o leitor continua só com leitura. O CRM pede por `POST /v1/agente/confianca/liberar`, rota que só o processo dos agentes alcança.

O direito exige tudo isto, lido na hora: contrato ativo, bloqueio automático por atraso (`status_internet` = `CA`), desbloqueio permitido no contrato, sem restrição e sem uso no mês do calendário (`dt_ult_des_bloq_conf`). Bloqueio manual, campo ausente ou data ilegível não dão direito: uma pessoa confere.

Antes de falar com o IXC, o Dell grava o pedido em `confianca.db`, com um registro por contrato e mês. Por isso um segundo pedido no mesmo mês não sai, mesmo com duas conversas ao mesmo tempo ou com o IXC sem responder. Depois do pedido o contrato é relido, e só ele diz se liberou. Sem confirmação, o agente não diz que liberou e chama uma pessoa. A quantidade de dias é a configurada no IXC, em Configurações > Parâmetros > Parâmetros gerais > Contratos 2, junto com o intervalo para usar de novo. A restrição do contrato também é do IXC: quem usou e não pagou só volta a ter direito depois do pagamento.

Com direito, o agente libera sem passar para a equipe. Sem direito, explica e oferece o Pix; só passa para uma pessoa se o cliente insistir.

| Comando em `~/.prata-isp` | Efeito |
|---|---|
| `python3 -sB confianca.py conferir` | Só lê e mostra contagens: direito, formato da data e prazo dado pelo IXC |
| `python3 -sB confianca.py ligar [cliente...]` | Confere e, se o IXC mandou os campos necessários, liga. Os clientes citados ficam de fora |
| `python3 -sB confianca.py desligar` | O agente volta a só consultar |

## Aceite da operação

1. O atendimento testa uma conversa interna com telefone conhecido e examina o documento mascarado. Nada deve ser enviado automaticamente ao titular.
2. A equipe confirma o titular e seleciona o contrato. Compare a ficha com o IXC na mesma hora. Uma lista ausente é diferente de uma lista vazia.
3. Repita com telefone compartilhado e contrato múltiplo. Confirme que a IA recusa a escolha automática.
4. O processo técnico deve rejeitar o acesso antes da transferência, após intervenção humana ou com a revisão alterada.
5. Em caso de falha de comunicação, verifique se a ficha preserva a privacidade e informa indisponibilidade.
