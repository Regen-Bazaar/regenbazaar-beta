// Text of the Giveth Winter QF donor guide, EN and RU. Draft until Paul approves the final text.
// Facts checked on 18.12.2026 on giveth.io/qf (live, RB account, DeCleanup as the example project), Giveth's
// "For Donors" guide and Passport's support pages. Button names stay in English, as Giveth and Passport show them.

export type Lang = "en" | "ru";

// A line: plain text, a button name (shown as a button chip) or a link.
export type Part = string | { btn: string } | { link: string; href: string };
// A screenshot of Giveth's or Passport's own interface, with a one-line caption. `w`/`h` are the file's pixels.
// `m`: a tighter crop for phones, so the text in it stays readable at 375 px.
export type Img = { img: string; w: number; h: number };
export type Fig = Img & { alt: string; cap: Part[]; wide?: boolean; m?: Img };
// One form of the eligibility strip and what to do about it.
export type StripState = { says: string; btn?: string; todo: string; done?: boolean };

export type Step = { title: string; tag?: string; line: Part[]; figs: Fig[]; ifs?: Part[][]; warn?: Part[]; notes?: Part[][] };

export type GuideText = {
  htmlLang: string;
  title: string;
  description: string;
  round: string;
  h1: string;
  lead: string;
  imageAlt: string;
  imageNote?: string;
  download: string;
  downloadWide: string;
  imageCaption: string;
  steps: [Step, Step, Step];
  stripTitle: string;
  strip: StripState[];
  passportTitle: string;
  passport: { lines: Part[][]; fig: Fig; stampsTitle: string; source: Part[] };
  knowTitle: string;
  know: { icon: "users" | "calendar" | "wallet" | "star"; text: string }[];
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
const IMG = {
  chains: { img: D + "g-chains.jpg", w: 186, h: 270 },
  top: { img: D + "g-top.jpg", w: 1354, h: 140, wide: true, m: { img: D + "g-top-m.jpg", w: 348, h: 131 } },
  search: { img: D + "g-search.jpg", w: 784, h: 64, wide: true, m: { img: D + "g-search-m.jpg", w: 332, h: 64 } },
  card: { img: D + "g-card.jpg", w: 411, h: 657 },
  cartMenu: { img: D + "g-cart-menu.jpg", w: 410, h: 372 },
  cartLeft: { img: D + "g-cart-left.jpg", w: 845, h: 440, m: { img: D + "g-cart-left-m.jpg", w: 418, h: 311 } },
  cartRight: { img: D + "g-cart-right.jpg", w: 423, h: 562 },
  passportHome: { img: D + "passport-home.png", w: 1420, h: 640 },
};

// Passport Stamp weights (support.passport.human.tech/stamps/stamp-weights, reweight of January 2026), rounded.
// The main ones; Proof of Clean Hands 3, Steam 2.8, Guild and the ones under 0.5 point are left out.
export const STAMPS: { name: string; pts: number }[] = [
  { name: "ETH Activity", pts: 22.5 },
  { name: "NFT", pts: 22 },
  { name: "Government ID", pts: 16 },
  { name: "Identity Staking", pts: 12.5 },
  { name: "Binance BABT", pts: 10 },
  { name: "Gitcoin", pts: 6.2 },
  { name: "GitHub", pts: 6 },
  { name: "Biometrics", pts: 6 },
  { name: "ZK Email", pts: 4 },
  { name: "Discord", pts: 2.8 },
  { name: "LinkedIn", pts: 1.5 },
  { name: "Phone", pts: 1.5 },
  { name: "Google", pts: 0.5 },
];

export const TEXT: Record<Lang, GuideText> = {
  en: {
    htmlLang: "en",
    title: "How to support a project in the Giveth Winter QF Round so it gets matched",
    description: "From $1 to matched in 3 steps. The eligibility check before you give is the step people miss: how to pass it, Passport included.",
    round: "Giveth Winter QF Round · Dec 16 to Jan 10",
    h1: "How to support a project in the Giveth Winter QF Round so it gets matched",
    lead: "From $1 to matched in 3 steps. Step 2 is the one people miss.",
    imageAlt:
      'How to support any project in the Giveth Winter QF round (Dec 16 to Jan 10) so it counts in the match. Step 1: get a wallet ready with $1 or more on Ethereum, Gnosis, Optimism, Arbitrum, Celo, Polygon or Base, plus a little for the fee. Step 2, before you give: sign in on giveth.io/qf and find the strip under the menu. If it says Check Eligibility, click it. If it says Go to Passport, get a score of 15+ there, then click Refresh Score. Done when it says "Your donations are eligible to be matched!" Step 3: on giveth.io/qf click Add to cart, open the cart, click Donate, pick a chain and token, click Donate now, then confirm in your wallet. Tip: back 2 or 3 projects, not just one. Guide by Regen Bazaar, free to share. Full guide: app.regenbazaar.com/qf-guide',
    download: "Download the card (4:5)",
    downloadWide: "Wide version, 16:9",
    imageCaption: "Free to share. Send it to your supporters as it is.",
    steps: [
      {
        title: "Get a wallet ready",
        line: ["$1 or more on one of these 7 networks, plus a little for the fee."],
        figs: [{ ...IMG.chains, alt: "Giveth's chain list: Ethereum, Optimism, Gnosis Chain, Polygon, Arbitrum One, Base, Celo", cap: ["The networks Giveth takes in this round"] }],
        warn: ["If this wallet receives donations for any project on Giveth, support from a different wallet: Giveth won't count it toward QF matching."],
      },
      {
        title: "Get eligible",
        tag: "Before you give · the step people miss",
        line: ["Sign in on ", { link: "giveth.io/qf", href: GIVETH_QF }, " with your wallet. Look at the thin strip under the menu."],
        figs: [
          {
            ...IMG.top,
            alt: "Top of giveth.io, signed in: the strip under the menu says Go to Passport to make your donations eligible for QF (score 15+), then click Refresh Score",
            cap: ["The strip under the menu"],
          },
        ],
        ifs: [
          ["Says ", { btn: "Check Eligibility" }, "? Click it and sign in with your wallet."],
          ["Says ", { btn: "Go to Passport" }, "? Get 15+ there (below), come back, click ", { btn: "Refresh Score" }, "."],
          ["Done when it says \u201cYour donations are eligible to be matched!\u201d"],
        ],
      },
      {
        title: "Support",
        line: ["Add the projects to the cart, then pay once from the cart page. DeCleanup is the example here."],
        figs: [
          { ...IMG.search, alt: "Explore 1 projects, with DeCleanup typed into the search box", cap: ["Looking for one project? Use the magnifier next to Explore projects."] },
          { ...IMG.card, alt: "DeCleanup project card in the Winter Round with the Add to cart button marked", cap: [{ btn: "Add to cart" }, " on each project"] },
          { ...IMG.cartMenu, alt: "Cart menu open: the DeCleanup project and a Donate button, both marked", cap: ["Cart icon → ", { btn: "Donate" }] },
          {
            ...IMG.cartLeft,
            alt: "Giveth cart page with DeCleanup: Select a chain, Select a token and the amount are marked; labels say $5 makes you eligible for GIVbacks and $1 unlocks matching funds",
            cap: [{ btn: "Select a chain" }, ", then ", { btn: "Select a token" }, " and the amount for each project"],
          },
          {
            ...IMG.cartRight,
            alt: "Donation Summary: the Donate to Giveth switch on at 10% and the Donate now button, both marked",
            cap: [{ btn: "Donate to Giveth" }, " adds 10% for Giveth itself: switch it off or change it. Then ", { btn: "Donate now" }, " and confirm in your wallet."],
          },
        ],
        notes: [["With USDC your wallet may ask twice: once to allow, once to send."], ["Signed in with email or Google? Connect a wallet first."]],
      },
    ],
    stripTitle: "All 6 forms of the strip",
    strip: [
      { says: "Checking Eligibility...", todo: "Wait a few seconds." },
      { says: "Connect your wallet to verify your eligibility for donation matching.", todo: "You are not signed in. Sign in with the wallet you will support from." },
      { says: "Connect a wallet to verify your eligibility for donation matching.", btn: "Connect a wallet", todo: "You signed in with email or Google. Connect a wallet." },
      { says: "Get your donations matched! Verify your uniqueness with one click.", btn: "Check Eligibility", todo: "Click it and sign in with your wallet." },
      { says: "Go to Passport to make your donations eligible for QF (score 15+), then click", btn: "Refresh Score", todo: "Get 15+ on Passport (below), come back, click Refresh Score." },
      { says: "Your donations are eligible to be matched!", todo: "Done.", done: true },
    ],
    passportTitle: "What to do on Passport",
    passport: {
      lines: [
        ["Open ", { link: "app.passport.xyz", href: PASSPORT }, ", click ", { btn: "Connect your wallet" }, " and pick the same wallet you support from. Sign the message: it costs nothing."],
        ["Verify Stamps until your score is 15+. A wallet with history: start with ETH Activity, one click. A new wallet: Government ID is its biggest Stamp. A passport with an NFC chip gives it for free for one week, or for good for $3; we have not checked whether Giveth accepts the free one."],
        ["Passport's home page talks about 20+. Giveth needs 15+."],
        ["Back on giveth.io/qf click ", { btn: "Refresh Score" }, "."],
      ],
      fig: { ...IMG.passportHome, alt: "Passport home page: Collect Stamps, build your Unique Humanity Score of 20+, and a Connect your wallet button", cap: ["Passport home page: start with ", { btn: "Connect your wallet" }] },
      stampsTitle: "Main Stamps and their points",
      source: ["Source: ", { link: "Passport Stamp weights", href: STAMP_WEIGHTS }, ", January 2026, rounded. Some smaller Stamps are left out."],
    },
    knowTitle: "Good to know",
    know: [
      { icon: "users", text: "Back 2–3 projects, not just one: a supporter of only one counts for less." },
      { icon: "calendar", text: "The check is once per round, until Jan 10." },
      { icon: "wallet", text: "One wallet per account is enough." },
      { icon: "star", text: "$1 unlocks matching. $5 also enters Giveth's GIVbacks raffle; it doesn't affect matching." },
    ],
    qfLink: "Open the round on giveth.io/qf",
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
    lead: "От $1 до матчинга за 3 шага. Шаг 2 обычно пропускают.",
    imageAlt:
      "Гайд картинкой, на английском: как поддержать любой проект раунда Giveth Winter QF, чтобы поддержка попала в матчинг. Шаг 1: кошелёк, на нём от $1 в Ethereum, Gnosis, Optimism, Arbitrum, Celo, Polygon или Base и немного на комиссию. Шаг 2, до поддержки: войдите на giveth.io/qf и найдите полосу под меню; Check Eligibility, нажмите; Go to Passport, наберите там 15+ и нажмите Refresh Score. Готово, когда в полосе «Your donations are eligible to be matched!». Шаг 3: на giveth.io/qf Add to cart, откройте корзину, Donate, выберите сеть и токен, Donate now, подтвердите в кошельке. Совет: поддержите 2–3 проекта. Гайд от Regen Bazaar, можно делиться.",
    imageNote: "Карточка на английском.",
    download: "Скачать карточку (4:5)",
    downloadWide: "Широкая версия, 16:9",
    imageCaption: "Можно делиться: отправьте её своим сторонникам как есть.",
    steps: [
      {
        title: "Подготовьте кошелёк",
        line: ["От $1 в одной из этих 7 сетей и немного на комиссию."],
        figs: [{ ...IMG.chains, alt: "Список сетей Giveth: Ethereum, Optimism, Gnosis Chain, Polygon, Arbitrum One, Base, Celo", cap: ["Сети, которые Giveth принимает в этом раунде"] }],
        warn: ["Если на этот кошелёк получает поддержку любой проект на Giveth, поддерживайте с другого кошелька: Giveth не засчитает такую поддержку в матчинг QF."],
      },
      {
        title: "Пройдите проверку",
        tag: "До поддержки · шаг, который пропускают",
        line: ["Войдите на ", { link: "giveth.io/qf", href: GIVETH_QF }, " кошельком. Посмотрите на узкую полосу под меню."],
        figs: [
          {
            ...IMG.top,
            alt: "Верх giveth.io после входа: полоса под меню, в ней Go to Passport to make your donations eligible for QF (score 15+), then click Refresh Score",
            cap: ["Полоса под меню"],
          },
        ],
        ifs: [
          ["Написано ", { btn: "Check Eligibility" }, "? Нажмите и войдите кошельком."],
          ["Написано ", { btn: "Go to Passport" }, "? Наберите там 15+ (ниже), вернитесь, нажмите ", { btn: "Refresh Score" }, "."],
          ["Готово, когда в полосе \u00abYour donations are eligible to be matched!\u00bb"],
        ],
      },
      {
        title: "Поддержите",
        line: ["Добавьте проекты в корзину и оплатите один раз со страницы корзины. Для примера здесь DeCleanup."],
        figs: [
          { ...IMG.search, alt: "Explore 1 projects, в поиске набрано DeCleanup", cap: ["Ищете конкретный проект? Лупа рядом с Explore projects."] },
          { ...IMG.card, alt: "Карточка проекта DeCleanup в раунде, выделена кнопка Add to cart", cap: [{ btn: "Add to cart" }, " у каждого проекта"] },
          { ...IMG.cartMenu, alt: "Открытая корзина: проект DeCleanup и кнопка Donate, выделены", cap: ["Значок корзины → ", { btn: "Donate" }] },
          {
            ...IMG.cartLeft,
            alt: "Страница корзины Giveth с DeCleanup: выделены Select a chain, Select a token и сумма; пометки $5 makes you eligible for GIVbacks и $1 unlocks matching funds",
            cap: [{ btn: "Select a chain" }, ", затем ", { btn: "Select a token" }, " и сумма у каждого проекта"],
          },
          {
            ...IMG.cartRight,
            alt: "Donation Summary: тумблер Donate to Giveth на 10% и кнопка Donate now, выделены",
            cap: [{ btn: "Donate to Giveth" }, " добавляет 10% самому Giveth: тумблер можно выключить или поменять долю. Потом ", { btn: "Donate now" }, " и подтвердите в кошельке."],
          },
        ],
        notes: [["С USDC кошелёк может спросить дважды: сначала разрешение, потом отправку."], ["Вошли через почту или Google? Сначала подключите кошелёк."]],
      },
    ],
    stripTitle: "Все 6 видов полосы",
    strip: [
      { says: "Checking Eligibility...", todo: "Подождите несколько секунд." },
      { says: "Connect your wallet to verify your eligibility for donation matching.", todo: "Вы не вошли. Войдите тем кошельком, с которого будете поддерживать." },
      { says: "Connect a wallet to verify your eligibility for donation matching.", btn: "Connect a wallet", todo: "Вы вошли через почту или Google. Подключите кошелёк." },
      { says: "Get your donations matched! Verify your uniqueness with one click.", btn: "Check Eligibility", todo: "Нажмите и войдите кошельком." },
      { says: "Go to Passport to make your donations eligible for QF (score 15+), then click", btn: "Refresh Score", todo: "Наберите 15+ на Passport (ниже), вернитесь, нажмите Refresh Score." },
      { says: "Your donations are eligible to be matched!", todo: "Готово.", done: true },
    ],
    passportTitle: "Что делать на Passport",
    passport: {
      lines: [
        ["Откройте ", { link: "app.passport.xyz", href: PASSPORT }, ", нажмите ", { btn: "Connect your wallet" }, " и выберите тот же кошелёк, которым поддерживаете. Подпишите сообщение: это бесплатно."],
        ["Подтверждайте Stamps (штампы), пока счёт не станет 15+. Если у кошелька есть история, начните с ETH Activity: один клик. Для нового кошелька больше всего даёт Government ID. Паспорт с NFC-чипом даёт его бесплатно на неделю или навсегда за $3; принимает ли Giveth бесплатный вариант, мы не проверяли."],
        ["На главной Passport говорится про 20+. Giveth нужно 15+."],
        ["Вернитесь на giveth.io/qf и нажмите ", { btn: "Refresh Score" }, "."],
      ],
      fig: { ...IMG.passportHome, alt: "Главная Passport: Collect Stamps, build your Unique Humanity Score of 20+, кнопка Connect your wallet", cap: ["Главная Passport: начните с ", { btn: "Connect your wallet" }] },
      stampsTitle: "Основные штампы и их баллы",
      source: ["Источник: ", { link: "веса штампов Passport", href: STAMP_WEIGHTS }, ", январь 2026, с округлением. Часть мелких штампов не показана."],
    },
    knowTitle: "Полезно знать",
    know: [
      { icon: "users", text: "Поддержите 2–3 проекта: поддержка только одного весит меньше." },
      { icon: "calendar", text: "Проверка нужна один раз за раунд, до 10 января." },
      { icon: "wallet", text: "На аккаунт достаточно одного кошелька." },
      { icon: "star", text: "$1 открывает матчинг. От $5 ещё и розыгрыш GIVbacks от Giveth; на матчинг он не влияет." },
    ],
    qfLink: "Открыть раунд на giveth.io/qf",
    officialLink: "Официальный гайд Giveth для доноров (англ.)",
    checked: "Проверено 18.12.2026 по giveth.io",
    byline: "Гайд от Regen Bazaar · можно делиться",
    rbLine: "Regen Bazaar тоже в этом раунде:",
    rbLink: "его страница на Giveth",
  },
};
