import Link from "next/link";
import { Icon } from "../ui/Icon";

/** What anyone but the creator and validators sees where an impact is not public yet. Says nothing about the impact. */
export function NotPublic() {
  return (
    <main className="page-wrap flex max-w-3xl flex-col gap-4 py-10 lg:py-16">
      <h1 className="text-[1.625rem] lg:text-[2rem]">This impact is not on sale yet</h1>
      <p className="text-muted">
        It becomes public after tokenization. If you sent it, sign in with the wallet it is paid to to see where it stands.
      </p>
      <div className="flex flex-wrap gap-3">
        <Link href="/my-impacts" className="btn btn-primary">
          <Icon name="lock" />
          Sign in as creator
        </Link>
        <Link href="/marketplace" className="btn btn-secondary">
          <Icon name="grid" />
          Marketplace
        </Link>
      </div>
    </main>
  );
}
