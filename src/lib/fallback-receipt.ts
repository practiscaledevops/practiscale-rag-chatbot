export const recoveryModels = ["claude-sonnet-4-6", "gpt-6.1-sol"] as const;

// Save only model identifiers from the service receipt. Provider errors and
// billing/account details must never end up in conversation history.
export function fallbackReceipt(value: unknown) {
  if (!value || typeof value !== "object") return;
  const input = value as Record<string, unknown>;
  if (input.reason !== "credits") return;
  const models: Partial<Record<"writer" | "reviewer" | "helper", string>> = {};
  for (const role of ["writer", "reviewer", "helper"] as const) {
    const id = recoveryModels.find(id => id === input[role]);
    if (id) models[role] = id;
  }
  if (Object.keys(models).length) return { reason: "credits", ...models };
}
