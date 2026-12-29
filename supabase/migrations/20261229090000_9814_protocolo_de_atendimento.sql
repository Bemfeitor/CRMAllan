-- manifest: **Cada atendimento ganha número de protocolo e motivo de encerramento.** Tabela nova `atendimentos`: uma linha por vez que a conversa foi atendida, da abertura ao encerramento, com protocolo único, quem encerrou, por quê e em que departamento. Um gatilho em `conversations` abre e fecha a linha; a falha dele não derruba a mensagem. `fn_encerrar_atendimento` encerra e grava o motivo na mesma transação. As conversas que já existem recebem uma linha cada. Só `service_role` lê e grava. Baseline INSTALL/UPDATE idempotente.
-- 9814 — protocolo e motivo de encerramento do atendimento.
--
-- A conversa é uma só por contato e canal, e é reaberta a cada novo atendimento: o
-- protocolo não pode morar nela, senão o segundo atendimento apagaria o primeiro.

-- Uma sequência da instalação, e não um contador por organização: contador seguraria
-- uma trava por organização dentro da ingestão de mensagens.
create sequence if not exists public.atendimentos_protocolo_seq;
revoke all on sequence public.atendimentos_protocolo_seq from public, anon, authenticated;
grant usage, select on sequence public.atendimentos_protocolo_seq to service_role;

create table if not exists public.atendimentos (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  protocolo text not null check (protocolo ~ '^[0-9]{14,30}$'),
  started_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_kind text check (closed_kind is null or closed_kind in ('atendente', 'automacao', 'outro')),
  closed_by_user_id uuid references auth.users(id) on delete set null,
  close_reason text check (close_reason is null or char_length(btrim(close_reason)) between 1 and 60),
  assigned_to_user_id uuid references auth.users(id) on delete set null,
  sector_id uuid,
  created_at timestamptz not null default now(),
  constraint atendimentos_protocolo_unico unique (organization_id, protocolo),
  constraint atendimentos_setor_da_organizacao foreign key (organization_id, sector_id)
    references public.attendant_sectors (organization_id, id) on delete set null (sector_id)
);

comment on table public.atendimentos is
  'Uma linha por atendimento de uma conversa (que é reaberta a cada novo contato): protocolo, início, encerramento, motivo, quem encerrou e o departamento em que estava. Aberto = closed_at nulo; dono e departamento do atendimento aberto são os da conversa.';

create unique index if not exists atendimentos_um_aberto_por_conversa
  on public.atendimentos (conversation_id) where closed_at is null;
create index if not exists atendimentos_conversation_idx
  on public.atendimentos (conversation_id, started_at desc);
create index if not exists atendimentos_inicio_idx
  on public.atendimentos (organization_id, started_at desc);
create index if not exists atendimentos_encerrados_idx
  on public.atendimentos (organization_id, closed_at desc) where closed_at is not null;
create index if not exists atendimentos_closed_by_idx
  on public.atendimentos (closed_by_user_id) where closed_by_user_id is not null;
create index if not exists atendimentos_assigned_to_idx
  on public.atendimentos (assigned_to_user_id) where assigned_to_user_id is not null;
create index if not exists atendimentos_setor_idx
  on public.atendimentos (organization_id, sector_id) where sector_id is not null;

alter table public.atendimentos enable row level security;
revoke all on public.atendimentos from public, anon, authenticated;
grant all on public.atendimentos to service_role;

-- AAAAMMDD no fuso da organização + número da sequência.
create or replace function public.fn_novo_protocolo(p_org uuid, p_quando timestamptz)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_fuso text;
  v_dia text;
begin
  select o.timezone into v_fuso from public.organizations o where o.id = p_org;
  begin
    v_dia := to_char(p_quando at time zone coalesce(nullif(v_fuso, ''), 'America/Sao_Paulo'), 'YYYYMMDD');
  exception when others then
    -- `organizations.timezone` é texto livre: fuso inválido não pode parar o atendimento.
    v_dia := to_char(p_quando at time zone 'America/Sao_Paulo', 'YYYYMMDD');
  end;
  return v_dia || lpad(n::text, greatest(6, length(n::text)), '0')
    from (select nextval('public.atendimentos_protocolo_seq') as n) s;
end;
$$;
revoke execute on function public.fn_novo_protocolo(uuid, timestamptz) from public, anon, authenticated;

create or replace function public.fn_registrar_atendimento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_terminal boolean := new.status in ('closed', 'resolved', 'archived');
  v_dono uuid;
  v_tipo text;
begin
  -- O registro acompanha a conversa; nunca a impede de abrir, fechar ou receber mensagem.
  begin
    if tg_op = 'INSERT' then
      if not v_terminal then
        insert into public.atendimentos (organization_id, conversation_id, protocolo, started_at)
        values (new.organization_id, new.id,
                public.fn_novo_protocolo(new.organization_id, coalesce(new.service_started_at, now())),
                coalesce(new.service_started_at, now()))
        on conflict do nothing;
      end if;
    elsif v_terminal and old.status not in ('closed', 'resolved', 'archived') then
      v_dono := coalesce(new.assigned_to_user_id, old.assigned_to_user_id);
      v_tipo := case
        when v_dono is not null then 'atendente'
        when public.comando_da_conversa(old) = 'automatico' then 'automacao'
        else 'outro' end;
      update public.atendimentos a
         set closed_at = coalesce(new.service_closed_at, now()),
             closed_kind = v_tipo,
             assigned_to_user_id = v_dono,
             sector_id = new.sector_id
       where a.conversation_id = new.id and a.closed_at is null;
    elsif not v_terminal and old.status in ('closed', 'resolved', 'archived') then
      insert into public.atendimentos (organization_id, conversation_id, protocolo, started_at)
      values (new.organization_id, new.id,
              public.fn_novo_protocolo(new.organization_id, coalesce(new.service_started_at, now())),
              coalesce(new.service_started_at, now()))
      on conflict do nothing;
    end if;
  exception when others then
    raise warning 'atendimento nao registrado para a conversa %: %', new.id, sqlerrm;
  end;
  return null;
end;
$$;
revoke execute on function public.fn_registrar_atendimento() from public, anon, authenticated;

drop trigger if exists trg_registrar_atendimento_ao_criar on public.conversations;
create trigger trg_registrar_atendimento_ao_criar
  after insert on public.conversations
  for each row execute function public.fn_registrar_atendimento();

drop trigger if exists trg_registrar_atendimento on public.conversations;
create trigger trg_registrar_atendimento
  after update of status on public.conversations
  for each row when (old.status is distinct from new.status)
  execute function public.fn_registrar_atendimento();

-- As conversas que já existem: uma linha para o atendimento atual (ou o último).
insert into public.atendimentos
  (organization_id, conversation_id, protocolo, started_at, closed_at, closed_kind, assigned_to_user_id, sector_id)
select c.organization_id, c.id,
       public.fn_novo_protocolo(c.organization_id, coalesce(c.service_started_at, c.created_at)),
       coalesce(c.service_started_at, c.created_at),
       case when t.terminal then greatest(coalesce(c.service_closed_at, c.status_changed_at, c.updated_at),
                                          coalesce(c.service_started_at, c.created_at)) end,
       case when t.terminal then case when c.assigned_to_user_id is not null then 'atendente' else 'outro' end end,
       case when t.terminal then c.assigned_to_user_id end,
       case when t.terminal then c.sector_id end
  from public.conversations c
 cross join lateral (select c.status in ('closed', 'resolved', 'archived') as terminal) t
 where not exists (select 1 from public.atendimentos a where a.conversation_id = c.id)
on conflict do nothing;

-- Encerra pela MESMA transição da tela e grava o motivo na mesma transação.
create or replace function public.fn_encerrar_atendimento(
  p_org uuid, p_conversation uuid, p_expected bigint, p_motivo text, p_user uuid default null
)
returns public.conversations
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.conversations;
  v_estava_encerrada boolean;
begin
  select status in ('closed', 'resolved', 'archived') into v_estava_encerrada
    from public.conversations where id = p_conversation and organization_id = p_org;
  c := public.fn_service_status(p_org, p_conversation, 'closed', p_expected);
  -- Já estava encerrada: o motivo que ficou registrado é o de quem encerrou.
  if coalesce(v_estava_encerrada, false) then return c; end if;
  update public.atendimentos a
     set close_reason = nullif(btrim(p_motivo), ''),
         closed_by_user_id = p_user,
         closed_kind = case when p_user is not null then 'atendente' else a.closed_kind end,
         assigned_to_user_id = coalesce(a.assigned_to_user_id, p_user)
   where a.id = (select u.id from public.atendimentos u
                  where u.conversation_id = p_conversation and u.organization_id = p_org
                    and u.closed_at is not null
                  order by u.started_at desc, u.created_at desc limit 1);
  return c;
end;
$$;
revoke execute on function public.fn_encerrar_atendimento(uuid, uuid, bigint, text, uuid) from public, anon, authenticated;
grant execute on function public.fn_encerrar_atendimento(uuid, uuid, bigint, text, uuid) to service_role;

notify pgrst, 'reload schema';
