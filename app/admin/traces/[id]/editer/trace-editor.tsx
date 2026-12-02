"use client";

import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import * as maplibregl from "maplibre-gl";
// MapLibre v6 : bundle ESM-only + worker à déclarer explicitement pour les bundlers (Next.js)
maplibregl.setWorkerUrl(
  new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString()
);
import "maplibre-gl/dist/maplibre-gl.css";
import {
  computeEditMetrics,
  parseGpxPoints,
  pointsToGpx,
  simplifyPoints,
  type EditPoint,
} from "@/lib/gpx-edit";
import { magnetBetween } from "@/lib/router-engine";
import {
  createTraceFromScratch,
  restoreTraceOriginal,
  saveTraceEdit,
} from "@/app/actions/admin-traces";

/**
 * Éditeur de tracés GPX — brique G1 (spec « cf-spec-editeur-gpx », 30/11/2026).
 *
 * PLEIN VIEWPORT (E5) : la page se fixe au-dessus de l'interface admin et la
 * carte occupe tout l'écran ; la surface de travail utile vient du zoom
 * (z 13 → 22) et du pan, pas d'un canevas de taille fixe.
 *
 * E1 — suppression avec reconnexion AUTOMATIQUE : le tracé EST la ligne
 * reliant les points ordonnés restants, la reconnexion est donc garantie par
 * construction, aucune interruption possible.
 *
 * Robustesse « carte blanche » (30/11) : la carte n'est construite qu'une
 * fois le conteneur réellement dimensionné (polling > 10 px) — cadrer sur
 * un conteneur écrasé produit un zoom dégénéré, donc un écran uni. Le
 * layout vital du conteneur est de plus en style inline (une règle CSS
 * peut disparaître en cours de session en dev) et un ResizeObserver
 * réaligne le canvas à tout changement de taille.
 *
 * Sélection : clic point à point (mode Point) ou rectangle dessiné à la
 * souris (mode Rectangle, ou Maj+clic-glisser) — indispensable pour les
 * piétinements qui font des dizaines de points d'affilée. Undo/redo complet
 * (Ctrl+Z / Ctrl+Y), métriques recalculées en direct.
 *
 * E2 — reconstitution (G2) : mode Liaison (prolonger le tracé depuis une
 * extrémité, puis fermer la boucle — le point de fermeture duplique les
 * coordonnées du départ) et mode Insertion (dessiner de nouveaux points
 * ENTRE deux points voisins). Les points dessinés n'ont ni <ele> ni <time> :
 * le sérialiseur les omet proprement. Une série dessinée = UNE étape d'undo.
 * G3 a livré l'enregistrement en base (Enregistrer / Restaurer l'original).
 *
 * G4 — création from scratch (page /admin/traces/nouveau, create = true) :
 * recherche commune/adresse (MapTiler Geocoding, clé existante), dessin
 * point à point (mode Dessin), fermeture de boucle ; « Créer le tracé »
 * fait entrer le tracé dans le pipeline au statut SELECTED (titre local,
 * décision D3 des specs) puis ouvre l'éditeur du nouveau tracé.
 *
 * G5 — aimant routier (décision D2) : les tronçons DESSINÉS (Liaison,
 * Insertion, création) collent aux chemins du réseau OSM via les moteurs
 * publics Valhalla (piéton) puis OSRM (interface RouterEngine, lib/
 * router-engine.ts), best-effort — jamais bloquant, jamais sur le tracé
 * enregistré (E4 : les données collectées font foi) ; les clics dessinés
 * passent par une file (réponses asynchrones ordonnées) et un jeton de
 * série annulé par Échap/changement de mode. Outil « Simplifier » (D5) :
 * Douglas-Peucker maison, manuel, curseur, aperçu pointillé ochre, une
 * application = une étape d'undo.
 *
 * G6 — import d'un GPX dans « Nouveau tracé » : les traces fournies par
 * quelqu'un d'autre (fichier du disque, hors Strava) entrent par le bouton
 * « Importer un GPX… » ; les points remplissent le tracé (altitude et
 * heures conservées), le titre se pré-remplit depuis le nom du fichier,
 * et toutes les corrections s'appliquent avant « Créer le tracé ».
 *
 * Le GPX est parsé et resérialisé dans le navigateur (lib/gpx-edit.ts) :
 * <ele>/<time> des points conservés sont recopiés tels quels.
 */

const TRACE_COLOR = "#ffd500";
const ACCENT_COLOR = "#c08a21";
// Rayon de rattrapage (pixels) d'un clic sur une tête de marqueur
// départ/arrivée : l'épingle DOM est plus large que le cercle du point,
// et sa tête est décalée vers le haut de sa pointe (ancre « bottom »).
const MARKER_HIT_PX = 16;
// Rayon de choix d'un tronçon : clic sur (ou près de) la ligne du tracé
// en mode Insertion — le tronçon le plus proche en pixels est choisi.
const SEGMENT_HIT_PX = 12;

type PtFeature = {
  type: "Feature";
  properties: { idx: number };
  geometry: { type: "Point"; coordinates: [number, number] };
};
type PtCollection = { type: "FeatureCollection"; features: PtFeature[] };
type LineFeature = {
  type: "Feature";
  properties: Record<string, never>;
  geometry: { type: "LineString"; coordinates: [number, number][] };
};

/** Modes d'édition : sélection, saisie Liaison/Insertion (G2), dessin
 * point à point en création (G4). */
type EditMode = "point" | "rect" | "link" | "insert" | "draw";

/** Résultat de recherche MapTiler Geocoding (G4) : libellé + position. */
type GeoResult = { label: string; lng: number; lat: number };

const emptyPoints: PtCollection = { type: "FeatureCollection", features: [] };
const emptyLine: LineFeature = {
  type: "Feature",
  properties: {},
  geometry: { type: "LineString", coordinates: [] },
};

function pointsToCollection(points: EditPoint[]): PtCollection {
  return {
    type: "FeatureCollection",
    features: points.map((p, i) => ({
      type: "Feature" as const,
      properties: { idx: i },
      geometry: { type: "Point" as const, coordinates: [p.lng, p.lat] as [number, number] },
    })),
  };
}

function pointsToLine(points: EditPoint[]): LineFeature {
  return {
    type: "Feature",
    properties: {},
    geometry: {
      type: "LineString",
      coordinates: points.map((p) => [p.lng, p.lat] as [number, number]),
    },
  };
}

/** Cadrage automatique sur l'emprise des points, marge 15 % (même math que le viewer). */
function fitBoundsToPoints(map: maplibregl.Map, points: EditPoint[]) {
  if (points.length === 0) return;
  const lons = points.map((p) => p.lng);
  const lats = points.map((p) => p.lat);
  const padX = (Math.max(...lons) - Math.min(...lons)) * 0.25 + 0.005;
  const padY = (Math.max(...lats) - Math.min(...lats)) * 0.25 + 0.003;
  map.fitBounds(
    [
      [Math.min(...lons) - padX, Math.min(...lats) - padY],
      [Math.max(...lons) + padX, Math.max(...lats) + padY],
    ],
    // Garde-fou : un conteneur à hauteur quasi nulle (CSS pas encore
    // appliqué) ferait exploser le zoom calculé (vécu : z212, écran uni).
    { maxZoom: 18 }
  );
}

export default function TraceEditor({
  traceId,
  title,
  maptilerKey,
  hasOriginal,
  editedAt,
  create = false,
}: {
  /** null en création (G4) : aucun GPX à lire, la page est /admin/traces/nouveau. */
  traceId: string | null;
  title: string;
  maptilerKey: string;
  /** G3 : un original est archivé → bouton « Restaurer l'original ». */
  hasOriginal: boolean;
  /** G3 : date de la dernière sauvegarde (null si jamais édité). */
  editedAt: Date | null;
  /** G4 : mode création from scratch (recherche, dessin, « Créer le tracé »). */
  create?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rectBoxRef = useRef<HTMLDivElement | null>(null);
  // G6 — champ fichier caché derrière le bouton « Importer un GPX… ».
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const startMarkerRef = useRef<maplibregl.Marker | null>(null);
  const endMarkerRef = useRef<maplibregl.Marker | null>(null);
  const fusionMarkerRef = useRef<maplibregl.Marker | null>(null);
  const loadedRef = useRef(false);
  const fittedRef = useRef(false);
  const hoverIdRef = useRef<number | null>(null);
  const stateIdsRef = useRef<Set<number>>(new Set());
  const pointsRef = useRef<EditPoint[] | null>(null);
  const selectedRef = useRef<Set<number>>(new Set());
  const baselineRef = useRef<EditPoint[] | null>(null);
  const rectActiveRef = useRef(false);
  const drawingRef = useRef(false);
  const errorShownRef = useRef(false);
  const drawStartRef = useRef<{ x: number; y: number } | null>(null);
  // G2 — saisie Liaison/Insertion : les handlers carte sont fixés une fois
  // à la création de la carte, ils lisent donc ces valeurs en ref (l'état
  // React miroir ne sert qu'au rendu du panneau).
  const modeRef = useRef<EditMode>("point");
  const linkIdxRef = useRef<number | null>(null);
  const linkSideRef = useRef<"start" | "end" | null>(null);
  const insARef = useRef<number | null>(null);
  const insBRef = useRef<number | null>(null);
  const insertAfterRef = useRef<number | null>(null);
  const anchorIdsRef = useRef<Set<number>>(new Set());
  const runSnapshotPushedRef = useRef(false);
  // G5 — aimant routier : les clics dessinés passent par une FILE (les
  // moteurs publics répondent en asynchrone, la file conserve l'ordre
  // d'arrivée) et un JETON de série : Échap, changement de mode ou
  // suppression annule les résultats encore en attente (aucune insertion
  // orpheline après la fin d'une série).
  const magnetOnRef = useRef(true);
  const magnetQueueRef = useRef<Promise<void>>(Promise.resolve());
  const runTokenRef = useRef(0);

  const [points, setPoints] = useState<EditPoint[] | null>(create ? [] : null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [mode, setMode] = useState<EditMode>(create ? "draw" : "point");
  const [history, setHistory] = useState<EditPoint[][]>([]);
  const [future, setFuture] = useState<EditPoint[][]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  // G3 : enregistrement en base / restauration en cours.
  const [saving, setSaving] = useState(false);
  const [linkIdx, setLinkIdx] = useState<number | null>(null);
  const [insA, setInsA] = useState<number | null>(null);
  const [insB, setInsB] = useState<number | null>(null);
  // G4 — création from scratch : titre saisi, recherche commune/adresse
  // (MapTiler Geocoding) et ses résultats.
  const [titleInput, setTitleInput] = useState(title);
  const [geoQuery, setGeoQuery] = useState("");
  const [geoBusy, setGeoBusy] = useState(false);
  const [geoResults, setGeoResults] = useState<GeoResult[]>([]);
  const [geoError, setGeoError] = useState<string | null>(null);
  // G5 — aimant routier (persisté entre sessions) et outil « Simplifier »
  // (D5) : panneau manuel avec curseur + aperçu pointillé.
  const [magnetOn, setMagnetOn] = useState(true);
  const [simplifyOpen, setSimplifyOpen] = useState(false);
  const [tolM, setTolM] = useState(5);
  // G6 — import d'un GPX fourni par quelqu'un d'autre (le seul autre canal
  // d'entrée est Strava) : nom du fichier importé, affiché dans le panneau.
  const [importedName, setImportedName] = useState<string | null>(null);

  const metrics = useMemo(
    () => (points ? computeEditMetrics(points) : null),
    [points]
  );
  const dirty = points != null && points !== baselineRef.current;
  // G4 : la création exige un titre et au moins 2 points dessinés.
  const canCreate = create && (points?.length ?? 0) >= 2 && titleInput.trim().length > 0;
  // G5 (D5) : aperçu de la simplification recalculé à chaque mouvement du
  // curseur ; jamais appliqué sans le bouton « Appliquer ».
  const simplifyPreview = useMemo(
    () =>
      simplifyOpen && points && points.length >= 3
        ? simplifyPoints(points, tolM)
        : null,
    [simplifyOpen, points, tolM]
  );
  const simplifyMetrics = useMemo(
    () => (simplifyPreview ? computeEditMetrics(simplifyPreview) : null),
    [simplifyPreview]
  );

  // G5 — préférence d'aimant persistée localement (jamais côté serveur).
  useEffect(() => {
    try {
      setMagnetOn(window.localStorage.getItem("cf-tedit-magnet") !== "0");
    } catch {
      /* localStorage indisponible : préférence par défaut (activé) */
    }
  }, []);
  useEffect(() => {
    magnetOnRef.current = magnetOn;
    try {
      window.localStorage.setItem("cf-tedit-magnet", magnetOn ? "1" : "0");
    } catch {
      /* préférence non persistable : sans conséquence */
    }
  }, [magnetOn]);

  // Les modes sont lus par des handlers DOM : ils vivent aussi en ref.
  // Changer de mode termine toute saisie Liaison/Insertion en cours.
  useEffect(() => {
    modeRef.current = mode;
    rectActiveRef.current = mode === "rect";
    endRun();
  }, [mode]);

  // Points toujours à jour pour handlers et actions.
  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  // Lecture du GPX via la route admin existante (même canal que l'aperçu [Voir]).
  // En création (G4), il n'y a rien à lire : la carte démarre vide.
  useEffect(() => {
    if (create) return;
    setError(null);
    let cancelled = false;
    fetch(`/api/admin/traces/${traceId}/gpx`)
      .then((r) => (r.ok ? r.text() : Promise.reject(new Error(String(r.status)))))
      .then((text) => {
        if (cancelled) return;
        try {
          const parsed = parseGpxPoints(text);
          baselineRef.current = parsed.points;
          setPoints(parsed.points);
        } catch (e) {
          if (!cancelled)
            setError(e instanceof Error ? e.message : "Erreur de lecture du GPX.");
        }
      })
      .catch(() => {
        if (!cancelled) setError("Lecture du GPX impossible : réessaie.");
      });
    return () => {
      cancelled = true;
    };
  }, [traceId, create]);

  // Remise à zéro des feature-states (les ids = index changent de sens
  // après chaque mutation du tableau de points).
  const clearFeatureStates = (map: maplibregl.Map) => {
    const ids = new Set<number>(stateIdsRef.current);
    if (hoverIdRef.current != null) ids.add(hoverIdRef.current);
    for (const id of ids) {
      map.setFeatureState(
        { source: "gpx-pts-src", id },
        { hover: false, selected: false }
      );
    }
    stateIdsRef.current = new Set();
    hoverIdRef.current = null;
  };

  // Carte plein écran, fond Plan OSM (style MapTiler « basic-v2 », spec §3.6 :
  // on édite sur les routes/chemins visibles, pas sur le satellite).
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !maptilerKey) return;
    // Ne construire/cadrer la carte QUE sur un conteneur dimensionné : en
    // dev le CSS de la page est injecté par le bundle après l'hydratation,
    // et un conteneur écrasé rend le fitBounds initial dégénéré (zoom
    // aberrant = une unique tuile sur-zoomée). Polling 50 ms, repli à 5 s ;
    // en production le CSS est un <link> bloquant, le poll passe à la 1re
    // frame. Par ailleurs une exception levée dans un useEffect n'est
    // jamais remontée par React (ni overlay dev, ni boundary) : le
    // try/catch la rend visible au même titre que les erreurs de style.
    let cancelled = false;
    let timer = 0;
    let attempts = 0;
    let cleanupRun: (() => void) | null = null;
    const run = () => {
    if (cancelled) return;
    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: el,
        style: `https://api.maptiler.com/maps/basic-v2/style.json?key=${maptilerKey}`,
        center: [1.55, 45.1],
        zoom: 6,
        attributionControl: { compact: true },
      });
    } catch (e) {
      setError(
        `Carte impossible à initialiser : ${
          e instanceof Error ? e.message : String(e)
        }. Accélération matérielle désactivée ou WebGL indisponible : active-la (Paramètres du navigateur → Système), ou essaie un autre navigateur, puis recharge la page.`
      );
      return;
    }
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl(), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");
    // La rotation au clic droit est inutile en édition 2D : le clic droit
    // + glisser sert à la sélection rectangulaire dans tous les modes.
    map.dragRotate.disable();
    // Ceinture et bretelles : si le conteneur change de taille APRÈS la
    // création (fenêtre redimensionnée, ou feuille de style dev qui
    // s'applique ou repart en retard), le canvas se réaligne tout seul.
    // Si la carte a dû être construite sur un conteneur encore écrasé
    // (repli du poll), le premier passage à taille réelle recadre aussi.
    const b0run = el.getBoundingClientRect();
    const createdDegenerate = b0run.width <= 10 || b0run.height <= 10;
    const ro = new ResizeObserver(() => {
      const b = el.getBoundingClientRect();
      if (b.width <= 10 || b.height <= 10) return;
      map.resize();
      const pts = pointsRef.current;
      if (createdDegenerate && pts && pts.length >= 2 && fittedRef.current) {
        fitBoundsToPoints(map, pts);
      }
    });
    ro.observe(el);
    // Recette 30/11 : une carte blanche silencieuse (style refusé) doit se
    // VOIR — le style MapTiler actuel est « basic-v2 » (les noms sans -v2
    // n'existent plus pour ce style). On ne remonte que la première erreur
    // fatale (style/clé), pas les tuiles évanescentes.
    map.on("error", (e) => {
      const msg = e.error instanceof Error ? e.error.message : String(e.error ?? "");
      // Toujours en console : le bandeau ne montre que la 1re erreur fatale,
      // la console garde la trace complète pour le diagnostic.
      console.error("[éditeur tracé] erreur carte :", msg);
      if (errorShownRef.current) return;
      if (/style|key|401|403|unauthor|forbidden|fetch|network|json/i.test(msg)) {
        errorShownRef.current = true;
        setError(
          `Fond de carte en échec (${msg}). Vérifie MAPTILER_KEY dans le .env puis recharge la page.`
        );
      }
    });

    map.on("load", () => {
      map.addSource("gpx-line-src", { type: "geojson", data: emptyLine });
      map.addSource("gpx-pts-src", {
        type: "geojson",
        data: emptyPoints,
        // Chaque point porte son index : c'est lui qui sert d'id aux
        // feature-states (survol / sélection) via promoteId.
        promoteId: "idx",
      });
      // Tracé : liseré sombre + jaune (charte du viewer, lisible sur plan clair).
      map.addLayer({
        id: "gpx-casing",
        type: "line",
        source: "gpx-line-src",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "rgba(20,20,20,0.85)", "line-width": 7 },
      });
      map.addLayer({
        id: "gpx-line",
        type: "line",
        source: "gpx-line-src",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": TRACE_COLOR, "line-width": 4 },
      });
      // Points : cercles blancs, halo ochre au survol, pleins ochre sélectionnés.
      map.addLayer({
        id: "gpx-points",
        type: "circle",
        source: "gpx-pts-src",
        paint: {
          "circle-color": [
            "case",
            ["boolean", ["feature-state", "anchor"], false],
            "#163c32",
            ["boolean", ["feature-state", "selected"], false],
            ACCENT_COLOR,
            "#ffffff",
          ],
          "circle-stroke-color": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            ACCENT_COLOR,
            "rgba(20,20,20,0.85)",
          ],
          "circle-stroke-width": [
            "case",
            ["boolean", ["feature-state", "hover"], false],
            2,
            1,
          ],
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["zoom"],
            13,
            ["case", ["boolean", ["feature-state", "hover"], false], 4.5, 3],
            17,
            ["case", ["boolean", ["feature-state", "hover"], false], 7, 5],
            21,
            ["case", ["boolean", ["feature-state", "hover"], false], 10, 7],
          ],
        },
      });

      // G5 (D5) — calque d'aperçu de l'outil « Simplifier » : ligne pointillée
      // ochre au-dessus du tracé, SOUS les points (beforeId).
      map.addSource("gpx-preview-src", { type: "geojson", data: emptyLine });
      map.addLayer(
        {
          id: "gpx-preview-line",
          type: "line",
          source: "gpx-preview-src",
          layout: { "line-cap": "round", "line-join": "round" },
          paint: {
            "line-color": ACCENT_COLOR,
            "line-width": 3,
            "line-dasharray": [2, 2],
          },
        },
        "gpx-points"
      );

      // Clic sur un point : sélection (modes Point/Rectangle) ou ancrage
      // des saisies Liaison/Insertion (G2).
      map.on("click", "gpx-points", (e) => {
        // TOUS les points touchés, pas seulement le premier : sur un tracé
        // bouclé, le point de fusion porte deux points empilés (index 0 et
        // dernier, mêmes coordonnées) — n'en considérer qu'un rendrait
        // l'autre inaccessible au clic.
        const idxs = (e.features ?? [])
          .map((f) => Number(f.properties?.idx))
          .filter((n) => Number.isFinite(n));
        if (idxs.length === 0) return;
        const m = modeRef.current;
        // Dessin (G4) : un clic sur un point existant ne fait rien — la
        // sélection passe par les modes Point/Rectangle (ou clic droit).
        if (m === "draw") return;
        if (m === "link") {
          handleLinkPointClick(pickLinkIdx(idxs));
          return;
        }
        if (m === "insert") {
          handleInsertPointClick(pickInsertIdx(idxs));
          return;
        }
        setSelected((s) => {
          const n = new Set(s);
          if (n.has(idxs[0])) n.delete(idxs[0]);
          else n.add(idxs[0]);
          return n;
        });
      });
      // Clic ailleurs que sur un point : dessin en saisie Liaison/Insertion,
      // sinon désélection complète.
      map.on("click", (e) => {
        const feats = map.queryRenderedFeatures(e.point, { layers: ["gpx-points"] });
        if (feats.length > 0) return;
        const m = modeRef.current;
        // Insertion — clic sur la LIGNE du tracé : choix direct du tronçon
        // le plus proche en pixels (prioritaire tant que le tronçon n'est
        // pas encore choisi). Au point de fusion d'une boucle ou dans un
        // faisceau de points GPS empilés au départ, les points voisins
        // sont indiscernables au clic : la ligne, elle, désigne le
        // tronçon sans ambiguïté.
        if (m === "insert" && insBRef.current == null) {
          const pts = pointsRef.current;
          if (pts && pts.length >= 2) {
            let segA = -1;
            let segD = SEGMENT_HIT_PX;
            for (let i = 0; i + 1 < pts.length; i++) {
              const p1 = map.project([pts[i].lng, pts[i].lat]);
              const p2 = map.project([pts[i + 1].lng, pts[i + 1].lat]);
              const dx = p2.x - p1.x;
              const dy = p2.y - p1.y;
              const len2 = dx * dx + dy * dy;
              let t =
                len2 > 0
                  ? ((e.point.x - p1.x) * dx + (e.point.y - p1.y) * dy) / len2
                  : 0;
              if (t < 0) t = 0;
              else if (t > 1) t = 1;
              const cx = p1.x + t * dx;
              const cy = p1.y + t * dy;
              const d = Math.hypot(e.point.x - cx, e.point.y - cy);
              if (d < segD) {
                segD = d;
                segA = i;
              }
            }
            if (segA >= 0) {
              chooseInsertSegment(segA, segA + 1);
              return;
            }
          }
        }
        // Les marqueurs départ/arrivée sont des épingles DOM posées sur la
        // carte (pointer-events: none, cf. plus bas) : un clic sur leur tête
        // traverse mais ne touche aucun cercle de point, car la tête est
        // plus large et décalée de la pointe. On rattrape ces clics par
        // proximité en pixels — en Liaison seules les EXTRÉMITÉS sont
        // candidates (ancrage / fermeture), en Insertion tous les points.
        if (m === "link" || m === "insert") {
          const pts = pointsRef.current;
          if (pts && pts.length > 0) {
            const candidates =
              m === "link" ? [0, pts.length - 1] : pts.map((_, i) => i);
            // Tous les points dans le rayon : au point de fusion d'une
            // boucle, deux points empilés sont à distance ÉGALE — garder
            // les deux et choisir par validité (voisin de l'ancre,
            // extrémité), pas par hasard du rendu.
            const hits: number[] = [];
            for (const i of candidates) {
              const p = map.project([pts[i].lng, pts[i].lat]);
              const d = Math.hypot(p.x - e.point.x, p.y - e.point.y);
              if (d < MARKER_HIT_PX) hits.push(i);
            }
            if (hits.length > 0) {
              if (m === "link") {
                handleLinkPointClick(pickLinkIdx(hits));
              } else {
                handleInsertPointClick(pickInsertIdx(hits));
              }
              return;
            }
          }
        }
        if (m === "link") {
          handleLinkMapClick(e.lngLat);
          return;
        }
        if (m === "insert") {
          handleInsertMapClick(e.lngLat);
          return;
        }
        // Dessin (G4) : chaque clic sur la carte ajoute un point à la fin.
        if (m === "draw") {
          handleDrawMapClick(e.lngLat);
          return;
        }
        setSelected(new Set());
      });
      // Survol d'un point : halo + curseur.
      map.on("mousemove", "gpx-points", (e) => {
        const idx = Number(e.features?.[0]?.properties?.idx);
        if (!Number.isFinite(idx)) return;
        map.getCanvas().style.cursor = "pointer";
        if (hoverIdRef.current !== idx) {
          if (hoverIdRef.current != null) {
            map.setFeatureState(
              { source: "gpx-pts-src", id: hoverIdRef.current },
              { hover: false }
            );
          }
          map.setFeatureState({ source: "gpx-pts-src", id: idx }, { hover: true });
          stateIdsRef.current.add(idx);
          hoverIdRef.current = idx;
        }
      });
      map.on("mouseleave", "gpx-points", () => {
        map.getCanvas().style.cursor = "";
        if (hoverIdRef.current != null) {
          map.setFeatureState(
            { source: "gpx-pts-src", id: hoverIdRef.current },
            { hover: false }
          );
          hoverIdRef.current = null;
        }
      });

      // Création (G4) : pas de recadrage automatique — le premier point
      // dessiné ne doit pas déclencher de zoom sauvage ; la carte se pilote
      // par la recherche (geocoding) et le bouton « Recadrer ».
      if (create) fittedRef.current = true;
      loadedRef.current = true;
      setMapReady(true);
    });

    // Sélection rectangulaire (mode Rectangle ou Maj+clic-glisser) : on
    // dessine un cadre DOM au-dessus de la carte, puis on interroge les
    // points rendus dedans (queryRenderedFeatures). Le pan est suspendu le
    // temps du tracé, réactivé au relâchement.
    // `el` (non-null, garanti par le garde en tête d'effet) et non
    // `containerRef.current` : le rescope dans run() a perdu le narrowing
    // TypeScript du garde, et le typecheck Vercel refusait le null possible.
    const container = el;
    const positionRect = (x0: number, y0: number, x1: number, y1: number) => {
      const rect = rectBoxRef.current;
      if (!rect) return;
      rect.style.left = `${Math.min(x0, x1)}px`;
      rect.style.top = `${Math.min(y0, y1)}px`;
      rect.style.width = `${Math.abs(x1 - x0)}px`;
      rect.style.height = `${Math.abs(y1 - y0)}px`;
    };
    const onMouseDown = (e: MouseEvent) => {
      // Clic DROIT maintenu + glisser : sélection rectangulaire dans TOUS
      // les modes (demande du 30/11 au soir — éliminer un faisceau de
      // points GPS en masse sans basculer de mode). Le clic droit ne panne
      // pas la carte : aucun conflit avec le pan ni les saisies
      // Liaison/Insertion. dragRotate est désactivé à l'init.
      const rightRect = e.button === 2;
      if (e.button !== 0 && !rightRect) return;
      if (!rightRect && !rectActiveRef.current && !e.shiftKey) return;
      e.preventDefault();
      drawingRef.current = true;
      drawStartRef.current = { x: e.clientX, y: e.clientY };
      map.dragPan.disable();
      if (rectBoxRef.current) rectBoxRef.current.style.display = "block";
      positionRect(e.clientX, e.clientY, e.clientX, e.clientY);
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!drawingRef.current || !drawStartRef.current) return;
      positionRect(drawStartRef.current.x, drawStartRef.current.y, e.clientX, e.clientY);
    };
    const onMouseUp = (e: MouseEvent) => {
      const start = drawStartRef.current;
      if (!drawingRef.current || !start) return;
      drawingRef.current = false;
      drawStartRef.current = null;
      map.dragPan.enable();
      if (rectBoxRef.current) rectBoxRef.current.style.display = "none";
      // Rectangle trop petit : c'était un simple clic, rien à faire.
      if (Math.abs(e.clientX - start.x) < 5 || Math.abs(e.clientY - start.y) < 5) return;
      const cRect = container.getBoundingClientRect();
      const x0 = Math.min(start.x, e.clientX) - cRect.left;
      const y0 = Math.min(start.y, e.clientY) - cRect.top;
      const x1 = Math.max(start.x, e.clientX) - cRect.left;
      const y1 = Math.max(start.y, e.clientY) - cRect.top;
      const feats = map.queryRenderedFeatures(
        [
          [x0, y0],
          [x1, y1],
        ],
        { layers: ["gpx-points"] }
      );
      const ids = feats
        .map((f) => Number(f.properties?.idx))
        .filter((n) => Number.isFinite(n));
      if (ids.length === 0) {
        setStatus(
          "Aucun point dans ce rectangle (seuls les points affichés sont capturés)."
        );
        return;
      }
      setSelected((s) => {
        const n = new Set(s);
        for (const id of ids) n.add(id);
        return n;
      });
      setStatus(`${ids.length} point(s) ajouté(s) à la sélection.`);
    };
    container.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    // Le clic droit sert à la sélection rectangulaire : pas de menu
    // contextuel du navigateur sur la carte.
    const onContextMenu = (e: Event) => {
      e.preventDefault();
    };
    container.addEventListener("contextmenu", onContextMenu);

    cleanupRun = () => {
      ro.disconnect();
      container.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      container.removeEventListener("contextmenu", onContextMenu);
      loadedRef.current = false;
      startMarkerRef.current?.remove();
      startMarkerRef.current = null;
      endMarkerRef.current?.remove();
      endMarkerRef.current = null;
      fusionMarkerRef.current?.remove();
      fusionMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    };

    const b0 = el.getBoundingClientRect();
    if (b0.width > 10 && b0.height > 10) {
      run();
    } else {
      const poll = () => {
        if (cancelled) return;
        attempts += 1;
        const b = el.getBoundingClientRect();
        if (b.width > 10 && b.height > 10 || attempts > 100) {
          run();
          return;
        }
        timer = window.setTimeout(poll, 50);
      };
      poll();
    }

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      cleanupRun?.();
    };
  }, [maptilerKey]);

  // Injection / mise à jour des données de tracé (reconstruites à chaque
  // édition : la ligne relie les points restants, E1 par construction).
  useEffect(() => {
    if (!points || !mapReady || !loadedRef.current) return;
    const map = mapRef.current;
    if (!map) return;
    const ptsSource = map.getSource("gpx-pts-src") as maplibregl.GeoJSONSource | undefined;
    const lineSource = map.getSource("gpx-line-src") as maplibregl.GeoJSONSource | undefined;
    if (!ptsSource || !lineSource) return;
    clearFeatureStates(map);
    ptsSource.setData(pointsToCollection(points));
    lineSource.setData(pointsToLine(points));
    // Marqueurs départ / arrivée (même code couleur que le viewer), OU
    // marqueur BICOLORE « point de fusion » quand le tracé est bouclé :
    // départ = arrivée, les deux épingles seraient empilées au même
    // endroit. À la manière de VisoRando, une seule balise moitié verte
    // (départ) / moitié rouge (arrivée) signale le point de fusion.
    // pointer-events: none — sans cela l'épingle DOM avale les clics : un
    // clic sur le marqueur ne déclenche NI le clic du calque des points NI
    // le clic carte (symptôme G2 : ancrage Liaison impossible sur les
    // extrémités, aucun message). Le clic traverse et le rattrapage par
    // proximité (MARKER_HIT_PX) fait le reste.
    const first = points[0];
    const last = points[points.length - 1];
    const isLoop =
      points.length >= 2 &&
      Math.abs(first.lat - last.lat) <= 1e-6 &&
      Math.abs(first.lng - last.lng) <= 1e-6;
    if (points.length === 0) {
      // Création (G4) : aucun point dessiné, aucune épingle.
      startMarkerRef.current?.remove();
      startMarkerRef.current = null;
      endMarkerRef.current?.remove();
      endMarkerRef.current = null;
      fusionMarkerRef.current?.remove();
      fusionMarkerRef.current = null;
    } else if (isLoop) {
      startMarkerRef.current?.remove();
      startMarkerRef.current = null;
      endMarkerRef.current?.remove();
      endMarkerRef.current = null;
      if (!fusionMarkerRef.current) {
        const el = document.createElement("div");
        el.className = "cf-tedit__fusion";
        el.title = "Point de fusion : départ = arrivée (tracé bouclé)";
        el.style.pointerEvents = "none";
        const mk = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([first.lng, first.lat])
          .addTo(map);
        fusionMarkerRef.current = mk;
      } else {
        fusionMarkerRef.current.setLngLat([first.lng, first.lat]);
      }
    } else {
      fusionMarkerRef.current?.remove();
      fusionMarkerRef.current = null;
      if (!startMarkerRef.current) {
        const mk = new maplibregl.Marker({ color: "#1c6b3a" })
          .setLngLat([first.lng, first.lat])
          .addTo(map);
        mk.getElement().style.pointerEvents = "none";
        startMarkerRef.current = mk;
      } else {
        startMarkerRef.current.setLngLat([first.lng, first.lat]);
      }
      if (points.length >= 2) {
        if (!endMarkerRef.current) {
          const mk = new maplibregl.Marker({ color: "#a3252c" })
            .setLngLat([last.lng, last.lat])
            .addTo(map);
          mk.getElement().style.pointerEvents = "none";
          endMarkerRef.current = mk;
        } else {
          endMarkerRef.current.setLngLat([last.lng, last.lat]);
        }
      } else {
        // Un seul point dessiné (G4) : épingle de départ seule.
        endMarkerRef.current?.remove();
        endMarkerRef.current = null;
      }
    }
    if (!fittedRef.current && points.length > 0) {
      fittedRef.current = true;
      fitBoundsToPoints(map, points);
    }
  }, [points, mapReady]);

  // Synchronisation des états « sélectionné » sur la carte (diff prev/next).
  useEffect(() => {
    const prev = selectedRef.current;
    selectedRef.current = selected;
    const map = mapRef.current;
    if (!map || !mapReady || !loadedRef.current) return;
    const changed = new Set<number>([...prev, ...selected]);
    for (const id of changed) {
      const isSelected = selected.has(id);
      map.setFeatureState({ source: "gpx-pts-src", id }, { selected: isSelected });
      if (isSelected) stateIdsRef.current.add(id);
      else stateIdsRef.current.delete(id);
    }
  }, [selected, mapReady]);

  // Surbrillance des ancres Liaison/Insertion (état-carte « anchor », plein
  // vert sombre). Recalculé à chaque mutation des points : les ids = index
  // glissent à chaque insertion, les ancres sont suivies au fil de l'eau.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !loadedRef.current) return;
    const next = new Set<number>();
    if (linkIdx != null) next.add(linkIdx);
    if (insA != null) next.add(insA);
    if (insB != null) next.add(insB);
    const prev = anchorIdsRef.current;
    for (const id of new Set([...prev, ...next])) {
      map.setFeatureState(
        { source: "gpx-pts-src", id },
        { anchor: next.has(id) }
      );
    }
    anchorIdsRef.current = next;
  }, [linkIdx, insA, insB, points, mapReady]);

  // G5 (D5) — aperçu de l'outil « Simplifier » : la version simplifiée du
  // tracé se dessine en pointillés ochre par-dessus l'originale.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !loadedRef.current) return;
    const src = map.getSource("gpx-preview-src") as
      | maplibregl.GeoJSONSource
      | undefined;
    if (!src) return;
    src.setData(simplifyPreview ? pointsToLine(simplifyPreview) : emptyLine);
  }, [simplifyPreview, mapReady]);

  // Curseur croix pendant une saisie dessinable (liaison ancrée ou tronçon
  // d'insertion choisi). Le survol des points garde la priorité (« pointer »).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    map.getCanvas().style.cursor =
      linkIdx != null || insB != null ? "crosshair" : "";
  }, [linkIdx, insB, mapReady]);

  /** G2 : termine toute saisie Liaison/Insertion en cours. */
  function endRun() {
    // G5 : jeton de série — les clics aimantés encore en vol sont annulés.
    runTokenRef.current += 1;
    linkIdxRef.current = null;
    linkSideRef.current = null;
    insARef.current = null;
    insBRef.current = null;
    insertAfterRef.current = null;
    runSnapshotPushedRef.current = false;
    setLinkIdx(null);
    setInsA(null);
    setInsB(null);
  }

  /** Une série dessinée = UNE étape d'undo : snapshot avant le 1er point. */
  function pushRunSnapshot(pts: EditPoint[]) {
    if (runSnapshotPushedRef.current) return;
    runSnapshotPushedRef.current = true;
    setHistory((h) => [...h, pts]);
    setFuture([]);
  }

  /**
   * G5 — aimant routier : points INTERMÉDIAIRES du chemin réseau OSM entre
   * deux positions, [] si l'aimant est désactivé ou si les moteurs publics
   * échouent (best-effort : segment droit + message, jamais bloquant).
   */
  async function routeInters(
    from: { lat: number; lng: number },
    to: { lat: number; lng: number }
  ): Promise<EditPoint[]> {
    if (!magnetOnRef.current) return [];
    const res = await magnetBetween(from, to);
    if (!res) {
      setStatus(
        "Aimant routier indisponible (moteurs publics) : tronçon dessiné en ligne droite. Les moteurs sont best-effort, le dessin n'est jamais bloqué."
      );
      return [];
    }
    return res.intermediates.map((p) => ({
      lat: p.lat,
      lng: p.lng,
      ele: null,
      time: null,
    }));
  }

  /** G5 — sérialise les clics dessinés : les réponses asynchrones des
   * moteurs arrivent TOUJOURS dans l'ordre des clics. */
  function enqueueDraw(fn: () => Promise<void>) {
    magnetQueueRef.current = magnetQueueRef.current.then(fn).catch((e) => {
      console.error("[éditeur tracé] aimant routier :", e);
    });
  }

  /**
   * G5 (D5) — applique la simplification aperçue : une suppression de
   * points (les conservés gardent <ele>/<time> tels quels), donc UNE
   * étape d'undo. Jamais automatique : l'outil ne s'ouvre que sur demande.
   */
  function applySimplify() {
    const pts = pointsRef.current;
    const simp = simplifyPreview;
    if (!pts || !simp || simp.length < 2) return;
    setHistory((h) => [...h, pts]);
    setFuture([]);
    endRun();
    setSelected(new Set());
    setPoints(simp.slice());
    setSimplifyOpen(false);
    setStatus(
      `Simplification appliquée : ${pts.length} → ${simp.length} points (tolérance ${tolM} m) — Ctrl+Z pour annuler.`
    );
  }

  /**
   * E2 — fermer la boucle : le tracé revient à son point de départ. Le point
   * de fermeture duplique l'extrémité opposée (lat/lng/ele/time recopiés) :
   * un GPX de boucle se termine sur les coordonnées de son départ.
   */
  function closeLoop() {
    const pts = pointsRef.current;
    const side = linkSideRef.current;
    if (!pts || !side || linkIdxRef.current == null) return;
    pushRunSnapshot(pts);
    const src = side === "end" ? pts[0] : pts[pts.length - 1];
    const dup: EditPoint = { lat: src.lat, lng: src.lng, ele: src.ele, time: src.time };
    setPoints(side === "end" ? [...pts, dup] : [dup, ...pts]);
    endRun();
    setStatus("Boucle fermée : le tracé revient à son point de départ.");
  }

  /**
   * Points empilés (point de fusion d'une boucle : index 0 et dernier aux
   * MÊMES coordonnées) : un clic ne doit pas désigner l'un des deux au
   * hasard du rendu. On privilégie le point qui rend l'opération VALIDE —
   * en Insertion le VOISIN de l'ancre déjà posée, en Liaison l'extrémité
   * opposée (fermeture) puis une extrémité.
   */
  function pickInsertIdx(idxs: number[]): number {
    const a = insARef.current;
    if (a != null) {
      const ok = idxs.find((i) => Math.abs(i - a) === 1);
      if (ok !== undefined) return ok;
    }
    return idxs[0];
  }

  function pickLinkIdx(idxs: number[]): number {
    const pts = pointsRef.current;
    const lastIdx = pts ? pts.length - 1 : -1;
    const side = linkSideRef.current;
    if (linkIdxRef.current != null && side) {
      const opposite = side === "end" ? 0 : lastIdx;
      if (idxs.includes(opposite)) return opposite;
    }
    const end = idxs.find((i) => i === 0 || i === lastIdx);
    if (end !== undefined) return end;
    return idxs[0];
  }

  /** Liaison — clic sur un point : ancrage (extrémités), fermeture, arrêt. */
  function handleLinkPointClick(idx: number) {
    const pts = pointsRef.current;
    if (!pts) return;
    const last = pts.length - 1;
    if (linkIdxRef.current == null) {
      if (idx !== 0 && idx !== last) {
        setStatus(
          "Liaison : ancrez le tracé sur une extrémité — cliquez le point de départ (marqueur vert) ou d'arrivée (marqueur rouge)."
        );
        return;
      }
      linkSideRef.current = idx === 0 ? "start" : "end";
      linkIdxRef.current = idx;
      setLinkIdx(idx);
      setStatus(
        "Liaison ancrée : cliquez la carte pour dessiner la suite du tracé. Cliquez le point à l'autre extrémité (ou « Fermer la boucle ») pour refermer ; Échap pour terminer."
      );
      return;
    }
    const opposite = linkSideRef.current === "end" ? 0 : last;
    if (idx === opposite) {
      closeLoop();
      return;
    }
    if (idx === linkIdxRef.current) {
      endRun();
      setStatus("Liaison terminée.");
      return;
    }
    setStatus(
      "Pour refermer la boucle : cliquez le point à l'autre extrémité, ou « Fermer la boucle ». Échap pour terminer la liaison."
    );
  }

  /**
   * Liaison — clic sur la carte : ajoute le tronçon dessiné du côté ancré.
   * G5 : avec l'aimant, le clic insère le CHEMIN RÉEL (points intermédiaires
   * du réseau OSM) entre l'extrémité et le point cliqué. Les clics passent
   * par la file (ordre garanti) et un jeton de série annulé par Échap ou
   * changement de mode ; une série dessinée = toujours UNE étape d'undo.
   */
  function handleLinkMapClick(lngLat: { lat: number; lng: number }) {
    const pts = pointsRef.current;
    const side = linkSideRef.current;
    const anchorIdx = linkIdxRef.current;
    if (!pts) return;
    if (anchorIdx == null || !side) {
      setStatus(
        "Liaison : cliquez d'abord le point de départ ou d'arrivée du tracé pour ancrer le dessin."
      );
      return;
    }
    const token = runTokenRef.current;
    enqueueDraw(async () => {
      if (runTokenRef.current !== token) return;
      const cur = pointsRef.current;
      if (!cur || cur.length === 0) return;
      const anchor = side === "end" ? cur[cur.length - 1] : cur[0];
      const inters = await routeInters(
        side === "end" ? anchor : lngLat,
        side === "end" ? lngLat : anchor
      );
      if (runTokenRef.current !== token) return;
      const pts2 = pointsRef.current;
      if (!pts2 || pts2.length === 0) return;
      pushRunSnapshot(pts2);
      const pt: EditPoint = { lat: lngLat.lat, lng: lngLat.lng, ele: null, time: null };
      if (side === "end") {
        setPoints([...pts2, ...inters, pt]);
      } else {
        setPoints([pt, ...inters, ...pts2]);
        const a = linkIdxRef.current;
        if (a != null) {
          linkIdxRef.current = a + inters.length + 1;
          setLinkIdx(linkIdxRef.current);
        }
      }
    });
  }

  /**
   * Insertion — choix DIRECT du tronçon en cliquant la ligne du tracé :
   * les deux ancres prennent les extrémités du tronçon cliqué (tout
   * ancrage partiel précédent est remplacé). C'est le moyen fiable au
   * point de fusion d'une boucle ou dans un faisceau de points GPS
   * empilés au départ : le tronçon est désigné visuellement, aucun point
   * à identifier.
   */
  function chooseInsertSegment(a: number, b: number) {
    insARef.current = a;
    setInsA(a);
    insBRef.current = b;
    setInsB(b);
    insertAfterRef.current = Math.min(a, b) + 1;
    setStatus(
      "Tronçon choisi : cliquez la carte, chaque clic insère un point entre les deux ancres. Échap pour terminer."
    );
  }

  /** Insertion — clic sur un point : pose des ancres sur deux voisins. */
  function handleInsertPointClick(idx: number) {
    const pts = pointsRef.current;
    if (!pts) return;
    if (insBRef.current != null) {
      setStatus(
        "Insertion en cours : cliquez la carte entre les deux ancres — Échap pour terminer."
      );
      return;
    }
    const a0 = insARef.current;
    if (a0 == null) {
      insARef.current = idx;
      setInsA(idx);
      setStatus(
        "Ancre posée : cliquez maintenant un point VOISIN (immédiatement avant ou après sur le tracé)."
      );
      return;
    }
    // Point de fusion (tracé bouclé : index 0 et dernier coïncident) :
    // l'ancre posée au pixel de la fusion peut être l'une OU l'autre des
    // deux moitiés empilées, selon le chemin du clic (cercle direct ou
    // rattrapage proximité). La fusion doit se comporter comme un NŒUD
    // unique — si le point cliqué est voisin de l'AUTRE moitié, on
    // bascule silencieusement l'ancre sur celle-ci : ancrer la fusion
    // puis cliquer l'arrivée OU le premier point du tracé valide
    // toujours le bon tronçon.
    let a = a0;
    if (Math.abs(idx - a) !== 1) {
      const lastIdx = pts.length - 1;
      const fused =
        lastIdx >= 1 &&
        Math.abs(pts[0].lat - pts[lastIdx].lat) <= 1e-6 &&
        Math.abs(pts[0].lng - pts[lastIdx].lng) <= 1e-6;
      if (fused && a0 === lastIdx && idx === 1) a = 0;
      else if (fused && a0 === 0 && idx === lastIdx - 1) a = lastIdx;
      if (a !== a0) {
        insARef.current = a;
        setInsA(a);
      }
    }
    if (idx === a) {
      endRun();
      setStatus("Ancrage annulé.");
      return;
    }
    if (Math.abs(idx - a) !== 1) {
      insARef.current = idx;
      setInsA(idx);
      setStatus(
        "Ces deux points ne sont pas voisins — l'insertion se fait dans UN tronçon. Le plus simple : cliquez directement la ligne du tracé à l'endroit à compléter. Pour remplacer un tronçon erroné : supprimez d'abord ses points, puis insérez."
      );
      return;
    }
    insBRef.current = idx;
    setInsB(idx);
    insertAfterRef.current = Math.min(a, idx) + 1;
    setStatus(
      "Tronçon choisi : cliquez la carte, chaque clic insère un point entre les deux ancres. Échap pour terminer."
    );
  }

  /**
   * Insertion — clic sur la carte : insère le tronçon dessiné entre les deux
   * ancres. G5 : avec l'aimant, le chemin réel du réseau OSM est inséré
   * (points intermédiaires puis point cliqué) ; les ancres glissent du
   * nombre EXACT de points insérés.
   */
  function handleInsertMapClick(lngLat: { lat: number; lng: number }) {
    const pts = pointsRef.current;
    if (!pts) return;
    const a = insARef.current;
    const b = insBRef.current;
    const cursor0 = insertAfterRef.current;
    if (a == null || b == null || cursor0 == null) {
      setStatus(
        "Insertion : cliquez la LIGNE du tracé à l'endroit à compléter (ou deux points voisins du tronçon)."
      );
      return;
    }
    const token = runTokenRef.current;
    enqueueDraw(async () => {
      if (runTokenRef.current !== token) return;
      const cur = pointsRef.current;
      const cursor = insertAfterRef.current;
      const a2 = insARef.current;
      const b2 = insBRef.current;
      if (
        !cur ||
        a2 == null ||
        b2 == null ||
        cursor == null ||
        cursor < 1 ||
        cursor > cur.length
      ) {
        return;
      }
      const inters = await routeInters(cur[cursor - 1], lngLat);
      if (runTokenRef.current !== token) return;
      const pts2 = pointsRef.current;
      if (!pts2) return;
      pushRunSnapshot(pts2);
      const pt: EditPoint = { lat: lngLat.lat, lng: lngLat.lng, ele: null, time: null };
      const toAdd = [...inters, pt];
      const next = pts2.slice();
      next.splice(cursor, 0, ...toAdd);
      // Les index >= curseur glissent : les ancres sont suivies au juste
      // nombre de points insérés (aimant compris).
      const delta = toAdd.length;
      insARef.current = a2 >= cursor ? a2 + delta : a2;
      setInsA(insARef.current);
      insBRef.current = b2 >= cursor ? b2 + delta : b2;
      setInsB(insBRef.current);
      insertAfterRef.current = cursor + delta;
      setPoints(next);
    });
  }

  /** E1 : suppression de la sélection, le tracé se reconstruit tout seul. */
  function deleteSelected() {
    const pts = pointsRef.current;
    const sel = selectedRef.current;
    if (!pts || sel.size === 0) return;
    const count = sel.size;
    if (
      !window.confirm(
        `Supprimer ${count} point(s) ? Le tracé sera reconstruit sur les points restants, sans interruption.`
      )
    ) {
      return;
    }
    const keep = pts.filter((_, i) => !sel.has(i));
    // En création (G4), tout supprimer est permis : on redessine ensuite.
    if (keep.length < 2 && !create) {
      setStatus("Impossible : un tracé doit garder au moins 2 points.");
      return;
    }
    setHistory((h) => [...h, pts]);
    setFuture([]);
    endRun();
    setSelected(new Set());
    setPoints(keep);
    setStatus(
      keep.length >= 2
        ? `${count} point(s) supprimé(s) — tracé reconstruit sur les ${keep.length} points restants.`
        : `${count} point(s) supprimé(s) — plus de points : dessine pour recommencer.`
    );
  }

  function undo() {
    const pts = pointsRef.current;
    if (!pts || history.length === 0) return;
    const previous = history[history.length - 1];
    setHistory(history.slice(0, -1));
    setFuture([pts, ...future]);
    setPoints(previous);
    endRun();
    setSelected(new Set());
    setStatus("Dernière opération annulée.");
  }

  function redo() {
    const pts = pointsRef.current;
    if (!pts || future.length === 0) return;
    const next = future[0];
    setFuture(future.slice(1));
    setHistory([...history, pts]);
    setPoints(next);
    endRun();
    setSelected(new Set());
    setStatus("Opération rétablie.");
  }

  function fit() {
    const map = mapRef.current;
    const pts = pointsRef.current;
    if (map && pts && pts.length > 0) fitBoundsToPoints(map, pts);
    else if (create) setStatus("Aucun point à cadrer : dessine d'abord le tracé.");
  }

  /** Sortie G1 : le GPX corrigé en téléchargement local (l'archive en base passe par « Enregistrer », G3). */
  function download() {
    const pts = pointsRef.current;
    if (!pts || pts.length < 2) return;
    const name = create ? titleInput.trim() || "Tracé" : title;
    const gpx = pointsToGpx(pts, name);
    const blob = new Blob([gpx], { type: "application/gpx+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const safe = name.replace(/[<>:"/\\|?*]/g, "-").trim() || "trace";
    a.download = create ? `${safe}.gpx` : `${safe} (corrigé).gpx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("GPX corrigé téléchargé.");
  }

  /**
   * G3 — enregistre le GPX édité en base (server action). À la première
   * sauvegarde, l'original part en archive côté serveur ; la référence
   * « baseline » du dirty passe sur l'état enregistré.
   */
  async function save() {
    const pts = pointsRef.current;
    // Garde de type : traceId est null en création (G4) — « Enregistrer »
    // n'existe que pour un tracé existant (le narrowing évite string | null).
    if (!pts || !dirty || saving || !traceId) return;
    setSaving(true);
    try {
      const gpx = pointsToGpx(pts, title);
      const res = await saveTraceEdit(traceId, gpx);
      if (!res.ok) {
        setStatus(res.error ?? "Échec de l'enregistrement.");
        return;
      }
      baselineRef.current = pts;
      setStatus(
        hasOriginal
          ? "GPX enregistré en base."
          : "GPX enregistré en base. L'original est archivé : « Restaurer l'original » le remet si besoin."
      );
    } catch (e) {
      setStatus(
        `Échec de l'enregistrement : ${e instanceof Error ? e.message : String(e)}.`
      );
    } finally {
      setSaving(false);
    }
  }

  /**
   * G3 — remet l'original archivé comme version courante (server action),
   * avec confirmation : les modifications non enregistrées seraient perdues.
   * La page se recharge pour relire le GPX d'origine.
   */
  async function restoreOriginal() {
    // Garde de type : traceId est null en création (G4) — la restauration
    // n'existe que pour un tracé existant (narrowing string | null).
    if (saving || !traceId) return;
    const msg = dirty
      ? "Restaurer le GPX d'origine ? Vos modifications NON enregistrées seront perdues : la version courante sera remplacée par l'original."
      : "Restaurer le GPX d'origine ? La version courante sera remplacée par l'original.";
    if (!window.confirm(msg)) return;
    setSaving(true);
    try {
      const res = await restoreTraceOriginal(traceId);
      if (!res.ok) {
        setStatus(res.error ?? "Échec de la restauration.");
        return;
      }
      window.location.reload();
    } catch (e) {
      setStatus(
        `Échec de la restauration : ${e instanceof Error ? e.message : String(e)}.`
      );
    } finally {
      setSaving(false);
    }
  }

  /**
   * G4 — dessin : chaque clic ajoute le tronçon à la fin du tracé en cours
   * de création (undo point par point). G5 : avec l'aimant, le clic insère
   * le chemin réel du réseau OSM entre le dernier point et le point cliqué
   * — un clic (aimant compris) reste UNE étape d'annulation.
   */
  function handleDrawMapClick(lngLat: { lat: number; lng: number }) {
    const pts = pointsRef.current;
    if (!pts) return;
    const token = runTokenRef.current;
    enqueueDraw(async () => {
      if (runTokenRef.current !== token || modeRef.current !== "draw") return;
      const cur = pointsRef.current;
      if (!cur) return;
      const inters =
        cur.length > 0 ? await routeInters(cur[cur.length - 1], lngLat) : [];
      if (runTokenRef.current !== token || modeRef.current !== "draw") return;
      const pts2 = pointsRef.current;
      if (!pts2) return;
      setHistory((h) => [...h, pts2]);
      setFuture([]);
      const pt: EditPoint = { lat: lngLat.lat, lng: lngLat.lng, ele: null, time: null };
      setPoints([...pts2, ...inters, pt]);
    });
  }

  /** G4 — ferme la boucle du tracé dessiné sur son point de départ. */
  function closeLoopDraw() {
    const pts = pointsRef.current;
    if (!pts || pts.length < 2) return;
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (
      Math.abs(first.lat - last.lat) <= 1e-6 &&
      Math.abs(first.lng - last.lng) <= 1e-6
    ) {
      setStatus("Le tracé est déjà fermé : premier et dernier points coïncident.");
      return;
    }
    setHistory((h) => [...h, pts]);
    setFuture([]);
    setPoints([
      ...pts,
      { lat: first.lat, lng: first.lng, ele: first.ele, time: first.time },
    ]);
    setStatus("Boucle fermée : le tracé revient à son point de départ.");
  }

  /**
   * G4 — recherche commune/adresse (MapTiler Geocoding, clé existante, zéro
   * inscription). La réponse est un GeoJSON FeatureCollection ; le libellé
   * vient de place_name (repli text), la position de geometry.coordinates
   * (repli center). Best-effort : une erreur réseau ne bloque jamais le
   * dessin, elle s'affiche dans le panneau.
   */
  async function runGeoSearch() {
    const q = geoQuery.trim();
    if (!q || geoBusy) return;
    setGeoBusy(true);
    setGeoError(null);
    try {
      const res = await fetch(
        `https://api.maptiler.com/geocoding/${encodeURIComponent(q)}.json?key=${encodeURIComponent(maptilerKey)}&language=fr&limit=5`
      );
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as {
        features?: {
          place_name?: string;
          text?: string;
          center?: unknown;
          geometry?: { coordinates?: unknown };
        }[];
      };
      const results: GeoResult[] = [];
      for (const f of data.features ?? []) {
        const raw = Array.isArray(f.center) ? f.center : f.geometry?.coordinates;
        const label = f.place_name ?? f.text;
        if (
          !label ||
          !Array.isArray(raw) ||
          typeof raw[0] !== "number" ||
          typeof raw[1] !== "number"
        ) {
          continue;
        }
        results.push({ label, lng: raw[0], lat: raw[1] });
      }
      setGeoResults(results);
      if (results.length === 0) setStatus("Aucun résultat pour cette recherche.");
    } catch (e) {
      setGeoError(
        `Recherche impossible : ${e instanceof Error ? e.message : String(e)}.`
      );
    } finally {
      setGeoBusy(false);
    }
  }

  /** G4 — saute à un résultat de recherche (zoom 14 : rue/chemin visible). */
  function flyToGeo(r: GeoResult) {
    setGeoResults([]);
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({ center: [r.lng, r.lat], zoom: 14 });
    setStatus(`Carte centrée sur « ${r.label} » — dessine le tracé point par point.`);
  }

  /**
   * G6 — importe un GPX du disque dans « Nouveau tracé » : point d'entrée
   * pour intégrer une trace fournie par quelqu'un d'autre sans passer par
   * Strava. Les points du fichier (altitude et heures conservées telles
   * quelles) REMPLACENT le tracé courant, la carte se cadre dessus, le
   * titre se pré-remplit depuis le nom du fichier si vide. Toutes les
   * corrections restent ensuite disponibles (suppression, liaison,
   * insertion, Simplifier, aimant pour prolonger) avant « Créer le tracé »,
   * qui fait entrer le tracé dans le pipeline comme un tracé normal.
   * L'import = UNE étape d'undo (Ctrl+Z retrouve l'état d'avant).
   */
  async function onImportFile(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    const file = input.files?.[0] ?? null;
    // Remise à zéro : le même fichier doit pouvoir être ré-importé.
    input.value = "";
    if (!file) return;
    if (file.size > 10_000_000) {
      setError("Fichier trop volumineux : plus de 10 Mo (limite du pipeline).");
      return;
    }
    try {
      const text = await file.text();
      const parsed = parseGpxPoints(text);
      const prev = pointsRef.current;
      if (prev && prev.length > 0) {
        const ok = window.confirm(
          "Le tracé actuel sera REMPLACÉ par les points du fichier GPX.\n\nContinuer ?"
        );
        if (!ok) return;
      }
      setHistory((h) => [...h, prev ?? []]);
      setFuture([]);
      setSelected(new Set());
      endRun();
      setPoints(parsed.points);
      setImportedName(file.name);
      // Nouveau nom libre (exigence G6) : ne pré-remplit que si vide, le
      // titre reste modifiable comme en création from scratch.
      if (!titleInput.trim()) {
        const stem = file.name
          .replace(/\.[^.]+$/, "")
          .replace(/[_-]+/g, " ")
          .trim();
        if (stem) setTitleInput(stem);
      }
      const map = mapRef.current;
      if (map) fitBoundsToPoints(map, parsed.points);
      setError(null);
      setStatus(
        `GPX importé : ${parsed.points.length} points — modifie-le comme un tracé existant, puis « Créer le tracé ».`
      );
    } catch (err) {
      setError(
        `Import impossible : ${err instanceof Error ? err.message : String(err)}.`
      );
    }
  }

  /**
   * G4 — crée le tracé en base (server action) : entrée DIRECTE dans le
   * pipeline au statut SELECTED (liste « Sélectionnés », D3), titre local,
   * distance/D+ calculées sur les points dessinés, puis ouverture de
   * l'éditeur du nouveau tracé.
   */
  async function createTrace() {
    const pts = pointsRef.current;
    const t = titleInput.trim();
    if (!create || saving || !pts || pts.length < 2 || !t) return;
    setSaving(true);
    try {
      const m = computeEditMetrics(pts);
      const res = await createTraceFromScratch(
        t,
        pointsToGpx(pts, t),
        m.distanceKm * 1000,
        Math.round(m.gainM)
      );
      if (!res.ok || !res.traceId) {
        setStatus(res.error ?? "Échec de la création.");
        return;
      }
      setStatus("Tracé créé dans « Sélectionnés » — ouverture de l'éditeur…");
      window.location.href = `/admin/traces/${res.traceId}/editer`;
    } catch (e) {
      setStatus(`Échec de la création : ${e instanceof Error ? e.message : String(e)}.`);
    } finally {
      setSaving(false);
    }
  }

  // Raccourcis clavier : Échap, Suppr, Ctrl+Z / Ctrl+Y (Ctrl+Maj+Z).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key === "Escape") {
        // G5 : Échap referme d'abord l'outil « Simplifier » (rien ne change).
        if (simplifyOpen) {
          setSimplifyOpen(false);
          return;
        }
        if (
          linkIdxRef.current != null ||
          insARef.current != null ||
          insBRef.current != null
        ) {
          endRun();
          setStatus("Saisie terminée.");
        } else {
          setSelected(new Set());
        }
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selectedRef.current.size > 0) {
        e.preventDefault();
        deleteSelected();
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        const key = e.key.toLowerCase();
        if (key === "z" && !e.shiftKey) {
          e.preventDefault();
          undo();
        } else if (key === "y" || (key === "z" && e.shiftKey)) {
          e.preventDefault();
          redo();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="cf-tedit">
      <header className="cf-tedit__head">
        <Link className="cf-tedit__back" href="/admin/traces">
          ← Tracés
        </Link>
        <div className="cf-tedit__titles">
          {create ? (
            <input
              className="cf-tedit__title-input"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              maxLength={120}
              placeholder="Titre du nouveau tracé"
              aria-label="Titre du nouveau tracé"
            />
          ) : (
            <strong>{title}</strong>
          )}
          {create ? (
            <span className="cf-tedit__badge cf-tedit__badge--dirty">
              nouveau tracé
            </span>
          ) : dirty ? (
            <span className="cf-tedit__badge cf-tedit__badge--dirty">
              modifications non enregistrées
            </span>
          ) : (
            <span className="cf-tedit__badge">
              {editedAt
                ? `modifié le ${new Date(editedAt).toISOString().slice(0, 16).replace("T", " ")} (UTC)`
                : "édition"}
            </span>
          )}
        </div>
        <button
          type="button"
          className="cf-tedit__btn"
          onClick={download}
          disabled={!points || points.length < 2}
          title={
            create
              ? "Télécharge le GPX dessiné"
              : "Télécharge le GPX reconstruit à partir des points restants"
          }
        >
          Télécharger le GPX{create ? "" : " corrigé"}
        </button>
        {create ? (
          <button
            type="button"
            className="cf-tedit__btn"
            onClick={createTrace}
            disabled={!canCreate || saving}
            title="Crée le tracé dans la liste « Sélectionnés » (statut Sélectionné, titre local), puis ouvre son éditeur"
          >
            {saving ? "Création…" : "Créer le tracé"}
          </button>
        ) : (
          <button
            type="button"
            className="cf-tedit__btn"
            onClick={save}
            disabled={!points || !dirty || saving}
            title="Enregistre le GPX corrigé en base ; l'original est archivé à la première sauvegarde"
          >
            {saving ? "Enregistrement…" : "Enregistrer"}
          </button>
        )}
        {hasOriginal ? (
          <button
            type="button"
            className="cf-tedit__btn"
            onClick={restoreOriginal}
            disabled={!points || saving}
            title="Remet le GPX d'origine archivé comme version courante (l'archive est conservée)"
          >
            Restaurer l'original
          </button>
        ) : null}
      </header>

      <div className="cf-tedit__body">
        {/* Layout volontairement INLINE et pas seulement en CSS : une règle
            de feuille de style peut disparaître en cours de session en dev
            (race HMR vue le 30/11 : conteneur retombé à 0px, écran blanc).
            Un style inline ne peut pas disparaître. */}
        <div
          ref={containerRef}
          className="cf-tedit__map"
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <div ref={rectBoxRef} className="cf-tedit__rect" aria-hidden="true" />

        <aside className="cf-tedit__panel">
          {create ? (
            <>
              {/* G6 — importer un GPX fourni par quelqu'un d'autre :
                  alternative au dessin à la main ; le tracé importé se
                  corrige ensuite comme un tracé existant (suppression,
                  liaison, insertion, Simplifier, aimant pour prolonger). */}
              <div className="cf-tedit__import">
                <button
                  type="button"
                  className="cf-tedit__btn"
                  onClick={() => fileInputRef.current?.click()}
                  title="Ouvre un fichier GPX du disque : ses points remplissent le tracé (altitude et heures conservées), à corriger puis créer comme un tracé normal"
                >
                  Importer un GPX…
                </button>
                {importedName ? (
                  <span className="cf-tedit__import-name" title={importedName}>
                    {importedName}
                  </span>
                ) : null}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".gpx,.xml,application/gpx+xml,text/xml,application/xml"
                hidden
                onChange={onImportFile}
                aria-label="Fichier GPX à importer"
              />
              <form
                className="cf-tedit__geo"
                onSubmit={(e) => {
                  e.preventDefault();
                  runGeoSearch();
                }}
              >
                <input
                  value={geoQuery}
                  onChange={(e) => setGeoQuery(e.target.value)}
                  placeholder="Commune ou adresse…"
                  aria-label="Rechercher une commune ou une adresse"
                  maxLength={120}
                />
                <button
                  type="submit"
                  className="cf-tedit__btn"
                  disabled={geoBusy || !geoQuery.trim()}
                  title="Centre la carte sur une commune ou une adresse (MapTiler)"
                >
                  {geoBusy ? "…" : "Rechercher"}
                </button>
              </form>
              {geoError ? (
                <p className="cf-tedit__error" role="alert">
                  {geoError}
                </p>
              ) : null}
              {geoResults.length > 0 ? (
                <ul className="cf-tedit__geo-results">
                  {geoResults.map((r, i) => (
                    <li key={`${r.label}-${i}`}>
                      <button type="button" onClick={() => flyToGeo(r)}>
                        {r.label}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
          <div className="cf-tedit__modes">
            {create ? (
              <button
                type="button"
                className={`cf-tedit__mode${mode === "draw" ? " is-active" : ""}`}
                onClick={() => setMode("draw")}
                title="Chaque clic sur la carte ajoute un point à la fin du tracé"
              >
                Dessin
              </button>
            ) : null}
            <button
              type="button"
              className={`cf-tedit__mode${mode === "point" ? " is-active" : ""}`}
              onClick={() => setMode("point")}
              title="Sélectionner les points un à un au clic"
            >
              Point
            </button>
            <button
              type="button"
              className={`cf-tedit__mode${mode === "rect" ? " is-active" : ""}`}
              onClick={() => setMode("rect")}
              title="Encadrer les points à sélectionner (Maj+clic-glisser marche aussi)"
            >
              Rectangle
            </button>
            <button
              type="button"
              className={`cf-tedit__mode${mode === "link" ? " is-active" : ""}`}
              onClick={() => setMode("link")}
              title="Prolonger le tracé depuis une extrémité, ou fermer la boucle"
            >
              Liaison
            </button>
            <button
              type="button"
              className={`cf-tedit__mode${mode === "insert" ? " is-active" : ""}`}
              onClick={() => setMode("insert")}
              title="Dessiner de nouveaux points entre deux points voisins"
            >
              Insertion
            </button>
          </div>
          <p className="cf-tedit__hint">
            {mode === "draw"
              ? "Chaque clic ajoute un tronçon à la fin du tracé — avec l'aimant activé, le chemin suit les sentiers du réseau OSM (Ctrl+Z retire le dernier clic). « Fermer la boucle » referme sur le départ. Pour retirer des points : clic droit + glisser pour les sélectionner, puis Supprimer. La recherche ci-dessus saute à une commune ou une adresse. Pour partir d'un GPX existant (donné par quelqu'un) : « Importer un GPX… »."
              : mode === "point"
              ? "Cliquez les points un à un (un second clic les retire de la sélection). Clic droit + glisser : sélection rectangulaire, dans tous les modes. Molette : zoomer — les points sont bien séparés à fort zoom. Échap : tout désélectionner."
              : mode === "rect"
              ? "Cliquez-glissez sur la carte : tous les points dans le rectangle rejoignent la sélection. Astuce : le clic droit + glisser fait la même chose dans TOUS les modes — restez en mode Point pour déplacer la carte au glisser-gauche (Maj+clic-glisser fonctionne aussi)."
              : mode === "link"
              ? "Prolonger ou refermer : cliquez le point de départ ou d'arrivée (extrémité du tracé) pour ancrer, puis dessinez la suite sur la carte — avec l'aimant activé, le dessin suit les chemins du réseau OSM. « Fermer la boucle » (ou clic sur l'autre extrémité) referme le tracé. Une série dessinée = une annulation (Ctrl+Z)."
              : "Compléter un tronçon : cliquez la ligne du tracé à l'endroit à compléter (ou cliquez deux points VOISINS), puis dessinez — chaque clic insère le tronçon dans le segment choisi (avec l'aimant activé, le chemin suit les chemins du réseau OSM). Pour remplacer un tronçon erroné : supprimez-le d'abord (mode Point ou Rectangle), puis insérez. Une série dessinée = une annulation."}
          </p>
          <div className="cf-tedit__tools">
            <button
              type="button"
              className={`cf-tedit__tool${magnetOn ? " is-active" : ""}`}
              onClick={() => setMagnetOn((v) => !v)}
              title="L'aimant colle les tronçons dessinés (Liaison, Insertion, création) aux chemins du réseau OSM via les moteurs publics Valhalla (piéton) puis OSRM. Jamais appliqué au tracé enregistré, jamais bloquant."
            >
              Aimant routier : {magnetOn ? "activé" : "désactivé"}
            </button>
            <button
              type="button"
              className={`cf-tedit__tool${simplifyOpen ? " is-active" : ""}`}
              onClick={() => setSimplifyOpen((v) => !v)}
              disabled={!points || points.length < 3}
              title="Outil « Simplifier » (Douglas-Peucker manuel) : retire les points qui suivent le fil droit à la tolérance choisie, avec aperçu pointillé et annulation"
            >
              Simplifier…
            </button>
          </div>
          {simplifyOpen ? (
            <div className="cf-tedit__simplify">
              <label htmlFor="cf-tedit-tol">Tolérance : {tolM} m</label>
              <input
                id="cf-tedit-tol"
                type="range"
                min={1}
                max={50}
                step={1}
                value={tolM}
                onChange={(e) => setTolM(Number(e.target.value) || 1)}
                aria-label="Tolérance de simplification en mètres"
              />
              <p className="cf-tedit__note">
                Aperçu pointillé ochre : {points?.length ?? 0} →{" "}
                {simplifyPreview?.length ?? 0} points
                {metrics && simplifyMetrics
                  ? `, distance ${metrics.distanceKm.toFixed(2)} → ${simplifyMetrics.distanceKm.toFixed(2)} km`
                  : ""}
                . Les points conservés gardent altitude et heure.
              </p>
              <div className="cf-tedit__history">
                <button
                  type="button"
                  className="cf-tedit__btn"
                  onClick={applySimplify}
                  disabled={!simplifyPreview || simplifyPreview.length < 2}
                  title="Remplace le tracé par la version simplifiée aperçue (Ctrl+Z pour annuler)"
                >
                  Appliquer
                </button>
                <button
                  type="button"
                  className="cf-tedit__btn"
                  onClick={() => setSimplifyOpen(false)}
                  title="Refermer l'outil sans rien changer"
                >
                  Annuler
                </button>
              </div>
            </div>
          ) : null}
          {mode === "draw" || linkIdx != null || insA != null ? (
            <div className="cf-tedit__history">
              {mode === "draw" ? (
                <button
                  type="button"
                  className="cf-tedit__btn"
                  onClick={closeLoopDraw}
                  disabled={(points?.length ?? 0) < 2}
                  title="Referme le tracé sur son point de départ (le dernier point duplique les coordonnées du premier)"
                >
                  Fermer la boucle
                </button>
              ) : null}
              {mode === "link" ? (
                <button
                  type="button"
                  className="cf-tedit__btn"
                  onClick={closeLoop}
                  title="Referme le tracé sur son point de départ"
                >
                  Fermer la boucle
                </button>
              ) : null}
              {linkIdx != null || insA != null ? (
                <button
                  type="button"
                  className="cf-tedit__btn"
                  onClick={() => {
                    endRun();
                    setStatus("Saisie terminée.");
                  }}
                  title="Terminer la saisie en cours (Échap)"
                >
                  Terminer la saisie
                </button>
              ) : null}
            </div>
          ) : null}
          <div className="cf-tedit__stats">
            <div className="cf-tedit__stat">
              <span>Points</span>
              <strong>{points ? points.length : "…"}</strong>
            </div>
            <div className="cf-tedit__stat">
              <span>Sélection</span>
              <strong>{selected.size}</strong>
            </div>
            <div className="cf-tedit__stat">
              <span>Distance</span>
              <strong>{metrics ? `${metrics.distanceKm.toFixed(2)} km` : "—"}</strong>
            </div>
            <div className="cf-tedit__stat">
              <span>D+</span>
              <strong>{metrics ? `${Math.round(metrics.gainM)} m` : "—"}</strong>
            </div>
          </div>
          <button
            type="button"
            className="cf-tedit__btn cf-tedit__btn--danger"
            onClick={deleteSelected}
            disabled={selected.size === 0}
            title="Supprimer les points sélectionnés (touche Suppr) — le tracé se reconnecte automatiquement"
          >
            Supprimer la sélection{selected.size > 0 ? ` (${selected.size})` : ""}
          </button>
          <div className="cf-tedit__history">
            <button
              type="button"
              className="cf-tedit__btn"
              onClick={undo}
              disabled={history.length === 0}
              title="Annuler la dernière opération (Ctrl+Z)"
            >
              Annuler
            </button>
            <button
              type="button"
              className="cf-tedit__btn"
              onClick={redo}
              disabled={future.length === 0}
              title="Rétablir (Ctrl+Y)"
            >
              Rétablir
            </button>
          </div>
          <button type="button" className="cf-tedit__btn" onClick={fit}>
            Recadrer sur le tracé
          </button>
          {!maptilerKey ? (
            <p className="cf-tedit__error" role="alert">
              Clé MapTiler absente du .env (MAPTILER_KEY) : la carte ne peut
              pas s&apos;afficher. Vérifie la variable puis redémarre
              <code> npm run dev</code> (le .env n&apos;est lu qu&apos;au démarrage).
            </p>
          ) : error ? (
            <p className="cf-tedit__error" role="alert">
              {error}
            </p>
          ) : status ? (
            <p className="cf-tedit__status">{status}</p>
          ) : null}
          {!points && !error ? <p className="cf-tedit__status">Lecture du GPX…</p> : null}
          <p className="cf-tedit__note">
            {create
              ? "Le tracé dessiné entre dans la liste « Sélectionnés » à la création (statut Sélectionné, titre local), puis suit le même pipeline qu'un tracé Strava : édition, « Prêts à publier », création d'itinéraire. Le fond Plan OSM sert à dessiner sur les routes et chemins visibles."
              : "Reconnexion automatique : le tracé est la ligne reliant les points restants, aucune interruption possible. « Enregistrer » met la version courante en base ; « Restaurer l'original » remet l'archive (conservée)."}
          </p>
        </aside>
      </div>
    </div>
  );
}
