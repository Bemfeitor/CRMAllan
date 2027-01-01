import {expect,it} from 'vitest';
import {membrosDaTriagem} from './resolve-turn-agent';
const m=[{agentId:'recepcao'},{agentId:'suporte'}];
const cfg=JSON.stringify({organization_id:'prata',atendimento:'recepcao',suporte:'suporte'});
it('só oferece suporte depois de transferência explícita',()=>{
  expect(membrosDaTriagem(m,'prata',null,false,cfg)).toEqual([m[0]]);
  expect(membrosDaTriagem(m,'prata','suporte',false,cfg)).toEqual([m[0]]);
  expect(membrosDaTriagem(m,'prata','recepcao',true,cfg)).toEqual([m[0]]);
  expect(membrosDaTriagem(m,'prata','suporte',true,cfg)).toEqual(m);
});
it('preserva outras organizações e outros roteadores',()=>{
  expect(membrosDaTriagem(m,'outra',null,false,cfg)).toEqual(m);
  expect(membrosDaTriagem([m[1]!],'prata',null,false,cfg)).toEqual([m[1]]);
});
