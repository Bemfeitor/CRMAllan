-- manifest: **Os números do Painel de atendimento saem prontos do banco.** Função nova `fn_painel_de_atendimento`: em espera, em andamento, na automação e encerrados hoje, por atendente e por departamento, com tempo médio, espera e última atividade. Somente leitura; conversa de contato pessoal fica fora. Executável só pelo servidor, que confere o papel antes. Nenhum dado muda. Baseline INSTALL/UPDATE idempotente.
-- 9816 — números do Painel de atendimento.
--
-- Conta no banco porque a lista da API corta em 100 conversas: somar cartões na tela
-- mostraria um total errado sem avisar.

create or replace function public.fn_painel_de_atendimento(p_org uuid, p_inicio timestamptz)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  with abertas as materialized (
    select c.assigned_to_user_id as dono, c.sector_id as setor, c.last_message_at,
           case
             when public.comando_da_conversa(c) = 'automatico' then 'automacao'
             when c.assigned_to_user_id is not null then 'andamento'
             else 'espera'
           end as situacao,
           -- Desde quando o cliente espera. `awaiting_since` não é limpo quando sai
           -- resposta, então só vale depois da nossa última mensagem.
           case
             when c.awaiting_since is not null
                  and (c.last_outbound_at is null or c.awaiting_since > c.last_outbound_at) then c.awaiting_since
             when c.last_inbound_at is not null
                  and (c.last_outbound_at is null or c.last_inbound_at > c.last_outbound_at) then c.last_inbound_at
           end as esperando_desde
      from public.conversations c
     where c.organization_id = p_org
       and c.status not in ('closed', 'resolved', 'archived')
       and not public.contato_pessoal(c)
  ),
  encerrados as materialized (
    select a.assigned_to_user_id as dono, a.sector_id as setor, coalesce(a.closed_kind, 'outro') as tipo,
           extract(epoch from (a.closed_at - a.started_at)) as segundos
      from public.atendimentos a
      join public.conversations c on c.id = a.conversation_id
     where a.organization_id = p_org and a.closed_at >= p_inicio
       and not public.contato_pessoal(c)
  ),
  por_dono as (
    select dono, sum(andamento)::int as em_andamento, sum(espera)::int as em_espera,
           sum(encerrado)::int as encerrados_hoje, avg(segundos)::float8 as tempo_medio_s
      from (
        select dono, (situacao = 'andamento')::int as andamento,
               (situacao = 'andamento' and esperando_desde is not null)::int as espera,
               0 as encerrado, null::numeric as segundos
          from abertas where dono is not null and situacao = 'andamento'
        union all
        select dono, 0, 0, 1, segundos from encerrados where dono is not null and tipo = 'atendente'
      ) l group by dono
  ),
  por_setor as (
    select setor, sum(andamento)::int as em_andamento, sum(espera)::int as em_espera,
           sum(encerrado)::int as encerrados_hoje, avg(segundos)::float8 as tempo_medio_s
      from (
        select setor, (situacao = 'andamento')::int as andamento, (situacao = 'espera')::int as espera,
               0 as encerrado, null::numeric as segundos
          from abertas where situacao <> 'automacao'
        union all
        select setor, 0, 0, 1, segundos from encerrados
      ) l group by setor
  )
  select jsonb_build_object(
    'em_espera', (select count(*) from abertas where situacao = 'espera'),
    'em_andamento', (select count(*) from abertas where situacao = 'andamento'),
    'na_automacao', (select count(*) from abertas where situacao = 'automacao'),
    'encerrados_hoje', (select jsonb_build_object(
        'atendentes', count(*) filter (where tipo = 'atendente'),
        'automacao', count(*) filter (where tipo = 'automacao'),
        'outros', count(*) filter (where tipo = 'outro')) from encerrados),
    'iniciados_hoje', (select count(*) from public.atendimentos a
                         join public.conversations c on c.id = a.conversation_id
                        where a.organization_id = p_org and a.started_at >= p_inicio
                          and not public.contato_pessoal(c)),
    'espera_media_s', (select avg(extract(epoch from (now() - esperando_desde)))::float8
                         from abertas where situacao = 'espera' and esperando_desde is not null),
    'maior_espera_s', (select max(extract(epoch from (now() - esperando_desde)))::float8
                         from abertas where situacao = 'espera' and esperando_desde is not null),
    'ultima_atividade', (select max(c.last_message_at) from public.conversations c
                          where c.organization_id = p_org and not public.contato_pessoal(c)
                            and c.last_message_at >= p_inicio),
    'atendentes', coalesce((select jsonb_agg(to_jsonb(d)) from por_dono d), '[]'::jsonb),
    'departamentos', coalesce((select jsonb_agg(to_jsonb(s)) from por_setor s), '[]'::jsonb)
  );
$$;
revoke execute on function public.fn_painel_de_atendimento(uuid, timestamptz) from public, anon, authenticated;
grant execute on function public.fn_painel_de_atendimento(uuid, timestamptz) to service_role;

notify pgrst, 'reload schema';
