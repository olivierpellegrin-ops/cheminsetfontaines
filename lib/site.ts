/**
 * Constantes du site — copie à l'identique du site Framer (relevé 22-23/11/2026).
 * Chaque valeur texte provient de la copie HTTrack (02_FrontOffice/cheminsetfontaines_2026).
 */

export const SITE = {
  name: "Chemins et Fontaines",
  baseUrl: "https://www.cheminsetfontaines.fr",
  title: "Chemins et Fontaines — Randonnées en Corrèze",
  description:
    "Association de randonnée à Bassignac-le-Haut, en Corrèze. Marcher ensemble, protéger les paysages qui nous relient. Itinéraires GPX, sorties, newsletters.",
  baseline: "Marcher ensemble, protéger les paysages qui nous relient.",
  kicker: "ASSOCIATION DE RANDONNÉE · CORRÈZE",
  location: "Bassignac-Le-Haut · Corrèze",
  postalAddress: "Chemins et Fontaines, 14 Le Sirieix, Bassignac-Le-Haut, 19220 France",
  notifyEmail: process.env.NOTIFY_EMAIL ?? "contact@cheminsetfontaines.fr",
  contactEmail: "contact@cheminsetfontaines.fr",
  // Lien Facebook du footer original (relevé HTTrack, profil réel de l'association)
  facebookUrl: "https://www.facebook.com/profile.php?id=61568993068777&locale=fr_FR",
  // Q17 : Stripe Payment Link (v1, aucun secret)
  stripeDonationUrl: "https://buy.stripe.com/5kQ8wR4X3bKNb8e5Z4bo402",
  // Mentions légales / RGPD (page mentions-legales) — déclaratif association
  rnaNumber: "W192001539",
  creationDate: "5 mars 2026",
} as const;

export const NAV_LINKS = [
  { href: "/fr", label: "Accueil" },
  { href: "/fr/events", label: "Sorties" },
  { href: "/fr/routes", label: "Itinéraires" },
  { href: "/fr/newsletters", label: "Newsletters" },
  { href: "/fr/dons", label: "Dons" },
  { href: "/fr/contact", label: "Contact" },
] as const;

export const FOOTER_LINKS = [
  { href: "/fr/routes", label: "Itinéraires" },
  { href: "/fr/events", label: "Sorties" },
  { href: "/fr/newsletters", label: "Newsletters" },
  { href: "/fr/contact", label: "Contact" },
  { href: "/fr/mentions-legales", label: "Mentions légales" },
  { href: "/fr/confidentialite", label: "Confidentialité" },
] as const;
