import Link from "next/link";
import { Icon } from "../../../components/ui/Icon";
import { AllBadges } from "../../../components/my-impact/AllBadges";
import "../my-impact.css";

export const metadata = {
  title: "Badges",
  description: "Every badge on Regen Bazaar with its rule, and the ones you have earned.",
  alternates: { canonical: "/portfolio/badges" },
};

export const dynamic = "force-dynamic";

export default function BadgesPage() {
  return (
    <main className="page-wrap py-6 md:py-10">
      <Link href="/portfolio" className="backlink">
        <Icon name="back" />
        My impact
      </Link>
      <h1 className="mi-h1 mt-2">Badges</h1>
      <AllBadges />
    </main>
  );
}
