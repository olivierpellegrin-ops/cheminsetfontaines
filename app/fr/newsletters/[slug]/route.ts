import { prisma } from "@/lib/prisma";
import { renderNewsletter } from "@/lib/newsletter-engine";
import { parseBlocks } from "@/lib/newsletters";

export const dynamic = "force-dynamic";

/**
 * Archive publique d'un numéro envoyé ou archivé (brique d'internalisation
 * des archives Mailchimp, 30/11) : même moteur de rendu que l'e-mail et
 * l'aperçu admin (lib/newsletter-engine.tsx), servi en HTML sur l'URL
 * /fr/newsletters/<slug>. C'est la cible du bouton « Lire la newsletter »
 * des numéros sans lien externe : le site n'a plus besoin du compte
 * Mailchimp pour relire ses anciens numéros.
 *
 * Garde : seuls les numéros envoyés/archivés AVEC blocs internes sont
 * servis ; les anciens numéros à lien externe (pas encore internalisés)
 * et les brouillons renvoient 404 (ils ne sont pas publics non plus).
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;
  const nl = await prisma.newsletter.findUnique({ where: { slug } });
  if (
    !nl ||
    nl.externalUrl ||
    (nl.status !== "valide_envoyee" && nl.status !== "archivee") ||
    parseBlocks(nl.blocks).length === 0
  ) {
    return new Response("Numéro introuvable.", { status: 404 });
  }

  const { html } = await renderNewsletter(nl);
  return new Response(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
    },
  });
}
