import Link from "next/link";
import { NATIVE, coinFaucet, enabledNetworks, payCoin } from "../../lib/networks";
import { currentNetwork } from "../../lib/network-server";
import { Icon, type IconName } from "../../components/ui/Icon";
import { FeedbackButton } from "../../components/feedback/FeedbackButton";
import "./guide.css";

export const metadata = {
  title: "Guide",
  description: "How to try Regen Bazaar: look around, buy impact with test tokens, or tokenize your own work.",
  alternates: { canonical: "/guide" },
};

// Faucets for the fee token differ per network.
const GAS_FAUCETS: Record<string, { name: string; url: string }[]> = {
  "robinhood-testnet": [
    { name: "Official Robinhood Chain faucet", url: "https://faucet.testnet.chain.robinhood.com" },
    { name: "QuickNode faucet (Robinhood testnet)", url: "https://faucet.quicknode.com/robinhood/testnet" },
  ],
  "arbitrum-sepolia": [
    { name: "HackQuest faucet (free with a HackQuest profile)", url: "https://www.hackquest.io/faucets" },
    { name: "Alchemy faucet (needs a small mainnet ETH balance)", url: "https://www.alchemy.com/faucets/arbitrum-sepolia" },
  ],
  "celo-sepolia": [
    { name: "Official Celo Sepolia faucet", url: "https://faucet.celo.org/celo-sepolia" },
    { name: "Google Cloud faucet (Celo Sepolia)", url: "https://cloud.google.com/application/web3/faucet/celo/sepolia" },
  ],
};

const TABS = [
  { key: "look", label: "Look", icon: "eye" },
  { key: "buy", label: "Buy", icon: "store" },
  { key: "tokenize", label: "Tokenize", icon: "plus" },
] as const;
type Tab = (typeof TABS)[number]["key"];

type Step = { icon: IconName; title: string; sub: React.ReactNode };

function Steps({ steps, numbered = true }: { steps: Step[]; numbered?: boolean }) {
  const Tag = numbered ? "ol" : "ul";
  return (
    <Tag className="card gd-list">
      {steps.map((s, i) => (
        <li key={s.title}>
          <span className="icbox">
            <Icon name={s.icon} />
          </span>
          <span>
            <b>
              {numbered ? `${i + 1}. ` : ""}
              {s.title}
            </b>
            <span>{s.sub}</span>
          </span>
        </li>
      ))}
    </Tag>
  );
}

export default async function Guide({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const sp = await searchParams;
  const tab: Tab = TABS.find((t) => t.key === sp.tab)?.key ?? "buy";
  const NETWORK = await currentNetwork();
  const cur = payCoin(NETWORK);
  const native = cur.address === NATIVE;
  const gas = NETWORK.chain.nativeCurrency.symbol;
  const chain = NETWORK.chain.name;
  const explorer = NETWORK.chain.blockExplorers?.default.url ?? "";

  const look: Step[] = [
    { icon: "store", title: "Open the marketplace", sub: "no wallet needed" },
    { icon: "seal", title: "Open an impact", sub: "its score in each area, its proof level and its on-chain record" },
    { icon: "ruler", title: "Read how impact is scored", sub: "weights, proof levels and the price, each with its source" },
    { icon: "trophy", title: "See the ranks", sub: "one board for each impact area" },
  ];
  const buy: Step[] = [
    { icon: "wallet", title: "Get a wallet", sub: "MetaMask on a computer or a phone" },
    {
      icon: "drop",
      title: "Get test tokens",
      sub: native ? `test ${gas} pays the fee and the purchase on ${chain}` : cur.testMint ? `one tap inside the buy step on ${chain}` : `${cur.symbol} from the ${coinFaucet(cur)?.name ?? "test faucet"}, and a little ${gas} for fees`,
    },
    { icon: "store", title: "Buy an edition", sub: native ? "one confirmation in your wallet" : "two confirmations in your wallet" },
    { icon: "grid", title: "See it in My impact", sub: "points, level and badges update" },
    { icon: "seal", title: "Retire, if you want", sub: "yours for good, never sold again" },
  ];
  const tokenize: Step[] = [
    { icon: "text", title: "Tell what you did", sub: "plain words with numbers: “planted 300 mangroves on 0.2 ha, collected 120 kg of waste”" },
    { icon: "list", title: "Check the actions", sub: "correct numbers and units; for planting, add the planted area" },
    { icon: "pin", title: "Say where and when", sub: "a pin on the map and the dates of the work" },
    { icon: "camera", title: "Add proof", sub: "at least one public link, and photos if you have them; work without proof is not listed" },
    { icon: "wallet", title: "Say what it took and who is paid", sub: `hours and money spent, your name and a payout wallet; every sale pays that wallet in ${cur.symbol}, less the 2.5% platform fee and any partner share` },
    { icon: "seal", title: "Send for verification", sub: `a validator checks it; once verified it is listed on ${chain} and only there, so the same impact is never sold twice` },
  ];

  const words: Step[] = [
    { icon: "token", title: "tRWI", sub: "tokenized real-world impact: one verified piece of work" },
    { icon: "grid", title: "Edition", sub: "one of 100 shares of an impact" },
    { icon: "ruler", title: "Impact Value", sub: "our index, used inside one impact area" },
    { icon: "trophy", title: "Area score", sub: "the score in one impact area, shown with real units" },
    { icon: "shield", title: "Proof level", sub: "1 to 4, how well the work is evidenced" },
    native
      ? { icon: "wallet", title: "Confirm", sub: `the one confirmation your wallet asks for; it pays in ${cur.symbol}` }
      : { icon: "wallet", title: "Allow, then Buy", sub: "the two confirmations your wallet asks for" },
    { icon: "seal", title: "Retire", sub: "keep an edition in your name for good" },
  ];

  return (
    <main className="page-wrap gd">
      <h1>Guide</h1>
      <div className="gd-cols">
        <nav className="seg gd-tabs" aria-label="What you want to do">
          {TABS.map((t) => (
            <Link key={t.key} href={`/guide?tab=${t.key}`} aria-current={t.key === tab ? "page" : undefined}>
              <Icon name={t.icon} className="gd-tab-ic" />
              {t.label}
            </Link>
          ))}
        </nav>
        <div className="gd-main">
          <div className="card gd-lead">
            <span className="medal medal-off">
              <Icon name="drop" />
            </span>
            <div>
              <b>Test version</b>
              <span>Test networks and test tokens. No real money moves.</span>
            </div>
          </div>

          <div className="gd-two">
            <div className="gd-col">
              {tab === "look" && (
                <section className="sec">
                  <h2>
                    Look around <small>no wallet needed</small>
                  </h2>
                  <Steps steps={look} />
                  <Link href="/marketplace" className="btn btn-primary gd-go">
                    <Icon name="store" />
                    Open the marketplace
                  </Link>
                  <div className="flex flex-wrap gap-x-5">
                    <Link href="/methodology" className="textlink">
                      <Icon name="ruler" />
                      How impact is scored
                    </Link>
                    <Link href="/leaderboard" className="textlink">
                      <Icon name="trophy" />
                      Ranks
                    </Link>
                    {explorer && (
                      <a href={`${explorer}/address/${NETWORK.primarySale}`} target="_blank" rel="noopener noreferrer" className="textlink">
                        <Icon name="link" />
                        The sale contract on {chain}
                      </a>
                    )}
                  </div>
                </section>
              )}
              {tab === "buy" && (
                <section className="sec">
                  <h2>
                    Buy impact <small>about 5 minutes</small>
                  </h2>
                  <Steps steps={buy} />
                  <Link href="/marketplace" className="btn btn-primary gd-go">
                    <Icon name="store" />
                    Open the marketplace
                  </Link>
                  <p className="hint">
                    <Icon name="wallet" />
                    <span>
                      On a computer install{" "}
                      <a href="https://metamask.io/download/" target="_blank" rel="noopener noreferrer" className="link">
                        MetaMask
                      </a>{" "}
                      (Rabby works too). On a phone open this site inside the MetaMask app, or choose WalletConnect and scan the code. The site asks
                      your wallet to switch to {chain} and adds the network if it is missing. Some wallets (Zerion, for one) fail to send test network
                      transactions.
                    </span>
                  </p>
                </section>
              )}
              {tab === "tokenize" && (
                <section className="sec">
                  <h2>
                    Tokenize your impact <small>six steps, saved as a draft</small>
                  </h2>
                  <Steps steps={tokenize} />
                  <Link href="/tokenize" className="btn btn-primary gd-go">
                    <Icon name="plus" />
                    Start with step one
                  </Link>
                  <div className="card p-4">
                    <b className="block">After you send</b>
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-[0.9375rem] text-muted">
                      <li>Automatic checks of dates, numbers and place run at once.</li>
                      <li>A validator checks the proof and sets its level.</li>
                      <li>The impact is listed for sale, 100 editions.</li>
                      <li>Each sale pays your payout wallet in the same transaction. Follow it on My impacts.</li>
                    </ol>
                  </div>
                  <div className="card p-4" id="decleanup">
                    <b className="block">I clean up with DeCleanup</b>
                    <ol className="mt-2 list-decimal space-y-1 pl-5 text-[0.9375rem] text-muted">
                      <li>Pick one cleanup that DeCleanup has approved and note its number and chain, Celo or Base.</li>
                      <li>Connect the wallet that submitted it, or the one that owns the Safe DeCleanup made for you. Sales are paid to this wallet.</li>
                      <li>Switch the site to Celo Sepolia and describe the cleanup. Write its number and chain in the text.</li>
                      <li>As proof, link its record on the DeCleanup site or on the block explorer. The validator checks it on the chain before listing.</li>
                    </ol>
                    <Link href="/methodology#decleanup" className="textlink">
                      <Icon name="ruler" />
                      How a DeCleanup cleanup is checked
                    </Link>
                  </div>
                  <p className="hint">
                    <Icon name="shield" />
                    <span>
                      A validator sets the proof level: 1 one public link, 2 photos with date and place or two independent posts, 3 a second party
                      confirms, 4 a measurement or a registry record. Each sale is income for work you already did. You can send up to 5 impacts per
                      hour.
                    </span>
                  </p>
                </section>
              )}

              {tab === "buy" && (
                <section className="sec" id="tokens">
                  <h2>Test tokens by network</h2>
                  <div className="card gd-nets">
                    {enabledNetworks().map((n) => {
                      const c = payCoin(n);
                      const faucet = coinFaucet(c);
                      const g = n.chain.nativeCurrency.symbol;
                      const nat = c.address === NATIVE;
                      return (
                        <details key={n.key} open={n.key === NETWORK.key}>
                          <summary>
                            <Icon name="globe" />
                            <span>
                              <b>{n.chain.name}</b>
                              <span>{nat ? `pay in ${c.symbol}, the fee token` : c.testMint ? `pay in ${c.symbol}, given in the buy step` : `pay in ${c.symbol} from the ${faucet?.name ?? "test faucet"}`}</span>
                            </span>
                            <Icon name="down" className="gd-chev" />
                          </summary>
                          <div className="gd-net-body">
                            <p>
                              <b>Fees, test {g}:</b>
                            </p>
                            {(GAS_FAUCETS[n.key] ?? []).map((f) => (
                              <a key={f.url} href={f.url} target="_blank" rel="noopener noreferrer" className="textlink">
                                <Icon name="link" />
                                {f.name}
                              </a>
                            ))}
                            <p>
                              <b>To pay, {c.symbol}:</b>{" "}
                              {nat ? (
                                <>the same {g} pays for the purchase; nothing else to get.</>
                              ) : c.testMint ? (
                                <>press “Get test {c.symbol}” inside the buy step. It is a test stand-in for Paxos USDG.</>
                              ) : (
                                <>
                                  open the{" "}
                                  <a href={faucet?.url ?? "https://faucet.circle.com/"} target="_blank" rel="noopener noreferrer" className="link">
                                    {faucet?.name ?? "test faucet"}
                                  </a>
                                  , choose {n.chain.name} and {c.symbol}.{c.symbol === "USDG" ? " It is sometimes empty; if so, use Arbitrum Sepolia." : ""}
                                </>
                              )}
                            </p>
                            {n.key !== NETWORK.key && (
                              <a href={`/guide?tab=${tab}&network=${n.key}`} className="textlink">
                                <Icon name="switch" />
                                Switch the site to {n.chain.name}
                              </a>
                            )}
                          </div>
                        </details>
                      );
                    })}
                  </div>
                  <p className="hint">
                    <Icon name="check" />
                    Easiest start: Arbitrum Sepolia. Tokens on one network are not visible on another.
                  </p>
                </section>
              )}
            </div>

            <div className="gd-col">
              <section className="sec" id="words">
                <h2>Words you will see</h2>
                <Steps steps={words} numbered={false} />
                <p className="hint">
                  <Icon name="drop" />
                  This is a test version: every impact and creator here is a sample, and no real money moves.
                </p>
              </section>
              <FeedbackButton label="Something unclear? Tell us where you got stuck" />
              <a href="https://t.me/regen_bazaar" target="_blank" rel="noopener noreferrer" className="textlink">
                <Icon name="share" />
                Or ask in the community chat
              </a>
              <Link href="/roadmap" className="textlink">
                <Icon name="calendar" />
                Where this is going: the roadmap
              </Link>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}
