-- Ações do provedor pedidas pelo atendente e a senha de manutenção. Depois de copiloto.sql.
-- Repetível. Só o dono do banco alcança: nenhum papel da API tem acesso ao schema.
begin;
create table if not exists prata_copiloto.senha_manutencao (
 org uuid primary key, resumo text not null, trocada_por uuid not null, trocada_em timestamptz not null default now()
);
create table if not exists prata_copiloto.tentativas (
 id bigint generated always as identity primary key, org uuid not null, usuario uuid not null, em timestamptz not null default now()
);
create index if not exists tentativas_por_pessoa on prata_copiloto.tentativas(org,usuario,em);
create table if not exists prata_copiloto.acoes (
 id uuid primary key default gen_random_uuid(), org uuid not null, conversa uuid not null, contato uuid not null,
 usuario uuid not null, revisao bigint not null, cliente text not null, contrato text not null,
 acao text not null check (acao in ('reconectar','reiniciar','senha_wifi','chamado','visita')),
 enviado timestamptz not null default now(), estado text not null default 'fila', retorno text
);
create unique index if not exists uma_acao_por_contrato on prata_copiloto.acoes(org,contrato) where estado in ('fila','executando');
create index if not exists acoes_da_conversa on prata_copiloto.acoes(org,conversa,enviado);
revoke all on all tables in schema prata_copiloto from public,anon,authenticated,service_role;
commit;
