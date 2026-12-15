import { MyImpacts } from "../../components/my-impact/MyImpacts";
import "../portfolio/my-impact.css";

export const metadata = {
  title: "Impacts I created",
  description: "The impacts paid to your wallet: where each one is, what sold, your levels and badges as an impact creator.",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

// Creator's own screen (replaces the public Dashboard). Creator sign-in with the payout wallet opens it.
export default function MyImpactsPage() {
  return (
    <main className="page-wrap py-8 md:py-12">
      <h1 className="mi-h1">Impacts I created</h1>
      <MyImpacts />
    </main>
  );
}
