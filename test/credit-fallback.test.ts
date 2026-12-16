import { expect, it } from "vitest";
import { creditFallbackModels } from "../src/lib/credit-fallback";
import { sanitizeResponseReceipt } from "../src/lib/response-metadata";
import { receiptSourceSummary } from "../src/lib/receipt-source-summary";
import { fallbackWriter } from "../src/lib/usage";

const sonnet = "claude-sonnet-4-6", sol = "gpt-6.1-sol";
const catalog = [sonnet, sol].map(id => ({
  id, label: id, tier: "recommended", available: true,
  provider: id === sol ? "openai" : "anthropic",
}));

it("intersects available, account and workspace grants on every request", () => {
  expect(creditFallbackModels(catalog, null, true, [sonnet])).toEqual([sol]);
  expect(creditFallbackModels(catalog, { models: ["claude-*"] }, false)).toEqual([sonnet]);
  expect(creditFallbackModels(catalog, { allowed_tiers: ["fast"] }, false)).toEqual([]);
  expect(creditFallbackModels(catalog.map(m => ({ ...m, available: false })), null, true)).toEqual([]);
  expect(creditFallbackModels([], null, true)).toEqual([]);
});

it("shows and meters only the confirmed alternate writer without leaking provider details", () => {
  const raw = { type: "generation_receipt", model: sonnet, writingFramework: { ref: "GEN-019", version: 2 },
    providerFallback: { reason: "credits", writer: sonnet, helper: "fake", message: "sensitive" } };
  const saved = sanitizeResponseReceipt(raw)!;
  expect(saved.providerFallback).toEqual({ reason: "credits", writer: sonnet });
  expect(receiptSourceSummary(saved, true)).toContain(sonnet);
  expect(receiptSourceSummary(saved, true)).toContain("GEN-019");
  expect(fallbackWriter("2:" + JSON.stringify([raw]))).toBe(sonnet);
  expect(fallbackWriter("0:" + JSON.stringify([raw]))).toBeUndefined();
  expect(fallbackWriter("2:" + JSON.stringify([{ ...raw, model: sol }]))).toBeUndefined();
});
