/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { unoptimized: true },
  // Esa variable la pone el adaptador de AWS cuando compila: ver lib/aws.ts
  env: { EN_AWS: process.env.NEXT_ADAPTER_PATH ? '1' : '' },
  serverExternalPackages: ['pg', 'facturacionelectronicapy-xmlgen', 'xml-crypto', 'node-forge', 'jszip', 'pdfkit'],
  // Las métricas de letra del PDF se leen del disco: hay que incluirlas al desplegar
  outputFileTracingIncludes: { '/*': ['./node_modules/pdfkit/js/data/*'] },
  // Para cuando está publicado en internet: el navegador entra siempre cifrado (en la red de la junta, sin HTTPS, esa no hace nada),
  // no interpreta un archivo como otra cosa y no deja mostrar el sistema dentro de la página de otro
  headers: async () => [{
    source: '/(.*)',
    headers: [
      { key: 'Strict-Transport-Security', value: 'max-age=2592000' },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'SAMEORIGIN' },
      { key: 'Referrer-Policy', value: 'same-origin' },
    ],
  }],
}

export default nextConfig
