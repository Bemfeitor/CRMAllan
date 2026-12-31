import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import { consultarDoTurno, papelDoTurno } from "./agentes";

const t = { org: "00000000-0000-4000-8000-000000000001", agente:"00000000-0000-4000-8000-000000000002",
  canal: "a", conversa: "b", contato: "c", roteador: "r" };
const especialista="00000000-0000-4000-8000-000000000003";
const p={organization_id:t.org,atendimento:t.agente,suporte:especialista};
const mockFetch = vi.fn();
const query=vi.fn();
const db={query} as unknown as pg.Pool;
const linha={customer_id:"12",service_revision:1};

describe("consulta limitada ao turno",()=>{
  beforeEach(()=>{
    vi.stubEnv("ISP_AGENTES_JSON",JSON.stringify(p));
    vi.stubEnv("ISP_LEITURA_JSON",JSON.stringify([{organization_id:t.org,port:18240,secret:"x".repeat(48)}]));
    vi.stubGlobal("fetch",mockFetch);
    query.mockResolvedValue({rows:[linha]});
    mockFetch.mockResolvedValue({ok:true,json:async()=>({resultado:"espelho",sessao:"indefinida",titulos_abertos:null})});
  });
  afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();vi.resetAllMocks();});
  it("recusa organização diferente e função duplicada",()=>{
    expect(papelDoTurno({...t,org:especialista})).toBeNull();
    expect(papelDoTurno(t,JSON.stringify({...p,suporte:t.agente}))).toBeNull();
    expect(papelDoTurno(t,"")).toBeNull();
  });
  it("atendimento não pode solicitar ação de suporte",async()=>{
    expect(await consultarDoTurno(db,t,"suporte")).toEqual({resultado:"indisponivel"});
    expect(mockFetch).not.toHaveBeenCalled();
  });
  it("não consulta antes da confirmação",async()=>{
    query.mockResolvedValue({rows:[]});
    expect(await consultarDoTurno(db,t,"resumo")).toEqual({resultado:"confirmar_com_atendente"});
    expect(mockFetch).not.toHaveBeenCalled();
  });
  it("descarta resposta tardia",async()=>{
    query.mockResolvedValueOnce({rows:[linha]}).mockResolvedValueOnce({rows:[{...linha,service_revision:2}]});
    expect(await consultarDoTurno(db,t,"resumo")).toEqual({resultado:"indisponivel"});
  });
  it("recebe diagnóstico sem identificadores do equipamento",async()=>{
    const diagnostico={wifi:null,quedas:{total:1,ultima:null,fonte:"leituras"},regiao:null,consulta:new Date().toISOString(),sinal_em:null};
    const payload={resultado:"consulta_ao_vivo",sessao:"online",rx:null,diagnostico};
    mockFetch.mockResolvedValue({ok:true,json:async()=>payload});
    expect(await consultarDoTurno(db,{...t,agente:especialista},"suporte")).toEqual(payload);
    Object.assign(diagnostico,{serial:"proibido"});
    expect(await consultarDoTurno(db,{...t,agente:especialista},"suporte")).toEqual({resultado:"indisponivel"});
  });
  it("impede campos livres",async()=>{
    mockFetch.mockResolvedValue({ok:true,json:async()=>({resultado:"espelho",sessao:"online",titulos_abertos:true,cpf:"proibido"})});
    expect(await consultarDoTurno(db,t,"resumo")).toEqual({resultado:"indisponivel"});
  });
  it("só entrega campos previstos e consulta a instalação confirmada",async()=>{
    mockFetch.mockResolvedValue({ok:true,json:async()=>({resultado:"consulta_ao_vivo",sessao:"online",rx:null})});
    const r=await consultarDoTurno(db,{...t,agente:especialista},"suporte");
    expect(r).toEqual({resultado:"consulta_ao_vivo",sessao:"online",rx:null});
    expect(query.mock.calls[0]?.[1][6]).toBe(true);
    expect(mockFetch.mock.calls[0]?.[1].headers["X-Customer"]).toBe("12");
  });
});
