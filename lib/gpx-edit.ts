/**
 * Brique G1 « Éditeur de tracés GPX » (spec « cf-spec-editeur-gpx » du
 * 30/11/2026). Utilitaires client de l'éditeur :
 *
 * - parsing GPX 1.1 -> points, en conservant les métadonnées <ele>/<time>
 *   TELLES QUELLES (règle spec §4.3 : la suppression retire des points,
 *   elle ne reformate jamais ceux qui restent) ;
 * - sérialisation points -> GPX 1.1, même gabarit que le générateur serveur
 *   `lib/strava-gpx.ts` (creator, un seul <trk><trkseg>) ;
 * - métriques (haversine + D+/D- seuil 3 m) : même logique que le viewer
 *   `gpx-preview.tsx`, dupliquée volontairement ici pour ne pas embarquer
 *   le composant viewer entier dans le bundle de l'éditeur.
 *
 * Tout se joue dans le navigateur : le GPX ne quitte jamais la machine
 * (seules les tuiles de carte sont demandées à MapTiler).
 */

/** Un point de trace éditable. */
export interface EditPoint {
  lat: number;
  lng: number;
  /** Altitude brute du GPX (m), null si absente. */
  ele: number | null;
  /** <time> brute (chaîne d'origine, jamais reformatée ni re-datable). */
  time: string | null;
}

/** Résultat du parsing d'un GPX. */
export interface ParsedTrace {
  name: string;
  points: EditPoint[];
}

/** Métriques recalculées après chaque édition (spec §4.3). */
export interface EditMetrics {
  distanceKm: number;
  gainM: number;
  lossM: number;
}

/** Seuil anti-bruit du dénivelé (m), identique au viewer GPX. */
const ELEV_NOISE_THRESHOLD = 3;

function childText(el: Element, tag: string): string | null {
  const ns = el.getElementsByTagNameNS("*", tag);
  const found = ns.length > 0 ? ns[0] : el.getElementsByTagName(tag)[0];
  const text = found?.textContent;
  return text && text.trim() ? text.trim() : null;
}

function numOrNull(value: string | null): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/**
 * Parse un GPX 1.1 : tous les <trkpt> du document dans l'ordre (nos traces
 * ont un seul <trkseg> ; si un GPX extérieur en avait plusieurs, les points
 * sont concaténés dans l'ordre du document). Le nom vient du premier <trk>.
 */
export function parseGpxPoints(xml: string): ParsedTrace {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror")) {
    throw new Error("Fichier GPX illisible (XML invalide).");
  }
  const nsPts = doc.getElementsByTagNameNS("*", "trkpt");
  const nodes = nsPts.length > 0 ? nsPts : doc.getElementsByTagName("trkpt");
  const points: EditPoint[] = [];
  for (let i = 0; i < nodes.length; i++) {
    const el = nodes[i];
    const lat = numOrNull(el.getAttribute("lat"));
    const lng = numOrNull(el.getAttribute("lon"));
    if (lat == null || lng == null) continue;
    points.push({
      lat,
      lng,
      ele: numOrNull(childText(el, "ele")),
      time: childText(el, "time"),
    });
  }
  if (points.length < 2) {
    throw new Error("Aucune trace exploitable : moins de 2 points.");
  }
  const nsTrks = doc.getElementsByTagNameNS("*", "trk");
  const trk = nsTrks.length > 0 ? nsTrks[0] : doc.getElementsByTagName("trk")[0];
  const name = (trk ? childText(trk, "name") : null) ?? "Tracé";
  return { name, points };
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const la1 = (a.lat * Math.PI) / 180;
  const la2 = (b.lat * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Distance + D+/D- recalculés sur les points restants (même règle 3 m que le viewer). */
export function computeEditMetrics(points: EditPoint[]): EditMetrics {
  let distanceKm = 0;
  let gainM = 0;
  let lossM = 0;
  let refEle = points.length > 0 ? (points[0].ele ?? 0) : 0;
  for (let i = 1; i < points.length; i++) {
    distanceKm += haversineKm(points[i - 1], points[i]);
    const ele = points[i].ele ?? refEle;
    const d = ele - refEle;
    if (Math.abs(d) >= ELEV_NOISE_THRESHOLD) {
      if (d > 0) gainM += d;
      else lossM += -d;
      refEle = ele;
    }
  }
  return { distanceKm, gainM, lossM };
}

function xmlEscape(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

/**
 * Sérialise les points en GPX 1.1 (même gabarit que lib/strava-gpx.ts :
 * une seule trace titrée, un seul segment — le tracé édité est continu par
 * construction, spec E1). <ele> à 1 décimale, <time> recopiée telle quelle.
 */
export function pointsToGpx(points: EditPoint[], name: string): string {
  const rows = points.map((p) => {
    let pt = `    <trkpt lat="${p.lat.toFixed(6)}" lon="${p.lng.toFixed(6)}">`;
    if (p.ele != null) pt += `<ele>${p.ele.toFixed(1)}</ele>`;
    if (p.time) pt += `<time>${xmlEscape(p.time)}</time>`;
    pt += "</trkpt>";
    return pt;
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="Chemins et Fontaines" xmlns="http://www.topografix.com/GPX/1/1">',
    "<trk>",
    `  <name>${xmlEscape(name)}</name>`,
    "  <trkseg>",
    ...rows,
    "  </trkseg>",
    "</trk>",
    "</gpx>",
    "",
  ].join("\n");
}
