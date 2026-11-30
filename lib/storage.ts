import { mkdir, writeFile, readFile, rename, unlink } from "node:fs/promises";
import path from "node:path";
import { put, del } from "@vercel/blob";

/**
 * Brique « stockage prod » : abstraction d'écriture des médias du
 * back-office (GPX, photo principale, capture viewer, photos d'album).
 *
 * Le FS de Vercel est en LECTURE SEULE à l'exécution : les uploads qui
 * écrivaient dans public/ échouaient en production. Deux backends :
 *
 *  - LOCAL (défaut, dev sans Vercel) : écriture dans public/ comme avant,
 *    vérification de l'écriture conservée (règle incident globals.css) ;
 *  - BLOB (production, quand BLOB_READ_WRITE_TOKEN est présent dans
 *    l'environnement) : Vercel Blob, chemins déterministes
 *    (gpx/<slug>.gpx, images/routes/<fichier>) pour que le renommage de
 *    slug fonctionne, accès public, URL absolue stockée en base.
 *
 * Toutes les URL gérées commencent par "/" (fichier local sous public/)
 * ou par https et vivent sur un store Blob du projet (.public.blob.
 * vercel-storage.com). Les URL externes (framerusercontent…) ne sont
 * JAMAIS gérées par ce module (routes Framer historiques).
 */

export type AssetKind = "gpx" | "image";

/** true quand le stockage Vercel Blob est actif (prod Vercel). */
export function isBlobMode(): boolean {
  return !!process.env.BLOB_READ_WRITE_TOKEN;
}

const gpxDir = () => path.join(process.cwd(), "public", "gpx");
const imgDir = () => path.join(process.cwd(), "public", "images", "routes");

const dirOf = (kind: AssetKind) => (kind === "gpx" ? gpxDir() : imgDir());
const publicPathOf = (kind: AssetKind, filename: string) =>
  kind === "gpx" ? `/gpx/${filename}` : `/images/routes/${filename}`;
const blobPathnameOf = (kind: AssetKind, filename: string) =>
  kind === "gpx" ? `gpx/${filename}` : `images/routes/${filename}`;

/**
 * true si l'URL est un média GÉRÉ par nos backends (fichier local sous
 * public/ OU blob du store du projet). false = externe (Framer…), à ne
 * jamais supprimer/déplacer.
 */
export function isManagedAsset(url: string | null | undefined): url is string {
  if (!url) return false;
  return (
    url.startsWith("/gpx/") ||
    url.startsWith("/images/routes/") ||
    isBlobUrl(url)
  );
}

/** true si l'URL pointe vers le store Blob du projet. */
export function isBlobUrl(url: string): boolean {
  return url.startsWith("https://") && url.includes(".public.blob.vercel-storage.com/");
}

/**
 * Écrit un média et retourne l'URL à stocker en base :
 * chemin public relatif en local, URL Blob absolue en mode Blob.
 * Vérifie l'octet écrit en local (règle incident globals.css) ;
 * en Blob, put() est atomique et retourne l'URL finale.
 */
export async function putAsset(
  kind: AssetKind,
  filename: string,
  buf: Buffer,
  contentType: string
): Promise<string> {
  if (isBlobMode()) {
    try {
      const r = await put(blobPathnameOf(kind, filename), buf, {
        access: "public",
        addRandomSuffix: false,
        // Un réessai après un échec partiel (ex. capture refusée) doit
        // pouvoir réécrire le même chemin déterministe, de même qu'un
        // remplacement de photo sur un slug existant (vécu 30/11 :
        // « This blob already exists » sur gpx/telethon-2026-saxo.gpx).
        allowOverwrite: true,
        contentType,
      });
      return r.url;
    } catch (e) {
      throw new Error(`Stockage Blob : impossible d'écrire ${filename} (${(e as Error).message}).`);
    }
  }
  const dir = dirOf(kind);
  await mkdir(dir, { recursive: true });
  const abs = path.join(dir, filename);
  await writeFile(abs, buf);
  const wrote = await readFile(abs);
  if (wrote.length !== buf.length) {
    throw new Error(`Écriture incomplète de ${filename} sur le disque. Réessayez.`);
  }
  return publicPathOf(kind, filename);
}

/** Type MIME des fichiers selon leur extension (Blob exige un contentType propre). */
export function mimeOf(filename: string): string {
  const ext = (filename.match(/\.([a-z0-9]+)$/i)?.[1] ?? "").toLowerCase();
  switch (ext) {
    case "gpx":
    case "xml":
      return "application/gpx+xml";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    default:
      return "application/octet-stream";
  }
}

/**
 * Supprime un média géré (local OU blob). Ne fait rien pour une URL
 * externe (Framer) ou inexistante — silencieux sur ENOENT local.
 */
export async function deleteAsset(url: string): Promise<void> {
  if (isBlobUrl(url)) {
    try {
      await del(url);
    } catch (e) {
      throw new Error(`Stockage Blob : impossible de supprimer ${path.basename(url)} (${(e as Error).message}).`);
    }
    return;
  }
  if (url.startsWith("/gpx/") || url.startsWith("/images/routes/")) {
    // le préfixe public/ n'est PAS dans l'URL stockée en base
    const abs = path.join(process.cwd(), "public", url);
    try {
      await unlink(abs);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
        throw new Error(`Impossible de supprimer ${path.basename(url)} sur le disque.`);
      }
    }
  }
}

/**
 * Déplace/renomme un média géré. Retourne la NOUVELLE URL (à rebaser
 * en base par l'appelant — les photos d'album et la photo principale
 * portent leur URL en colonne). Fichier local absent = silencieux.
 * Un renommage Blob = copie (fetch) + écriture + suppression : les
 * fichiers du chantier sont ≤ 10 Mo, l'opération reste rapide.
 */
export async function moveAsset(
  oldUrl: string,
  newKind: AssetKind,
  newFilename: string
): Promise<string> {
  if (isBlobUrl(oldUrl)) {
    const r = await fetch(oldUrl);
    if (!r.ok) {
      throw new Error(`Stockage Blob : impossible de relire ${path.basename(oldUrl)} pour le renommer.`);
    }
    const buf = Buffer.from(await r.arrayBuffer());
    const url = await putAsset(newKind, newFilename, buf, mimeOf(newFilename));
    await deleteAsset(oldUrl);
    return url;
  }
  const oldAbs = path.join(process.cwd(), "public", oldUrl);
  const newAbs = path.join(dirOf(newKind), newFilename);
  await mkdir(dirOf(newKind), { recursive: true });
  try {
    await rename(oldAbs, newAbs);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new Error(`Impossible de renommer ${path.basename(oldUrl)} sur le disque.`);
    }
  }
  return publicPathOf(newKind, newFilename);
}
