import { getAddress, isAddress } from "viem";
import type { CabinetPurchase } from "./partner-cabinet";
import { toCsv } from "./csv";

const full = (w: string) => (isAddress(w, { strict: false }) ? getAddress(w) : w);

/** "Sales and payouts" as a table: what the partner received, in which coin, to which wallet, with the transaction. */
export function salesCsv(purchases: CabinetPurchase[]): string {
  const head = ["Date (UTC)", "Impact", "Editions", "Received", "Coin", "Wallet", "Transaction"];
  const lines = purchases.map((x) => [x.date.slice(0, 10), x.title, x.editions, x.amount, x.symbol, full(x.wallet), x.txUrl ?? ""]);
  return `﻿${toCsv([head, ...lines])}\r\n`;
}
