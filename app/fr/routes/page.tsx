import Link from "next/link";
import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { normalizeSlug } from "@/lib/slug";
import { isXaintrieSlug } from "@/lib/xaintrie";
import GPXButton from "@/components/GPXButton";
import ZoomImage from "@/components/ZoomImage";
import XaintrieMap from "@/components/XaintrieMap";
import "./carte-xaintrie.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Itinéraires",
  description:
    "Tous les itinéraires de l'association, regroupés par commune. Téléchargez nos traces GPX et préparez votre prochaine marche en Corrèze.",
};

// Ligne brute renvoyée par Prisma (avant enrichissement).
type RouteRow = {
  slug: string;
  title: string;
  description: string;
  detailsRaw: string;
  townshipLabel: string;
  imageUrl: string | null;
  photos: { id: string }[];
  commune: { slug: string; name: string } | null;
  updatedAt: Date;
};

// Ligne enrichie : hasAlbum est calculé localement.
type Rt = RouteRow & { hasAlbum: boolean };

// Groupe d'itinéraires d'une même commune. Q16 + brique CX (22/12) :
// regroupement par commune (fix durable du doublon de libellés, l'ancre
// de la carte est le slug Commune), le titre affiché reste le libellé
// historique (townshipLabel) de la fiche la plus récente du groupe.
type Group = {
  anchor: string;
  title: string;
  latestAt: Date;
  items: Rt[];
};

function RoutesGroup({ group }: { group: Group }) {
  return (
    <div className="routes-group">
      <h3 id={group.anchor} className="routes-group-title routes-anchor">
        {group.title}
      </h3>
      <div className="routes-list">
        {group.items.map((r) => (
          <article key={r.slug} className="card card--tint">
            {r.imageUrl && (
              <ZoomImage
                src={r.imageUrl}
                alt={r.title}
                className="card-image"
              />
            )}
            <div className="routes-card-body">
              <h3 className="routes-card-title">
                <Link href={`/fr/routes/${r.slug}`}>{r.title}</Link>
              </h3>
              <p className="routes-meta">{r.detailsRaw}</p>
              <p className="routes-card-desc">{r.description}</p>
            </div>
            <div className="routes-gpx-wrap">
              <GPXButton slug={r.slug} variant="list" />
            </div>
            {r.hasAlbum && (
              <Link
                href={`/fr/routes/${r.slug}#album`}
                className="routes-album"
              >
                Album photos
              </Link>
            )}
          </article>
        ))}
      </div>
    </div>
  );
}

export default async function RoutesPage() {
  const rows: RouteRow[] = await prisma.route.findMany({
    where: { status: "published" },
    orderBy: [
      { commune: { slug: "asc" } },
      { townshipLabel: "asc" },
      { title: "asc" },
    ],
    select: {
      slug: true,
      title: true,
      description: true,
      detailsRaw: true,
      townshipLabel: true,
      imageUrl: true,
      updatedAt: true,
      photos: { select: { id: true } },
      commune: { select: { slug: true, name: true } },
    },
  });

  // Regroupement par commune ; une fiche sans commune reste groupée sous
  // son libellé et va en « Hors Xaintrie ».
  const groups = new Map<string, Group>();
  for (const r of rows) {
    const item: Rt = { ...r, hasAlbum: r.photos.length > 0 };
    const key = r.commune?.slug ?? `label:${normalizeSlug(r.townshipLabel)}`;
    const existing = groups.get(key);
    if (existing) {
      existing.items.push(item);
      if (r.updatedAt > existing.latestAt) {
        existing.title = r.townshipLabel.trim();
        existing.latestAt = r.updatedAt;
      }
    } else {
      groups.set(key, {
        anchor: r.commune?.slug ?? normalizeSlug(r.townshipLabel),
        title: r.townshipLabel.trim(),
        latestAt: r.updatedAt,
        items: [item],
      });
    }
  }

  const ordered = [...groups.values()].sort((a, b) =>
    a.title.localeCompare(b.title, "fr")
  );
  const xaintrieGroups = ordered.filter((g) => isXaintrieSlug(g.anchor));
  const horsGroups = ordered.filter((g) => !isXaintrieSlug(g.anchor));

  return (
    <section className="routes-arc">
      <h2 className="routes-h2">Tous les itinéraires</h2>
      <p className="routes-lead">
        Téléchargez nos traces GPX et préparez votre prochaine marche en Corrèze.
      </p>

      {/* Brique CX (22/12) : accès rapide par la carte de la Xaintrie,
          à l'identique du composant Framer. Zones cliquables = communes
          avec itinéraire publié ; le bouton mène à la section basse. */}
      <div className="xaintrie-map-block">
        <div className="xaintrie-map-label">Territoires de la Xaintrie</div>
        <XaintrieMap activeSlugs={xaintrieGroups.map((g) => g.anchor)} />
        {horsGroups.length > 0 && (
          <a href="#hors-xaintrie" className="xaintrie-hors-btn">
            Hors Xaintrie
          </a>
        )}
      </div>

      <div className="routes-section">
        <h2 className="routes-h2 routes-anchor">Xaintrie</h2>
        {xaintrieGroups.map((g) => (
          <RoutesGroup key={g.anchor} group={g} />
        ))}
      </div>

      {horsGroups.length > 0 && (
        <div className="routes-section">
          <h2 id="hors-xaintrie" className="routes-h2 routes-anchor">
            Hors Xaintrie
          </h2>
          {horsGroups.map((g) => (
            <RoutesGroup key={g.anchor} group={g} />
          ))}
        </div>
      )}
    </section>
  );
}
