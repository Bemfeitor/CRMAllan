// @vitest-environment jsdom
import {cleanup,fireEvent,render,screen} from "@testing-library/react";
import {afterEach,expect,it,vi} from "vitest";
import {apiClient} from "@/lib/api/client";
import {interpretar} from "@/lib/isp/incidentes";
import {IncidentesExternos} from "./IncidentesExternos";
vi.mock("@/lib/api/client",()=>({apiClient:{get:vi.fn()}}));
afterEach(cleanup);
const props={id:"a",contato:"b",revisao:"1"};
const itens=interpretar({prata:null,vps:null});
it("permite abrir os 50 serviços e filtrar sem outra consulta",async()=>{
 vi.mocked(apiClient.get).mockResolvedValue({data:{itens}});
 const {container}=render(<IncidentesExternos {...props}/>);
 fireEvent.click(await screen.findByText("Todos os serviços"));
 expect(container.querySelectorAll("details")).toHaveLength(50);
 fireEvent.change(screen.getByRole("searchbox"),{target:{value:"whatsapp"}});
 expect(container.querySelectorAll("details")).toHaveLength(1);
 expect(screen.getByText("WhatsApp")).toBeTruthy();
});
it("mostra somente o serviço relacionado no painel compacto",async()=>{
 vi.mocked(apiClient.get).mockResolvedValue({data:{itens,sugestao:{nomes:["Netflix"],origem:"Jev",classe:"servico"}}});
 render(<IncidentesExternos {...props} compacto/>);
 expect(await screen.findByText("Netflix")).toBeTruthy();
 expect(screen.queryByText("WhatsApp")).toBeNull();
});
