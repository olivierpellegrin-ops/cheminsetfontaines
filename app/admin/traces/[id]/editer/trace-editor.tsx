"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  computeEditMetrics,
  parseGpxPoints,
  pointsToGpx,
  type EditPoint,
} from "@/lib/gpx-edit";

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
 * Correction « carte blanche » (30/11) : en dev le CSS de la page est injecté
 * après l'hydratation — la carte attend donc le layout réel du conteneur
 * (polling > 10 px) avant de se construire, sinon le cadrage initial
 * dégénérait (zoom ~212) et le rendu était une unique tuile sur-zoomée.
 *
 * Sélection : clic point à point (mode Point) ou rectangle dessiné à la
 * souris (mode Rectangle, ou Maj+clic-glisser) — indispensable pour les
 * piétinements qui font des dizaines de points d'affilée. Undo/redo complet
 * (Ctrl+Z / Ctrl+Y), métriques recalculées en direct. G2 ajoutera la liaison
 * et l'insertion de points, G3 l'enregistrement en base : ici, la sortie
 * d'une édition est le bouton « Télécharger le GPX corrigé ».
 *
 * Le GPX est parsé et resérialisé dans le navigateur (lib/gpx-edit.ts) :
 * <ele>/<time> des points conservés sont recopiés tels quels.
 */

const TRACE_COLOR = "#ffd500";
const ACCENT_COLOR = "#c08a21";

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
}: {
  traceId: string;
  title: string;
  maptilerKey: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rectBoxRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const startMarkerRef = useRef<maplibregl.Marker | null>(null);
  const endMarkerRef = useRef<maplibregl.Marker | null>(null);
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
  const lastMapErrorRef = useRef<string | null>(null);
  const drawStartRef = useRef<{ x: number; y: number } | null>(null);
  const pollAttemptsRef = useRef(0);

  const [points, setPoints] = useState<EditPoint[] | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [mode, setMode] = useState<"point" | "rect">("point");
  const [history, setHistory] = useState<EditPoint[][]>([]);
  const [future, setFuture] = useState<EditPoint[][]>([]);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [diag, setDiag] = useState<string | null>(null);

  const metrics = useMemo(
    () => (points ? computeEditMetrics(points) : null),
    [points]
  );
  const dirty = points != null && points !== baselineRef.current;

  // Le mode rectangle est lu par des handlers DOM : il vit aussi en ref.
  useEffect(() => {
    rectActiveRef.current = mode === "rect";
  }, [mode]);

  // Points toujours à jour pour handlers et actions.
  useEffect(() => {
    pointsRef.current = points;
  }, [points]);

  // DIAGNOSTIC temporaire (incident « carte blanche », à retirer après cause
  // trouvée) : le composant s'auto-inspecte et affiche son état réel dans le
  // panneau — dimensions du conteneur, présence du DOM MapLibre, instance,
  // style, canvas, et dernière erreur carte même si elle ne matche pas le
  // filtre du bandeau. Rien à ouvrir côté utilisateur : tout s'affiche ici.
  useEffect(() => {
    const lines = () => {
      const c = containerRef.current;
      const map = mapRef.current;
      const r = c ? c.getBoundingClientRect() : null;
      const inspect = (el: Element | null | undefined) => {
        if (!el) return "-";
        const cs = getComputedStyle(el);
        const b = el.getBoundingClientRect();
        return `pos=${cs.position} t=${cs.top} r=${cs.right} b=${cs.bottom} l=${cs.left} taille=${Math.round(b.width)}x${Math.round(b.height)}`;
      };
      const anc: string[] = [];
      let n: HTMLElement | null = c?.parentElement ?? null;
      while (n && anc.length < 6) {
        const cs = getComputedStyle(n);
        const b = n.getBoundingClientRect();
        anc.push(
          `${n.tagName}.${String(n.className).split(" ")[0].slice(0, 22)} ${cs.position} h=${Math.round(b.height)}` +
            (cs.transform !== "none" ? " TRANSFORM!" : "") +
            (cs.filter !== "none" ? " FILTER!" : "") +
            (cs.getPropertyValue("contain") && cs.getPropertyValue("contain") !== "none" ? " CONTAIN!" : "") +
            (cs.willChange && cs.willChange !== "auto" ? " WILLCHANGE!" : "")
        );
        n = n.parentElement;
      }
      const contStyle = c
        ? `pos=${getComputedStyle(c).position} display=${getComputedStyle(c).display} inline=${
            c.style.cssText || "aucun"
          }`
        : "-";
      // Combien de règles .cf-tedit__map sont réellement vivantes dans le
      // navigateur ? (incident du 30/11 : la règle avait DISPARU en cours
      // de session — conteneur retombé à 0px — alors que le CSS servi et
      // le reste des règles restaient corrects.)
      let mapRules = -1;
      try {
        mapRules = 0;
        for (let i = 0; i < document.styleSheets.length; i++) {
          const sheet = document.styleSheets[i] as CSSStyleSheet;
          if (!sheet) continue;
          let rules: CSSRuleList | null = null;
          try {
            rules = sheet.cssRules;
          } catch {
            continue;
          }
          if (!rules) continue;
          for (let j = 0; j < rules.length; j++) {
            const rule = rules.item(j);
            if (!rule) continue;
            const sel = (rule as CSSStyleRule).selectorText ?? "";
            if (sel.includes("cf-tedit__map")) mapRules += 1;
          }
        }
      } catch {
        mapRules = -1;
      }
      return [
        "Diagnostic (auto-inspection, disparaît après résolution) :",
        `conteneur : ${c ? `${Math.round(r!.width)}x${Math.round(r!.height)}px` : "ABSENT"}`,
        `conteneur (styles) : ${contStyle}`,
        `règles .cf-tedit__map vivantes : ${mapRules}`,
        `poll : ${pollAttemptsRef.current} essai(s)`,
        `instance : ${map ? "créée" : "NON CRÉÉE"} ; style : ${map ? (map.isStyleLoaded() ? "chargé" : "pas chargé") : "-"}`,
        `dernière erreur carte : ${lastMapErrorRef.current ?? "aucune"}`,
        `calque .cf-tedit : ${inspect(c?.parentElement?.parentElement)}`,
        `corps .cf-tedit__body : ${inspect(c?.parentElement)}`,
        `fenêtre : ${window.innerWidth}x${window.innerHeight}`,
        `ancêtres : ${anc.join(" | ")}`,
      ].join("\n");
    };
    setDiag(lines());
    const iv = window.setInterval(() => setDiag(lines()), 1200);
    const stop = window.setTimeout(() => window.clearInterval(iv), 20000);
    return () => {
      window.clearInterval(iv);
      window.clearTimeout(stop);
    };
  }, []);

  // Lecture du GPX via la route admin existante (même canal que l'aperçu [Voir]).
  useEffect(() => {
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
  }, [traceId]);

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
    // CAUSE RACINE « carte blanche » (30/11, enfin identifiée) : en dev, le
    // CSS de la page est injecté par le bundle APRÈS l'hydratation. L'effet
    // démarrait donc avec un conteneur de hauteur quasi nulle : le fitBounds
    // initial calculait un zoom dégénéré (~212) et la carte ne rendait plus
    // qu'une unique tuile sur-zoomée — un écran uni passé pour un fond de
    // carte absent (layout depuis le CSS s'appliquait trop tard, mais le
    // zoom aberrant, lui, restait). On attend donc le VRAI layout
    // (conteneur > 10 px dans les deux sens, polling 50 ms, repli à 5 s)
    // avant de construire la carte. En production le CSS est un <link>
    // bloquant : le polling passe dès la première frame.
    // Par ailleurs une exception levée dans un useEffect n'est jamais
    // remontée par React (ni overlay dev, ni boundary) : le try/catch la
    // rend visible au même titre que les erreurs de style ci-dessous.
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
      lastMapErrorRef.current = msg;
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

      // Sélection / désélection d'un point au clic.
      map.on("click", "gpx-points", (e) => {
        const idx = Number(e.features?.[0]?.properties?.idx);
        if (!Number.isFinite(idx)) return;
        setSelected((s) => {
          const n = new Set(s);
          if (n.has(idx)) n.delete(idx);
          else n.add(idx);
          return n;
        });
      });
      // Clic ailleurs que sur un point : désélection complète.
      map.on("click", (e) => {
        const feats = map.queryRenderedFeatures(e.point, { layers: ["gpx-points"] });
        if (feats.length === 0) setSelected(new Set());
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
      if (e.button !== 0) return;
      if (!rectActiveRef.current && !e.shiftKey) return;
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

    cleanupRun = () => {
      ro.disconnect();
      container.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      loadedRef.current = false;
      startMarkerRef.current?.remove();
      startMarkerRef.current = null;
      endMarkerRef.current?.remove();
      endMarkerRef.current = null;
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
        pollAttemptsRef.current = attempts;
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
    // Marqueurs départ / arrivée (même code couleur que le viewer).
    const first = points[0];
    const last = points[points.length - 1];
    if (!startMarkerRef.current) {
      startMarkerRef.current = new maplibregl.Marker({ color: "#1c6b3a" })
        .setLngLat([first.lng, first.lat])
        .addTo(map);
    } else {
      startMarkerRef.current.setLngLat([first.lng, first.lat]);
    }
    if (!endMarkerRef.current) {
      endMarkerRef.current = new maplibregl.Marker({ color: "#a3252c" })
        .setLngLat([last.lng, last.lat])
        .addTo(map);
    } else {
      endMarkerRef.current.setLngLat([last.lng, last.lat]);
    }
    if (!fittedRef.current) {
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
    if (keep.length < 2) {
      setStatus("Impossible : un tracé doit garder au moins 2 points.");
      return;
    }
    setHistory((h) => [...h, pts]);
    setFuture([]);
    setSelected(new Set());
    setPoints(keep);
    setStatus(
      `${count} point(s) supprimé(s) — tracé reconstruit sur les ${keep.length} points restants.`
    );
  }

  function undo() {
    const pts = pointsRef.current;
    if (!pts || history.length === 0) return;
    const previous = history[history.length - 1];
    setHistory(history.slice(0, -1));
    setFuture([pts, ...future]);
    setPoints(previous);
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
    setSelected(new Set());
    setStatus("Opération rétablie.");
  }

  function fit() {
    const map = mapRef.current;
    const pts = pointsRef.current;
    if (map && pts && pts.length > 0) fitBoundsToPoints(map, pts);
  }

  /** Sortie G1 : le GPX corrigé en téléchargement (l'enregistrement en base arrive en G3). */
  function download() {
    const pts = pointsRef.current;
    if (!pts) return;
    const gpx = pointsToGpx(pts, title);
    const blob = new Blob([gpx], { type: "application/gpx+xml" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const safe = title.replace(/[<>:"/\\|?*]/g, "-").trim() || "trace";
    a.download = `${safe} (corrigé).gpx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus("GPX corrigé téléchargé.");
  }

  // Raccourcis clavier : Échap, Suppr, Ctrl+Z / Ctrl+Y (Ctrl+Maj+Z).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      if (e.key === "Escape") {
        setSelected(new Set());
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
          <strong>{title}</strong>
          {dirty ? (
            <span className="cf-tedit__badge cf-tedit__badge--dirty">
              modifications non enregistrées
            </span>
          ) : (
            <span className="cf-tedit__badge">édition</span>
          )}
        </div>
        <button
          type="button"
          className="cf-tedit__btn"
          onClick={download}
          disabled={!points}
          title="Télécharge le GPX reconstruit à partir des points restants"
        >
          Télécharger le GPX corrigé
        </button>
      </header>

      <div className="cf-tedit__body">
        {/* Layout INLINE, volontairement pas seulement dans trace-editor.css :
            le 30/11 en dev, la règle .cf-tedit__map a disparu du navigateur
            en cours de session (race de feuille de style HMR) alors que le
            reste du CSS restait appliqué — conteneur retombé à 0px de haut,
            carte et contrôles zoom clippés, écran blanc. Un style inline ne
            peut pas disparaître. */}
        <div
          ref={containerRef}
          className="cf-tedit__map"
          style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }}
        />
        <div ref={rectBoxRef} className="cf-tedit__rect" aria-hidden="true" />

        <aside className="cf-tedit__panel">
          <div className="cf-tedit__modes">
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
          </div>
          <p className="cf-tedit__hint">
            {mode === "point"
              ? "Cliquez les points un à un (un second clic les retire de la sélection). Molette : zoomer — les points sont bien séparés à fort zoom. Échap : tout désélectionner."
              : "Cliquez-glissez sur la carte : tous les points dans le rectangle rejoignent la sélection. Pour déplacer la carte, repassez en mode Point (Maj+clic-glisser fonctionne dans les deux modes)."}
          </p>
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
          {diag ? <pre className="cf-tedit__note">{diag}</pre> : null}
          <p className="cf-tedit__note">
            Reconnexion automatique : le tracé est la ligne reliant les points restants,
            aucune interruption possible. L&apos;enregistrement en base arrive avec la
            brique G3 — pour valider une édition, téléchargez le GPX corrigé.
          </p>
        </aside>
      </div>
    </div>
  );
}
