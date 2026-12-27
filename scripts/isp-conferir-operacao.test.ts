import { expect, it, vi } from "vitest";
import { baseLocal, lerEstado } from "./isp-conferir-operacao";

const respostas: Record<string, unknown> = {
  "/api/v1/settings/routing": { mode: "load", max_retries: 5, backoff_seconds: 60, handoff_return_after_minutes: null, unanswered_return_minutes: null },
  "/api/v1/attendants/sectors": [],
  "/api/v1/settings/routing/channels": { channels: [], members: [] },
};
const base = "http://127.0.0.1:3000";
const servidor = (setores = 200) => vi.fn(async (url: string) => {
  const rota = url.slice(base.length);
  return new Response(JSON.stringify({ data: respostas[rota] }), { status: rota.endsWith("sectors") ? setores : 200 });
});

it("aceita somente endereço local", () => {
  expect(baseLocal("http://localhost:3000/app")).toBe("http://localhost:3000");
  for (const url of ["https://crm.example.com", "http://127.0.0.1.example.com", "http://a:b@127.0.0.1", "", undefined])
    expect(() => baseLocal(url)).toThrow();
});

it("faz apenas GET, sem seguir redirecionamento", async () => {
  const buscar = servidor();
  expect((await lerEstado(base, "dsk_x", buscar as unknown as typeof fetch)).setores).toEqual([]);
  expect(buscar).toHaveBeenCalledTimes(3);
  for (const chamada of buscar.mock.calls as unknown as [string, RequestInit][])
    expect(chamada[1]).toMatchObject({ method: "GET", redirect: "error" });
});

it("404 em setores significa módulo desligado; outra falha interrompe", async () => {
  expect((await lerEstado(base, "dsk_x", servidor(404) as unknown as typeof fetch)).setores).toBeNull();
  await expect(lerEstado(base, "dsk_x", servidor(500) as unknown as typeof fetch)).rejects.toThrow("500");
});
