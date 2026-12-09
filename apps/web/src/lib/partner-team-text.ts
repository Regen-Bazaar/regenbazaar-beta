// What an owner signs to add or remove a person (step 10). Shared by the cabinet and the server.
export type TeamChange = { action: "add"; wallet: string; name: string; role: "owner" | "member" } | { action: "remove"; wallet: string; name: string };

export function teamChangeText(a: { change: TeamChange; partner: string; partnerId: string; nonce: string }): string {
  const c = a.change;
  const sentence = c.action === "add" ? `Add ${c.name} (${c.wallet.toLowerCase()}) to the team of ${a.partner} as ${c.role === "owner" ? "an owner" : "a member"}.` : `Remove ${c.name} (${c.wallet.toLowerCase()}) from the team of ${a.partner}.`;
  return [sentence, "", `Partner: ${a.partnerId.toLowerCase()}`, `Nonce: ${a.nonce}`].join("\n");
}
