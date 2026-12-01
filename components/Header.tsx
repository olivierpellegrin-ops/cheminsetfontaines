"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { NAV_LINKS } from "@/lib/site";

/**
 * Header reproduit du composant Framer « Association Layout » + Mobile
 * Navigation (menu hamburger, même liens, même libellés).
 *
 * Audit mobile du 30/11 (relevé HTTrack « Mobile Navigation ») :
 * - titre « Chemins & Fontaines » dans la barre mobile ;
 * - bouton en pastille ochre : burger OU croix ✕ selon l'état ;
 * - liens Fira Sans 18/600 #f4f1e8, courant #fff, hover ochre ;
 * - Newsletters au MILIEU du menu (NAV_LINKS seul, plus d'ajout en dur) ;
 * - nav desktop SANS display:flex inline (le @media pilote l'affichage,
 *   sinon double menu desktop + burger sur mobile depuis l'origine).
 */
export default function Header() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();

  return (
    <header
      style={{
        /* Original Framer : position:relative (aucun sticky dans le CSS
           HTTrack) — le menu déroule avec la page. */
        position: "relative",
        background: "var(--forest)",
      }}
    >
      {/* Barre Framer d'origine : pleine largeur, structure à 3 zones —
          logo (emplacement vide chez Framer), liens CENTRÉS, FR/EN à
          droite. Mobile : titre à gauche, pastille burger à droite. */}
      <div className="header-bar">
        {/* Emplacement du logo Framer (ancre vide dans le HTML source) */}
        <span className="desktop-nav" aria-hidden style={{ width: 0 }} />

        {/* Titre mobile « Chemins & Fontaines » (barre du composant Framer
            « Mobile Navigation ») */}
        <span className="mobile-title">Chemins & Fontaines</span>

        {/* Navigation desktop — PAS de display:flex inline : c'est le
            @media .desktop-nav qui pilote l'affichage. */}
        <nav
          aria-label="Navigation principale"
          className="desktop-nav"
          style={{ alignItems: "center", gap: 18 }}
        >
          {NAV_LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              style={{
                fontSize: 18,
                fontWeight: 500,
                color: pathname === l.href ? "var(--parchment)" : "#fff",
              }}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <span
          className="desktop-nav"
          style={{ fontSize: 18, fontWeight: 600, color: "rgba(255, 255, 255, 0.85)" }}
        >
          FR / EN
        </span>

        {/* Bouton menu mobile : pastille ochre, burger OU croix ✕ */}
        <button
          aria-label={open ? "Fermer le menu" : "Ouvrir le menu"}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
          className="mobile-toggle"
        >
          {open ? (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M5 5l14 14M19 5L5 19"
                stroke="var(--forest)"
                strokeWidth="2.4"
                strokeLinecap="round"
              />
            </svg>
          ) : (
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
              <path
                d="M4 5h16M4 12h16M4 19h16"
                stroke="var(--forest)"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </svg>
          )}
        </button>
      </div>

      {/* Menu mobile */}
      {open && (
        <nav
          aria-label="Navigation mobile"
          style={{
            borderTop: "1px solid rgba(255, 255, 255, 0.15)",
            background: "var(--forest)",
          }}
        >
          <div className="container mobile-menu">
            {NAV_LINKS.map((l) => (
              <Link
                key={l.href}
                href={l.href}
                onClick={() => setOpen(false)}
                className="mobile-menu-link"
                data-current={pathname === l.href || undefined}
              >
                {l.label}
              </Link>
            ))}
          </div>
        </nav>
      )}
    </header>
  );
}
