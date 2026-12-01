/**
 * Mesure d'audience Umami (specs §14) — exemptée de consentement
 * (art. 82 de la loi Informatique et Libertés, lignes directrices
 * CNIL) : statistiques strictement limitées à l'audience du site,
 * anonymes, sans cookie, sans recoupement, sans bandeau.
 *
 * Posé uniquement dans le layout public FR (app/fr/layout.tsx) :
 * jamais sur /admin, /api ni /en. Tant que les variables
 * NEXT_PUBLIC_UMAMI_URL / NEXT_PUBLIC_UMAMI_ID ne sont pas posées
 * (compte Umami Cloud région UE à créer par le bureau, brique A1),
 * le composant ne rend rien : le site reste strictement inchangé.
 */
export default function Analytics() {
  const src = process.env.NEXT_PUBLIC_UMAMI_URL;
  const websiteId = process.env.NEXT_PUBLIC_UMAMI_ID;
  if (!src || !websiteId) return null;
  return (
    <script
      async
      defer
      src={src}
      data-website-id={websiteId}
    />
  );
}
