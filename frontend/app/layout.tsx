import type { Metadata, Viewport } from "next";
import Link from "next/link";

import { AppProvider, NetworkBadge, WalletButton } from "@/components/Wallet";
import "./globals.css";

export const metadata: Metadata = {
  title: "InvoiceFi — cash against delivered invoices",
  description: "Advance cash against invoices for goods already delivered and accepted, funded by investors on Cardano.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AppProvider>
          <header className="topbar">
            <div className="container bar">
              <Link href="/" className="brand">InvoiceFi</Link>
              <nav className="nav">
                <Link href="/operations">Operations</Link>
                <Link href="/new">New invoice</Link>
                <Link href="/verify">Verifier</Link>
              </nav>
              <div className="right">
                <NetworkBadge />
                <WalletButton />
              </div>
            </div>
          </header>
          <main className="container">{children}</main>
          <footer className="container foot">
            Testnet demo with fictional data. Not audited. The signature does not replace the legal assignment of the receivable.
          </footer>
        </AppProvider>
      </body>
    </html>
  );
}
