import type { Metadata } from 'next';
import './globals.css';
import { ThemeToggle, themeBootScript } from './theme-toggle';

export const metadata: Metadata = {
  title: 'Crystal Clear',
  description: 'Comment on live prototypes with real design-token values, for humans and agents.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
      </head>
      <body>
        <ThemeToggle />
        {children}
      </body>
    </html>
  );
}
