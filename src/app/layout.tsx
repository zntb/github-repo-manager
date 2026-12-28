import type { Metadata } from 'next';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { GitBranch } from 'lucide-react';
import { KeyboardShortcuts } from './keyboard-shortcuts';
import { LeaveGuard } from './leave-guard';
import { Navigation } from './navigation';
import { VaultProvider } from './vault-session';
import './globals.css';

export const metadata: Metadata = {
  title: 'Repository Manager',
  description: 'A local catalogue for your GitHub repositories.',
};

export const runtime = 'nodejs';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang='en' suppressHydrationWarning>
      <body>
        <a className='skip-link' href='#main-content'>
          Skip to content
        </a>
        <VaultProvider>
          <header className='masthead'>
            <Link href='/' className='brand'>
              <span className='brand-mark'>
                <GitBranch aria-hidden='true' size={20} />
              </span>
              Repository Manager
            </Link>
            <Navigation />
          </header>
          <main className='frame workspace' id='main-content' tabIndex={-1}>
            {children}
          </main>
        </VaultProvider>
        <KeyboardShortcuts />
        <LeaveGuard />
      </body>
    </html>
  );
}
