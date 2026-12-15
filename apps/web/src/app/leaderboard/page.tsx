import Link from "next/link";
import { fmtPoints, fmtPointsToGo, type ImpactDomain } from "@rb/impact-engine";
import { getDb } from "../../lib/db";
import { currentNetwork } from "../../lib/network-server";
import { DOMAIN_KEYS } from "../../lib/impact-view";
import { AREA_CHIP, AREA_ICON } from "../../lib/impact-facts";
import { buyersBoard, creatorsBoard } from "../../lib/boards";
import { scopeChainId } from "../../lib/network-scope";
import { BoardCard, BuyersBoard } from "../../components/ranks/BoardMe";
import { Icon } from "../../components/ui/Icon";
import { Ring } from "../../components/ui/Ring";
import "./ranks.css";

export const metadata = {
  title: "Ranks",
  description: "Impact creators and buyers by impact area. Each area has its own board; areas are never added together.",
};

export const dynamic = "force-dynamic";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// Boards per impact area only. There is no overall board: with no area chosen the first area opens.
export default async function Ranks({ searchParams }: { searchParams: Promise<{ domain?: string; side?: string }> }) {
  const sp = await searchParams;
  const area: ImpactDomain = DOMAIN_KEYS.includes(sp.domain as ImpactDomain) ? (sp.domain as ImpactDomain) : DOMAIN_KEYS[0];
  const side = sp.side === "buyers" ? "buyers" : "creators";
  const db = await getDb();
  const net = await currentNetwork();
  const chainId = net.chain.id;
  const rows = side === "creators" ? await creatorsBoard(db, area, { chainId }) : [];
  const buyers = side === "buyers" ? await buyersBoard(db, area, { chainId: scopeChainId(net) }) : [];
  const name = AREA_CHIP[area];

  // Where to send a visitor from an empty board: the first other area that has creators.
  let other: ImpactDomain | null = null;
  if (side === "creators" && rows.length === 0) {
    for (const k of DOMAIN_KEYS) {
      if (k !== area && (await creatorsBoard(db, k, { limit: 1, chainId })).length > 0) {
        other = k;
        break;
      }
    }
  }

  return (
    <main className="page-wrap flex flex-col gap-5 py-5 lg:gap-6 lg:py-10">
      <h1 className="text-[1.875rem] lg:text-[clamp(2.5rem,4vw,3.5rem)]">Ranks</h1>

      <nav className="chips-scroll lg:!m-0 lg:flex-wrap lg:!overflow-visible lg:!p-0" aria-label="Impact area">
        {DOMAIN_KEYS.map((k) => (
          <Link key={k} href={`/leaderboard?domain=${k}${side === "buyers" ? "&side=buyers" : ""}`} className="chip" aria-current={k === area ? "true" : undefined}>
            <Icon name={AREA_ICON[k]} />
            {AREA_CHIP[k]}
          </Link>
        ))}
      </nav>

      <nav className="seg w-full max-w-[420px]" aria-label="Impact creators or buyers">
        <Link href={`/leaderboard?domain=${area}`} aria-current={side === "creators" ? "page" : undefined}>
          Impact creators
        </Link>
        <Link href={`/leaderboard?domain=${area}&side=buyers`} aria-current={side === "buyers" ? "page" : undefined}>
          Buyers
        </Link>
      </nav>

      {side === "buyers" ? (
        <BuyersBoard area={area} rows={buyers} />
      ) : (
        <div className="rk-cols">
          <div className="flex min-w-0 flex-col gap-5">
          {rows.length === 0 ? (
            <div className="card state w-full max-w-xl">
              <span className="medal medal-off">
                <Icon name={AREA_ICON[area]} />
              </span>
              <h2>No impact creators in {name} yet</h2>
              <p>The board opens with the first verified impact in this area. Boards are kept apart: one area is never ranked against another.</p>
              <Link href="/tokenize" className="btn btn-primary">
                <Icon name="plus" />
                Tokenize {/^[AEIOU]/.test(name) ? "an" : "a"} {name} impact
              </Link>
              {other && (
                <Link href={`/leaderboard?domain=${other}`} className="textlink">
                  <Icon name={AREA_ICON[other]} />
                  See the {AREA_CHIP[other]} board
                </Link>
              )}
            </div>
          ) : (
            <>
              <p className="text-label text-subtle">
                {name}, impact creators. The ring shows the level and fills on the way to the next one. Areas are never added together.
              </p>
              <ol className="card rk-list">
                {rows.map((r, i) => (
                  <li key={r.slug}>
                    <Link href={`/creator/${r.slug}`} className="rk-row">
                      <span className="rk-pos">{i < 3 ? <span className="rk-top">{i + 1}</span> : i + 1}</span>
                      <span className="rk-face" aria-hidden="true">
                        {r.name.trim().charAt(0).toUpperCase()}
                      </span>
                      <span className="min-w-0">
                        <b>
                          {r.name}
                          {r.verifiedOrg && (
                            <>
                              {" "}
                              <Icon name="shield" title="verified organisation" />
                            </>
                          )}
                        </b>
                        <span className="rk-meta">
                          {r.level.name}, {plural(r.impacts, "verified impact")}
                        </span>
                        {r.level.toNext !== null && r.level.nextLevel !== null && (
                          <span className="rk-meta">
                            {fmtPointsToGo(r.level.toNext)} points to level {r.level.nextLevel}
                          </span>
                        )}
                      </span>
                      <span className="rk-pts">
                        {fmtPoints(r.points)}
                        <span>points</span>
                      </span>
                      <Ring value={r.level.progress} level={r.level.level} label={`${name} level ${r.level.level}, ${r.level.name}`} />
                    </Link>
                  </li>
                ))}
              </ol>
            </>
          )}
          </div>
          <BoardCard area={area} />
        </div>
      )}
    </main>
  );
}
