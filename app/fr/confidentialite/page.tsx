import type { Metadata } from "next";
import Link from "next/link";
import "../legal.css";

export const metadata: Metadata = {
  title: "Politique de confidentialité",
  description:
    "Politique de confidentialité de l'association Chemins et Fontaines : données collectées, finalités, durées de conservation et vos droits.",
  alternates: { canonical: "/fr/confidentialite" },
};

/**
 * Politique de confidentialité (RGPD) — page nouvelle, obligatoire pour
 * un site public en production. Reflète les traitements réellement mis
 * en place par le site (vérifiés dans le code) :
 * - formulaire de contact : nom, e-mail, message (app/actions.ts) ;
 * - newsletter : e-mail, prénom/nom, double opt-in, désinscription
 *   en un clic (N1) ;
 * - adhésion : identité, e-mail, cases de consentement (N2) ;
 * - mesure d'audience exemptée de consentement (Umami, sans cookie,
 *   specs §14, exemption art. 82 LIL) ;
 * - sous-traitants : Vercel (hébergement, États-Unis), Neon (base,
 *   UE), Gandi (domaine et messagerie, France), MapTiler (cartes),
 *   Stripe (paiement des dons), Umami (mesure d'audience, UE).
 */
export default function ConfidentialitePage() {
  return (
    <section className="legal-wrap" aria-label="Politique de confidentialité">
      <p className="legal-kicker">Protection de vos données</p>
      <h1 className="legal-title">Politique de confidentialité</h1>
      <p className="legal-lead">
        L&apos;association Chemins et Fontaines, éditrice du site
        cheminsetfontaines.fr, attache une grande importance à la
        protection de vos données personnelles. Cette page explique
        quelles données nous collectons, pourquoi, combien de temps nous
        les conservons et quels sont vos droits.
      </p>

      <div className="legal-card">
        <h2 className="legal-card-title">Responsable du traitement</h2>
        <dl className="legal-defs">
          <dt>Association</dt>
          <dd>
            Chemins et Fontaines, association loi 1901 (RNA W192001539),
            14 Le Sirieix, 19220 Bassignac-le-Haut, France
          </dd>
          <dt>Contact</dt>
          <dd>
            <a className="legal-link" href="mailto:contact@cheminsetfontaines.fr">
              contact@cheminsetfontaines.fr
            </a>
          </dd>
        </dl>
      </div>

      <div className="legal-card">
        <h2 className="legal-card-title">Données collectées et finalités</h2>
        <ul>
          <li>
            <strong>Formulaire de contact</strong> : nom, adresse e-mail et
            message, utilisés uniquement pour vous répondre. Base légale :
            votre demande (mesures précontractuelles / intérêt légitime).
          </li>
          <li>
            <strong>Lettre d&apos;information</strong> : adresse e-mail (et
            prénom/nom si vous les indiquez), pour vous envoyer nos
            newsletters. Base légale : votre consentement, recueilli par
            double confirmation (e-mail de validation obligatoire).
          </li>
          <li>
            <strong>Adhésion</strong> : identité, adresse e-mail et, si vous
            les fournissez, téléphone et adresse, pour gérer votre
            adhésion et la saison de randonnée. Base légale : exécution
            de l&apos;adhésion et de vos consentements explicites
            (newsletter, droit à l&apos;image).
          </li>
          <li>
            <strong>Dons</strong> : le paiement par carte bancaire est traité
            par Stripe ; nous ne conservons aucune donnée bancaire.
          </li>
        </ul>
      </div>

      <div className="legal-card">
        <h2 className="legal-card-title">Durées de conservation</h2>
        <ul>
          <li>
            Messages de contact : 24 mois après le dernier échange, puis
            suppression.
          </li>
          <li>
            Abonnés à la lettre d&apos;information : jusqu&apos;à votre
            désinscription (possible en un clic dans chaque e-mail ou via la
            page de désinscription), puis suppression de vos coordonnées.
          </li>
          <li>
            Adhérents : 3 ans après la dernière saison d&apos;adhésion
            réglée, pour les besoins de gestion de l&apos;association.
          </li>
          <li>
            Journaux techniques : 12 mois maximum, à des fins de sécurité et
            de bon fonctionnement du site.
          </li>
        </ul>
      </div>

      <div className="legal-card">
        <h2 className="legal-card-title">Destinataires et sous-traitants</h2>
        <p>
          Vos données ne sont consultées que par les membres du bureau de
          l&apos;association. Pour fonctionner, le site fait appel à des
          prestataires agissant comme sous-traitants : Vercel
          (hébergement du site, États-Unis), Neon (base de données,
          Francfort, Union européenne), Gandi (nom de domaine et messagerie,
          France), MapTiler (fonds de cartes), Stripe (paiement des dons)
          et Umami (mesure d&apos;audience, Union européenne). Aucune donnée
          n&apos;est vendue, louée ou partagée avec des tiers
          à des fins commerciales ou publicitaires.
        </p>
      </div>

      <div className="legal-card">
        <h2 className="legal-card-title">Cookies et mesure d&apos;audience</h2>
        <p>
          Le site ne dépose aucun cookie publicitaire. Il utilise un outil
          de mesure d&apos;audience, Umami, qui bénéficie de l&apos;exemption
          de consentement prévue par l&apos;article 82 de la loi Informatique
          et Libertés : la mesure est strictement limitée à l&apos;audience
          du site, produit des statistiques anonymes (pages vues, pages
          consultées, site référent, type d&apos;appareil, pays), ne suit
          pas votre navigation sur d&apos;autres sites et n&apos;est
          recoupée avec aucune autre donnée. Umami ne dépose aucun cookie :
          les données sont conservées six mois au maximum et ne servent
          qu&apos;à produire ces statistiques. Pour vous y opposer,
          activez le réglage « Do Not Track » de votre navigateur, que
          l&apos;outil respecte. Seuls des cookies techniques de session,
          strictement nécessaires, sont utilisés pour la zone
          d&apos;administration réservée aux membres du bureau.
        </p>
      </div>

      <div className="legal-card">
        <h2 className="legal-card-title">Vos droits</h2>
        <p>
          Vous disposez de droits d&apos;accès, de rectification,
          d&apos;effacement, de limitation, d&apos;opposition et de
          portabilité de vos données personnelles, ainsi que du droit de
          retirer votre consentement à tout moment. Pour les exercer,
          écrivez-nous à{" "}
          <a className="legal-link" href="mailto:contact@cheminsetfontaines.fr">
            contact@cheminsetfontaines.fr
          </a>
          . Si vous estimez, après nous avoir contactés, que vos droits ne
          sont pas respectés, vous pouvez adresser une réclamation à la
          CNIL (
          <a
            className="legal-link"
            href="https://www.cnil.fr"
            target="_blank"
            rel="noopener noreferrer"
          >
            www.cnil.fr
          </a>
          ).
        </p>
      </div>

      <p className="legal-note">
        Consultez aussi nos{" "}
        <Link className="legal-link" href="/fr/mentions-legales">
          mentions légales
        </Link>
        . Politique mise à jour le 1<sup>er</sup> décembre 2026.
      </p>
    </section>
  );
}
