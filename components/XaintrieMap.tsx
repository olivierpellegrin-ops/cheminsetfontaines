import { XAINTRIE_ZONES } from "@/lib/xaintrie";

/**
 * Carte de la Xaintrie — reproduction À L'IDENTIQUE du composant Framer
 * XaintrieTownshipMap (brique CX, 22/12/2026) : 30 communes tracées,
 * libellés au centre des zones, base sauge #6E836D, survol ochre #C2892F.
 *
 * Différence avec l'original : les event handlers Framer deviennent des
 * liens d'ancres natifs vers le groupe de la commune sur la page
 * Itinéraires. Une zone est active si sa commune a au moins un itinéraire
 * publié (prop activeSlugs calculée par la page, donc toujours à jour) ;
 * les autres sont atténuées et non cliquables.
 *
 * Server component, ZÉRO JavaScript client : le survol, le focus et les
 * transitions sont gérés en CSS (carte-xaintrie.css), la navigation est
 * un simple lien d'ancre natif (Tab + Entrée fonctionne partout).
 */
export default function XaintrieMap({ activeSlugs }: { activeSlugs: string[] }) {
  const active = new Set(activeSlugs);
  return (
    <svg
      viewBox="0 0 800 472"
      width="100%"
      height="auto"
      role="img"
      aria-label="Territoires de la Xaintrie"
      className="xaintrie-map"
    >
      {XAINTRIE_ZONES.map((zone) =>
        active.has(zone.slug) ? (
          <a
            key={zone.insee}
            href={`#${zone.slug}`}
            tabIndex={0}
            className="xaintrie-link"
            aria-label={`Itinéraires à ${zone.name}`}
          >
            <path d={zone.d} className="xaintrie-zone" />
          </a>
        ) : (
          <path
            key={zone.insee}
            d={zone.d}
            className="xaintrie-zone xaintrie-zone--muted"
          />
        )
      )}
      {XAINTRIE_ZONES.map((zone) => (
        <text
          key={`${zone.insee}-label`}
          x={zone.label.x}
          y={zone.label.y}
          fontSize={zone.label.fontSize}
          textAnchor="middle"
          dominantBaseline="middle"
          className="xaintrie-label"
        >
          {zone.name}
        </text>
      ))}
    </svg>
  );
}
