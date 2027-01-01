import {it,expect} from "vitest";
import {interpretar,relacionados} from "./incidentes";
const ponto=(sequencia:number,hora=1000)=>({hora,itens:[{id:1,ms:100,acesso:sequencia?"falha" as const:"ok" as const,oficial:"ausente" as const,sequencia}]});
it("diferencia falha local, falha repetida, leitura antiga e ausência de dados",()=>{
 const ler=(p:number,v:number,h=1000)=>interpretar({prata:ponto(p,h),vps:ponto(v)},1000)[0]?.estado;
 expect(ler(1,0)).toBe("Inconclusivo");
 expect(ler(2,0)).toBe("Falha na Prata");
 expect(ler(2,2)).toBe("Falha nos dois pontos");
 expect(ler(2,0,100)).toBe("Inconclusivo");
 expect(interpretar({prata:null,vps:null})).toHaveLength(50);
});
it("encontra somente serviços conhecidos",()=>{
 expect(relacionados("O zap não abre")[0]?.nome).toBe("WhatsApp");
 expect(relacionados("só o YouTube está lento")[0]?.nome).toBe("YouTube");
 expect(relacionados("minha internet está lenta")).toEqual([]);
});