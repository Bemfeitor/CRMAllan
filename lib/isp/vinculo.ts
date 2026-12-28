/**
 * O VÍNCULO contato → cliente do ERP (`isp_vinculos`, migration 9812), e o recibo que o cria.
 *
 * Quem escolhe o cliente é o atendente, sobre o que o leitor achou. O código do ERP não passa pelo
 * navegador em claro nem é aceito do corpo: o recibo é assinado e preso à organização, ao contato e
 * à pessoa, e vale dez minutos.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AcessoIsp } from "@/lib/isp/acesso";

const VALIDADE_MS = 10 * 60_000;

export interface DonoDoRecibo { contactId: string; userId: string }

function assinatura(acesso: AcessoIsp, dono: DonoDoRecibo, corpo: string): Buffer {
  return createHmac("sha256", acesso.secret)
    .update(["isp-vinculo:v1", acesso.organization_id, dono.contactId, dono.userId, corpo].join("|")).digest();
}

export function emitirRecibo(acesso: AcessoIsp, dono: DonoDoRecibo, customerId: string, agora = Date.now()): string {
  const corpo = `${customerId}.${agora + VALIDADE_MS}`;
  return `${corpo}.${assinatura(acesso, dono, corpo).toString("base64url")}`;
}

/** O código do cliente, ou `null` se o recibo é de outro contexto, foi mexido ou venceu. */
export function abrirRecibo(acesso: AcessoIsp, dono: DonoDoRecibo, recibo: string, agora = Date.now()): string | null {
  const m = /^([1-9]\d{0,14})\.(\d{13})\.([A-Za-z0-9_-]{43})$/.exec(recibo);
  if (!m) return null;
  const recebida = Buffer.from(m[3]!, "base64url");
  const certa = assinatura(acesso, dono, `${m[1]}.${m[2]}`);
  return recebida.length === certa.length && timingSafeEqual(recebida, certa) && Number(m[2]) > agora ? m[1]! : null;
}

export async function lerVinculo(admin: SupabaseClient, organizationId: string, contactId: string): Promise<string | null> {
  const { data, error } = await admin.from("isp_vinculos").select("customer_id")
    .eq("organization_id", organizationId).eq("contact_id", contactId).maybeSingle();
  if (error) throw error;
  return (data as { customer_id: string } | null)?.customer_id ?? null;
}

export async function gravarVinculo(
  admin: SupabaseClient, v: { organizationId: string; contactId: string; customerId: string; userId: string },
): Promise<void> {
  const { error } = await admin.from("isp_vinculos").upsert({
    contact_id: v.contactId, organization_id: v.organizationId, customer_id: v.customerId,
    confirmed_by: v.userId, confirmed_at: new Date().toISOString(),
  }, { onConflict: "contact_id" });
  if (error) throw error;
}

export async function apagarVinculo(admin: SupabaseClient, organizationId: string, contactId: string): Promise<void> {
  const { error } = await admin.from("isp_vinculos").delete()
    .eq("organization_id", organizationId).eq("contact_id", contactId);
  if (error) throw error;
}
