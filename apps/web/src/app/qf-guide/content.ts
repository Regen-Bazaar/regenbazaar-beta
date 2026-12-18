// Text of the Giveth Winter QF donor guide, EN and RU. Draft until Paul approves the final text.
// Facts checked on 18.12.2026 against Giveth's "For Donors" guide, giveth.io/qf/winter and Passport's support pages.
// Button names stay in English, as Giveth and Passport show them. Screenshots of their interfaces, no logos.

export type Lang = "en" | "ru";

// A line: plain text, a button name (shown as a button chip) or a link.
export type Part = string | { btn: string } | { link: string; href: string };
// A screenshot of Giveth's or Passport's own interface. `w` is the width it is shown at (the file is 2x or 1x).
export type Shot = { img: string; alt: string; w: number; h: number };
// One item of a detailed section: text, and optionally a screenshot under it.
export type Item = { parts: Part[]; shot?: Shot };
export type Section = {
  id: string;
  title: string;
  intro?: Part[];
  items: Item[];
  ordered: boolean;
  table?: { head: [string, string]; rows: [string, string][]; source: Part[] };
};

export type GuideText = {
  htmlLang: string;
  title: string;
  description: string;
  round: string;
  h1: string;
  lead: string;
  steps: { title: string; flag?: string; body: (Part[] | Shot)[]; small: string[] }[];
  detailTitle: string;
  sections: Section[];
  imageAlt: string;
  imageNote?: string;
  download: string;
  downloadWide: string;
  imageCaption: string;
  linksTitle: string;
  qfLink: string;
  officialLink: string;
  checked: string;
  byline: string;
  rbLine: string;
  rbLink: string;
};

export const GIVETH_QF = "https://giveth.io/qf";
export const GIVETH_DONOR_GUIDE = "https://giveth.notion.site/For-Donors-4083ab28d48c80baa9cdffb2e5d20fa3";
export const RB_ON_GIVETH = "https://www.giveth.io/project/regen-bazaar-tokenize-and-buy-real-world-impact";
const PASSPORT = "https://app.passport.xyz";
const STAMP_WEIGHTS = "https://support.passport.human.tech/stamps/stamp-weights";

// The guide picture, approved by Paul 18.12, EN only. Shown as a light JPEG; the downloads are the original PNGs.
export const IMAGE = {
  show: "/qf-guide/giveth-qf-guide-4x5.jpg",
  tall: { src: "/qf-guide/giveth-qf-guide-4x5.png", file: "giveth-qf-guide-4x5.png" },
  wide: { src: "/qf-guide/giveth-qf-guide-16x9.png", file: "giveth-qf-guide-16x9.png" },
};

const D = "/qf-guide/";
const SHOT = {
  header: { img: D + "giveth-strip.png", w: 772, h: 134 },
  signedOut: { img: D + "strip-signed-out.png", w: 630, h: 50 },
  passportStrip: { img: D + "strip-passport.png", w: 784, h: 45 },
  passportHome: { img: D + "passport-home.png", w: 520, h: 234 },
  addToCart: { img: D + "add-to-cart.png", w: 366, h: 52 },
  cart: { img: D + "cart-icon.png", w: 58, h: 51 },
  search: { img: D + "search.png", w: 620, h: 50 },
  cartPage: { img: D + "cart-page.png", w: 499, h: 249 },
  givethShare: { img: D + "cart-giveth-share.png", w: 233, h: 60 },
};

// Passport Stamp weights (support.passport.human.tech/stamps/stamp-weights, reweight of January 2026), rounded.
const STAMPS: [string, number, boolean?][] = [
  ["ETH Activity", 22.5, true],
  ["NFT", 22],
  ["Government ID", 16],
  ["Identity Staking", 12.5],
  ["GitHub", 6],
  ["Biometrics", 6],
  ["ZK Email", 4],
  ["Discord", 2.8],
  ["LinkedIn", 1.5],
  ["Phone", 1.5],
  ["Google", 0.5],
];
const stampRows = (locale: string, history: string): [string, string][] =>
  STAMPS.map(([name, pts, isHistory]) => [isHistory ? `${name} (${history})` : name, pts.toLocaleString(locale)]);

export const TEXT: Record<Lang, GuideText> = {
  en: {
    htmlLang: "en",
    title: "How to support a project in the Giveth Winter QF Round so it gets matched",
    description: "From $1 to matched in 3 steps. The eligibility check before you give is the step people miss: how to pass it, Passport included.",
    round: "Giveth Winter QF Round · Dec 16 to Jan 10",
    h1: "How to support a project in the Giveth Winter QF Round so it gets matched",
    lead: "From $1 to matched in 3 steps.",
    steps: [
      {
        title: "Get a wallet ready",
        body: [["A crypto wallet with $1 or more on Ethereum, Gnosis, Optimism, Arbitrum, Celo, Polygon or Base, plus a little for the network fee."]],
        small: [],
      },
      {
        title: "Get eligible",
        flag: "Before you give · the step people miss",
        body: [
          ["A separate check on giveth.io/qf, not in the checkout. Sign in with your wallet and find the thin strip under the menu:"],
          { ...SHOT.header, alt: "Top of giveth.io: a thin strip under the menu says Go to Passport to make your donations eligible for QF (score 15+), then click Refresh Score" },
          ["It says ", { btn: "Check Eligibility" }, "? Click it. It says ", { btn: "Go to Passport" }, "? Get 15+ there, come back, click ", { btn: "Refresh Score" }, "."],
          [{ link: "Every form of the strip", href: "#strip" }, " · ", { link: "What to do on Passport", href: "#passport" }],
        ],
        small: ['Done when it says "Your donations are eligible to be matched!"'],
      },
      {
        title: "Support",
        body: [
          ["giveth.io/qf → ", { btn: "Add to cart" }, " → cart → ", { btn: "Donate" }, " → chain, token, amount → ", { btn: "Donate now" }, " → confirm in your wallet."],
          [{ link: "Step by step", href: "#support" }],
        ],
        small: [],
      },
    ],
    detailTitle: "In detail",
    sections: [
      {
        id: "strip",
        title: "The strip on giveth.io/qf",
        intro: ["It sits under the menu and changes as you go. What it says and what to do:"],
        ordered: false,
        items: [
          { parts: ['"Checking Eligibility...": wait a few seconds.'] },
          {
            parts: ['"Connect your wallet to verify your eligibility for donation matching.": you are not signed in. Sign in with the wallet you will support from.'],
            shot: { ...SHOT.signedOut, alt: "Strip on giveth.io: Connect your wallet to verify your eligibility for donation matching." },
          },
          { parts: ['"Connect a wallet to verify your eligibility for donation matching." with ', { btn: "Connect a wallet" }, ": you signed in with email or Google. Connect a wallet."] },
          { parts: ['"Get your donations matched! Verify your uniqueness with one click." with ', { btn: "Check Eligibility" }, ": click it and sign in with your wallet."] },
          {
            parts: ['"', { btn: "Go to Passport" }, ' … (score 15+), then click Refresh Score": your wallet needs a Passport score of 15+. ', { link: "What to do on Passport", href: "#passport" }, '. After you click ', { btn: "Refresh Score" }, ' it shows "Refreshing Score...".'],
            shot: { ...SHOT.passportStrip, alt: "Strip on giveth.io: Go to Passport to make your donations eligible for QF (score 15+), then click Refresh Score" },
          },
          { parts: ['"Your donations are eligible to be matched!": done.'] },
        ],
      },
      {
        id: "passport",
        title: "What to do on Passport",
        ordered: true,
        items: [
          {
            parts: ["Open ", { link: "app.passport.xyz", href: PASSPORT }, ", click ", { btn: "Connect your wallet" }, " and pick the same wallet you support from. Sign the message (Sign in With Ethereum). Signing costs nothing."],
            shot: { ...SHOT.passportHome, alt: "Passport home page: Collect Stamps, build your Unique Humanity Score of 20+, with a Connect your wallet button" },
          },
          { parts: ["Verify Stamps. Your score is the sum of the Stamps you verify, and they weigh very differently (table below). Social accounts add little."] },
          { parts: ["Wallet with a history? Start with ETH Activity: Passport reads the wallet's history in one click."] },
          { parts: ["New wallet with no history? Government ID is the biggest Stamp it can get. Passport offers a free path with an NFC passport (a one-week check); whether that one counts for Giveth is not checked."] },
          { parts: ["Passport's home page talks about 20+. Giveth needs 15+."] },
          { parts: ["Back on giveth.io/qf click ", { btn: "Refresh Score" }, '. Done when the strip says "Your donations are eligible to be matched!"'] },
        ],
        table: {
          head: ["Stamp", "Points"],
          rows: stampRows("en-US", "wallet history"),
          source: ["Source: ", { link: "Passport Stamp weights", href: STAMP_WEIGHTS }, ", January 2026, rounded."],
        },
      },
      {
        id: "support",
        title: "Supporting, step by step",
        ordered: true,
        items: [
          { parts: ["Have $1 or more on one of 7 networks: Ethereum, Gnosis, Optimism, Arbitrum, Celo, Polygon or Base, plus a little for the fee."] },
          {
            parts: ["Looking for one project? On giveth.io/qf use the small magnifier next to Explore 97 projects."],
            shot: { ...SHOT.search, alt: "Explore 97 projects, with a small magnifier button on the right" },
          },
          {
            parts: ["Click ", { btn: "Add to cart" }, " on each project you want to back."],
            shot: { ...SHOT.addToCart, alt: "Add to cart button" },
          },
          {
            parts: ["Open the cart at the top right and click ", { btn: "Donate" }, "."],
            shot: { ...SHOT.cart, alt: "Cart icon" },
          },
          {
            parts: ["On the cart page: ", { btn: "Select a chain" }, ", then ", { btn: "Select a token" }, " and the amount for each project. Each project shows what Giveth counts: $1 unlocks matching funds, $5 makes you eligible for GIVbacks."],
            shot: { ...SHOT.cartPage, alt: "Giveth cart page: Select a chain, a project with Select a token and an amount, labels $5 makes you eligible for GIVbacks and $1 unlocks matching funds" },
          },
          {
            parts: ["The cart adds a share for Giveth itself: the ", { btn: "Donate to Giveth" }, " switch is on at 10% by default (10, 15, 20 or 25%). Switch it off or change the share if you want."],
            shot: { ...SHOT.givethShare, alt: "Donate to Giveth switch, on, with 10%, 15%, 20% and 25%" },
          },
          { parts: ["Click ", { btn: "Donate now" }, " and confirm in your wallet. With USDC your wallet may ask twice: once to allow, once to send."] },
          { parts: ["Signed in with email or Google? Connect a wallet first."] },
        ],
      },
      {
        id: "know",
        title: "Good to know",
        ordered: false,
        items: [
          { parts: ["Back 2–3 projects, not just one. A supporter who backs only one counts for less."] },
          { parts: ["The check is once per round, until the round ends on Jan 10."] },
          { parts: ["One wallet per account is enough."] },
          { parts: ["$5+ also enters Giveth's GIVbacks raffle. It doesn't affect matching."] },
        ],
      },
    ],
    imageAlt: "How to support any project in the Giveth Winter QF round (Dec 16 to Jan 10) so it counts in the match. Step 1: get a wallet ready with $1 or more on Ethereum, Gnosis, Optimism, Arbitrum, Celo, Polygon or Base, plus a little for the fee. Step 2, before you give: sign in on giveth.io/qf and find the strip under the menu. If it says Check Eligibility, click it. If it says Go to Passport, get a score of 15+ there, then click Refresh Score. Done when it says \"Your donations are eligible to be matched!\" Step 3: on giveth.io/qf click Add to cart, open the cart, click Donate, pick a chain and token, click Donate now, then confirm in your wallet. Tip: back 2 or 3 projects, not just one. Guide by Regen Bazaar, free to share. Full guide: app.regenbazaar.com/qf-guide",
    download: "Download the picture (4:5)",
    downloadWide: "Wide version, 16:9",
    imageCaption: "Send it to your supporters as it is.",
    linksTitle: "On Giveth",
    qfLink: "The round on giveth.io/qf",
    officialLink: "Giveth's own guide for donors",
    checked: "Checked Dec 18, 2026 against giveth.io",
    byline: "Guide by Regen Bazaar · free to share",
    rbLine: "Regen Bazaar is in this round too:",
    rbLink: "its page on Giveth",
  },
  ru: {
    htmlLang: "ru",
    title: "Как поддержать проект в раунде Giveth Winter QF, чтобы поддержка попала в матчинг",
    description: "От $1 до матчинга за 3 шага. Проверку до поддержки обычно пропускают: как её пройти, включая Passport.",
    round: "Раунд Giveth Winter QF · с 16 декабря по 10 января",
    h1: "Как поддержать проект в раунде Giveth Winter QF, чтобы поддержка попала в матчинг",
    lead: "От $1 до матчинга за 3 шага.",
    steps: [
      {
        title: "Подготовьте кошелёк",
        body: [["Криптокошелёк, на нём от $1 в сети Ethereum, Gnosis, Optimism, Arbitrum, Celo, Polygon или Base и немного на комиссию сети."]],
        small: [],
      },
      {
        title: "Пройдите проверку",
        flag: "До поддержки · шаг, который пропускают",
        body: [
          ["Это отдельная проверка на giveth.io/qf, в оформлении поддержки её нет. Войдите кошельком и найдите узкую полосу под меню:"],
          { ...SHOT.header, alt: "Верх giveth.io: узкая полоса под меню, в ней Go to Passport to make your donations eligible for QF (score 15+), then click Refresh Score" },
          ["Там написано ", { btn: "Check Eligibility" }, "? Нажмите. Написано ", { btn: "Go to Passport" }, "? Наберите там 15+, вернитесь, нажмите ", { btn: "Refresh Score" }, "."],
          [{ link: "Все виды полосы", href: "#strip" }, " · ", { link: "Что делать на Passport", href: "#passport" }],
        ],
        small: ["Готово, когда в полосе написано «Your donations are eligible to be matched!»"],
      },
      {
        title: "Поддержите",
        body: [
          ["giveth.io/qf → ", { btn: "Add to cart" }, " → корзина → ", { btn: "Donate" }, " → сеть, токен, сумма → ", { btn: "Donate now" }, " → подтвердите в кошельке."],
          [{ link: "По шагам", href: "#support" }],
        ],
        small: [],
      },
    ],
    detailTitle: "Подробно",
    sections: [
      {
        id: "strip",
        title: "Полоса на giveth.io/qf",
        intro: ["Она под меню и меняется по ходу дела. Что в ней написано и что делать:"],
        ordered: false,
        items: [
          { parts: ["«Checking Eligibility...»: подождите несколько секунд."] },
          {
            parts: ["«Connect your wallet to verify your eligibility for donation matching.»: вы не вошли. Войдите тем кошельком, с которого будете поддерживать."],
            shot: { ...SHOT.signedOut, alt: "Полоса на giveth.io: Connect your wallet to verify your eligibility for donation matching." },
          },
          { parts: ["«Connect a wallet to verify your eligibility for donation matching.» и кнопка ", { btn: "Connect a wallet" }, ": вы вошли через почту или Google. Подключите кошелёк."] },
          { parts: ["«Get your donations matched! Verify your uniqueness with one click.» и кнопка ", { btn: "Check Eligibility" }, ": нажмите и войдите кошельком."] },
          {
            parts: ["«", { btn: "Go to Passport" }, " … (score 15+), then click Refresh Score»: кошельку нужен счёт Passport 15+. ", { link: "Что делать на Passport", href: "#passport" }, ". После нажатия ", { btn: "Refresh Score" }, " появится «Refreshing Score...»."],
            shot: { ...SHOT.passportStrip, alt: "Полоса на giveth.io: Go to Passport to make your donations eligible for QF (score 15+), then click Refresh Score" },
          },
          { parts: ["«Your donations are eligible to be matched!»: готово."] },
        ],
      },
      {
        id: "passport",
        title: "Что делать на Passport",
        ordered: true,
        items: [
          {
            parts: ["Откройте ", { link: "app.passport.xyz", href: PASSPORT }, ", нажмите ", { btn: "Connect your wallet" }, " и выберите тот же кошелёк, которым поддерживаете. Подпишите сообщение (Sign in With Ethereum). Подпись бесплатна."],
            shot: { ...SHOT.passportHome, alt: "Главная Passport: Collect Stamps, build your Unique Humanity Score of 20+, кнопка Connect your wallet" },
          },
          { parts: ["Подтвердите Stamps (штампы). Счёт складывается из подтверждённых штампов, и весят они очень по-разному (таблица ниже). Соцсети дают мало."] },
          { parts: ["У кошелька есть история? Начните с ETH Activity: Passport смотрит историю кошелька в один клик."] },
          { parts: ["Новый кошелёк без истории? Самый весомый штамп для него Government ID. У Passport есть бесплатный путь через паспорт с NFC-чипом (проверка на неделю); засчитает ли её Giveth, не проверено."] },
          { parts: ["На главной странице Passport говорится про 20+. Giveth нужно 15+."] },
          { parts: ["Вернитесь на giveth.io/qf и нажмите ", { btn: "Refresh Score" }, ". Готово, когда в полосе написано «Your donations are eligible to be matched!»"] },
        ],
        table: {
          head: ["Штамп", "Баллы"],
          rows: stampRows("ru-RU", "история кошелька"),
          source: ["Источник: ", { link: "веса штампов Passport", href: STAMP_WEIGHTS }, ", январь 2026, с округлением."],
        },
      },
      {
        id: "support",
        title: "Поддержка по шагам",
        ordered: true,
        items: [
          { parts: ["Нужно от $1 в одной из 7 сетей: Ethereum, Gnosis, Optimism, Arbitrum, Celo, Polygon или Base, и немного на комиссию."] },
          {
            parts: ["Ищете конкретный проект? На giveth.io/qf есть маленькая лупа рядом с Explore 97 projects."],
            shot: { ...SHOT.search, alt: "Explore 97 projects, справа маленькая кнопка с лупой" },
          },
          {
            parts: ["Нажмите ", { btn: "Add to cart" }, " у каждого проекта, который хотите поддержать."],
            shot: { ...SHOT.addToCart, alt: "Кнопка Add to cart" },
          },
          {
            parts: ["Откройте корзину справа вверху и нажмите ", { btn: "Donate" }, "."],
            shot: { ...SHOT.cart, alt: "Значок корзины" },
          },
          {
            parts: ["На странице корзины: ", { btn: "Select a chain" }, ", затем ", { btn: "Select a token" }, " и сумма у каждого проекта. У проекта написано, что считает Giveth: $1 открывает матчинг, $5 даёт участие в GIVbacks."],
            shot: { ...SHOT.cartPage, alt: "Страница корзины Giveth: Select a chain, проект с Select a token и суммой, пометки $5 makes you eligible for GIVbacks и $1 unlocks matching funds" },
          },
          {
            parts: ["Корзина добавляет долю для самого Giveth: тумблер ", { btn: "Donate to Giveth" }, " по умолчанию включён на 10% (10, 15, 20 или 25%). Его можно выключить или поменять долю."],
            shot: { ...SHOT.givethShare, alt: "Тумблер Donate to Giveth, включён, варианты 10%, 15%, 20% и 25%" },
          },
          { parts: ["Нажмите ", { btn: "Donate now" }, " и подтвердите в кошельке. С USDC кошелёк может спросить дважды: сначала разрешение, потом отправку."] },
          { parts: ["Вошли через почту или Google? Сначала подключите кошелёк."] },
        ],
      },
      {
        id: "know",
        title: "Полезно знать",
        ordered: false,
        items: [
          { parts: ["Поддержите 2–3 проекта, а не один: тот, кто поддержал только один, весит меньше."] },
          { parts: ["Проверка нужна один раз за раунд, до его конца 10 января."] },
          { parts: ["Хватает одного кошелька аккаунта."] },
          { parts: ["От $5 ещё и розыгрыш GIVbacks от Giveth. На матчинг не влияет."] },
        ],
      },
    ],
    imageAlt: "Гайд картинкой, на английском: как поддержать любой проект раунда Giveth Winter QF, чтобы поддержка попала в матчинг. Шаг 1: кошелёк, на нём от $1 в Ethereum, Gnosis, Optimism, Arbitrum, Celo, Polygon или Base и немного на комиссию. Шаг 2, до поддержки: войдите на giveth.io/qf и найдите полосу под меню; Check Eligibility, нажмите; Go to Passport, наберите там 15+ и нажмите Refresh Score. Готово, когда в полосе «Your donations are eligible to be matched!». Шаг 3: на giveth.io/qf Add to cart, откройте корзину, Donate, выберите сеть и токен, Donate now, подтвердите в кошельке. Совет: поддержите 2–3 проекта. Гайд от Regen Bazaar, можно делиться.",
    imageNote: "Картинка на английском.",
    download: "Скачать картинку (4:5)",
    downloadWide: "Широкая версия, 16:9",
    imageCaption: "Отправьте её своим сторонникам как есть.",
    linksTitle: "На Giveth",
    qfLink: "Раунд на giveth.io/qf",
    officialLink: "Официальный гайд Giveth для доноров (англ.)",
    checked: "Проверено 18.12.2026 по giveth.io",
    byline: "Гайд от Regen Bazaar · можно делиться",
    rbLine: "Regen Bazaar тоже в этом раунде:",
    rbLink: "его страница на Giveth",
  },
};
