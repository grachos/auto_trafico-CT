import './globals.css';
import type { Metadata } from 'next';
import { IBM_Plex_Sans, IBM_Plex_Sans_Condensed } from 'next/font/google';

// Plex: tipografía pensada para interfaces técnicas, con cifras tabulares legibles en turnos largos.
const plexSans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-sans', display: 'swap' });
// Condensada para placas y cifras: se parece a la rotulación de las placas vehiculares.
const plexCondensed = IBM_Plex_Sans_Condensed({ subsets: ['latin'], weight: ['600', '700'], variable: '--font-plate', display: 'swap' });

export const metadata: Metadata = {
  title: 'Torre de Control Inteligente Elogia (ToCIE)',
  description: 'Torre de control de tráfico y monitoreo logístico en tiempo real - Elogia Soluciones Logísticas & ControlT',
  icons: {
    icon: '/logo-elogia.png',
    shortcut: '/favicon.ico',
    apple: '/logo-elogia.png',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="es" className={`${plexSans.variable} ${plexCondensed.variable}`}>
      <head>
        <link rel="icon" href="/logo-elogia.png" type="image/png" />
      </head>
      <body className="min-h-screen bg-[#F7F9F7] text-[#263028] antialiased font-sans">
        {children}
      </body>
    </html>
  );
}

