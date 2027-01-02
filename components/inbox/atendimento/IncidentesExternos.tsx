"use client";
import { useState } from "react";
import { normalizar } from "@/lib/isp/incidentes";
import { useIncidentes } from "./useIncidentes";
const hora=(n?:number)=>n?new Date(n*1000).toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit",timeZone:"America/Sao_Paulo"}):"sem leitura";
const sinal=(x?:string)=>x==="ok"?"Acessível":x==="falha"?"Falha":x==="incerto"?"Inconclusivo":"Sem leitura";
export function IncidentesExternos({id,contato,revisao,mensagem,compacto=false}:{id:string;contato:string;revisao:string;mensagem?:string|null;compacto?:boolean}){
 const [q,buscar]=useState(""),[todos,ver]=useState(false),[n,mais]=useState(10);
 const {dados:d,erro,atualizar,sugerido}=useIncidentes({id,contato,revisao,mensagem});
 const lista=d?.itens??[],foco=d?.sugestao;
 const alertas=lista.filter(x=>x.alerta).length;
 const filtrados=lista.filter(x=>compacto?sugerido(x.nome):normalizar(x.nome+" "+x.host).includes(normalizar(q)))
 .sort((a,b)=>Number(!!sugerido(b.nome))-Number(!!sugerido(a.nome))||Number(b.alerta)-Number(a.alerta)||a.nome.localeCompare(b.nome,"pt-BR"));
 if(compacto&&!filtrados.length)return null;
 return <section className="space-y-3 rounded-xl border border-border bg-surface p-3 text-xs">
 <div className="flex items-center justify-between gap-2"><strong className="text-sm">{compacto?"Serviço mencionado":"Incidentes externos"}</strong>
 {!compacto&&<button type="button" className="rounded-md border border-border px-2 py-1" onClick={atualizar}>Atualizar</button>}</div>
 {erro?<p role="alert">Monitoramento indisponível. Tente atualizar.</p>:!d?<p>Consultando serviços…</p>:<>
 {!compacto&&<>
 <p className="rounded-md bg-accent-soft p-2 font-medium">{alertas} em alerta · {lista.filter(x=>x.estado==="Inconclusivo").length} inconclusivos · {lista.length} serviços</p>
 <p className="text-text-muted">Horário de Brasília<br/>Prata {hora(d.prata)} · VPS {hora(d.vps)}</p>
 <input type="search" aria-label="Buscar serviço" placeholder="Buscar serviço ou site" value={q} onChange={e=>{buscar(e.target.value);mais(10)}} className="w-full rounded-lg border border-border bg-transparent p-2"/>
 <div className="flex gap-2">{["Resumo","Todos os serviços"].map((x,i)=><button type="button" key={x} aria-pressed={todos===!!i} className={"flex-1 rounded-md py-2 "+(todos===!!i?"bg-accent-soft font-semibold text-accent":"border border-border")} onClick={()=>{ver(!!i);mais(10)}}>{x}</button>)}</div></>}
 {filtrados.slice(0,todos||q||compacto?50:n).map(x=><details key={x.id} className="rounded-lg border border-border p-2" open={compacto||!!sugerido(x.nome)}>
 <summary className="cursor-pointer"><strong>{x.nome}</strong>{sugerido(x.nome)&&<small> · {foco?.origem}</small>}<span className={"block mt-1 "+(x.alerta?"text-amber-600 dark:text-amber-400":x.estado==="Site acessível"?"text-emerald-700 dark:text-emerald-400":"text-text-muted")}>{x.estado}</span></summary>
 <div className="mt-2 space-y-1 break-words border-t border-border pt-2">
 <p>{x.host}</p><p>Prata · {sinal(x.prata)} {x.prata==="ok"&&x.msPrata+" ms"}</p>
 <p>VPS · {sinal(x.vps)} {x.vps==="ok"&&x.msVps+" ms"}</p>
 {x.status?<a className="underline" target="_blank" rel="noopener noreferrer" href={"https://"+x.status}>Fonte oficial · {x.oficial==="normal"?"sem alerta":x.oficial==="incidente"?"incidente":x.oficial==="manutencao"?"manutenção":"sem leitura"}</a>:<p>Somente teste de acesso ao site.</p>}
 </div></details>)}
 {!filtrados.length&&<p>Nenhum serviço encontrado.</p>}
 {!compacto&&!todos&&!q&&n<filtrados.length&&<button type="button" className="w-full rounded-md border border-border py-2" onClick={()=>mais(n+10)}>Mostrar mais</button>}
 <p className="text-text-muted">O teste verifica o site. Login, pagamentos e outras funções podem ter falhas próprias.</p>
 </>}
 </section>
}
