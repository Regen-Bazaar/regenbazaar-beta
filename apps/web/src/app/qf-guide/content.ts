// Text of the Giveth Winter QF donor guide, EN and RU. Facts checked on 18.12.2026 against the official
// "For Donors" guide and giveth.io/qf/winter. Button names stay in English, as Giveth shows them.

export type Lang = "en" | "ru";

// A step line: plain text, or a Giveth button name (shown as a button chip).
export type Part = string | { btn: string } | { link: string; href: string };
// A picture of Giveth's own interface shown inside a step (a screenshot, not a logo).
export type Inset = { img: string; alt: string; width: number; height: number };

export type GuideText = {
  htmlLang: string;
  title: string;
  description: string;
  round: string;
  h1: string;
  lead: string;
  steps: { title: string; flag?: string; body: (Part[] | Inset)[]; small: string[] }[];
  passportTitle: string;
  passport: Part[][];
  tipTitle: string;
  tip: string;
  footnote: string;
  imageAlt: string;
  download: string;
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
const STRIP = "/qf-guide/giveth-strip.png";
const PASSPORT = "https://app.passport.xyz";
export const RB_ON_GIVETH = "https://www.giveth.io/project/regen-bazaar-tokenize-and-buy-real-world-impact";

// Guide pictures in /public/qf-guide. Empty until the final picture is approved: the picture block is hidden.
export const IMAGES: Record<Lang, { src: string; file: string } | null> = {
  en: null,
  ru: null,
};

export const TEXT: Record<Lang, GuideText> = {
  en: {
    htmlLang: "en",
    title: "How to support a project in the Giveth Winter QF Round so it gets matched",
    description: "Three steps so your support of any project in the Giveth Winter QF Round counts for matching. Step 2, the eligibility check, is the one people miss.",
    round: "Giveth Winter QF Round · Dec 16 – Jan 10",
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
          { img: STRIP, alt: "Top of giveth.io: a thin strip under the menu says Go to Passport to make your donations eligible for QF (score 15+), then click Refresh Score", width: 772, height: 134 },
          ["It says ", { btn: "Check Eligibility" }, "? Click it. It says ", { btn: "Go to Passport" }, "? Get 15+ there, come back, click ", { btn: "Refresh Score" }, "."],
          [{ link: "What to do on Passport", href: "#passport" }],
        ],
        small: ["Once per round, before Jan 10.", "One wallet per account is enough."],
      },
      {
        title: "Support",
        body: [
          [
            "Open giveth.io/qf → ",
            { btn: "Add to cart" },
            " on each project → cart icon → ",
            { btn: "Checkout To Donate" },
            " → network, token, amount → ",
            { btn: "Donate now" },
            ".",
          ],
        ],
        small: ['Wait for "Donation successful".', "USDC asks your wallet twice.", "Signed in with email or Google? Connect a wallet first."],
      },
    ],
    passportTitle: "What to do on Passport",
    passport: [
      ["Go to ", { link: "app.passport.xyz", href: PASSPORT }, ", click ", { btn: "Sign in With Ethereum" }, " with the same wallet you support from, and sign the message."],
      [
        "Your score is the sum of the Stamps you verify. Points differ a lot: wallet history (ETH Activity) 22.5, NFT 22, Government ID 16, Identity Staking 12.5, GitHub 6, Biometrics 6. Socials add little: Discord 2.8, LinkedIn 1.5, Google 0.5.",
      ],
      ["New wallet with no history? Government ID is the biggest single Stamp; Passport offers a free path with an NFC passport."],
      ["Passport's home page talks about 20+. Giveth needs 15+."],
      ["Back on giveth.io/qf click ", { btn: "Refresh Score" }, ". Done when the strip says your donations are eligible."],
    ],
    tipTitle: "Back 2–3 projects",
    tip: "A supporter who backs only one counts for less.",
    footnote: "$5+ also enters Giveth's GIVbacks raffle. It doesn't affect matching.",
    imageAlt: "The guide as a picture: three steps to get your support matched in the Giveth Winter QF Round",
    download: "Download the picture",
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
    description: "Три шага, чтобы ваша поддержка любого проекта раунда Giveth Winter QF засчиталась в матчинг. Шаг 2, проверку, обычно пропускают.",
    round: "Раунд Giveth Winter QF · 16 дек – 10 янв",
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
          { img: STRIP, alt: "Верх giveth.io: узкая полоса под меню, в ней Go to Passport to make your donations eligible for QF (score 15+), then click Refresh Score", width: 772, height: 134 },
          ["Там написано ", { btn: "Check Eligibility" }, "? Нажмите. Написано ", { btn: "Go to Passport" }, "? Наберите там 15+, вернитесь, нажмите ", { btn: "Refresh Score" }, "."],
          [{ link: "Что делать на Passport", href: "#passport" }],
        ],
        small: ["Один раз за раунд, до 10 января.", "Хватает одного кошелька аккаунта."],
      },
      {
        title: "Поддержите",
        body: [
          [
            "giveth.io/qf → ",
            { btn: "Add to cart" },
            " у каждого проекта → значок корзины → ",
            { btn: "Checkout To Donate" },
            " → сеть, токен, сумма → ",
            { btn: "Donate now" },
            ".",
          ],
        ],
        small: ["Дождитесь «Donation successful».", "С USDC кошелёк спросит дважды.", "Вошли через почту или Google? Сначала подключите кошелёк."],
      },
    ],
    passportTitle: "Что делать на Passport",
    passport: [
      ["Откройте ", { link: "app.passport.xyz", href: PASSPORT }, ", нажмите ", { btn: "Sign in With Ethereum" }, " тем же кошельком, которым поддерживаете, и подпишите сообщение."],
      [
        "Счёт складывается из подтверждённых Stamps (штампов). Баллы сильно различаются: история кошелька (ETH Activity) 22,5, NFT 22, Government ID 16, Identity Staking 12,5, GitHub 6, Biometrics 6. Соцсети дают мало: Discord 2,8, LinkedIn 1,5, Google 0,5.",
      ],
      ["Новый кошелёк без истории? Самый весомый штамп для него Government ID; у Passport есть бесплатный путь через паспорт с NFC-чипом."],
      ["На главной странице Passport говорится про 20+. Giveth нужно 15+."],
      ["Вернитесь на giveth.io/qf и нажмите ", { btn: "Refresh Score" }, ". Готово, когда полоса пишет, что поддержка засчитывается в QF."],
    ],
    tipTitle: "Поддержите 2–3 проекта",
    tip: "Тот, кто поддержал только один, весит меньше.",
    footnote: "От $5 ещё и розыгрыш GIVbacks от Giveth. На матчинг не влияет.",
    imageAlt: "Гайд картинкой: три шага, чтобы поддержка попала в матчинг раунда Giveth Winter QF",
    download: "Скачать картинку",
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
