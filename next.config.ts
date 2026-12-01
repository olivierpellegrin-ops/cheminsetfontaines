import type { NextConfig } from "next";

/**
 * Anciens slugs Framer (accentués / tirets multiples) -> slugs normalisés.
 * Décision Q2 (23/11/2026) : normalisation + redirections 301 systématiques
 * pour préserver le référencement. Q8 : aucune autre redirection Framer n'existe.
 *
 * CORRECTIF (1/12/2026) : le navigateur envoie le chemin POURCENT-ENCODÉ
 * (é = %C3%A9), donc un `from` accentué ne matche jamais -> 404. On déclare
 * chaque slug sous ses 2 formes : encodée (celle qui arrive réellement) et
 * accentée (filet de sécurité si le chemin venait à être décodé).
 */
const LEGACY_SLUGS: Array<{ from: string; to: string }> = [
  {
    from: "/fr/routes/afm-t%C3%A9l%C3%A9thon-2026---randonn%C3%A9e-12-kms",
    to: "/fr/routes/afm-telethon-2026-randonnee-12-kms",
  },
  {
    from: "/fr/routes/afm-t%C3%A9l%C3%A9thon-2026---randonn%C3%A9e-6-kms",
    to: "/fr/routes/afm-telethon-2026-randonnee-6-kms",
  },
  {
    from: "/fr/routes/afm-téléthon-2026---randonnée-12-kms",
    to: "/fr/routes/afm-telethon-2026-randonnee-12-kms",
  },
  {
    from: "/fr/routes/afm-téléthon-2026---randonnée-6-kms",
    to: "/fr/routes/afm-telethon-2026-randonnee-6-kms",
  },
];

const nextConfig: NextConfig = {
  // N0 « Remplacement Mailchimp » : nodemailer reste un module natif
  // externe au bundle serveur (aucun besoin de bundling côté Next).
  serverExternalPackages: ["nodemailer"],
  // Back-office : les Server Actions transportent le GPX (max 10 Mo), la
  // capture 1200×800 et l'album photos (4 Mo/photo). Limite par défaut : 1 Mo.
  experimental: {
    serverActions: {
      bodySizeLimit: "32mb",
    },
    // Les Server Actions POSTent vers la page du formulaire (/admin/*), qui
    // traverse le middleware : sans cette limite alignée (10 Mo par défaut,
    // indépendante de bodySizeLimit), Next tronque le corps ->
    // « Unexpected end of form » (vécu 24/11).
    middlewareClientMaxBodySize: "32mb",
  },
  images: {
    // v0.1 : les images restent servies par framerusercontent (copie à l'identique).
    // v0.2 : files locaux sous /public/photos (voir docs/MEDIA.md).
    remotePatterns: [
      { protocol: "https", hostname: "framerusercontent.com" },
      // Brique « stockage prod » : médias uploadés via le back-office en
      // production (Vercel Blob) servis par next/image (ZoomImage, Gallery).
      { protocol: "https", hostname: "*.public.blob.vercel-storage.com" },
    ],
  },
  async redirects() {
    return LEGACY_SLUGS.map(({ from, to }) => ({
      source: from,
      destination: to,
      permanent: true, // 301
    }));
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
