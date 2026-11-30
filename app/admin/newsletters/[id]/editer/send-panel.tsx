"use client";

import { useActionState, useEffect, useRef, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  sendNewsletterToSubscribers,
  type NlSendState,
} from "@/app/actions/admin-newsletters";

/**
 * Panneau « Envoi réel » (brique N4, spec §6.3) : le bouton Envoyer aux
 * souscripteurs, gardé par le test d'envoi (à jour sur la version des
 * blocs courante) et le statut « prêt » — les gardes définitives vivent
 * dans l'action serveur, ce panneau n'affiche que des indications.
 *
 * Reprise automatique : l'action traite les destinataires PAR LOTS avec
 * un budget temps ; tant qu'il reste des destinataires (state.done à
 * false), le panneau RELANCE l'action tout seul — les destinataires déjà
 * traités (outbox sent/skipped du numéro) sont sautés d'office, un envoi
 * interrompu reprend où il s'était arrêté (pas de cron en Vercel Hobby).
 * À la fin, la page est rafraîchie : le badge passe « envoyée » et le
 * numéro entre dans l'archive publique.
 */
export default function SendPanel({
  id,
  status,
  testUpToDate,
  smtpConfigured,
  subscriberCount,
}: {
  id: string;
  status: string;
  testUpToDate: boolean;
  smtpConfigured: boolean;
  subscriberCount: number;
}) {
  const [state, onSend, sending] = useActionState(sendNewsletterToSubscribers, null);
  const formRef = useRef<HTMLFormElement>(null);
  const startedRef = useRef(false);
  const router = useRouter();

  // Confirmation AVANT le premier envoi uniquement : les relances de
  // reprise partent sans nouvelle confirmation (c'est le même envoi).
  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    if (!startedRef.current) {
      const ok = window.confirm(
        "Envoyer ce numéro aux " + subscriberCount + " souscripteur(s) inscrit(s) ?\n\n" +
          "Chaque e-mail porte son lien de désinscription individuel. Le passage " +
          "en « envoyée » est définitif : le numéro sera publié dans l'archive " +
          "publique et ne sera plus modifiable."
      );
      if (!ok) {
        e.preventDefault();
        return;
      }
      startedRef.current = true;
    }
  };

  // Reprise automatique tant qu'il reste des destinataires.
  useEffect(() => {
    if (state?.ok && !state.done && !sending) {
      const t = setTimeout(() => formRef.current?.requestSubmit(), 1500);
      return () => clearTimeout(t);
    }
  }, [state, sending]);

  // Envoi terminé : rafraîchir la page (badge « envoyée », archive).
  useEffect(() => {
    if (state?.ok && state.done) router.refresh();
  }, [state, router]);

  if (status === "valide_envoyee" || (status === "archivee")) {
    return (
      <p className="cf-nl__hint">
        Ce numéro a déjà été envoyé : l&apos;archive publique le montre.
      </p>
    );
  }

  const canSend = status === "pret" && testUpToDate && smtpConfigured && subscriberCount > 0;

  return (
    <form ref={formRef} action={onSend} onSubmit={handleSubmit}>
      <input type="hidden" name="id" value={id} />
      <button
        type="submit"
        disabled={sending || !canSend}
        className="cf-nl__send-btn"
      >
        {sending
          ? "Envoi en cours…"
          : "Envoyer aux " + subscriberCount + " souscripteur(s)"}
      </button>
      <p className="cf-nl__hint">
        {status !== "pret"
          ? "Le numéro doit d'abord être « prêt » (relecture terminée)."
          : !testUpToDate
            ? "Le test d'envoi est absent ou obsolète : envoyez un test, il valide cette version des blocs."
            : !smtpConfigured
              ? "SMTP non configuré : en local lancez Mailpit (docker compose), en prod posez les variables SMTP Gandi (docs/SECRETS.md)."
              : subscriberCount === 0
                ? "Aucun souscripteur inscrit pour l'instant."
                : "Envoi par lots avec reprise : les destinataires déjà traités sont sautés si la tournée est interrompue."}
      </p>
      {state && (
        <p role="status" className="cf-nl__hint">
          {state.message}
        </p>
      )}
    </form>
  );
}
