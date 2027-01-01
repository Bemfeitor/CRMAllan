import { contextoIsp,semCache } from "@/lib/isp/contexto";
import { ok,fail } from "@/lib/api/wrappers";
import { servicos,classificarServico } from "@/lib/isp/consulta-externa";
import {createAdminClient} from "@/lib/supabase/admin";
export const dynamic="force-dynamic";
const recentes=new Map<string,ReturnType<typeof classificarServico>>();
export async function GET(req:Request,ctx:{params:Promise<{id:string}>}){
 const c=await contextoIsp(req,ctx.params);
 if(!c.ok)return c.response;
 try{
 const {id}=await ctx.params;
 const foco=async()=>{
 const {data}=await createAdminClient().from("messages").select("id,body,created_at").eq("organization_id",c.orgId).eq("conversation_id",id).eq("direction","inbound").is("revoked_at",null).gte("created_at",new Date(Date.now()-900000).toISOString()).order("created_at",{ascending:false}).limit(1);
 const msg=data?.[0]; if(!msg?.body)return null;
 const key=c.orgId+msg.id;
 if(!recentes.has(key)){
 if(recentes.size>=300)recentes.clear();
 recentes.set(key,classificarServico(c.orgId,msg.body.slice(0,600)));
 }
 return recentes.get(key);
 };
 const [resumo,sugestao]=await Promise.all([servicos(c.acesso),foco().catch(()=>null)]);
 if(!await c.aindaVale())return c.negar();
 return semCache(ok({...resumo,sugestao},{requestId:c.requestId}));
 }catch{return fail("isp_unavailable","Monitoramento indisponível.",503,{requestId:c.requestId})}
}
