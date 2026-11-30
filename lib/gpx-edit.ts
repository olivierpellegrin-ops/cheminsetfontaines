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
 * G5 (D5) — distance perpendiculaire d'un point à un segment, EN MÈTRES
 * (projection locale plate : latitude de référence au milieu du segment).
 */
function perpDistanceM(
  p: { lat: number; lng: number },
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const mPerDegLat = 111_320;
  const lat0 = ((a.lat + b.lat) / 2) * (Math.PI / 180);
  const mPerDegLng = 111_320 * Math.cos(lat0);
  const ax = a.lng * mPerDegLng;
  const ay = a.lat * mPerDegLat;
  const bx = b.lng * mPerDegLng;
  const by = b.lat * mPerDegLat;
  const px = p.lng * mPerDegLng;
  const py = p.lat * mPerDegLat;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - ax, py - ay);
  let t = ((px - ax) * dx + (py - ay) * dy) / len2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * G5 (D5) — Douglas-Peucker MAISON (~30 lignes, jamais de dépendance) :
 * garde les points qui s'écartent du fil droit de plus de `tolM` mètres.
 * MANUEL uniquement (curseur + aperçu + undo dans l'éditeur, jamais
 * automatique). Les points conservés gardent leurs <ele>/<time> tels quels
 * (c'est une suppression de points, pas un reformatage — spec §4.3).
 *
 * Boucle (premier point ≈ dernier) : la corde [premier, dernier] est
 * dégénérée, on scinde à la demi-boucle (point le plus éloigné du départ)
 * et on simplifie chaque moitié indépendamment.
 */
export function simplifyPoints(points: EditPoint[], tolM: number): EditPoint[] {
  if (points.length < 3 || tolM <= 0) return points.slice();
  const first = points[0];
  const last = points[points.length - 1];
  const isLoop =
    Math.abs(first.lat - last.lat) <= 1e-6 &&
    Math.abs(first.lng - last.lng) <= 1e-6;

  /** Douglas-Peucker de la plage [i, j] (bornes toujours conservées). */
  const dpRange = (i: number, j: number): EditPoint[] => {
    const keep = new Map<number, boolean>();
    keep.set(i, true);
    keep.set(j, true);
    const stack: [number, number][] = [[i, j]];
    while (stack.length > 0) {
      const [lo, hi] = stack.pop() as [number, number];
      if (hi - lo < 2) continue;
      let maxD = -1;
      let idx = -1;
      for (let k = lo + 1; k < hi; k++) {
        const d = perpDistanceM(points[k], points[lo], points[hi]);
        if (d > maxD) {
          maxD = d;
          idx = k;
        }
      }
      if (maxD > tolM) {
        keep.set(idx, true);
        stack.push([lo, idx], [idx, hi]);
      }
    }
    const out: EditPoint[] = [];
    for (let k = i; k <= j; k++) if (keep.get(k)) out.push(points[k]);
    return out;
  };

  if (!isLoop) return dpRange(0, points.length - 1);

  // Boucle : scinder au point le plus éloigné du départ (projection locale
  // plate, même approximation que perpDistanceM).
  const mPerDegLat = 111_320;
  const lat0 = first.lat * (Math.PI / 180);
  const mPerDegLng = 111_320 * Math.cos(lat0);
  let far = 1;
  let farD = -1;
  for (let k = 1; k < points.length - 1; k++) {
    const d = Math.hypot(
      (points[k].lng - first.lng) * mPerDegLng,
      (points[k].lat - first.lat) * mPerDegLat
    );
    if (d > farD) {
      farD = d;
      far = k;
    }
  }
  const firstHalf = dpRange(0, far);
  const secondHalf = dpRange(far, points.length - 1).slice(1);
  const merged = [...firstHalf, ...secondHalf];
  // Boucle fermée : garder la fermeture (dernier ≈ premier) même si Douglas-
  // Peucker à plat sur chaque moitié la conserve — sinon la refermer.
  const f = merged[0];
  const l = merged[merged.length - 1];
  if (
    merged.length >= 2 &&
    (Math.abs(f.lat - l.lat) > 1e-6 || Math.abs(f.lng - l.lng) > 1e-6)
  ) {
    merged.push({ lat: f.lat, lng: f.lng, ele: f.ele, time: f.time });
  }
  return merged;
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
