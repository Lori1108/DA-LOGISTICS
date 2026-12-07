export default function robots() {
  const baseUrl = process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : 'https://bilo-pos.vercel.app';

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: ['/api/', '/pos.html', '/entregas.html', '/preventa.html'],
      },
    ],
    sitemap: `${baseUrl}/sitemap.xml`,
  };
}
