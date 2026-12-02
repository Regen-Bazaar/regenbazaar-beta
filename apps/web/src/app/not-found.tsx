import Link from "next/link";
import { Icon } from "../components/ui/Icon";

export const metadata = { title: "Page not found", robots: { index: false } };

// Any address that does not exist (HTTP 404), and profiles or cards that are not there.
export default function NotFound() {
  return (
    <main className="page-wrap py-5 lg:py-14">
      <div className="card state mx-auto w-full max-w-xl">
        <span className="medal medal-off">
          <Icon name="search" />
        </span>
        <h1 className="text-[1.5rem] [text-wrap:balance]">This page does not exist</h1>
        <p>The link may be old, or the impact is on another network. A buyer who left the boards has no profile page.</p>
        <Link href="/marketplace" className="btn btn-primary">
          <Icon name="store" />
          Go to the marketplace
        </Link>
        <Link href="/" className="textlink">
          <Icon name="back" />
          Home
        </Link>
      </div>
    </main>
  );
}
