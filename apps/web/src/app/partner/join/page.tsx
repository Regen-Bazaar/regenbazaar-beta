import { PartnerJoin } from "../../../components/partners/PartnerJoin";
import "../../portfolio/my-impact.css";

export const metadata = {
  title: "Partner invitation",
  robots: { index: false },
  referrer: "no-referrer" as const, // the link value is in the address: it is not passed on to other sites
};

export const dynamic = "force-dynamic";

// The page behind a one-time invitation link: sign in, read the terms, name the payout wallet, sign.
export default async function JoinPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
  const { t } = await searchParams;
  return (
    <main className="page-wrap pc">
      <PartnerJoin token={typeof t === "string" ? t : ""} />
    </main>
  );
}
