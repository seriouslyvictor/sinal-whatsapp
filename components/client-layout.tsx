'use client';

import dynamic from 'next/dynamic';
import { usePathname } from 'next/navigation';

import { AppShell } from '@/components/app-shell/app-shell';
import { ThemeProvider } from '@/components/theme-provider';
import { Toaster } from '@/components/feedback/toast';
import { IS_DEMO } from '@/lib/demo/config';

// Loaded before anything asks the API; a normal build leaves it out.
const DemoGate = IS_DEMO
  ? dynamic(() => import('@/components/demo/demo-gate').then((mod) => mod.DemoGate), { ssr: false })
  : null;

interface ClientLayoutProps {
  children: React.ReactNode;
}

export function ClientLayout({ children }: ClientLayoutProps): React.ReactElement {
  const pathname = usePathname();

  return (
    <ThemeProvider
      attribute="class"
      defaultTheme="light"
      enableSystem={false}
      disableTransitionOnChange
    >
      {/* The login page renders standalone — no app chrome, whose data calls
          would 401 for an unauthenticated visitor anyway. */}
      {pathname === '/login' ? (
        <div className="min-h-screen bg-background">{children}</div>
      ) : (
        <>
          {DemoGate ? (
            <DemoGate>
              <AppShell>{children}</AppShell>
            </DemoGate>
          ) : (
            <AppShell>{children}</AppShell>
          )}
          <Toaster />
        </>
      )}
    </ThemeProvider>
  );
}
