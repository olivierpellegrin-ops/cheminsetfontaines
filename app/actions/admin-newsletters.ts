"use server";

import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { isMailConfigured, sendMail } from "@/lib/mail/service";
import { emailBaseUrl } from "@/lib/mail/notifications";
import { normalizeSlug } from "@/lib/slug";
import { generateMonthlyNewsletter, renderNewsletter } from "@/lib/newsletter-engine";
import { blocksHash, parseBlocks, type NlBlock } from "@/lib/newsletters";
import { modeleStandardBlocks, modeleAout2026Blocks } from "@/lib/newsletter-modele";

/**
 * Server Actions du back-office (brique N3, spec §6.3) : génération du
 * numéro du mois, enregistrement de l'éditeur par blocs, passage « prêt »,
 * test d'envoi (garde-fou vérifiable en base pour l'envoi réel N4) et
 * suppression d'un brouillon.
 *
 * Jamais d'API d'écriture : session vérifiée dans chaque action.
 */

export type NlFormState = { ok: boolean; message: string } | null;

/** Adresse du test : simple garde de format. */
function isEmail(v: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
}

/**
 * « Générer la newsletter du mois » (spec §6.3) : crée le numéro du mois
 * courant si absent, sinon ROUVRE l'existant (jamais de doublon), puis
 * redirige vers l'éditeur.
 */
export async function generateNewsletterOfMonth(): Promise<void> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const { id } = await generateMonthlyNewsletter();
  revalidatePath("/admin/newsletters");
  redirect("/admin/newsletters/" + id + "/editer");
}

/**
 * Enregistrement de l'éditeur : champs d'en-tête + tableau de blocs JSON
 * sérialisé par le composant client. Toute modification des blocs
 * invalide le test d'envoi (empreinte testedBlocksHash) et repasse un
 * numéro « pret » en brouillon (le relecture doit suivre l'édition).
 */
export async function saveNewsletter(
  _prev: NlFormState,
  fd: FormData
): Promise<NlFormState> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const id = String(fd.get("id") ?? "");
  const title = String(fd.get("title") ?? "").trim();
  const summary = String(fd.get("summary") ?? "").trim();
  const coverImageUrl = String(fd.get("coverImageUrl") ?? "").trim() || null;
  const featured = String(fd.get("featured") ?? "").trim() || null;
  // Libellé « Numéro » éditable (ex : « Septembre 2026 » ou « Message
  // spécial ») : champ vide = inchangé (garde anti-effacement accidentel).
  const publicationLabel = String(fd.get("publicationLabel") ?? "").trim();

  let blocks: NlBlock[];
  try {
    blocks = parseBlocks(JSON.parse(String(fd.get("blocks") ?? "[]")));
  } catch {
    return { ok: false, message: "Contenu illisible : enregistrement refusé." };
  }
  if (!id || !title) {
    return { ok: false, message: "Le titre du numéro est obligatoire." };
  }
  const nl = await prisma.newsletter.findUnique({ where: { id } });
  if (!nl) return { ok: false, message: "Numéro introuvable." };
  // Garde « déjà envoyé » : un numéro RÉELLEMENT envoyé (brique N4,
  // sentAt) n'est plus modifiable ; un ancien numéro Mailchimp
  // INTERNALISÉ (statut archivée sans envoi réel) reste retouchable
  // dans l'éditeur — c'est tout l'objet de l'internalisation.
  if (nl.status === "valide_envoyee" || (nl.status === "archivee" && nl.sentAt)) {
    return { ok: false, message: "Ce numéro a déjà été envoyé : il n'est plus modifiable." };
  }

  const hash = blocksHash(blocks);
  const testInvalidated = nl.testedBlocksHash !== null && nl.testedBlocksHash !== hash;

  await prisma.newsletter.update({
    where: { id },
    data: {
      title,
      summary,
      coverImageUrl,
      featured,
      ...(publicationLabel ? { publicationLabel } : {}),
      blocks: blocks as unknown as Prisma.InputJsonValue,
      ...(testInvalidated ? { testedAt: null, testedBlocksHash: null } : {}),
      ...(nl.status === "pret" ? { status: "brouillon" as const } : {}),
    },
  });

  revalidatePath("/admin/newsletters");
  revalidatePath("/admin/newsletters/" + id + "/editer");
  return {
    ok: true,
    message: testInvalidated
      ? "Enregistré. Le contenu a changé depuis le dernier test : un nouveau test est requis avant l'envoi."
      : "Enregistré.",
  };
}

/** Workflow (spec §6.3) : brouillon → pret (prêt pour relecture/validation). */
export async function markNewsletterReady(fd: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const id = String(fd.get("id") ?? "");
  const nl = await prisma.newsletter.findUnique({ where: { id } });
  if (!nl || nl.status !== "brouillon") return;

  await prisma.newsletter.update({ where: { id }, data: { status: "pret" } });
  revalidatePath("/admin/newsletters");
  revalidatePath("/admin/newsletters/" + id + "/editer");
}

/**
 * Test d'envoi (spec §5.3 `newsletter_test`, §6.3) : rend le numéro
 * courant (blocs en base) et l'envoie à l'adresse voulue. Le lien de
 * désinscription est fidèle : celui du souscripteur si l'adresse est
 * inscrite. Succès comme absence de configuration SMTP valident le
 * test (l'empreinte de la version est enregistrée) ; le blocage par
 * la brique N4 exigera ce test sur la MÊME version des blocs.
 */
export async function sendNewsletterTest(
  _prev: NlFormState,
  fd: FormData
): Promise<NlFormState> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const id = String(fd.get("id") ?? "");
  const to = String(fd.get("to") ?? "").trim().toLowerCase();
  if (!to || !isEmail(to)) {
    return { ok: false, message: "Adresse e-mail de test invalide." };
  }
  const nl = await prisma.newsletter.findUnique({ where: { id } });
  if (!nl) return { ok: false, message: "Numéro introuvable." };
  if (nl.status === "valide_envoyee" || nl.status === "archivee") {
    return { ok: false, message: "Ce numéro a déjà été envoyé." };
  }

  const base = emailBaseUrl();
  const blocks = parseBlocks(nl.blocks);

  // Lien de désinscription fidèle pour l'adresse de test.
  const subscriber = await prisma.subscriber.findUnique({ where: { email: to } });
  let unsubToken = subscriber?.unsubToken ?? null;
  if (subscriber && subscriber.status === "subscribed" && !unsubToken) {
    unsubToken = randomBytes(32).toString("hex");
    await prisma.subscriber.update({
      where: { id: subscriber.id },
      data: { unsubToken },
    });
  }
  const unsubscribeUrl = unsubToken
    ? base + "/fr/newsletters/desinscription?token=" + unsubToken
    : base + "/fr/newsletters";

  const { html, text } = await renderNewsletter(
    { title: nl.title, summary: nl.summary, publicationLabel: nl.publicationLabel, blocks: nl.blocks },
    { unsubscribeUrl }
  );

  const res = await sendMail({
    kind: "newsletter_test",
    to,
    subject: "[Test] " + nl.title,
    html,
    text,
    newsletterId: nl.id,
  });

  if (res.status === "failed") {
    return {
      ok: false,
      message: "Échec de l'envoi du test (" + res.error + "). Le test n'est pas validé.",
    };
  }

  await prisma.newsletter.update({
    where: { id },
    data: {
      testedAt: new Date(),
      testedBlocksHash: blocksHash(blocks),
    },
  });
  revalidatePath("/admin/newsletters");
  revalidatePath("/admin/newsletters/" + id + "/editer");

  return {
    ok: true,
    message:
      res.status === "sent"
        ? "Test envoyé à " + to + ". Le test valide cette version des blocs."
        : "Test enregistré mais AUCUN e-mail n'est parti (SMTP_HOST absent : Mailpit en local, à configurer en prod). La version est validée pour l'envoi réel.",
  };
}

/** Suppression d'un numéro NON envoyé (brouillon ou pret uniquement). */
export async function deleteNewsletterDraft(fd: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const id = String(fd.get("id") ?? "");
  const nl = await prisma.newsletter.findUnique({ where: { id } });
  if (!nl) return;
  if (nl.status === "valide_envoyee" || nl.status === "archivee") return;
  // N4 : un numéro dont l'envoi réel a COMMENCÉ (outbox « newsletter »)
  // n'est plus supprimable — l'historique d'envoi fait foi en base.
  const envoiCommence = await prisma.emailOutbox.findFirst({
    where: { newsletterId: id, kind: "newsletter" },
    select: { id: true },
  });
  if (envoiCommence) return;

  await prisma.emailOutbox.deleteMany({ where: { newsletterId: id } });
  await prisma.newsletter.delete({ where: { id } });

  revalidatePath("/admin/newsletters");
}

/**
 * Duplication d'un numéro (retour Olivier du 25/11 : « newsletter
 * exceptionnelle » — message particulier, don, nouvel évènement) :
 * la CONCEPTION entière (blocs, couverture, à la une) est copiée en
 * brouillon, titre et libellé « Numéro » restent éditables dans
 * l'éditeur. Le test d'envoi repart de zéro (jamais hérité : la copie
 * est une nouvelle version à relire et re-tester).
 */
export async function duplicateNewsletter(fd: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const id = String(fd.get("id") ?? "");
  const nl = await prisma.newsletter.findUnique({ where: { id } });
  if (!nl) return;

  // Slug unique : <slug>-copie, puis suffixe numérique si collision.
  let slug = (nl.slug + "-copie").slice(0, 80);
  let n = 2;
  while (await prisma.newsletter.findUnique({ where: { slug } })) {
    slug = (nl.slug + "-copie-" + n).slice(0, 80);
    n++;
  }

  const copy = await prisma.newsletter.create({
    data: {
      slug,
      title: nl.title + " (copie)",
      publicationDate: new Date(),
      publicationLabel: nl.publicationLabel,
      summary: nl.summary,
      coverImageUrl: nl.coverImageUrl,
      featured: nl.featured,
      status: "brouillon",
      blocks: nl.blocks ?? Prisma.DbNull,
      snapshot: nl.snapshot ?? Prisma.DbNull,
    },
  });

  revalidatePath("/admin/newsletters");
  redirect("/admin/newsletters/" + copy.id + "/editer");
}

/**
 * Numéro vierge (retour Olivier du 25/11) : édito vide + invitation à
 * adhérer, tout le reste se compose dans l'éditeur via les blocs. Le
 * titre saisi devient le libellé « Numéro » (éditable ensuite).
 */
export async function createBlankNewsletter(fd: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const title = String(fd.get("title") ?? "").trim();
  if (!title) {
    revalidatePath("/admin/newsletters");
    return;
  }

  const base = normalizeSlug(title) || "newsletter";
  let slug = base;
  let n = 2;
  while (await prisma.newsletter.findUnique({ where: { slug } })) {
    slug = (base + "-" + n).slice(0, 80);
    n++;
  }

  const blocks: NlBlock[] = [
    { type: "intro", body: "" },
    { type: "adhesion" },
  ];

  const nl = await prisma.newsletter.create({
    data: {
      slug,
      title,
      publicationDate: new Date(),
      publicationLabel: title,
      summary: "",
      status: "brouillon",
      blocks: blocks as unknown as Prisma.InputJsonValue,
    },
  });

  revalidatePath("/admin/newsletters");
  redirect("/admin/newsletters/" + nl.id + "/editer");
}

/**
 * « Créer d'après le modèle standard » (brique N3.7) : nouveau numéro
 * parti de la newsletter de septembre 2026 reconstruite en blocs
 * (édito, 6 itinéraires commune/vignette/lien, texte du bureau,
 * invitation à adhérer) — la structure complète du modèle Mailchimp,
 * prête à retoucher ou à dupliquer.
 */
export async function createNewsletterModele(fd: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const title = String(fd.get("title") ?? "").trim();
  const numero = String(fd.get("numero") ?? "").trim();
  if (!title) {
    revalidatePath("/admin/newsletters");
    return;
  }

  const label = numero || title;
  const base = normalizeSlug(label) || "newsletter";
  let slug = base;
  let n = 2;
  while (await prisma.newsletter.findUnique({ where: { slug } })) {
    slug = (base + "-" + n).slice(0, 80);
    n++;
  }

  const blocks = modeleStandardBlocks();

  const nl = await prisma.newsletter.create({
    data: {
      slug,
      title,
      publicationDate: new Date(),
      publicationLabel: label,
      summary: "",
      status: "brouillon",
      blocks: blocks as unknown as Prisma.InputJsonValue,
    },
  });

  revalidatePath("/admin/newsletters");
  redirect("/admin/newsletters/" + nl.id + "/editer");
}

/**
 * « Internaliser » un ancien numéro Mailchimp (brique de fin de chantier
 * Mailchimp, 30/11) : le numéro d'archive référencé par un lien externe
 * (externalUrl) reçoit une conception en blocs internes (modèle août ou
 * septembre 2026 reconstruit depuis l'export HTML Mailchimp), passe en
 * statut « archivée » et PERD son externalUrl. Le bouton « Lire la
 * newsletter » de l'archive publique pointe alors vers la page interne
 * du numéro (rendue par le moteur de l'e-mail) : le site ne dépend plus
 * de l'existence du compte Mailchimp, qui peut être fermé.
 */
export async function internalizeNewsletter(fd: FormData): Promise<void> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const id = String(fd.get("id") ?? "");
  const modele = String(fd.get("modele") ?? "aout");
  const nl = await prisma.newsletter.findUnique({ where: { id } });

  // Garde : internalisable = ancien numéro à lien externe, OU numéro déjà
  // internalisé mais jamais réellement envoyé (ré-injection des blocs,
  // par exemple après un mauvais choix de modèle — aucune perte, les
  // blocs sont simplement remplacés par le modèle demandé).
  const internalisable =
    Boolean(nl?.externalUrl) ||
    (nl?.status === "archivee" && !nl?.sentAt);
  if (!nl || !internalisable) {
    revalidatePath("/admin/newsletters");
    return;
  }

  const blocks =
    modele === "septembre" ? modeleStandardBlocks() : modeleAout2026Blocks();

  await prisma.newsletter.update({
    where: { id },
    data: {
      blocks: blocks as unknown as Prisma.InputJsonValue,
      externalUrl: null,
      status: "archivee",
      testedAt: null,
      testedBlocksHash: null,
    },
  });

  revalidatePath("/admin/newsletters");
  revalidatePath("/fr/newsletters");
  revalidatePath("/fr/newsletters/" + nl.slug);
}

/**
 * N4 « envoi réel aux souscripteurs » (spec §6.3, D1-D6) : le bouton
 * « Envoyer » de l'éditeur, gardé par le test d'envoi — test ÉMIS
 * (testedAt) ET sur la version COURANTE des blocs (empreinte FNV-1a,
 * modifier les blocs invalide le test) — et par le statut « prêt ».
 *
 * Envoyé par LOTS avec REPRISE (pas de cron en Vercel Hobby) :
 * - le rendu du numéro est fait UNE SEULE FOIS, le lien de
 *   désinscription étant paramétré par un jeton remplacé ensuite pour
 *   chaque destinataire (rendu identique au test, URL individuelle) ;
 * - chaque envoi est journalisé dans EmailOutbox (kind « newsletter ») :
 *   les lignes sent/skipped marquent les destinataires DÉJÀ traités —
 *   un appel interrompu (budget temps, timeout plateforme) reprend où
 *   il s'était arrêté, le panneau client relance l'action automatiquement
 *   tant qu'il reste des destinataires ;
 * - à l'épuisement des destinataires : statut valide_envoyee + sentAt +
 *   recipientCount, le numéro entre dans l'archive publique
 *   fr/newsletters (l'archivage est automatique par le statut).
 *
 * Délivrabilité : en-têtes List-Unsubscribe (URL individuelle) et
 * List-Unsubscribe-Post One-Click posés sur chaque e-mail — ils comptent
 * pour mail-tester et déclenchent le bouton « Se désabonner » chez Gmail.
 *
 * Un échec SMTP individuel n'interrompt PAS la tournée : le destinataire
 * est marqué traité pour ce numéro (pas de bombardement au re-lancement),
 * le décompte final signale les échecs.
 */
export type NlSendState = {
  ok: boolean;
  done: boolean;
  message: string;
  sent: number; // e-mails délivrés au total (base), pas seulement ce tour
  failed: number; // échecs de CE tour
  remaining: number; // destinataires restants
  total: number; // souscripteurs subscribed au départ
} | null;

/** Taille d'un lot : envois séquentiels (SMTP Gandi), petits paquets. */
const NL_SEND_BATCH = 10;
/**
 * Budget temps d'un tour (~45 s) : sur Hobby la fonction est plafonnée
 * à 60 s par Vercel ; on rend la main AVANT le plafond et le panneau
 * client relance (reprise). `maxDuration` 300 posé sur la page posera
 * la valeur maximale du plan sans jamais être tué en pleine écriture.
 */
const NL_SEND_BUDGET_MS = 45_000;

export async function sendNewsletterToSubscribers(
  _prev: NlSendState,
  fd: FormData
): Promise<NlSendState> {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const id = String(fd.get("id") ?? "");
  const nl = await prisma.newsletter.findUnique({ where: { id } });
  if (!nl) return { ok: false, done: true, message: "Numéro introuvable.", sent: 0, failed: 0, remaining: 0, total: 0 };
  if (nl.status === "valide_envoyee" || (nl.status === "archivee" && nl.sentAt)) {
    return { ok: false, done: true, message: "Ce numéro a déjà été envoyé.", sent: 0, failed: 0, remaining: 0, total: 0 };
  }
  if (nl.status !== "pret") {
    return {
      ok: false, done: true,
      message: "Le numéro doit être « prêt » avant l'envoi : terminez la relecture puis « Marquer comme prêt ».",
      sent: 0, failed: 0, remaining: 0, total: 0,
    };
  }
  const blocks = parseBlocks(nl.blocks);
  if (!nl.testedAt || nl.testedBlocksHash !== blocksHash(blocks)) {
    return {
      ok: false, done: true,
      message:
        "Aucun test d'envoi valide sur cette version : envoyez un test à vous-même, il valide l'empreinte des blocs courants.",
      sent: 0, failed: 0, remaining: 0, total: 0,
    };
  }
  if (!isMailConfigured()) {
    return {
      ok: false, done: true,
      message:
        "SMTP non configuré (SMTP_HOST absent) : en local, lancez Mailpit (docker compose) ; en prod, posez les variables SMTP Gandi (voir docs/SECRETS.md).",
      sent: 0, failed: 0, remaining: 0, total: 0,
    };
  }

  // Reprise : destinataires déjà traités = lignes outbox sent/skipped.
  const doneRows = await prisma.emailOutbox.findMany({
    where: { newsletterId: id, kind: "newsletter", status: { in: ["sent", "skipped"] } },
    select: { subscriberId: true },
  });
  const done = new Set(
    doneRows.map((r) => r.subscriberId).filter((s): s is string => Boolean(s))
  );

  const total = await prisma.subscriber.count({ where: { status: "subscribed" } });
  if (total === 0) {
    return {
      ok: false, done: true,
      message: "Aucun souscripteur inscrit : l'envoi n'a pas de destinataire.",
      sent: 0, failed: 0, remaining: 0, total: 0,
    };
  }

  // Rendu UNE SEULE FOIS avec un jeton de désinscription paramétrique :
  // le placeholder est remplacé par le token de chaque souscripteur
  // (hex 64 caractères, sans caractère à échapper dans une URL).
  const base = emailBaseUrl();
  const placeholder = "__UNSUB_TOKEN__";
  const { html, text, subject } = await renderNewsletter(
    { title: nl.title, summary: nl.summary, publicationLabel: nl.publicationLabel, blocks: nl.blocks },
    { unsubscribeUrl: base + "/fr/newsletters/desinscription?token=" + placeholder }
  );

  const start = Date.now();
  let failed = 0;
  for (;;) {
    if (Date.now() - start > NL_SEND_BUDGET_MS) break;
    const remainingWhere = {
      status: "subscribed" as const,
      ...(done.size > 0 ? { id: { notIn: [...done] } } : {}),
    };
    const batch = await prisma.subscriber.findMany({
      where: remainingWhere,
      orderBy: { createdAt: "asc" },
      take: NL_SEND_BATCH,
    });
    if (batch.length === 0) break;

    for (const s of batch) {
      let token = s.unsubToken;
      if (!token) {
        token = randomBytes(32).toString("hex");
        await prisma.subscriber.update({ where: { id: s.id }, data: { unsubToken: token } });
      }
      const res = await sendMail({
        kind: "newsletter",
        to: s.email,
        subject,
        html: html.split(placeholder).join(token),
        text: text.split(placeholder).join(token),
        newsletterId: nl.id,
        subscriberId: s.id,
        headers: {
          "List-Unsubscribe": "<" + base + "/fr/newsletters/desinscription?token=" + token + ">",
          "List-Unsubscribe-Post": "One-Click",
        },
      });
      if (res.status === "failed") failed++;
      done.add(s.id);
      // lastEmailAt : mémoire du dernier contact e-mail (garde des
      // prochains parcours, ex. relances).
      await prisma.subscriber
        .update({ where: { id: s.id }, data: { lastEmailAt: new Date() } })
        .catch(() => {});
    }
  }

  const remaining = await prisma.subscriber.count({
    where: {
      status: "subscribed",
      ...(done.size > 0 ? { id: { notIn: [...done] } } : {}),
    },
  });

  if (remaining > 0) {
    // Tour interrompu par le budget temps : le panneau client RELANCE
    // automatiquement (reprise), les destinataires déjà traités (outbox)
    // sont sautés d'office.
    return {
      ok: true, done: false,
      message:
        "Envoi en cours : " + done.size + " traité(s) sur " + total +
        " (" + remaining + " restant(s)). Reprise automatique…",
      sent: done.size - failed,
      failed,
      remaining,
      total,
    };
  }

  // Finalisation : le numéro part en « envoyée », l'archive publique
  // l'affiche automatiquement (statut valide_envoyee).
  const sentCount = await prisma.emailOutbox.count({
    where: { newsletterId: id, kind: "newsletter", status: "sent" },
  });
  const skippedCount = await prisma.emailOutbox.count({
    where: { newsletterId: id, kind: "newsletter", status: "skipped" },
  });
  await prisma.newsletter.update({
    where: { id },
    data: { status: "valide_envoyee", sentAt: new Date(), recipientCount: sentCount + skippedCount },
  });
  revalidatePath("/admin/newsletters");
  revalidatePath("/fr/newsletters");
  revalidatePath("/fr/newsletters/" + nl.slug);

  return {
    ok: true, done: true,
    message:
      "Envoi terminé : " + (sentCount + skippedCount) + " e-mail(s) délivré(s) sur " + total +
      (failed > 0 ? " — " + failed + " échec(s) SMTP à revoir dans les logs du dernier tour." : "") +
      " Le numéro est publié dans l'archive publique.",
    sent: sentCount + skippedCount,
    failed,
    remaining: 0,
    total,
  };
}
