"use client";

import {
  deleteNewsletterDraft,
  duplicateNewsletter,
  internalizeNewsletter,
} from "@/app/actions/admin-newsletters";

/**
 * Actions par ligne de la liste des numéros (brique N3 + retour Olivier
 * du 25/11) : « Dupliquer » copie la conception dans un brouillon neuf
 * (newsletter exceptionnelle — permis aussi sur un numéro déjà envoyé
 * pour reprendre une conception) ; la suppression RGPD ne concerne que
 * les numéros NON envoyés (l'outbox du numéro est nettoyée avec lui) ;
 * les numéros déjà envoyés ou archivés sont conservés.
 *
 * Internalisation (30/11) : un ancien numéro Mailchimp (lien externe)
 * peut recevoir ses blocs internes (modèle août ou septembre 2026) —
 * son bouton « Lire » bascule alors vers l'archive du site et le compte
 * Mailchimp peut être fermé sans lien mort. Le bouton reste disponible
 * sur un numéro déjà internalisé mais jamais envoyé (ré-injection des
 * blocs, par exemple après un mauvais choix de modèle).
 */
export default function NewsletterRowActions({
  newsletterId,
  sent,
  internalisable,
}: {
  newsletterId: string;
  sent: boolean;
  internalisable: boolean;
}) {
  return (
    <>
      <form action={duplicateNewsletter}>
        <input type="hidden" name="id" value={newsletterId} />
        <button type="submit" className="cf-admin__row-toggle">
          Dupliquer
        </button>
      </form>
      {internalisable && (
        <form
          action={internalizeNewsletter}
          onSubmit={(e) => {
            if (
              !window.confirm(
                "Injecter les blocs du modèle choisi dans ce numéro ?\n\n" +
                  "Le numéro reçoit les blocs (août ou septembre 2026), passe en statut " +
                  "« archivée » et son bouton « Lire la newsletter » pointera vers " +
                  "l\u2019archive du site. Les blocs restent retouchables dans l\u2019éditeur " +
                  "et l\u2019opération peut être rejouée."
              )
            ) {
              e.preventDefault();
            }
          }}
        >
          <input type="hidden" name="id" value={newsletterId} />
          <select
            name="modele"
            className="cf-nl__internalize-select"
            aria-label="Modèle de blocs à injecter"
          >
            <option value="aout">blocs août 2026</option>
            <option value="septembre">blocs septembre 2026</option>
          </select>
          <button type="submit" className="cf-admin__row-toggle">
            Internaliser
          </button>
        </form>
      )}
      {!sent && (
        <form
          action={deleteNewsletterDraft}
          onSubmit={(e) => {
            if (
              !window.confirm(
                "Supprimer définitivement ce numéro de newsletter ?\n\n" +
                  "Les blocs, le snapshot et les essais envoyés (outbox) seront effacés. Action irréversible."
              )
            ) {
              e.preventDefault();
            }
          }}
        >
          <input type="hidden" name="id" value={newsletterId} />
          <button type="submit" className="cf-admin__row-delete">
            Supprimer
          </button>
        </form>
      )}
    </>
  );
}
