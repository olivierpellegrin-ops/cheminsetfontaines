import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import TraceEditor from "../[id]/editer/trace-editor";
import "../[id]/editer/trace-editor.css";

/**
 * Brique G4 « Nouveau tracé » (spec « cf-spec-editeur-gpx » §13.4, 30/11/2026) :
 * création d'un tracé from scratch — recherche commune/adresse (MapTiler
 * Geocoding, clé existante), fond Plan OSM (le même que l'éditeur : on
 * dessine sur les routes/chemins visibles), dessin point à point, fermeture
 * de boucle — puis entrée directe dans le pipeline au statut SELECTED
 * (liste 2 « Sélectionnés », titre local, décision D3). Après création,
 * l'éditeur du nouveau tracé s'ouvre : tous les modes d'édition (suppression,
 * liaison, insertion) y sont disponibles, et l'itinéraire se crée depuis
 * « Prêts à publier » comme pour un tracé Strava.
 *
 * G6 (30/11/2026) : le même écran accueille l'IMPORT d'un GPX fourni par
 * quelqu'un d'autre (bouton « Importer un GPX… » du panneau) — le seul
 * autre canal d'entrée des tracés est Strava. Le fichier remplit le tracé,
 * se corrige avec tous les outils, puis « Créer le tracé » l'enregistre
 * avec un nouveau nom dans le pipeline habituel.
 */
export default async function NewTracePage() {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  return (
    <TraceEditor
      create
      traceId={null}
      title=""
      maptilerKey={process.env.MAPTILER_KEY ?? ""}
      hasOriginal={false}
      editedAt={null}
    />
  );
}
