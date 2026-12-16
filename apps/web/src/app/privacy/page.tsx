import { LegalPage } from "../../components/LegalPage";
import { PRIVACY } from "../../lib/legal";

export const metadata = {
  title: "Privacy",
  description: "What Regen Bazaar shows publicly, what only validators see, and how to have your data deleted.",
  alternates: { canonical: "/privacy" },
};

export default function PrivacyPage() {
  return <LegalPage title="Privacy" sections={PRIVACY} other={{ href: "/terms", label: "Terms of use" }} />;
}
