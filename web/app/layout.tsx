import type { Metadata } from 'next';
import { Caveat_Brush, Fragment_Mono, Hanken_Grotesk } from 'next/font/google';
import './globals.css';
import { ThemeToggle, themeBootScript } from './theme-toggle';

const sans = Hanken_Grotesk({ subsets: ['latin'], variable: '--font-sans' });
const mono = Fragment_Mono({ subsets: ['latin'], weight: '400', variable: '--font-mono' });
const brush = Caveat_Brush({ subsets: ['latin'], weight: '400', variable: '--font-brush' });

export const metadata: Metadata = {
  title: 'Crystal Clear',
  description: 'Paste a link to your prototype and comment right on the page. Nothing to install.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${mono.variable} ${brush.variable}`} suppressHydrationWarning>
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
