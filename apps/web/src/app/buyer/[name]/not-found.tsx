import Link from "next/link";
import { Icon } from "../../../components/ui/Icon";

export const metadata = { title: "No buyer page", robots: { index: false } };

// A buyer that never joined the boards, or left them, has no profile page.
export default function BuyerNotFound() {
  return (
    <main className="page-wrap py-5 lg:py-14">
      <div className="card state mx-auto w-full max-w-xl">
        <span className="medal medal-off">
          <Icon name="search" />
        </span>
        <h1 className="text-[1.5rem] [text-wrap:balance]">This page does not exist</h1>
        <p>The link may be old. A buyer who left the boards has no profile page.</p>
        <Link href="/leaderboard" className="btn btn-primary">
          <Icon name="trophy" />
          Go to the ranks
        </Link>
        <Link href="/" className="textlink">
          <Icon name="back" />
          Home
        </Link>
      </div>
    </main>
  );
}
