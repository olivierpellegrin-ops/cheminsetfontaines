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
