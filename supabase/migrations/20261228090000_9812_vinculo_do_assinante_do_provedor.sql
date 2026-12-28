-- manifest: **O contato fica ligado ao cliente do ERP do provedor.** Tabela nova `isp_vinculos`: o atendente informa o CPF ou CNPJ, confere quem é e confirma; o CRM guarda só o código do cliente no ERP, nunca o documento. Um vínculo por contato; na fusão ele acompanha a ficha principal e na anonimização some. Só `service_role` lê e grava: RLS ligada SEM policy e `revoke` de `anon`/`authenticated`. Nenhum dado existente muda. Baseline INSTALL/UPDATE idempotente.
-- 9812 — vínculo entre contato e assinante do provedor de internet.

create table if not exists public.isp_vinculos (
  contact_id uuid primary key references public.contacts(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  customer_id text not null check (customer_id ~ '^[1-9][0-9]{0,14}$'),
  confirmed_by uuid references auth.users(id) on delete set null,
  confirmed_at timestamptz not null default now(),
  constraint isp_vinculos_contato_da_organizacao foreign key (organization_id, contact_id)
    references public.contacts (organization_id, id) on delete cascade
);

comment on table public.isp_vinculos is
  'Qual cliente do ERP do provedor de internet é este contato, confirmado por um atendente. Guarda só o código do cliente no ERP: nome, documento, faturas e contratos continuam lá e são lidos na hora.';

create index if not exists isp_vinculos_organization_idx
  on public.isp_vinculos (organization_id);
create index if not exists isp_vinculos_confirmed_by_idx
  on public.isp_vinculos (confirmed_by) where confirmed_by is not null;

alter table public.isp_vinculos enable row level security;
revoke all on public.isp_vinculos from public, anon, authenticated;
grant all on public.isp_vinculos to service_role;

-- Anonimizar o contato apaga o caminho até a pessoa no ERP.
create or replace function public.fn_vinculo_isp_do_contato_anonimizado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.is_anonymized and not coalesce(old.is_anonymized, false) then
    delete from public.isp_vinculos where contact_id = new.id;
  end if;
  return null;
end;
$$;
revoke execute on function public.fn_vinculo_isp_do_contato_anonimizado() from public, anon, authenticated;

drop trigger if exists trg_vinculo_isp_do_contato_anonimizado on public.contacts;
create trigger trg_vinculo_isp_do_contato_anonimizado
  after update of is_anonymized on public.contacts
  for each row execute function public.fn_vinculo_isp_do_contato_anonimizado();
