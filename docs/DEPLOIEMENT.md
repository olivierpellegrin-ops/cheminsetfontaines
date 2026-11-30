# Déploiement production — runbook (Vercel + Neon)

> Décisions actées le 24/11/2026 : Vercel (plan Hobby) héberge le site,
> Neon (Francfort, AWS eu-central-1) héberge la base PostgreSQL.
> Le domaine `cheminsetfontaines.fr` ET la mailbox `contact@cheminsetfontaines.fr`
> RESTENT chez Gandi : seule la zone DNS web change, en toute fin de chantier.
>
> NOTE : ce fichier a été écrasé par un placeholder lors d'un push via le
> connecteur GitHub (incident du 24/11) puis reconstruit le 25/11/2026 à
> partir du journal du chantier. Le contenu reflète les décisions déjà
> exécutées ; le compléter si une étape évolue.

## 1. Vue d'ensemble

- **Site** : Vercel, import du repo GitHub `olivierpellegrin-ops/cheminsetfontaines`
  (GitHub App Vercel en « Only select repositories »). Build + déploiement
  automatiques à chaque push sur `main`, previews sur chaque PR.
  À l'import : refuser « Prisma Postgres » et ignorer les blocs « Onboard your
  agent » (Neon et Vercel), le plan « personal projects/Hobby » suffira.
- **Base** : Neon, org « Chemins et Fontaines », projet `cheminsetfontaines`,
  service Postgres UNIQUEMENT (ne rien activer d'autre), région
  AWS eu-central-1 (Francfurt — non modifiable a posteriori). Connection string
  **pooled** (`-pooler.nom_region.aws.neon.tech`), via Computes > Connect >
  Show password.
- **Domaine + messagerie** : chez Gandi, inchangés. La bascule DNS (§5) ne
  JAMAIS toucher aux enregistrements MX ni aux entêtes SPF/DKIM existants de
  la zone : ils portent la réception de `contact@cheminsetfontaines.fr`.

## 2. Secrets et variables

**GitHub Actions** (repo > Settings > Secrets and variables > Actions) :

| Secret | Usage |
|---|---|
| `PROD_DATABASE_URL` | `prisma db push` du workflow « Production (base Neon) » |
| `PROD_ADMIN_EMAIL`, `PROD_ADMIN_PASSWORD`, `PROD_ADMIN_NAME` | seed initial (compte admin de production) |

Rappel : `AUTH_SECRET` n'est PAS un secret GitHub, il ne vit que dans les
variables d'environnement Vercel.

**Vercel** (Projet > Settings > Environment Variables, cocher Production et
Preview) :

| Variable | Valeur |
|---|---|
| `DATABASE_URL` | string pooled Neon (`postgresql://…-pooler…`), pas de `?schema=public` manquant |
| `AUTH_SECRET` | `openssl rand -base64 32` (signature des cookies de session) |
| `MAPTILER_KEY` | clé satellite + terrain-rgb du viewer GPX (restriction « Origins » à acter après bascule DNS) |
| `NOTIFY_EMAIL` | `contact@cheminsetfontaines.fr` (destinataire des notifications bureau) |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `MAIL_FROM` | émission depuis la mailbox Gandi (brique N0 « Remplacement Mailchimp », voir docs/SECRETS.md) |
| `BLOB_READ_WRITE_TOKEN` | posée automatiquement par Vercel quand un Blob Store (Storage > Blob) est créé et lié au projet — brique « stockage prod » : uploads du back-office (GPX, photos, capture viewer) en FS lecture seule |

Créer le Blob Store depuis le dashboard Vercel : onglet **Storage** > **Blob** >
créer un store (région UE de préférence) > **Connect to project** >
`cheminsetfontaines`. `BLOB_READ_WRITE_TOKEN` est alors injectée dans les
variables du projet ; sans elle, le back-office retombe sur l'écriture dans
`public/` (dev local uniquement, échoue en prod).

Aucun secret dans le repo, le chat, ni les issues — règle absolue du chantier.

## 3. Déploiements et base de production

1. Push sur `main` → build Vercel + prévisualisation de branche sur PR.
   Le build Vercel vérifie les types Prisma UNE erreur à la fois : prévoir un
   cycle d'itérations sur la preview de branche avant fusion.
2. Push sur `main` touchant `prisma/**` → le workflow GitHub « Production
   (base Neon) » applique automatiquement `npx prisma db push`. Il est
   volontairement SANS `--accept-data-loss` : un schéma destructif doit
   échouer bruyamment.
3. Seed initial (une seule fois, ou reset des identifiants admin) :
   Actions > « Production (base Neon) » > Run workflow > cocher « seed
   initial ». Le seed fait un UPSERT du compte `PROD_ADMIN_EMAIL` (reset du
   mot de passe = re-run avec la case cochée).
4. Local : `npm install`, `docker compose up -d`, `cp .env.example .env`,
   `npx prisma db push`, `npm run db:seed`, `npm run dev`.

## 4. Délivrabilité des e-mails (avant le premier envoi réel, brique N4)

### 4.1 Variables SMTP sur Vercel (obligatoires, sinon tous les e-mails du site passent silencieusement en « skipped »)

Dans Vercel > projet cheminsetfontaines > Settings > Environment Variables
(Production + Preview), avec les identifiants de la mailbox
`contact@cheminsetfontaines.fr` (fiche Gandi de la mailbox) :

| Variable | Valeur |
| --- | --- |
| `SMTP_HOST` | `mail.gandi.net` |
| `SMTP_PORT` | `587` (STARTTLS) ou `465` (SSL) |
| `SMTP_USER` | `contact@cheminsetfontaines.fr` (adresse complète) |
| `SMTP_PASS` | mot de passe de la mailbox |
| `MAIL_FROM` | `contact@cheminsetfontaines.fr` |

Puis **Redeploy** (les variables sont lues au démarrage de la fonction).

### 4.2 DNS de la zone cheminsetfontaines.fr (Gandi, LiveDNS)

SANS toucher aux MX ni à la bascule web (§5, qui reste à la toute fin) :

1. **SPF** (un SEUL enregistrement TXT sur `@`) :
   `v=spf1 include:_mailcust.gandi.net ~all`
   (service d'envoi = serveurs Gandimail ; si un enregistrement SPF
   existe déjà, fusionner au lieu d'en ajouter un deuxième) ;
2. **DKIM** : Nom de domaine > Boites et redirections Mails >
   Paramètres et sécurité > interrupteur « Signature DKIM » (Gandi publie
   lui-même la clé). En manuel, les CNAME :
   `gm1._domainkey`/`gm2._domainkey`/`gm3._domainkey` →
   `gm1/gm2/gm3.gandimail.net.` ;
3. **DMARC** : TXT sur `_dmarc` :
   `v=DMARC1; p=none; rua=mailto:contact@cheminsetfontaines.fr`
   (surveillance d'abord ; monter en `quarantine` puis `reject` après
   quelques semaines de rapports propres) ;
4. **Validation** : http://mail-tester.com — depuis l'éditeur d'un numéro,
   « Envoyer le test » vers l'adresse temporaire générée ; cible
   **≥ 8/10** avant la première newsletter réelle (SPF + DKIM + DMARC
   alignés suffisent ; le test vérifie aussi les en-têtes
   List-Unsubscribe posés par la brique N4).

Vérifier ensuite la réception chez Orange, Free, Gmail et Outlook
(penser au dossier Promotions de Gmail et au moins bon marketing).

## 5. Bascule DNS Gandi (à la TOUTE FIN, acté le 24/11)

- `cheminsetfontaines.fr` (apex) : enregistrement A vers Vercel ;
- `www` : CNAME vers le domaine Vercel (`cname.vercel-dns.com`) ;
- ne RIEN toucher d'autre (MX, SPF/DKIM de la mailbox, TXT existants).
- Vérifier au cours de la propagation : https, redirect apex↔www, previews.

## 6. Checklist post-déploiement

- [ ] Pages FR + squelette EN, aucune erreur console
- [ ] 301 des 2 anciens slugs Téléthon (accentués) fonctionnels
- [ ] robots.txt + sitemap indexés sur le domaine réel
- [ ] `/admin` : login admin OK, `/admin/*` non indexé
- [ ] Viewer GPX : restriction « Origins » activée sur la clé MapTiler
- [ ] Formulaire de contact : message reçu DANS la mailbox contact@
      (brique N0), `EmailOutbox` en `sent` en base
- [ ] Formulaire newsletter + modale adhésion : enregistrements en base
- [ ] Images framerusercontent (remotePatterns) affichées

## 7. Journal

- **24/11/2026** : comptes Neon (eu-central-1) et Vercel (Hobby) créés,
  secrets posés, PR #5 fusionnée (workflow base + ce runbook), seed OK
  (Commune 33 lignes), builds de correctifs (#6, #7 : types Prisma,
  `Prisma.DbNull`, postinstall `prisma generate`, MapLibre
  `preserveDrawingBuffer`), déploiement main Ready, login admin OK (leçon :
  secret AUTH_SECRET absent = « identifiants invalides » affiché).
- **25/11/2026** : brique N0 « Remplacement Mailchimp » (MailService SMTP
  interne, Mailpit local, notification formulaire de contact) ; ce runbook
  reconstruit (fichier écrasé par un placeholder le 24/11, détecté le 25).
