"use server";

import { randomUUID } from "crypto";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { decryptToken, stravaRevoke } from "@/lib/strava";

/**
 * Brique S1 : déconnexion Strava — révocation best-effort chez Strava puis
 * suppression définitive des jetons en base. Une reconnexion repassera par
 * la page d'autorisation complète.
 */
export async function disconnectStrava(): Promise<void> {
  const session = await auth();
  if (!session?.user) throw new Error("Non autorisé");

  const cred = await prisma.stravaCredential.findFirst();
  if (!cred) {
    revalidatePath("/admin/traces");
    return;
  }

  try {
    await stravaRevoke(decryptToken(cred.accessToken));
  } catch {
    // Révocation impossible (réseau, jeton déjà expiré...) : la sécurité est
    // assurée par la suppression locale, l'échec n'est pas bloquant.
  }

  await prisma.stravaCredential.delete({ where: { id: cred.id } });
  revalidatePath("/admin/traces");
}

/**
 * Brique G3 — enregistre le GPX édité depuis l'éditeur plein écran.
 * Première sauvegarde : le GPX d'origine part en archive
 * (`gpxOriginalContent`, JAMAIS réécrite ensuite) ; `gpxContent` prend la
 * version éditée (celle servie à l'aperçu [Voir] et au pipeline d'itinéraire
 * S4), `gpxEditedAt` date la sauvegarde.
 */
export async function saveTraceEdit(
  traceId: string,
  gpx: string
): Promise<{ ok: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) throw new Error("Non autorisé");

  const trimmed = gpx.trim();
  if (trimmed.length < 50 || !trimmed.includes("<trkpt")) {
    return { ok: false, error: "GPX invalide : aucun point de trace." };
  }
  if (trimmed.length > 10_000_000) {
    return { ok: false, error: "GPX trop volumineux (plus de 10 Mo)." };
  }

  const trace = await prisma.stravaTrace.findFirst({
    where: {
      id: traceId,
      status: { in: ["SELECTED", "BUFFER"] },
      NOT: { gpxContent: null },
    },
    select: { id: true, gpxContent: true, gpxOriginalContent: true },
  });
  if (!trace?.gpxContent) {
    return { ok: false, error: "Tracé introuvable ou non éditable." };
  }

  await prisma.stravaTrace.update({
    where: { id: trace.id },
    data: {
      gpxContent: trimmed,
      ...(trace.gpxOriginalContent == null
        ? { gpxOriginalContent: trace.gpxContent }
        : {}),
      gpxEditedAt: new Date(),
    },
  });
  revalidatePath("/admin/traces");
  return { ok: true };
}

/**
 * Brique G3 — remet l'original archivé comme version courante. L'archive
 * est conservée (restauration répétable) ; `gpxEditedAt` date le
 * remplacement, comme toute écriture de `gpxContent`.
 */
export async function restoreTraceOriginal(
  traceId: string
): Promise<{ ok: boolean; error?: string }> {
  const session = await auth();
  if (!session?.user) throw new Error("Non autorisé");

  const trace = await prisma.stravaTrace.findFirst({
    where: { id: traceId, NOT: { gpxOriginalContent: null } },
    select: { id: true, gpxOriginalContent: true },
  });
  if (!trace?.gpxOriginalContent) {
    return { ok: false, error: "Aucun original archivé pour ce tracé." };
  }

  await prisma.stravaTrace.update({
    where: { id: trace.id },
    data: {
      gpxContent: trace.gpxOriginalContent,
      gpxEditedAt: new Date(),
    },
  });
  revalidatePath("/admin/traces");
  return { ok: true };
}

/**
 * Brique G4 — création d'un tracé from scratch depuis l'éditeur plein écran
 * (spec « cf-spec-editeur-gpx » §13.4) : le tracé dessiné entre DIRECTEMENT
 * dans le pipeline au statut SELECTED (liste 2 « Sélectionnés », décision
 * D3) avec un titre local (titleSource = local : la synchro Strava ne le
 * touchera jamais). `stravaId` synthétique préfixé « local- » : les ids
 * Strava sont numériques, aucune collision possible, et la synchronisation
 * (qui matche sur stravaId) ignore ces lignes. Distance/D+ sont calculées
 * côté client sur les points dessinés (haversine, seuil 3 m — mêmes
 * métriques que le viewer) ; l'altitude des points dessinés étant nulle,
 * le D+ d'un tracé créé vaut 0 tant qu'il n'est pas édité.
 */
export async function createTraceFromScratch(
  title: string,
  gpx: string,
  distanceM: number | null,
  elevDiffM: number | null
): Promise<{ ok: boolean; traceId?: string; error?: string }> {
  const session = await auth();
  if (!session?.user) throw new Error("Non autorisé");

  const t = title.trim();
  if (t.length < 1 || t.length > 120) {
    return { ok: false, error: "Titre obligatoire (120 caractères max)." };
  }
  const trimmed = gpx.trim();
  if (trimmed.length < 50 || !trimmed.includes("<trkpt")) {
    return { ok: false, error: "GPX invalide : aucun point de trace." };
  }
  if (trimmed.length > 10_000_000) {
    return { ok: false, error: "GPX trop volumineux (plus de 10 Mo)." };
  }
  const num = (v: number | null) =>
    v != null && Number.isFinite(v) ? v : null;

  const trace = await prisma.stravaTrace.create({
    data: {
      stravaId: `local-${randomUUID()}`,
      stravaTitle: t,
      localTitle: t,
      titleSource: "local",
      sportType: "Hike",
      startTime: new Date(),
      distanceM: num(distanceM),
      elevDiffM: num(elevDiffM),
      status: "SELECTED",
      gpxContent: trimmed,
      gpxFetchedAt: new Date(),
    },
    select: { id: true },
  });
  revalidatePath("/admin/traces");
  return { ok: true, traceId: trace.id };
}
