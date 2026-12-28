"use client";

import { BookOpen, Download, HardDrive, KeyRound, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { VaultControls } from "./vault-controls";

const destinations = [
  { href: "/", label: "Catalogue", icon: BookOpen },
  { href: "/import", label: "Import", icon: Download },
  { href: "/connections", label: "Connections", icon: KeyRound },
  { href: "/vault", label: "Vault", icon: ShieldCheck },
  { href: "/recovery", label: "Recovery", icon: HardDrive },
];

export function Navigation() {
  const path = usePathname();
  return <nav aria-label="Main navigation">
    <div className="workspace-nav">
      {destinations.map(({ href, label, icon: Icon }) => {
        const current = path === href || (href === "/" && path.startsWith("/repositories/"));
        return <Link key={href} href={href} aria-current={current ? (path === href ? "page" : "location") : undefined}>
          <Icon aria-hidden="true" size={18} />
          {label}
        </Link>;
      })}
    </div>
    <VaultControls />
  </nav>;
}
