import { z } from "zod";
import catalogo from "./servicos.json";

const leitura=z.object({hora:z.number(),itens:z.array(z.object({
  id:z.number().int(), acesso:z.enum(["ok","falha","incerto"]), ms:z.number().int().nonnegative(),
  oficial:z.enum(["normal","incidente","manutencao","indisponivel","ausente"]), sequencia:z.number().int().nonnegative()
}).strict()).max(50)}).strict().nullable();
export const redeExterna=z.object({prata:leitura,vps:leitura}).strict();
export function interpretar(d:z.infer<typeof redeExterna>,agora=Date.now()/1000){
  return catalogo.map(({id,nome,host,status})=>{
    const validar=(a:typeof d.vps)=>a && agora>=a.hora-60 && agora-a.hora<=720?a.itens.find(x=>x.id===id):undefined;
    const p=validar(d.prata),v=validar(d.vps);
    const oficial=v?.oficial??(status?"indisponivel":"ausente");
    const falha=(x:typeof p)=>x?.acesso==="falha" && x.sequencia>=2;
    const estado=oficial==="incidente"?"Incidente oficial":oficial==="manutencao"?"Manutenção":
      falha(p)&&falha(v)?"Falha nos dois pontos":falha(p)&&v?.acesso==="ok"?"Falha na Prata":
      falha(v)&&p?.acesso==="ok"?"Falha na VPS":p?.acesso==="ok"&&v?.acesso==="ok"?"Site acessível":"Inconclusivo";
    return {id,nome,host,status,estado,alerta:!["Site acessível","Inconclusivo"].includes(estado),
      oficial,prata:p?.acesso,vps:v?.acesso,msPrata:p?.ms,msVps:v?.ms};
  });
}
export const normalizar=(s:string)=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"").replace(/[^a-z0-9]+/g," ").trim();
export function relacionados(texto:string){
 const frase=" "+normalizar(texto)+" ";
 return catalogo.filter(x=>[x.nome,...x.aliases].some(a=>normalizar(a).length>1 && frase.includes(" "+normalizar(a)+" "))).slice(0,4);
}
