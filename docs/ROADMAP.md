# Feuille de route

*État au 25/11/2026 (v1.2 des specs). Production : Vercel (Hobby) + PostgreSQL Neon eu-central-1, déploiement automatique à chaque push main.*

## v0.1 — Socle (livré)

- [x] Next.js 15 + TS strict + Prisma/PostgreSQL + docker compose
- [x] Pages FR : home (mission, 3 derniers events — Q6, itinéraires, dons,
      adhésion, newsletter), routes (regroupées par commune — Q16, avec ancres),
      fiche itinéraire (+ album photos), events, newsletters, dons, contact, carte
- [x] Squelette `/en` « English Version — Under Construction » (Q1, obligatoire)
- [x] Modale d'adhésion à l'identique (9 champs + honeypots `website`/`company`)
- [x] Server actions + honeypots (newsletter, adhésion, contact)
- [x] Téléchargement GPX nommé (`/api/gpx/<slug>`)
- [x] Galerie 3/2/1, ratio 4:3, rayon 14 px, lightbox clavier (Échap/flèches)
- [x] Seed depuis les CSV Framer (normalisation slugs Q2, difficultés,
      communes INSEE, brouillons Events conservés hors ligne)
- [x] Redirections 301 des slugs normalisés ; aucune redirection Framer (Q8)
- [x] Charte §9.6 en tokens CSS ; `prefers-reduced-motion`
- [x] sitemap.xml + robots.txt ; CI GitHub Actions (seed + typecheck + build)

## v0.2 — Portage pixel & médias (largement livré)

- [x] ~~Ajout des 25 GPX locaux puis retrait du fallback Framer~~ (25/11 : les 25
      traces servies localement, parité md5 25/25 ; le fallback ne joue plus que
      si le fichier local manque)
- [x] ~~Logo/brand depuis `01_Identite/`~~ (25/11 : marque du modèle e-mail
      re-hébergée dans `public/images/brand/` — logos, QR, icônes sociales ;
      **plus aucune image visible du site ni des e-mails servie par un CDN externe**)
- [x] ~~Photos auto-hébergées (`1200x800` uniquement)~~ (25/11 : migration des 25
      photos principales + 6 albums + panneaux FFR compressés ; hero/dons/
      couverture newsletter en WebP côté `public/images/home|newsletters`)
- [ ] Passage AVIF/WebP systématique (Sharp) pour les photos restantes
- [ ] Carte SVG interactive (portage de `XaintrieTownshipMap.tsx`,
      30 communes + codes INSEE + 16 interactives) — module non essentiel
      acté le 22/11 (la carte n'est pas accessible aux visiteurs actuellement)
- [x] Chantier « Remplacement Mailchimp » (spec du 25/11/2026, **dev interne**,
      D1-D6 actées — Brevo abandonné, reste plan B relais SMTP) :
      [x] N0 socle MailService (SMTP Gandi + Mailpit local + notification
      contact, `EmailOutbox`, jamais-throw) ;
      [x] N1 double opt-in souscripteurs (confirmation à jeton, bienvenue,
      désinscription 1 clic, admin souscripteurs, script import Mailchimp) ;
      [x] N2 parcours e-mails adhérents (confirmation à jeton 30 j, fiche au
      bureau, admin membres + export CSV, bienvenue à la création, rappels de
      renouvellement **à l'anniversaire de paiement**, suppression RGPD) ;
      [x] N3 éditeur de newsletters (génération mensuelle, éditeur par blocs,
      aperçu et test d'envoi avec garde « test à jour de la version ») ;
      [x] N3.5 clonage + newsletter vierge ; [x] N3.6 calage du modèle e-mail
      Mailchimp (coquille + logo/QR/réseaux/divider) ; [x] N3.7 « Créer d'après
      le modèle » (septembre reconstruit en blocs) ; [x] N3.8/N3.8b bouton
      Annuler avec garde anti-perte + boutons compacts ;
      [x] N3.9 WYSIWYG : [x] 1/2 canvas vivant (toolbar, réglages au clic,
      aperçu réel dans la page), [x] 2/2 glisser-déposer par poignée +
      édition en place (paragraphes, titres, colonnes d'itinéraire) ;
      [x] Internalisation des anciens numéros Mailchimp (30/11) : le numéro
      d'août 2026 reconstruit en blocs depuis l'export HTML (modèle interne
      à côté du modèle septembre), action « Internaliser » dans l'admin qui
      remplace le lien Mailchimp, page d'archive publique
      /fr/newsletters/<slug> rendue par le moteur d'e-mail, bouton « Lire »
      interne — le compte Mailchimp peut être fermé sans lien mort ;
      [x] correctif internalisation (30/11 au soir) : un numéro internalisé
      (archivée SANS envoi réel) reste MODIFIABLE dans l'éditeur (la garde
      « déjà envoyé » ne s'applique qu'à un envoi réel, sentAt), et le bouton
      « Internaliser » reste disponible sur ces numéros pour ré-injecter les
      blocs (mauvais modèle, retouche complète) ;

      [x] N4 envoi de masse + reprise par lots (30/11) : action
      `sendNewsletterToSubscribers` gardée par le statut « prêt » ET un
      test d'envoi ÉMIS sur la version courante des blocs (empreinte
      FNV-1a) ; rendu unique du numéro, lien de désinscription individuel
      par remplacement de jeton, en-têtes `List-Unsubscribe`/`One-Click`,
      envoi par lots de 10 avec budget temps (~45 s) et REPRISE : les
      lignes outbox sent/skipped marquent les destinataires déjà traités,
      le panneau client relance automatiquement tant qu'il reste des
      destinataires (pas de cron en Hobby, `maxDuration` ramené au
      plafond du plan) ; finalisation `valide_envoyee` + `sentAt` +
      `recipientCount`, archive publique automatique ; suppression
      interdite dès que l'envoi a commencé ; DNS SPF/DKIM/DMARC Gandi =
      opération bureau (docs/DEPLOIEMENT.md §4, cible mail-tester ≥ 8/10) ;
      [ ] N5 réseaux sociaux assistés
- [x] ~~Import abonnés Mailchimp~~ (25/11 : 39 `subscribed` importés sans
      re-opt-in — D4 —, 5 `cleaned` exclues ; libellés FR de l'export couverts)
- [x] ~~Mentions légales/RGPD~~ (1/12 : RNA W192001539 + création 5/3/2026 —
      pages fr/mentions-legales et fr/confidentialite, liens footer, sitemap)
- [ ] Remplacer le lien Instagram générique par le vrai compte (s'il existe)

## v0.3 — Back office (livré)

- [x] Auth.js (rôles `admin`/`bureau`), `/admin/*` non indexé (B0, 23-24/11)
- [x] CRUD itinéraires complet (B2-B4) : formulaires Zod, slug auto/éditable,
      toggle brouillon/publication, suppression avec nettoyage des fichiers,
      uploads image principale + album avec garde-fous de taille (B3)
- [x] **Viewer GPX satellite 3D intégré** (MapLibre + MapTiler) : métriques
      Garmin, profil d'altitude, relief DEM, **capture 1200×800 injectée comme
      photo principale** (Gimp supprimé de la routine), caméra sauvegardée pour
      re-cadrage (V1.1, 24-25/11)
- [x] Export CSV adhérents/souscripteurs pour le bureau (Excel FR : `;` + BOM)
- [ ] Import/export CSV génériques par collection
- [x] Analytics légère (spec §14 : Umami Cloud Hobby UE, mesure d'audience exemptée de consentement — code livré le 1/12 : composant Analytics, lien dashboard admin, page confidentialité ; **A1 FAIT le 1/12** : compte Umami région UE créé, variables d'env posées Vercel + .env local, DNT activé ; ce commit déclenche le redéploiement qui active le script)

## v0.4 — Agent Strava (§7 des specs)

- [ ] Ingestion du ZIP d'export Strava (`06_Strava/export/`)
- [ ] Filtrage géographique Xaintrie (validation visuelle — Q13 acté : oui,
      plus tard) ; enrichissement (titre/description par modèle Mistral)
- [ ] Dédoublonnage (Hausdorff simplifiée) et stock tampon de brouillons
- [ ] Écran « Import Strava » + journal des imports ; suivi incrémental
      API OAuth (app Strava à créer — Q12/Q14 descopés v1)

## v0.5 — Éditeur de tracés GPX (§13 des specs, 30/11/2026)

- [x] G1 — page plein écran `/admin/traces/[id]/editer`, sélection de points
      (clic + rectangle), suppression avec reconnexion automatique du tracé,
      undo/redo, « Recadrer sur le tracé », métriques recalculées,
      téléchargement du GPX corrigé, bouton « Modifier » des listes 2-3 branché ;
      **clic droit + glisser** = sélection rectangulaire dans TOUS les modes
      (ajout du 30/11 au soir, pour éliminer les faisceaux GPS en masse)
- [x] G2 — liaison de 2 points (fermer la boucle) + insertion de points
      entre voisins : modes Liaison (ancrage sur une extrémité, dessin à la
      carte, fermeture de boucle dupliquant le point de départ) et Insertion
      (deux ancres voisines, dessin entre elles), ancres surlignées, undo par
      série dessinée — livrée le 30/11
- [x] G3 — sauvegarde en base (`gpxOriginalContent`/`gpxEditedAt`), action
      « Enregistrer » de l'éditeur, « Restaurer l'original » (archive
      conservée, restauration répétable) ; le pipeline d'itinéraire S4
      consomme la version éditée (`gpxContent`) — livrée le 30/11
- [x] G4 — création from scratch (recherche commune/adresse MapTiler,
      fond Plan OSM, dessin point à point) — livrée le 30/11 au soir :
      page « Nouveau tracé » réutilisant l'éditeur (mode Dessin, fermeture
      de boucle), entrée directe en « Sélectionnés » (statut SELECTED,
      titre local)
- [x] G5 — aimant routier (Valhalla/OSRM publics) + outil « Simplifier »
      (Douglas-Peucker manuel, D5) — livrée le 30/11 au soir :
      interface `RouterEngine` (lib/router-engine.ts, Valhalla pédestre
      puis OSRM Match en repli, best-effort jamais bloquant, E4 respecté :
      aimant sur les seuls tronçons dessinés), panneau Simplifier avec
      curseur, aperçu pointillé et undo
- [x] G6 — import d'un GPX dans « Nouveau tracé » — livrée le 30/11 au
      soir : bouton « Importer un GPX… » (explorateur de fichiers, limite
      10 Mo) qui remplit le tracé depuis un GPX fourni par quelqu'un
      d'autre (altitude et heures conservées), cadrage automatique, titre
      pré-rempli depuis le nom du fichier (modifiable), toutes les
      corrections disponibles avant « Créer le tracé » (statut SELECTED,
      pipeline habituel) ; l'import = une étape d'undo

## Production (livré le 24/11, bascule DNS en attente)

- [x] Vercel (Hobby) + Neon eu-central-1 (Frankfurt) ; domaine et messagerie
      restent chez Gandi
- [x] Workflow GitHub Actions « Production (base Neon) » : `prisma db push`
      sur main si `prisma/**` touché + seed initial manuel (dispatch) ;
      échecs = logs en issue auto fermée au run vert suivant ;
      `accept_data_loss` uniquement en dispatch manuel explicite
- [x] Build production Ready validé (public + back office + viewer)
- [x] **Stockage prod (30/11)** : abstraction `lib/storage.ts` — uploads du
      back-office (GPX, photo principale, capture viewer, albums) en Vercel
      Blob quand `BLOB_READ_WRITE_TOKEN` est présent (chemins déterministes,
      renommage de slug = copie+suppression), écriture `public/` inchangée
      en dev ; colonne `Route.gpxBlobUrl` + `/api/gpx/<slug>` sert le blob ;
      `next/image` accepte `*.public.blob.vercel-storage.com`.
      Limite plateforme : un upload serveur sur Vercel est plafonné à ~4,5 Mo
      par requête (GPX de randonnée typiques < 1 Mo, capture ~300-500 Ko) ;
      si un jour un album complet dépasse, passer aux client uploads.
- [ ] **Bascule DNS Gandi (A + www CNAME, sans toucher MX/SPF/DKIM) — À LA
      TOUTE FIN du chantier, comme acté**, puis checklist post-déploiement
      (robots/sitemap, 301 slugs, **restriction Origins MapTiler**)

## Sécurité des dépendances (livré le 1/12)

- [x] **Audit npm (25/11) traité** : maplibre-gl 5 → **6** (CRITIQUE XSS
      contournement de DOM sanitize, corrigé 6.4.1+ ; v6 = ESM-only, import
      namespace + `setWorkerUrl()` obligatoire sous bundler Next.js, WebGL2
      requis) ; zod 3 → **4** (`invalid_type_error` → `error`, seule API
      utilisée : `z.object`/`safeParse`/`issues`) ; prisma 6.2 → **6.9**
      (`@prisma/config` ne dépend plus d'effect/deepmerge-ts) ;
      override **postcss 8.5.34** (advisories build-time via next 15).
      Recette : viewer GPX (aperçu + capture 1200×800) et éditeur de tracés
      à re-tester après `npm install`.
- [x] **État dégradé Strava « jetons indéchiffrables » (PR #58, 1/12)** :
      AUTH_SECRET différent → bandeau « Connexion Strava illisible » +
      « Réinitialiser la connexion », synchro désactivée, message d'action
      explicite partout (règle : un état dégradé guide sa réparation).

## Décisions non bloquantes restantes

- Q6/Q9 : années des 3 events brouillons à compléter à la publication
- Q7 : ~~hébergement~~ **résolu le 24/11 (Vercel + Neon)**
- Q15 : ~~Brevo~~ **remplacé le 25/11 par le développement interne** (plan B relais SMTP)
- `circuit-des-3-sapins` vs titre « Chemins des Marchands de Parapluie » :
  arbitrage slug conservé tel quel en v0.1 (redirection si renommage)
