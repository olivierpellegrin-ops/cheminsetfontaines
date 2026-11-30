import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { blocksHash, parseBlocks } from "@/lib/newsletters";
import { isMailConfigured } from "@/lib/mail/service";
import { emailBaseUrl } from "@/lib/mail/notifications";
import NewsletterEditor from "./newsletter-editor";
import SendPanel from "./send-panel";

export const dynamic = "force-dynamic";
// Brique N4 : l'envoi de masse tourne par lots avec reprise ; sur le
// plan Hobby Vercel ramène cette valeur au plafond du plan (60 s) et le
// panneau client relance l'action tant qu'il reste des destinataires.
export const maxDuration = 300;

/**
 * Éditeur d'un numéro (brique N3, spec §6.2) : en-tête du numéro, canvas
 * WYSIWYG vivant (N3.9 : rendu réel du moteur manipulé bloc par bloc),
 * panneau test d'envoi et aperçu fidèle détaillable.
 * La version des blocs en base fait foi ; le composant client
 * sérialise ses blocs vers l'action saveNewsletter à l'enregistrement.
 */
export default async function EditNewsletterPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  if (!session?.user) redirect("/admin/login");

  const { id } = await params;
  const nl = await prisma.newsletter.findUnique({ where: { id } });
  if (!nl) notFound();

  const blocks = parseBlocks(nl.blocks);
  const testUpToDate =
    nl.testedAt !== null && nl.testedBlocksHash === blocksHash(blocks);
  const subscriberCount = await prisma.subscriber.count({
    where: { status: "subscribed" },
  });

  return (
    <NewsletterEditor
      id={nl.id}
      initialTitle={nl.title}
      initialPublicationLabel={nl.publicationLabel}
      initialSummary={nl.summary}
      initialCoverImageUrl={nl.coverImageUrl ?? ""}
      initialFeatured={nl.featured ?? ""}
      initialStatus={nl.status}
      initialBlocks={blocks}
      siteUrl={emailBaseUrl()}
      testedAtIso={nl.testedAt ? nl.testedAt.toISOString() : null}
      testUpToDate={testUpToDate}
      smtpConfigured={isMailConfigured()}
      subscriberCount={subscriberCount}
    />
  );
}
