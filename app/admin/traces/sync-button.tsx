"use client";

import { useFormStatus } from "react-dom";
import { syncStrava } from "@/app/actions/admin-traces-sync";

/**
 * « Synchroniser maintenant » avec état visuel (demande d'Olivier, 9/12) :
 * pendant que la server action interroge Strava, le bouton passe en ORANGE
 * CLIGNOTANT (`.cf-traces__bar-btn--syncing`) et se désactive (interdit le
 * double-clic), puis redevient vert normal au retour du bilan — le message
 * flash de la page (« Synchro terminée : … ») confirme la fin.
 */
function SyncSubmit() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      className={"cf-traces__bar-btn" + (pending ? " cf-traces__bar-btn--syncing" : "")}
      disabled={pending}
    >
      {pending ? "Synchronisation…" : "Synchroniser maintenant"}
    </button>
  );
}

export default function SyncButton() {
  return (
    <form action={syncStrava}>
      <SyncSubmit />
    </form>
  );
}
