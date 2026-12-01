import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Repository Manager",
  description: "A local catalogue for your GitHub repositories.",
};

export const runtime = "nodejs";

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a className="skip-link" href="#main-content">Skip to content</a>
        <header className="masthead">
          <div className="frame header-inner">
            <Link href="/" className="brand">Repository Manager</Link>
            <nav aria-label="Main navigation">
              <Link href="/">Catalogue</Link>
              <Link href="/import">Import</Link>
              <Link href="/connections">Connections</Link>
              <Link href="/vault">Vault</Link>
            </nav>
          </div>
        </header>
        <main className="frame workspace" id="main-content" tabIndex={-1}>
          {children}
        </main>
      </body>
    </html>
  );
}
