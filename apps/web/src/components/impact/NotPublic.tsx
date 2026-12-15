import Link from "next/link";
import { Icon } from "../ui/Icon";
import { BackLink } from "./parts";

/** What anyone but the creator and validators sees where an impact is not public yet. Says nothing about the impact. */
export function NotPublic() {
  return (
    <main className="page-wrap flex max-w-3xl flex-col gap-3 py-4 lg:py-8">
      <BackLink href="/marketplace">Marketplace</BackLink>
      <div className="card state">
        <span className="medal medal-off">
          <Icon name="lock" />
        </span>
        <h1 className="text-[1.625rem] lg:text-[2rem]">This impact is not on sale yet</h1>
        <p>It appears here after a validator verifies it and it is tokenized. If it is yours, sign in with the wallet it is paid to.</p>
        <Link href="/marketplace" className="btn btn-primary">
          <Icon name="store" />
          See impact you can buy
        </Link>
        <Link href="/my-impacts" className="textlink">
          <Icon name="wallet" />
          Sign in as impact creator
        </Link>
      </div>
    </main>
  );
}
