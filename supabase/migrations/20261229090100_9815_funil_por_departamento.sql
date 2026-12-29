-- manifest: **O funil pode ser de um departamento, e o departamento diz se vende ou se atende.** `attendant_sectors.kind` (`comercial`, o padrão, ou `atendimento`) e `crm_pipelines.sector_id`, vazio em todo funil que já existe. Funil de departamento de atendimento não mostra valor de venda nem linguagem comercial, e o que ele encerra não conta como venda. Nada muda para quem não ligar um funil a um departamento. Baseline INSTALL/UPDATE idempotente.
-- 9815 — funil por departamento.

alter table public.attendant_sectors
  add column if not exists kind text not null default 'comercial';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'attendant_sectors_kind_check'
                   and conrelid = 'public.attendant_sectors'::regclass) then
    alter table public.attendant_sectors
      add constraint attendant_sectors_kind_check check (kind in ('comercial', 'atendimento'));
  end if;
end $$;
comment on column public.attendant_sectors.kind is
  'comercial = o departamento vende (negócio, valor, ganho e perda); atendimento = cuida de quem já é cliente, sem campos de venda.';

alter table public.crm_pipelines add column if not exists sector_id uuid;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'crm_pipelines_setor_da_organizacao'
                   and conrelid = 'public.crm_pipelines'::regclass) then
    alter table public.crm_pipelines
      add constraint crm_pipelines_setor_da_organizacao foreign key (organization_id, sector_id)
      references public.attendant_sectors (organization_id, id) on delete set null (sector_id);
  end if;
end $$;
create index if not exists crm_pipelines_setor_idx
  on public.crm_pipelines (organization_id, sector_id) where sector_id is not null;
comment on column public.crm_pipelines.sector_id is
  'Departamento dono do funil. Vazio = funil da organização, como sempre foi.';

-- Atendimento resolvido não é venda. O negócio de funil de atendimento nasce com a
-- marca que o produto já tem para isso (`nao_comercial_em`, migration 9414): fica fora
-- do Radar, das métricas do funil e dos relatórios de venda.
create or replace function public.fn_negocio_de_atendimento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_atende boolean;
begin
  select s.kind = 'atendimento' into v_atende
    from public.crm_pipelines p
    join public.attendant_sectors s on s.organization_id = p.organization_id and s.id = p.sector_id
   where p.id = new.pipeline_id and p.organization_id = new.organization_id;

  if coalesce(v_atende, false) then
    if new.nao_comercial_em is null then
      new.nao_comercial_em := now();
      new.nao_comercial_motivo := 'Funil de atendimento';
      new.nao_comercial_por := null;
    end if;
  elsif tg_op = 'UPDATE' and new.nao_comercial_motivo = 'Funil de atendimento'
        and new.nao_comercial_por is null then
    new.nao_comercial_em := null;
    new.nao_comercial_motivo := null;
  end if;
  return new;
end;
$$;
revoke execute on function public.fn_negocio_de_atendimento() from public, anon, authenticated;

drop trigger if exists trg_negocio_de_atendimento on public.crm_leads;
create trigger trg_negocio_de_atendimento
  before insert or update of pipeline_id on public.crm_leads
  for each row execute function public.fn_negocio_de_atendimento();

-- O funil mudou de departamento, ou o departamento mudou de natureza: os negócios
-- ABERTOS acompanham. O que já fechou fica como foi contado.
create or replace function public.fn_realinhar_negocios_de_atendimento()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.crm_leads l
     set pipeline_id = l.pipeline_id
    from public.crm_pipelines p
   where p.id = l.pipeline_id
     and p.organization_id = new.organization_id
     and l.organization_id = new.organization_id
     and l.status = 'open'
     and case when tg_table_name = 'crm_pipelines' then p.id = new.id else p.sector_id = new.id end;
  return null;
end;
$$;
revoke execute on function public.fn_realinhar_negocios_de_atendimento() from public, anon, authenticated;

drop trigger if exists trg_funil_mudou_de_departamento on public.crm_pipelines;
create trigger trg_funil_mudou_de_departamento
  after update of sector_id on public.crm_pipelines
  for each row when (old.sector_id is distinct from new.sector_id)
  execute function public.fn_realinhar_negocios_de_atendimento();

drop trigger if exists trg_departamento_mudou_de_tipo on public.attendant_sectors;
create trigger trg_departamento_mudou_de_tipo
  after update of kind on public.attendant_sectors
  for each row when (old.kind is distinct from new.kind)
  execute function public.fn_realinhar_negocios_de_atendimento();

notify pgrst, 'reload schema';
