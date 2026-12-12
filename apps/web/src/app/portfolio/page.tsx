import { MyImpact } from "../../components/my-impact/MyImpact";
import "./my-impact.css";

export const metadata = {
  title: "My impact",
  description: "Your impact on Regen Bazaar: a level in each area, badges, streak and the tRWI you hold or retired.",
  alternates: { canonical: "/portfolio" },
};

export const dynamic = "force-dynamic";

// Buyer view: levels, badges, streak and collection of the connected wallet on every network, read from the
// purchase record (1 to 2 minutes behind the chain). Retiring still calls the chain directly.
export default function PortfolioPage() {
  return (
    <main className="page-wrap py-8 md:py-12">
      <h1 className="mi-h1">My impact</h1>
      <MyImpact />
    </main>
  );
}
