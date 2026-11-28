import Link from "next/link";
import { Icon } from "../../../components/ui/Icon";
import { History } from "../../../components/my-impact/History";
import "../my-impact.css";

export const metadata = {
  title: "History",
  description: "What you bought and retired on Regen Bazaar, with the price and the on-chain record.",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

export default function HistoryPage() {
  return (
    <main className="page-wrap py-6 md:py-10">
      <Link href="/portfolio" className="backlink">
        <Icon name="back" />
        My impact
      </Link>
      <h1 className="mi-h1 mt-2">History</h1>
      <History />
    </main>
  );
}
