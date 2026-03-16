import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'Qwen-WA — AI Reply Suggestions',
  description: 'Local WhatsApp AI suggestion assistant',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="bg-wa-bg text-gray-900 antialiased h-screen overflow-hidden">
        {children}
      </body>
    </html>
  );
}
