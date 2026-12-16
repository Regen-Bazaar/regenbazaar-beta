import { LegalPage } from "../../components/LegalPage";
import { TERMS } from "../../lib/legal";

export const metadata = {
  title: "Terms of use",
  description: "How Regen Bazaar works for buyers and impact creators, and how to reach us.",
  alternates: { canonical: "/terms" },
};

export default function TermsPage() {
  return <LegalPage title="Terms of use" sections={TERMS} other={{ href: "/privacy", label: "Privacy" }} />;
}
