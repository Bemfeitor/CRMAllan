import { describe, expect, it } from "vitest";
import { acessoIsp } from "./acesso";
import { recente, validarFicha } from "./ficha";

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
