import { MyImpacts } from "../../components/my-impact/MyImpacts";
import "../portfolio/my-impact.css";

export const metadata = {
  title: "My impacts as a creator",
  description: "The impacts paid to your wallet: where each one is, what sold, your levels and badges as a creator.",
  robots: { index: false },
};

export const dynamic = "force-dynamic";

// Creator's own screen (replaces the public Dashboard). Creator sign-in with the payout wallet opens it.
export default function MyImpactsPage() {
  return (
    <main className="page-wrap py-8 md:py-12">
      <h1 className="mi-h1">My impacts as a creator</h1>
      <MyImpacts />
    </main>
  );
}
