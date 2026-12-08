import { PartnerCabinet } from "../../components/partners/PartnerCabinet";
import "../portfolio/my-impact.css";

export const metadata = {
  title: "Partner cabinet",
  description: "For a partner's team: its impacts, its sales and its team.",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

// The partner's own screen. Creator sign-in (wallet, or email through Privy) opens it; only an active member of a
// partner sees anything.
export default async function PartnerPage({ searchParams }: { searchParams: Promise<{ tab?: string; p?: string }> }) {
  const { tab, p } = await searchParams;
  return (
    <main className="page-wrap pc">
      <PartnerCabinet tab={typeof tab === "string" ? tab : undefined} chosen={typeof p === "string" ? p : undefined} />
    </main>
  );
}
