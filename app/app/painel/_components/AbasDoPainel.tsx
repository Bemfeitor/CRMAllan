"use client";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useT } from "@/hooks/i18n/useT";

import { NumerosDoAtendimento } from "./NumerosDoAtendimento";
import { PainelDeAtendimento } from "./PainelDeAtendimento";

/** Os números da equipe primeiro; as conversas de cada número, na segunda aba. */
export function AbasDoPainel() {
  const t = useT();
  return (
    <Tabs defaultValue="numeros" className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{t("Painel de atendimento")}</h1>
        <TabsList>
          <TabsTrigger value="numeros">{t("Números da equipe")}</TabsTrigger>
          <TabsTrigger value="conversas">{t("Conversas por número")}</TabsTrigger>
        </TabsList>
      </div>
      <TabsContent value="numeros" className="mt-0">
        <NumerosDoAtendimento />
      </TabsContent>
      <TabsContent value="conversas" className="mt-0">
        <PainelDeAtendimento />
      </TabsContent>
    </Tabs>
  );
}
