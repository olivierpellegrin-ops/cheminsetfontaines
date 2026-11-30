/**
 * Brique G5 « aimant routier » (spec cf-spec-editeur-gpx §13.2, décision D2
 * du 30/11/2026) : coller les tronçons NOUVELLEMENT DESSINÉS (liaison,
 * insertion, création) au réseau OSM via des moteurs PUBLICS — Valhalla
 * (coûting piéton, instance FOSSGIS) puis OSRM Match en repli — zéro clé,
 * zéro inscription, zéro dépendance npm (simple fetch). Les moteurs sont
 * best-effort : tout échec (réseau, 4xx/5xx, délai) dégrade en segment
 * droit + message dans l'éditeur, JAMAIS bloquant (règle spec E4/D2).
 *
 * E4 : l'aimant ne s'applique JAMAIS au tracé enregistré — les données
 * collectées font foi ; suppression et simplification ne sont pas
 * « magnétisées ». Les points d'ancrage de l'appellant ne sont jamais
 * déplacés : seuls des points INTERMÉDIAIRES (le chemin réel entre les
 * deux extrémités) sont ajoutés.
 */

/** Position géographique minimale (lat/lng en degrés WGS84). */
export interface LatLng {
  lat: number;
  lng: number;
}

export interface RouterEngine {
  readonly name: string;
  /**
   * Chemin réseau complet entre deux points (extrémités incluses, snapped
   * au réseau), ou null si le moteur échoue — best-effort, jamais levé.
   */
  routeBetween(a: LatLng, b: LatLng): Promise<LatLng[] | null>;
}

/** Délai maximum d'un appel moteur : au-delà, on dégrade en segment droit. */
const ENGINE_TIMEOUT_MS = 6000;

/** Fetch JSON best-effort avec délai : null sur tout échec, jamais levé. */
async function fetchJson(url: string, init?: RequestInit): Promise<unknown> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ENGINE_TIMEOUT_MS);
  try {
    const res = await fetch(url, init);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Décodage « polyline » flexible-précision de Valhalla (facteur 1e-6 pour
 * la précision 6 des shapes de /route). Delta-encoded 5 bits par étape.
 */
function decodePolyline6(encoded: string): LatLng[] {
  const points: LatLng[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b: number;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dLat = result & 1 ? ~(result >>> 1) : result >>> 1;
    lat += dLat / 1e6;
    result = 0;
    shift = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    const dLng = result & 1 ? ~(result >>> 1) : result >>> 1;
    lng += dLng / 1e6;
    points.push({ lat, lng });
  }
  return points;
}

/**
 * Moteur 1 (D2) : Valhalla public FOSSGIS, coûting PIÉTON — le seul profil
 * qui suit les sentiers et chemins de randonnée. POST /route entre les
 * deux extrémités : la réponse trip.legs[].shape (polylignes 1e-6
 * concaténées) EST le chemin réseau dessiné.
 */
class ValhallaEngine implements RouterEngine {
  readonly name = "Valhalla (piéton)";

  async routeBetween(a: LatLng, b: LatLng): Promise<LatLng[] | null> {
    const data = (await fetchJson("https://valhalla1.openstreetmap.de/route", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        costing: "pedestrian",
        locations: [
          { lat: a.lat, lon: a.lng },
          { lat: b.lat, lon: b.lng },
        ],
      }),
    })) as
      | { trip?: { legs?: { shape?: string }[] }; status_code?: number }
      | null;
    const legs = data?.trip?.legs ?? [];
    if (legs.length === 0) return null;
    const path: LatLng[] = [];
    for (const leg of legs) {
      if (typeof leg.shape !== "string" || leg.shape.length === 0) continue;
      for (const p of decodePolyline6(leg.shape)) {
        const prev = path[path.length - 1];
        if (
          prev &&
          Math.abs(prev.lat - p.lat) <= 1e-9 &&
          Math.abs(prev.lng - p.lng) <= 1e-9
        ) {
          continue; // recoller les jambes sans doublon au point de jonction
        }
        path.push(p);
      }
    }
    return path.length >= 2 ? path : null;
  }
}

/**
 * Moteur 2 (repli, D2) : OSRM Match sur le serveur de démonstration public.
 * Ce serveur ne propose que le profil voiture : moins fidèle aux sentiers
 * que Valhalla pédestre, mais un repli meilleur qu'un segment droit.
 * OpenRouteService (clé gratuite, profil piéton) reste documenté en dernier
 * recours (spec §13.2) si les deux moteurs publics s'arrêtaient.
 */
class OsrmEngine implements RouterEngine {
  readonly name = "OSRM Match";

  async routeBetween(a: LatLng, b: LatLng): Promise<LatLng[] | null> {
    const url =
      `https://router.project-osrm.org/match/v1/driving/` +
      `${a.lng.toFixed(6)},${a.lat.toFixed(6)};${b.lng.toFixed(6)},${b.lat.toFixed(6)}` +
      `?overview=full&geometries=geojson`;
    const data = (await fetchJson(url)) as
      | {
          code?: string;
          matchings?: { geometry?: { coordinates?: unknown } }[];
        }
      | null;
    const coords = data?.matchings?.[0]?.geometry?.coordinates;
    if (data?.code !== "Ok" || !Array.isArray(coords)) return null;
    const path: LatLng[] = [];
    for (const c of coords) {
      if (
        !Array.isArray(c) ||
        typeof c[0] !== "number" ||
        typeof c[1] !== "number"
      ) {
        continue;
      }
      path.push({ lng: c[0], lat: c[1] });
    }
    return path.length >= 2 ? path : null;
  }
}

const ENGINES: RouterEngine[] = [new ValhallaEngine(), new OsrmEngine()];

function sameAs(p: LatLng, q: LatLng): boolean {
  return Math.abs(p.lat - q.lat) <= 1e-6 && Math.abs(p.lng - q.lng) <= 1e-6;
}

/**
 * Aimant entre deux points : essaye les moteurs DANS L'ORDRE (Valhalla puis
 * OSRM, D2). Renvoie les points INTERMÉDIAIRES du chemin réseau (sans les
 * extrémités : l'appellant garde ses points d'ancrage, jamais déplacés),
 * ou null si tous les moteurs échouent → l'appellant dégrade en segment
 * droit avec un message (jamais bloquant).
 */
export async function magnetBetween(
  a: LatLng,
  b: LatLng
): Promise<{ engine: string; intermediates: LatLng[] } | null> {
  for (const engine of ENGINES) {
    const path = await engine.routeBetween(a, b);
    if (!path) {
      console.warn(`[aimant routier] ${engine.name} indisponible, repli…`);
      continue;
    }
    const intermediates = path.filter(
      (p) => !sameAs(p, a) && !sameAs(p, b)
    );
    return { engine: engine.name, intermediates };
  }
  return null;
}
