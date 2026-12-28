import { expect, it } from "vitest";

import exemplo from "@/integrations/isp/exemplo-de-contrato.json";

import { acessoIsp } from "./acesso";
import { achados, assinante, formatarDocumento, vencida } from "./assinante";
import { ficha } from "./ficha";
import { abrirRecibo, emitirRecibo } from "./vinculo";

const org = "11111111-1111-4111-8111-111111111111";
const acesso = { organization_id: org, port: 18000, secret: "x".repeat(48) };
const dono = { contactId: "c1", userId: "u1" };

it("o recibo só abre para a mesma organização, contato e pessoa, e por dez minutos", () => {
  const agora = 1_800_000_000_000;
  const recibo = emitirRecibo(acesso, dono, "42", agora);
  expect(abrirRecibo(acesso, dono, recibo, agora + 9 * 60_000)).toBe("42");
  expect(abrirRecibo(acesso, dono, recibo, agora + 11 * 60_000)).toBeNull();
  expect(abrirRecibo(acesso, { ...dono, contactId: "c2" }, recibo, agora)).toBeNull();
  expect(abrirRecibo(acesso, { ...dono, userId: "u2" }, recibo, agora)).toBeNull();
  expect(abrirRecibo({ ...acesso, organization_id: "outra" }, dono, recibo, agora)).toBeNull();
  expect(abrirRecibo({ ...acesso, secret: "y".repeat(48) }, dono, recibo, agora)).toBeNull();
  expect(abrirRecibo(acesso, dono, recibo.replace(/^42/, "43"), agora)).toBeNull();
  expect(abrirRecibo(acesso, dono, "42", agora)).toBeNull();
});

it("sem lista de pessoas vale para a equipe; com lista, só para quem está nela", () => {
  expect(acessoIsp(org, "u1", JSON.stringify([acesso]))).toMatchObject({ port: 18000 });
  const nominal = JSON.stringify([{ ...acesso, users: ["22222222-2222-4222-8222-222222222222"] }]);
  expect(acessoIsp(org, "u1", nominal)).toBeNull();
  expect(acessoIsp(org, "22222222-2222-4222-8222-222222222222", nominal)).not.toBeNull();
  expect(acessoIsp("outra", "u1", JSON.stringify([acesso]))).toBeNull();
  expect(acessoIsp(org, "u1", JSON.stringify([acesso, acesso]))).toBeNull();
});

it("pontua o documento enquanto se digita, inclusive o CNPJ com letras", () => {
  expect(["5", "5299", "529982247", "52998224725"].map(formatarDocumento)).toEqual(["5", "529.9", "529.982.247", "529.982.247-25"]);
  expect(formatarDocumento("11222333000181")).toBe("11.222.333/0001-81");
  expect(formatarDocumento("12abc34501de35")).toBe("12.ABC.345/01DE-35");
});

it("vence só no dia seguinte", () => {
  expect(vencida("2026-01-10", "2026-01-10")).toBe(false);
  expect(vencida("2026-01-10", "2026-01-11")).toBe(true);
  expect(vencida(null, "2026-01-11")).toBe(false);
});

it("o que o leitor Python devolve cabe nos schemas do CRM", () => {
  expect(achados.parse(exemplo.identificar)).toEqual(exemplo.identificar);
  expect(assinante.parse(exemplo.assinante)).toEqual(exemplo.assinante);
  expect(ficha.parse(exemplo.instalacao)).toEqual(exemplo.instalacao);
});
