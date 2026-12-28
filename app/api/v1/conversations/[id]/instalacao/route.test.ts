import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";
import { requireRole } from "@/lib/auth/require-role";
import { lerVinculo } from "@/lib/isp/vinculo";
import { createClient } from "@/lib/supabase/server";

vi.mock("@/lib/auth/require-role",()=>({requireRole:vi.fn()}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({})}));
vi.mock("@/lib/isp/vinculo",()=>({lerVinculo:vi.fn(async()=>null)}));
vi.mock("@/lib/supabase/server",()=>({createClient:vi.fn()}));

const org = "11111111-1111-4111-8111-111111111111";
const user = "22222222-2222-4222-8222-222222222222";
const contact = "33333333-3333-4333-8333-333333333333";
const id = "44444444-4444-4444-8444-444444444444";
const call = (headers:Record<string,string>={})=>GET(new Request("http://localhost/",{headers:{
  "x-isp-contato":contact,"x-isp-revisao":"1", ...headers
}}),{params:Promise.resolve({id})});
const ok = { ok:true, user:{id:user}, org:{orgId:org,role:"agent"} };
const c = {contact_id:contact,status:"open",current_demanda_id:null,service_revision:1,contato_pessoal:false};
let conversation = {...c};
const fake = vi.fn();
beforeEach(()=>{
  conversation={...c};
  vi.stubEnv("ISP_LEITURA_JSON",JSON.stringify([{organization_id:org,users:[user],port:18000,secret:"x".repeat(48)}]));
  vi.stubGlobal("fetch",fake);
  vi.mocked(requireRole).mockResolvedValue(ok as never);
  vi.mocked(createClient).mockResolvedValue({from:(table:string)=>{
    const filters:Record<string,string>={};
    const builder={select:()=>builder,eq:(k:string,v:string)=>{filters[k]=v;return builder;},maybeSingle:async()=>{
      expect(filters.organization_id).toBe(org);
      expect(filters.id).toBe(table==="contacts"?contact:id);
      return {data:table==="contacts"?{is_anonymized:false}:conversation,error:null};
    }};
    return builder;
  }} as never);
  fake.mockImplementation(async()=>Response.json({contratos:[],leitura:null,consulta:new Date().toISOString()}));
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.clearAllMocks()});

it("não aceita token, organização trocada, contato errado ou revisão antiga",async()=>{
  for(const h of [{authorization:"Bearer fake"},{"x-isp-contato":id},{"x-isp-revisao":"8"},{"x-isp-contrato":"../a"}] as Record<string,string>[]){
    expect((await call(h)).status).toBe(404);
  }
  vi.mocked(requireRole).mockResolvedValue({...ok,org:{...ok.org,orgId:id}} as never);
  expect((await call()).status).toBe(404);
  expect(fake).not.toHaveBeenCalled();
});
it("só faz GET local e bloqueia cache",async()=>{
  const resposta=await call();
  expect(resposta.status).toBe(200);
  expect(resposta.headers.get("Cache-Control")).toContain("no-store");
  expect(fake).toHaveBeenCalledWith("http://127.0.0.1:18000/v1/instalacao",expect.objectContaining({method:"GET",redirect:"error"}));
});
it("o cliente confirmado no CRM vai ao leitor; sem vínculo, só o contato",async()=>{
  const enviados=()=>(fake.mock.calls.at(-1)![1] as RequestInit).headers as Record<string,string>;
  await call();
  expect(enviados()["X-Customer"]).toBeUndefined();
  vi.mocked(lerVinculo).mockResolvedValueOnce("7");
  await call();
  expect(enviados()).toMatchObject({"X-Customer":"7","X-Contact":contact,"X-Organization":org});
});
it("descarta resposta depois do encerramento",async()=>{
  fake.mockImplementationOnce(async()=>{
    conversation.status="closed";
    return Response.json({contratos:[],leitura:null,consulta:new Date().toISOString()});
  });
  expect((await call()).status).toBe(404);
});
