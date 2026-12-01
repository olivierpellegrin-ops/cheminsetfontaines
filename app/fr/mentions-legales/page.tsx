import type { Metadata } from "next";
import Link from "next/link";
import "../legal.css";

export const metadata: Metadata = {
  title: "Mentions légales",
  description:
    "Mentions légales du site de l'association Chemins et Fontaines — Bassignac-Le-Haut, Corrèze.",
  alternates: { canonical: "/fr/mentions-legales" },
};

/**
 * Mentions légales — page nouvelle (pas d'équivalent Framer), obligatoire
 * pour un site public en production. Éditeur : association seule (choix
 * d'Olivier, pas de nom de président). Informations déclaratives :
 * RNA W192001539, création 5 mars 2026, siège 14 Le Sirieix,
 * 19220 Bassignac-le-Haut.
 */
export default function MentionsLegalesPage() {
  return (
    <section className="legal-wrap" aria-label="Mentions légales">
      <p className="legal-kicker">Informations légales</p>
      <h1 className="legal-title">Mentions légales</h1>
      <p className="legal-lead">
        Le site cheminsetfontaines.fr est édité par l&apos;association
        Chemins et Fontaines. Vous trouverez ici les informations
        déclaratives de l&apos;association, l&apos;hébergement du site et
        la propriété intellectuelle de ses contenus.
      </p>

      <div className="legal-card">
        <h2 className="legal-card-title">Éditeur du site</h2>
        <dl className="legal-defs">
          <dt>Association</dt>
          <dd>Chemins et Fontaines, association loi 1901 à but non lucratif</dd>
          <dt>Date de création</dt>
          <dd>5 mars 2026</dd>
          <dt>Numéro RNA</dt>
          <dd>
            W192001539 — répertoire national des associations
            (préfecture de la Corrèze)
          </dd>
          <dt>Siège social</dt>
          <dd>14 Le Sirieix, 19220 Bassignac-le-Haut, France</dd>
          <dt>Contact</dt>
          <dd>
            <a className="legal-link" href="mailto:contact@cheminsetfontaines.fr">
              contact@cheminsetfontaines.fr
            </a>
          </dd>
          <dt>Directeur de la publication</dt>
          <dd>Le bureau de l&apos;association Chemins et Fontaines</dd>
        </dl>
      </div>

      <div className="legal-card">
        <h2 className="legal-card-title">Hébergement du site</h2>
        <dl className="legal-defs">
          <dt>Hébergeur du site</dt>
          <dd>
            Vercel Inc., 440 N Barranca Ave #4133, Covina, CA 91723,
            États-Unis —{" "}
            <a
              className="legal-link"
              href="https://vercel.com"
              target="_blank"
              rel="noopener noreferrer"
            >
              vercel.com
            </a>
          </dd>
          <dt>Base de données</dt>
          <dd>
            Neon (serveurs situés à Francfort, Allemagne — Union européenne)
          </dd>
          <dt>Nom de domaine et messagerie</dt>
          <dd>Gandi, France</dd>
        </dl>
      </div>

      <div className="legal-card">
        <h2 className="legal-card-title">Cartes et données cartographiques</h2>
        <p>
          Les cartes de nos itinéraires utilisent les tuiles satellite et les
          données de relief de MapTiler, ainsi que les données cartographiques
          d&apos;OpenStreetMap, placées sous licence ODbL. Mention requise :
          © MapTiler · © OpenStreetMap contributors.
        </p>
      </div>

      <div className="legal-card">
        <h2 className="legal-card-title">Propriété intellectuelle</h2>
        <p>
          Sauf mention contraire, les textes, photographies et tracés
          d&apos;itinéraires publiés sur ce site sont la propriété de
          l&apos;association Chemins et Fontaines. Toute reproduction ou
          réutilisation, totale ou partielle, sans autorisation écrite de
          l&apos;association est interdite. Les tracés GPX sont fournis à
          titre indicatif : chacun reste responsable de sa propre sécurité
          en randonnée.
        </p>
      </div>

      <p className="legal-note">
        Consultez aussi notre{" "}
        <Link className="legal-link" href="/fr/confidentialite">
          politique de confidentialité
        </Link>
        .
      </p>
    </section>
  );
}
