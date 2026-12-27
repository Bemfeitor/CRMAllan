-- manifest: **O atendimento continua no chat web por um link pessoal.** Tabela nova `webchat_convites`: um link por pedido do atendente, preso ao contato, de uso único e com validade. Guarda só o hash do token; quem abre primeiro fica com a conversa naquele aparelho. Só `service_role` lê e grava: RLS ligada SEM policy e `revoke` de `anon`/`authenticated`, no molde de `efeitos_da_entrada`. Nenhum dado existente muda. Baseline INSTALL/UPDATE idempotente.
-- 9810 — o link pessoal do chat no site.

create table if not exists public.webchat_convites (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  channel_session_id uuid not null references public.channel_sessions(id) on delete cascade,
  contact_id uuid not null,
  origin_conversation_id uuid references public.conversations(id) on delete set null,
  token_hash text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  expires_at timestamptz not null,
  used_at timestamptz,
  visitante_id uuid,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  foreign key (organization_id, contact_id)
    references public.contacts (organization_id, id) on delete cascade
);

comment on table public.webchat_convites is
  'Link pessoal do chat no site: continua o atendimento de um contato na janela web. Guarda só o hash do token. Uso único: used_at e visitante_id dizem qual aparelho o abriu.';

create index if not exists webchat_convites_contact_idx
  on public.webchat_convites (organization_id, contact_id);
create index if not exists webchat_convites_channel_session_idx
  on public.webchat_convites (channel_session_id);
create index if not exists webchat_convites_origin_conversation_idx
  on public.webchat_convites (origin_conversation_id) where origin_conversation_id is not null;
create index if not exists webchat_convites_created_by_idx
  on public.webchat_convites (created_by) where created_by is not null;

alter table public.webchat_convites enable row level security;
revoke all on public.webchat_convites from public, anon, authenticated;
grant all on public.webchat_convites to service_role;
