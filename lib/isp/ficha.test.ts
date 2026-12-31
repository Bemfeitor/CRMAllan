import { describe, expect, it } from "vitest";
import { acessoIsp } from "./acesso";
import { orientacao, recente, resumoParaTransferencia, situacaoColetiva, validarFicha, type Ficha, internetDoContrato } from "./ficha";

const a = "11111111-1111-4111-8111-111111111111";
const b = "22222222-2222-4222-8222-222222222222";
const linha = { organization_id:a, users:[b], port:19001, secret:"x".repeat(45) };
const raw = JSON.stringify([linha]);
const contrato = {id:"11", local:"Centro", plano:"Fibra", status:"ativo", internet:"ativa"};
const consulta = "2026-01-01T00:00:00Z";
const ficha = { consulta, contratos:[contrato], leitura:null };
describe("ISP somente leitura",()=>{
  it("permite somente o par correto de organização e operador",()=>{
    expect(acessoIsp(a,b,raw)?.port).toBe(19001);
    expect(acessoIsp(b,b,raw)).toBeNull();
    expect(acessoIsp(a,a,raw)).toBeNull();
    expect(acessoIsp(a,b,"{}")).toBeNull();
    expect(acessoIsp(a,b,JSON.stringify([linha,linha]))).toBeNull();
  });
  it("rejeita campos extras, lista duplicada e leitura sem vínculo",()=>{
    expect(validarFicha(ficha,null)).toEqual(ficha);
    expect(()=>validarFicha({...ficha, extra:"fora do contrato"},null)).toThrow();
    expect(()=>validarFicha({...ficha, contratos:[contrato,contrato]},null)).toThrow();
    expect(()=>validarFicha(ficha,"11")).toThrow();
    const leitura = { contrato:"12", vinculo:"unico", sessao:"online", rx:-22, sinal_em:consulta, atualizacao:consulta };
    expect(()=>validarFicha({...ficha,leitura},"12")).toThrow();
    expect(()=>validarFicha({...ficha,leitura},"11")).toThrow();
  });
  it("recusa dados vencidos, futuros ou sem hora",()=>{
    expect(recente(consulta,Date.parse(consulta)+1800000)).toBe(true);
    expect(recente(consulta,Date.parse(consulta)+1800001)).toBe(false);
    expect(recente(consulta,Date.parse(consulta)-1)).toBe(false);
    expect(recente(null, Date.now())).toBe(false);
  });
});

describe("incidente coletivo e resumo",()=>{
  const t = Date.parse(consulta);
  const base = (coletivo?: Partial<NonNullable<Ficha["coletivo"]>>, internet: "ativa" | "bloqueada" = "ativa"): Ficha => ({
    consulta, contratos:[{...contrato, internet}],
    leitura:{ contrato:"11", vinculo:"unico", sessao:"offline", rx:-22, sinal_em:consulta, atualizacao:consulta },
    ...(coletivo ? { coletivo:{ estado:"suspeita", inicio:consulta, afetados:6, portas:1, consulta, ...coletivo } } : {}),
  } as Ficha);
  it("aceita leitor antigo e recusa incidente sem contrato escolhido",()=>{
    expect(validarFicha(base(),"11").coletivo).toBeUndefined();
    expect(validarFicha({...base(),coletivo:null},"11").coletivo).toBeNull();
    expect(validarFicha(base({}),"11").coletivo?.afetados).toBe(6);
    expect(()=>validarFicha({...base({}),leitura:null},null)).toThrow();
    expect(()=>validarFicha({...base({}),coletivo:{...base({}).coletivo,serial:"X"}},"11")).toThrow();
  });
  it("ausência, atraso ou hora futura nunca viram porta normal",()=>{
    expect(situacaoColetiva(base(),t)).toBe("indisponivel");
    expect(situacaoColetiva(base({estado:"normal"}),t+15*60_000)).toBe("normal");
    expect(situacaoColetiva(base({estado:"normal"}),t+15*60_000+1)).toBe("indisponivel");
    expect(situacaoColetiva(base({}),t-1)).toBe("indisponivel");
  });
  it("suspeita coletiva suspende a sugestão individual sem esconder o bloqueio",()=>{
    expect(orientacao(base(),t)).toMatch(/Sessão ausente/);
    expect(orientacao(base({}),t)).toMatch(/Não proponha manutenção individual/);
    expect(orientacao(base({},"bloqueada"),t)).toMatch(/bloqueio no ERP/);
    expect(orientacao(base({estado:"recuperacao"}),t)).toMatch(/recuperação/);
    expect(orientacao(base({}),t+16*60_000)).not.toMatch(/coletiva/);
  });
  it("resumo cabe no motivo da transferência e não apresenta leitura vencida como atual",()=>{
    expect(resumoParaTransferencia({...base(),leitura:null},t,"pt-BR")).toBeNull();
    expect(resumoParaTransferencia(base({}),t,"pt-BR")).toMatch(/#11 .*Sessão: offline.*RX: -22 dBm.*suspeita de falha coletiva/);
    const velho = resumoParaTransferencia(base({}),t+31*60_000,"pt-BR")!;
    expect(velho).not.toMatch(/-22|offline/);
    expect(velho).toMatch(/Sessão: sem leitura recente/);
    const caiuOntem = base();
    Object.assign(caiuOntem.leitura!,{atualizacao:new Date(t-86_400_000).toISOString(),sinal_em:null,rx:null});
    expect(resumoParaTransferencia(caiuOntem,t,"pt-BR")).toMatch(/Sessão: offline.*Sessão ausente/);
    Object.assign(caiuOntem.leitura!,{sessao:"online"});
    expect(resumoParaTransferencia(caiuOntem,t,"pt-BR")).toMatch(/Sessão: sem leitura recente.*Diagnóstico parcial/);
    const longo = base({},"bloqueada");
    longo.contratos[0]!.local = "L".repeat(80);
    const texto = resumoParaTransferencia(longo,t,"pt-BR")!;
    expect(texto.length).toBeLessThan(500);
    expect(texto).toMatch(/Leitura IXC em/);
  });
  it("diz por que a internet está bloqueada, quando sabe",()=>{
    const ver = (internet: "ativa"|"bloqueada"|"indefinida", bloqueio?: "atraso"|"manual"|null, motivo?: "atraso"|"manual") =>
      internetDoContrato({internet,bloqueio},motivo);
    expect(ver("bloqueada","atraso")).toBe("Internet bloqueada por atraso");
    expect(ver("bloqueada",undefined,"manual")).toBe("Internet com bloqueio manual");
    expect(ver("bloqueada")).toBe("Internet bloqueada");
    expect(ver("ativa",null,"atraso")).toBe("Internet liberada");
    expect(resumoParaTransferencia(base({},"bloqueada"),t,"pt-BR","atraso")).toMatch(/bloqueada por atraso no IXC/);
  });
});
