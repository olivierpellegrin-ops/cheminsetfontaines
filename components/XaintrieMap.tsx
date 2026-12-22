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
 *
 * Au survol (ou au focus clavier) d'une zone active, SON libellé passe en
 * ochre à liseré foncé, comme la zone (retouche Olivier 22/12) : l'original
 * Framer le faisait par état React, ici des règles CSS par commune sont
 * générées pour les zones actives (corrélation zone ↔ libellé via
 * data-zone + combinateur frère, l'ordre de peinture zones-then-labels
 * de l'original est conservé).
 */
export default function XaintrieMap({ activeSlugs }: { activeSlugs: string[] }) {
  const active = new Set(activeSlugs);

  // Règles « survol de la zone → son libellé » pour les zones actives :
  // l'ancre et le libellé d'une même commune sont frères dans le <svg>
  // (ancre en passe 1, libellé en passe 2), le combinateur ~ fait le lien.
  const labelHoverRules = XAINTRIE_ZONES.filter((zone) =>
    active.has(zone.slug)
  )
    .map(
      (zone) =>
        `.xaintrie-link[data-zone="${zone.slug}"]:hover ~ .xaintrie-label[data-zone="${zone.slug}"],\n` +
        `.xaintrie-link[data-zone="${zone.slug}"]:focus-visible ~ .xaintrie-label[data-zone="${zone.slug}"] ` +
        `{ fill: #c2892f; stroke: #875f21; }`
    )
    .join("\n");

  return (
    <>
      {labelHoverRules ? <style>{labelHoverRules}</style> : null}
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
            data-zone={zone.slug}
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
          data-zone={zone.slug}
        >
          {zone.name}
        </text>
      ))}
      </svg>
    </>
  );
}
