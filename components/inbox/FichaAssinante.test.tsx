import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { FichaAssinante } from "./FichaAssinante";
import type { Ficha } from "@/lib/isp/ficha";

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
