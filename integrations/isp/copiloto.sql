begin;
create schema if not exists prata_copiloto;
revoke all on schema prata_copiloto from public, anon, authenticated, service_role;
create table if not exists prata_copiloto.pedidos (
 id uuid primary key default gen_random_uuid(), org uuid not null, conversa uuid not null, contato uuid not null,
 usuario uuid not null, revisao bigint not null, cliente text not null, contrato text not null,
 criado timestamptz not null default now(), enviado timestamptz, estado text not null default 'preparo'
);
revoke all on prata_copiloto.pedidos from public,anon,authenticated,service_role;
create unique index if not exists um_por_contrato on prata_copiloto.pedidos(org,contrato) where estado in ('fila','executando');
commit;