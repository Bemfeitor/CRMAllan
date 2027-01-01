/**
 * Configurações › Modelo do painel de atendimento. Cada pessoa escolhe o seu; quem administra define aqui
 * também a senha de manutenção, pedida antes de mexer na conexão de um assinante.
 */
import { redirect } from "next/navigation";

import { carregarModeloDoPainel } from "@/app/actions/inbox/modeloDoPainel";
import { CabecalhoDaSubTela } from "@/components/settings/CabecalhoDaSubTela";
import { aparenciaDeSettings } from "@/lib/aparencia/ajustes";
import { formatoDeAtendimento } from "@/lib/aparencia/catalogo";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { ROLE_RANK } from "@/lib/auth/types";
import { traduzir } from "@/lib/i18n/dicionario";
import { acessoIsp } from "@/lib/isp/acesso";
import { createClient } from "@/lib/supabase/server";

import { EscolhaDoModelo } from "./_escolha";
import { SenhaDeManutencao } from "./_senha";

export const metadata = { title: "Modelo do painel de atendimento" };
export const dynamic = "force-dynamic";

export default async function ModeloDoPainelPage() {
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org) redirect("/app");
  // A mesma régua que acende `provedor` no layout: a organização ativa daqui não traz as capacidades.
  if (user.support || ROLE_RANK[org.role] < ROLE_RANK.agent || !acessoIsp(org.orgId, user.id)) redirect("/403");
  const supabase = await createClient();
  const [modelo, { data }] = await Promise.all([
    carregarModeloDoPainel(),
    supabase.from("organizations").select("settings").eq("id", org.orgId).maybeSingle(),
  ]);
  const comTrilho = formatoDeAtendimento(aparenciaDeSettings(data?.settings).template) === "trilho";
  return (
    <div className="flex flex-col gap-6 p-4 sm:p-6">
      <CabecalhoDaSubTela titulo={traduzir("Modelo do painel de atendimento", user.idioma)} idioma={user.idioma}>
        <p className="text-sm text-muted-foreground">
          {traduzir("A escolha é só sua e vale em qualquer computador. Dá para trocar quando quiser.", user.idioma)}
        </p>
      </CabecalhoDaSubTela>
      {!comTrilho && (
        <p role="note" className="rounded-md border border-warning/40 bg-warning-bg p-3 text-sm text-warning-fg">
          {traduzir("Os modelos aparecem quando a empresa usa o modelo visual Prata Telecom, escolhido em Configurações › Aparência.", user.idioma)}
        </p>
      )}
      <EscolhaDoModelo inicial={modelo} />
      {org.role === "admin" && <SenhaDeManutencao />}
    </div>
  );
}
