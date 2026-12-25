import { GeistSans } from 'geist/font/sans';
import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { BottomNav, Header } from '@/components/Navigation';
import { Providers } from '@/components/Providers';
import { Toasts } from '@/components/Toasts';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Krikbuzz Live', template: '%s | Krikbuzz Live' },
  description: 'Live cricket scores, ball-by-ball commentary, over predictions and fan chat.',
};
export const viewport: Viewport = {
  width: 'device-width', initialScale: 1, viewportFit: 'cover', interactiveWidget: 'resizes-content',
  themeColor: [
    { media: '(prefers-color-scheme: dark)', color: '#0B0F14' },
    { media: '(prefers-color-scheme: light)', color: '#F5F7FA' },
  ],
};
// Runs before first paint, so the saved theme never flashes.
const themeScript = `try{var t=localStorage.getItem('kb-theme');document.documentElement.dataset.theme=t==='light'||t==='dark'?t:matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}catch(e){document.documentElement.dataset.theme='dark'}`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={GeistSans.variable} data-theme="dark" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
      <body className="min-h-dvh pb-[calc(4rem+env(safe-area-inset-bottom))] antialiased lg:pb-10">
        <a href="#main" className="sr-only z-50 rounded-lg bg-accent px-4 py-3 font-medium text-on-accent focus:not-sr-only focus:fixed focus:left-3 focus:top-3">Skip to content</a>
        <Providers>
          <Header />
          <main id="main" tabIndex={-1} className="mx-auto w-full max-w-7xl px-3 pt-3 outline-none sm:px-5 sm:pt-5">{children}</main>
          <BottomNav />
          <Toasts />
        </Providers>
      </body>
    </html>
  );
}
