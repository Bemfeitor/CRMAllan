# Ficha do assinante em modo de leitura

Este módulo opcional liga a lateral de uma conversa a um leitor IXC. A instalação padrão não habilita a ficha. O leitor pode ficar dentro da rede do provedor. A aplicação só chama a porta local configurada no servidor. Para separar as máquinas, use um túnel autenticado com destino fixo, monitorado pela equipe de infraestrutura. Mantenha as duas pontas em loopback. Se o CRM rodar em contêiner, o encaminhamento precisa estar no mesmo namespace de rede do processo Next.

## Dados e limites

- É necessária uma sessão humana com papel de atendente, gerente ou administrador, autorização nominal e acesso à conversa via RLS. O módulo recusa suporte por representação, tokens e contatos anonimizados.
- A consulta é manual. Antes de abrir os dados, confira a identidade do assinante conforme o procedimento do provedor. Apenas contatos e contratos vinculados explicitamente aparecem. Telefone e nome não autorizam uma busca.
- A lista traz o status do contrato e do acesso no IXC. Local e plano são rótulos abreviados cadastrados pela equipe. Atualize-os quando mudar o plano ou o endereço. Não inclua documentos, endereço completo ou segredos.
- A seleção de um contrato dispara leitura de sessão e potência RX cadastradas no ERP. A ficha não consulta o roteador diretamente. Confirme a semântica de status, horários e unidades com a versão do ERP antes do uso. O leitor considera A ativo, CA e CM bloqueio da internet, S e N indicativos de sessão. Demais estados ficam indeterminados.
- Com mais de um login ou ONU, a correlação não é automática. Leitura sem horário confiável ou com mais de 30 minutos não é exibida como atual. A ficha expira após dois minutos. O retorno da rede pode ser parcial.
- Este piloto não inclui consulta financeira, alterações de equipamentos, gravação de OS, integração direta com ACS ou ferramentas de execução para IA. Não registra o corpo das consultas. Preveja auditoria de acesso sem dados sensíveis e controle de volume antes de ampliar o piloto.

## Homologação

1. Use uma instalação de testes do CRM com Supabase e duas organizações de prova. No IXC, crie uma credencial exclusiva com permissão de listagem apenas para `cliente_contrato`, `radusuarios` e `radpop_radio_cliente_fibra`. O código usa GET com corpo, filtro de igualdade e cabeçalho ixcsoft listar. Confirme que nenhum intermediário descarta o corpo. A consulta recusa respostas truncadas ou mais de 100 linhas.
2. No host do leitor, execute como usuário sem privilégios e use Python 3.11 ou superior com base de fusos horários. Guarde fora do projeto um arquivo de configuração protegido, legível apenas pelo serviço. Use uma instância do leitor e um segredo independente por organização. Exemplo fictício de arquivo de vínculos.

```json
{
  "organization_id": "11111111-1111-4111-8111-111111111111",
  "host": "erp.example.invalid",
  "timezone": "America/Sao_Paulo",
  "contacts": {
    "33333333-3333-4333-8333-333333333333": {
      "customer_id": "10",
      "contracts": {
        "101": {"label":"Centro A","plan":"Fibra 800"},
        "102": {"label":"Centro B","plan":"Fibra 400"}
      }
    }
  }
}
```

3. Injete `IXC_READ_TOKEN` (valor bruto de autenticação IXC) e `ISP_BRIDGE_SECRET` (32 bytes aleatórios ou mais, base64url sem padding, 43 a 128 caracteres) pelo gerenciador de segredos do leitor. Nunca passe os valores na linha de comando. Execute em homologação a partir da pasta desta documentação.

```sh
python3 -B reader.py /etc/isp/links.json 18240
```

4. No servidor do CRM, forneça a variável privada `ISP_LEITURA_JSON` como uma lista de permissões. Substitua o marcador abaixo pelo mesmo segredo do leitor. Não use prefixo NEXT_PUBLIC. O CRM não precisa do token IXC. A porta deve ser a ponta local do túnel. Nenhum dado do navegador pode escolher um host ou uma porta.

```json
[{"organization_id":"11111111-1111-4111-8111-111111111111","users":["22222222-2222-4222-8222-222222222222"],"port":18240,"secret":"SUBSTITUIR"}]
```

5. Reinicie somente a instância de homologação. Abra uma conversa vinculada e confira **Resumo → Ficha do assinante**. Use a organização dos blocos da lateral para mudar a posição. O rótulo do plano é local. Verifique contrato por contrato antes de autorizar uso. Repita com outro usuário e outra organização sem autorização. Confira que a rota não expõe os dados, inclusive após trocar de conversa.
6. Para desabilitar, retire o acesso no servidor e recarregue a configuração. Pare o leitor e o túnel se necessário. A ausência de configuração fecha o acesso. Nenhuma migração de banco é necessária.

## CRM em contêiner

`configurar-ixc.sh` pede o endereço e o token no próprio servidor, guarda os dois em `.runtime/isp/leitor.env` (modo 600) e testa a listagem nas três tabelas. A saída traz só contagens. O leitor roda com `docker-compose.yml` desta pasta, sem privilégios, no namespace de rede do app e sem porta publicada.

```sh
bash integrations/isp/configurar-ixc.sh            # grava e testa
bash integrations/isp/configurar-ixc.sh --testar   # só testa de novo
```

O `links.json` fica em `.runtime/isp/` e precisa ser legível pelo usuário 10001. Quando o contêiner do app for recriado, recrie também o do leitor.

## Incidente coletivo na ficha

`incidentes.py` lê o histórico óptico já coletado e aponta portas em que vários acessos caíram na mesma leitura. Ele não consulta equipamentos, não envia mensagens e não altera nada. A saída não contém serial, contrato ou nome.

```sh
python3 -B incidentes.py /caminho/onu.jsonl /caminho/coletivo.json
```

Para o leitor usar o resultado, acrescente ao arquivo de vínculos `"collective": "/caminho/coletivo.json"` no primeiro nível e `"port": "olt:pon"` em cada contrato conferido. Sem esses campos a ficha mostra **sem leitura recente**, nunca "normal".

- Suspeita: ao menos dois acessos da mesma porta passam de online para offline entre leituras consecutivas. Retorno: duas leituras boas seguidas. Quedas em portas diferentes com até 10 minutos de intervalo entram no mesmo evento.
- A leitura da porta vale 15 minutos na ficha. Durante a suspeita, a ficha suspende a sugestão de manutenção individual e continua avisando sobre bloqueio no ERP.
- Os limiares e a validade são experimentais. A causa sai sempre como indeterminada.
- **Copiar resumo para transferência** gera um texto sem nome nem documento, dentro do limite do motivo da transferência. O atendente revisa e cola.

## Conferência da operação

O conferidor compara distribuição, setores e canais com `atendimento-prata.json` e `operacao-prata.json`. Faz três consultas GET, aceita somente endereço local e não grava. As sugestões trazem o corpo da requisição para uma pessoa revisar. Use um token `dsk_` da organização de teste com escopo `config:read`, injetado em `ISP_CRM_TOKEN` pelo gerenciador de segredos.

```sh
pnpm exec tsx scripts/isp-conferir-operacao.ts http://127.0.0.1:3000
```

Código de saída: 0 sem ajuste, 2 com ajuste a revisar, 1 em falha de leitura.

## Verificações locais

Com Node e pnpm do projeto, a partir da raiz, e com dados fictícios.

```sh
pnpm exec vitest run lib/isp scripts/isp-conferir-operacao.test.ts components/inbox/FichaAssinante.test.tsx lib/inbox/modulos-da-lateral.test.ts lib/organizacao/capacidades.test.ts instalacao/route.test.ts
cd integrations/isp
python3 -B -m unittest -v test_reader test_incidentes test_conexao
```

As pendências para produção estão em [homologacao.md](homologacao.md).

Os testes isolam as dependências externas. A validação com sessões Supabase, políticas reais de banco, vínculo mantido pela operadora e equipamento de bancada continua necessária antes da produção. O servidor HTTP local atende uma requisição por vez e é destinado à homologação controlada.
