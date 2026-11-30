import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import TraceEditor from "./trace-editor";
import "./trace-editor.css";

/**
 * Brique G1 « Éditeur de tracés GPX » (spec « cf-spec-editeur-gpx » du
 * 30/11/2026) : page PLEIN ÉCRAN d'édition d'un tracé (listes « Sélectionnés »
 * et « Prêts à publier » — le GPX doit exister en base, statuts SELECTED/BUFFER).
 *
 * Le GPX est servi par la route admin existante `/api/admin/traces/<id>/gpx`
 * et parsé EN LOCAL dans le navigateur : rien ne quitte la machine sauf les
 * tuiles de carte (règle chantier, spec §4.1). G1 = sélection de points,
 * suppression avec reconnexion automatique, undo/redo, recadrage, métriques
 * recalculées ; l'enregistrement en base arrive avec la brique G3 (spec §6).
 */
export default async function EditTracePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const { id } = await params;
  // Garde serveur : tracé existant, éditable, et GPX bien présent en base.
  // (NOT: { gpxContent: null } évite de charger le GPX ici — l'éditeur le
  // lit par la route admin dédiée, comme le fait l'aperçu [Voir] de S3.)
  const trace = await prisma.stravaTrace.findFirst({
    where: { id, status: { in: ["SELECTED", "BUFFER"] }, NOT: { gpxContent: null } },
    select: { id: true, localTitle: true, gpxEditedAt: true },
  });
  if (!trace) redirect("/admin/traces");

  // G3 : l'archive éventuelle est testée par comptage — jamais de gros
  // payload (gpxOriginalContent peut peser plusieurs Mo) dans la page.
  const archived = await prisma.stravaTrace.count({
    where: { id: trace.id, NOT: { gpxOriginalContent: null } },
  });

  return (
    <TraceEditor
      traceId={trace.id}
      title={trace.localTitle}
      maptilerKey={process.env.MAPTILER_KEY ?? ""}
      hasOriginal={archived > 0}
      editedAt={trace.gpxEditedAt}
    />
  );
}
