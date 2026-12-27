-- manifest: **Chat da equipe: colegas da mesma organização conversam entre si dentro do CRM.** Três tabelas novas (`team_chats`, `team_chat_members`, `team_chat_messages`), com RLS por participação: só quem é membro da conversa e ainda pertence à organização lê, administrador incluído. `authenticated` só tem SELECT; toda escrita passa pela rota do servidor, então ninguém forja autor pela API do banco. `fn_team_chat_lista` devolve a lista com a última mensagem e as não lidas numa consulta só. Mensagens e participações entram na publicação do Realtime.
-- 9811 — chat da equipe.

create table if not exists public.team_chats (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  kind text not null check (kind in ('direct', 'group')),
  name text check (char_length(btrim(name)) between 1 and 80),
  direct_key text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint team_chats_forma check (
    (kind = 'direct' and direct_key is not null and name is null)
    or (kind = 'group' and direct_key is null and name is not null)
  ),
  constraint team_chats_organizacao_id_key unique (organization_id, id)
);

create unique index if not exists team_chats_direta_unica
  on public.team_chats (organization_id, direct_key) where direct_key is not null;
create index if not exists team_chats_created_by_idx
  on public.team_chats (created_by) where created_by is not null;

comment on table public.team_chats is
  'Conversa entre colegas da mesma organização (chat da equipe): direta (duas pessoas, única por par) ou grupo. Não é conversa com cliente.';
comment on column public.team_chats.direct_key is
  'Os dois user_id da conversa direta em ordem alfabética, separados por dois-pontos. É o que torna a direta única por par. Null em grupo.';

create table if not exists public.team_chat_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  chat_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  last_read_at timestamptz not null default now(),
  joined_at timestamptz not null default now(),
  primary key (chat_id, user_id),
  constraint team_chat_members_chat_fkey foreign key (organization_id, chat_id)
    references public.team_chats (organization_id, id) on delete cascade
);

create index if not exists team_chat_members_pessoa_idx
  on public.team_chat_members (user_id, organization_id);
create index if not exists team_chat_members_conversa_idx
  on public.team_chat_members (organization_id, chat_id);

comment on table public.team_chat_members is
  'Quem participa de cada conversa da equipe. A linha é a autorização: sem ela, nem administrador lê a conversa.';
comment on column public.team_chat_members.last_read_at is
  'O created_at da última mensagem que a pessoa viu. Mensagem de outra pessoa depois disso conta como não lida.';

create table if not exists public.team_chat_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  chat_id uuid not null,
  author_user_id uuid references auth.users(id) on delete set null,
  body text check (char_length(body) between 1 and 4000),
  media_storage_path text,
  media_mime text,
  media_size_bytes integer check (media_size_bytes > 0),
  media_name text check (char_length(media_name) <= 200),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint team_chat_messages_chat_fkey foreign key (organization_id, chat_id)
    references public.team_chats (organization_id, id) on delete cascade,
  constraint team_chat_messages_tem_conteudo check (
    deleted_at is not null or body is not null or media_storage_path is not null
  ),
  constraint team_chat_messages_arquivo_da_conversa check (
    media_storage_path is null
    or starts_with(media_storage_path, organization_id::text || '/team-chat/' || chat_id::text || '/')
  )
);

create index if not exists team_chat_messages_conversa_idx
  on public.team_chat_messages (organization_id, chat_id, created_at desc, id desc);
create index if not exists team_chat_messages_author_idx
  on public.team_chat_messages (author_user_id) where author_user_id is not null;

comment on table public.team_chat_messages is
  'Mensagem do chat da equipe: texto, arquivo ou áudio (bucket privado internal-media). Apagar é lógico: deleted_at preenchido, conteúdo e ponteiro do arquivo limpos.';

-- ---- quem lê: só o membro da conversa que ainda pertence à organização ----
--
-- A policy de `team_chat_members` mostra só a PRÓPRIA linha. As outras duas consultam essa tabela,
-- e a consulta passa por essa mesma policy: não há recursão, nem função security definer.
-- Não há policy de escrita: quem escreve é a rota do servidor, que grava o autor da sessão.
alter table public.team_chats enable row level security;
alter table public.team_chat_members enable row level security;
alter table public.team_chat_messages enable row level security;

drop policy if exists team_chat_members_select_propria on public.team_chat_members;
create policy team_chat_members_select_propria on public.team_chat_members
  for select to authenticated
  using (
    user_id = (select auth.uid())
    and organization_id in (select public.fn_user_org_ids())
  );

drop policy if exists team_chats_select_membro on public.team_chats;
create policy team_chats_select_membro on public.team_chats
  for select to authenticated
  using (
    organization_id in (select public.fn_user_org_ids())
    and exists (
      select 1 from public.team_chat_members m
      where m.chat_id = team_chats.id and m.user_id = (select auth.uid())
    )
  );

drop policy if exists team_chat_messages_select_membro on public.team_chat_messages;
create policy team_chat_messages_select_membro on public.team_chat_messages
  for select to authenticated
  using (
    organization_id in (select public.fn_user_org_ids())
    and exists (
      select 1 from public.team_chat_members m
      where m.chat_id = team_chat_messages.chat_id and m.user_id = (select auth.uid())
    )
  );

revoke all on public.team_chats from public, anon, authenticated;
revoke all on public.team_chat_members from public, anon, authenticated;
revoke all on public.team_chat_messages from public, anon, authenticated;
grant select on public.team_chats to authenticated;
grant select on public.team_chat_members to authenticated;
grant select on public.team_chat_messages to authenticated;
grant all on public.team_chats to service_role;
grant all on public.team_chat_members to service_role;
grant all on public.team_chat_messages to service_role;

-- ---- a lista da tela: última mensagem e não lidas de cada conversa, sem uma consulta por linha ----
-- Só o servidor chama; organização e pessoa vêm da sessão validada na rota.
create or replace function public.fn_team_chat_lista(p_org uuid, p_user uuid)
returns table (
  chat_id uuid,
  kind text,
  name text,
  created_by uuid,
  created_at timestamptz,
  member_ids uuid[],
  unread integer,
  last_author_user_id uuid,
  last_body text,
  last_media_mime text,
  last_deleted boolean,
  last_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select
    c.id,
    c.kind,
    c.name,
    c.created_by,
    c.created_at,
    array(
      select p.user_id
      from public.team_chat_members p
      where p.organization_id = c.organization_id and p.chat_id = c.id
      order by p.joined_at, p.user_id
    ),
    (
      select count(*)::integer
      from (
        select 1
        from public.team_chat_messages n
        where n.organization_id = c.organization_id
          and n.chat_id = c.id
          and n.created_at > m.last_read_at
          and n.deleted_at is null
          and n.author_user_id is distinct from p_user
        limit 100
      ) novas
    ),
    u.author_user_id,
    u.body,
    u.media_mime,
    u.deleted_at is not null,
    u.created_at
  from public.team_chat_members m
  join public.team_chats c
    on c.organization_id = m.organization_id and c.id = m.chat_id
  left join lateral (
    select x.author_user_id, x.body, x.media_mime, x.deleted_at, x.created_at
    from public.team_chat_messages x
    where x.organization_id = c.organization_id and x.chat_id = c.id
    order by x.created_at desc, x.id desc
    limit 1
  ) u on true
  where m.organization_id = p_org and m.user_id = p_user
  order by coalesce(u.created_at, c.created_at) desc, c.id
  limit 200;
$$;

revoke execute on function public.fn_team_chat_lista(uuid, uuid) from public, anon, authenticated;
grant execute on function public.fn_team_chat_lista(uuid, uuid) to service_role;

-- ---- Realtime: a RLS acima decide quem recebe cada evento ----
do $chat_da_equipe$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'team_chat_messages'
    ) then
      execute 'alter publication supabase_realtime add table public.team_chat_messages';
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'team_chat_members'
    ) then
      execute 'alter publication supabase_realtime add table public.team_chat_members';
    end if;
  end if;
end
$chat_da_equipe$;
