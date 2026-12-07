const SITE_URL = process.env.VERCEL_PROJECT_PRODUCTION_URL
  ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
  : 'https://bilo-pos.vercel.app';

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#1B4A96',
};

export const metadata = {
  metadataBase: new URL(SITE_URL),
  title: 'DAA LOGISTICS — Punto de Venta y Distribución | DA LOGISTICS',
  description:
    'DAA LOGISTICS (DA LOGISTICS) — Sistema oficial de Punto de Venta (POS), Preventa, Rutas y Distribución Comercial.',
  applicationName: 'DAA LOGISTICS',
  keywords: [
    'DAA LOGISTICS',
    'DAA Logistics',
    'DA LOGISTICS',
    'DAA LOGISTICS POS',
    'DAA LOGISTICS Punto de Venta',
    'bilo-pos',
  ],
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
    },
  },
  alternates: {
    canonical: '/',
  },
  icons: {
    icon: '/icon-192.png',
    apple: '/icon-180.png',
  },
  openGraph: {
    type: 'website',
    locale: 'es_PE',
    url: SITE_URL,
    siteName: 'DAA LOGISTICS',
    title: 'DAA LOGISTICS — Sistema Punto de Venta y Distribución',
    description:
      'Portal oficial de acceso a DAA LOGISTICS (DA LOGISTICS): Punto de Venta, Preventa en Ruta y Control de Entregas.',
    images: [
      {
        url: '/logo.png',
        alt: 'DAA LOGISTICS',
      },
    ],
  },
  ...(process.env.GOOGLE_SITE_VERIFICATION
    ? { verification: { google: process.env.GOOGLE_SITE_VERIFICATION } }
    : {}),
};

export default function RootLayout({ children }) {
  const jsonLd = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        name: 'DAA LOGISTICS',
        alternateName: ['DA LOGISTICS', 'DAA Logistics POS'],
        url: SITE_URL,
        logo: `${SITE_URL}/logo.png`,
      },
      {
        '@type': 'WebSite',
        name: 'DAA LOGISTICS',
        alternateName: 'DA LOGISTICS',
        url: SITE_URL,
      },
    ],
  };

  return (
    <html lang="es">
      <head>
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
        />
      </head>
      <body>{children}</body>
    </html>
  );
}
