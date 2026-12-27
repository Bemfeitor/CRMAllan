import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FichaAssinante } from "./FichaAssinante";
import { copyToClipboard } from "@/lib/clipboard";
import type { Ficha } from "@/lib/isp/ficha";

vi.mock("@/lib/clipboard", () => ({ copyToClipboard: vi.fn() }));

function dados(id: string | null): Ficha {
  const consulta = new Date().toISOString();
  return { consulta, contratos:["1","2"].map(id=>({id, local:"Centro", plano:"Plano "+id, status:"ativo", internet:"ativa"})),
    leitura:id?{ contrato:id, sessao:"online", vinculo:"unico", atualizacao:consulta, sinal_em:consulta, rx:-20 }:null };
}

it("exige consulta explícita e descarta a resposta que chega depois da troca",async()=>{
  let responder!: (f:Ficha)=>void;
  const ler = vi.fn((id:string|null)=>id==="1"?new Promise<Ficha>(ok=>{responder=ok}):Promise.resolve(dados(id)));
  render(<FichaAssinante consultar={ler}/>);
  expect(ler).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button"));
  const select=await screen.findByRole("combobox");
  expect(ler).toHaveBeenCalledTimes(1);
  fireEvent.change(select,{target:{value:"1"}});
  fireEvent.change(select,{target:{value:"2"}});
  expect(await screen.findByText("Plano 2")).toBeTruthy();
  await act(async()=>responder(dados("1")));
  expect(screen.queryByText("Plano 1")).toBeNull();
  expect(screen.getByText("Plano 2")).toBeTruthy();
});

it("erro na consulta não vira queda",async()=>{
  render(<FichaAssinante consultar={async()=>{throw Error("indisponível")}}/>);
  fireEvent.click(screen.getByRole("button"));
  expect(await screen.findByText(/não confirma queda/)).toBeTruthy();
  expect(screen.queryByText("offline")).toBeNull();
});

it("mostra a suspeita coletiva e copia o resumo sem enviar nada",async()=>{
  const consulta = new Date().toISOString();
  const ler = vi.fn(async(id:string|null):Promise<Ficha>=>({...dados(id),
    ...(id ? { coletivo:{estado:"suspeita" as const,inicio:consulta,afetados:6,portas:2,consulta} } : {})}));
  render(<FichaAssinante consultar={ler}/>);
  fireEvent.click(screen.getByRole("button"));
  fireEvent.change(await screen.findByRole("combobox"),{target:{value:"1"}});
  expect(await screen.findByText(/Não proponha manutenção individual/)).toBeTruthy();
  expect(screen.getByText(/6 acessos na porta/)).toBeTruthy();
  const copiar = screen.getByRole("button",{name:"Copiar resumo para transferência"});
  vi.mocked(copyToClipboard).mockResolvedValueOnce(true);
  fireEvent.click(copiar);
  expect(await screen.findByText(/Resumo copiado/)).toBeTruthy();
  expect(vi.mocked(copyToClipboard).mock.calls[0]![0]).toMatch(/^Contrato #1 /);
  vi.mocked(copyToClipboard).mockResolvedValueOnce(false);
  fireEvent.click(copiar);
  expect(await screen.findByText("Não foi possível copiar.")).toBeTruthy();
  expect(ler).toHaveBeenCalledTimes(2);
});
