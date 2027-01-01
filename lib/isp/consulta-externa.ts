import { decidirNoPonto } from "@/lib/ai/decisao/ponto";
import { perguntarAoLeitor } from "./leitor";
import type { AcessoIsp } from "./acesso";
import { interpretar,redeExterna,relacionados,normalizar } from "./incidentes";
const cache=new Map<string,{ate:number,p:Promise<ReturnType<typeof redeExterna.parse>>}>();
export async function servicos(cfg:AcessoIsp,agente=false){
 const chave=cfg.organization_id+String(agente);
 let atual=cache.get(chave);
 if(!atual || atual.ate<Date.now()){
   const p=perguntarAoLeitor(cfg,agente?"agente/servicos":"servicos",{},redeExterna,undefined,2600);
   atual={ate:Date.now()+30000,p};cache.set(chave,atual);
   p.catch(()=>{if(cache.get(chave)?.p===p)cache.delete(chave)});
 }
 const d=await atual.p;
 return {prata:d.prata?.hora,vps:d.vps?.hora,itens:interpretar(d)};
}
export async function classificarServico(org:string,texto:string){
 const nomes=relacionados(texto).map(x=>x.nome);
 if(!nomes.length)return null;
 const termos=normalizar(texto).split(" ").filter(x=>/^(nao|abre|consigo|acessar|entrar|caiu|fora|instavel|trava|carrega|lento|lenta|internet|conexao|wifi|sem|erro|falha|funciona|enviar|boleto|pix|pagar|fatura|todos|so|apenas|video|mensagens|travando|indisponivel)$/.test(x)).slice(0,32);
 if(!termos.length)return null;
 try{
 const r=await decidirNoPonto({organizationId:org,ponto:"intent_router",estado:{servicos:nomes,termos},
 perguntas:{roteador:{tipo:"choice",instrucao:"Classifique o relato de suporte pelo serviço e pelas palavras na ordem informada. Diferencie falha de uso normal.",criterios:{
 servico:"Problema para acessar um aplicativo ou serviço específico",rede:"Problema geral de internet ou Wi-Fi",outro:"Pedido financeiro, envio ou outra demanda"}}},tetoMs:1500});
 const a=r.ok?r.respostas.roteador:null;
 if(a?.tipo==="choice"&&a.confianca>=0.65)return {nomes,classe:a.escolha,origem:"Jev"};
 }catch{}
 return {nomes,classe:"verificar",origem:"Menção"};
}
