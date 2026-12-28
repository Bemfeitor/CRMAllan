-- manifest: projeção seletiva do assinante para atendimento rápido na Prata
create table if not exists public.isp_espelho (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id text not null check (customer_id ~ '^[1-9][0-9]{0,14}$'),
  nome text not null,
  documento_mascarado text not null,
  telefones text[] not null default '{}',
  contratos jsonb not null default '[]'::jsonb,
  financeiro jsonb not null default '{}'::jsonb,
  rede jsonb not null default '{}'::jsonb,
  coletado_em timestamptz not null,
  sincronizado_em timestamptz not null default now(),
  primary key (organization_id, customer_id)
);
create index if not exists isp_espelho_telefones_idx on public.isp_espelho using gin (telefones);
create index if not exists isp_espelho_sincronizado_idx on public.isp_espelho (organization_id, sincronizado_em);
alter table public.isp_espelho enable row level security;
revoke all on public.isp_espelho from public, anon, authenticated;
grant all on public.isp_espelho to service_role;
