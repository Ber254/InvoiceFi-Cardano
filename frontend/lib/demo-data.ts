// Descriptive data for the demo only. Everything here is FICTIONAL.
//
// The chain stores just two hashes per invoice. The names and descriptions below are
// *declared* by whoever created the demo: the UI matches them to an operation through the
// SHA-256 of the document text and labels them "declared, not verified on chain".
import { sha256Hex } from "invoicefi-off-chain";

export type DemoInvoice = {
  key: string;
  producerName: string;
  buyerName: string;
  description: string;
  invoiceDoc: string;
  deliveryDoc: string;
};

export const DEMO_INVOICES: DemoInvoice[] = [
  {
    key: "GM-PL-2026-001",
    producerName: "GreenMed S.A.",
    buyerName: "PharmaLab S.R.L.",
    description: "Standardised botanical extract, batch 2026-11, delivered and accepted by the buyer's quality team.",
    invoiceDoc:
      "FICTIONAL DEMO DOCUMENT\nInvoice GM-PL-2026-001\nSeller: GreenMed S.A. (licensed producer)\nBuyer: PharmaLab S.R.L.\nAmount: 10,000.00 tUSD\n",
    deliveryDoc:
      "FICTIONAL DEMO DOCUMENT\nDelivery note GM-PL-2026-001\nGoods: botanical extract, batch 2026-11\nReceived and accepted by PharmaLab S.R.L.\n",
  },
];

/** Map invoice hash -> declared descriptive data (computed in the browser). */
export async function demoIndex(): Promise<Record<string, DemoInvoice>> {
  const enc = new TextEncoder();
  const out: Record<string, DemoInvoice> = {};
  for (const d of DEMO_INVOICES) out[await sha256Hex(enc.encode(d.invoiceDoc))] = d;
  return out;
}
