// Alert texts. Every value goes through esc() unless its name starts with "_" (a link built here from checked parts).
import { esc } from "./telegram.ts";

type Lang = "ru" | "en";
type Params = Record<string, unknown>;

const T: Record<string, Record<Lang, string>> = {
  impactListed: {
    ru: "🟡 <b>Новая запись об эффекте: подтвердите</b> ({chain}). Сайт её знает: {_site}. {_onSale}\n{_facts}\nВы сами одобряли этот импакт, и кошелёк создателя верный? Нажмите кнопку. Если нет, страж должен поставить паузу, пока продажа не началась. Сообщение повторяется каждые {hours} ч, пока его не подтвердят.\nЗапись в сети: {_tx}",
    en: "🟡 <b>New impact record: please confirm</b> ({chain}). The site lists it: {_site}. {_onSale}\n{_facts}\nDid you approve this impact, and is the creator's wallet right? Press the button. If not, a guardian must pause before the sale starts. This repeats every {hours} h until someone confirms.\nOn-chain record: {_tx}",
  },
  facts: {
    ru: "В сети записано: создатель <code>{creator}</code>, Impact Value {iv}, уровень P{proof}{_sale}{_partner}.",
    en: "Recorded on the chain: creator <code>{creator}</code>, Impact Value {iv}, level P{proof}{_sale}{_partner}.",
  },
  factsSale: { ru: ", до {n} шт. не дешевле {min} USD", en: ", up to {n} editions at no less than {min} USD" },
  factsPartner: { ru: ", партнёр <code>{partner}</code>", en: ", partner <code>{partner}</code>" },
  factsNone: {
    ru: "Данные записи прочитать из сети не удалось: откройте запись в сети и сверьте кошелёк.",
    en: "The record could not be read from the chain: open the on-chain record and check the wallet.",
  },
  soldPrice: {
    ru: "🔴🔴 <b>Продажа не по цене одобрения</b> ({chain}). Куплено {n} шт. за {paid} USD. Одобренная цена около {expected} USD за штуку, минимум в записи {min} USD. Возможно, украден ключ подписи: страж должен поставить паузу. Сообщение повторяется, пока кто-то не нажмёт кнопку.\nНомер: <code>{uid}</code> {_tx}",
    en: "🔴🔴 <b>Sold at another price than approved</b> ({chain}). {n} editions for {paid} USD. The approved price is about {expected} USD each, the recorded minimum {min} USD. The signer key may be stolen: a guardian should pause. This repeats until someone presses the button.\nId: <code>{uid}</code> {_tx}",
  },
  safeChanged: {
    ru: "🔴 <b>Изменён состав или настройка Safe</b> ({chain}): {contract}, {what}: {value}. {_tx}",
    en: "🔴 <b>A Safe was changed</b> ({chain}): {contract}, {what}: {value}. {_tx}",
  },
  impactUnchecked: {
    ru: "🟠 <b>Новая запись об эффекте</b> ({chain}). Сайт не отвечает, листинг проверить не удалось. Проверьте вручную.\nЗапись в сети: {_tx}",
    en: "🟠 <b>New impact record</b> ({chain}). The site did not answer, so the listing could not be checked. Please check by hand.\nOn-chain record: {_tx}",
  },
  impactNoListing: {
    ru: "🟠 <b>Запись сделана сайтом, но листинга нет</b> ({chain}). Это не подделка: сайт её знает, но не выставил на продажу. Нужно повторить одобрение.\nЗапись в сети: {_tx}",
    en: "🟠 <b>Recorded by the site, but not listed</b> ({chain}). Not a forgery: the site knows it but did not list it. The approval must be repeated.\nOn-chain record: {_tx}",
  },
  forged: {
    ru: "🔴🔴 <b>ПОХОЖЕ НА ПОДДЕЛКУ</b> ({chain}). Запись есть в сети, а листинга на сайте нет, и сайт её не делал. Страж должен поставить паузу сейчас, затем Safe отзывает запись. Сообщение повторяется, пока кто-то не нажмёт кнопку.\nЗапись в сети: {_tx}\nНомер: <code>{uid}</code>",
    en: "🔴🔴 <b>LOOKS FORGED</b> ({chain}). The record is on-chain, the site has no listing for it and did not make it. A guardian must pause now, then the Safe withdraws the record. This repeats until someone presses the button.\nOn-chain record: {_tx}\nId: <code>{uid}</code>",
  },
  withdrawn: {
    ru: "🟠 <b>Запись отозвана</b> ({chain}) адресом {by}. Причина: {reason}\nНомер: <code>{uid}</code> {_tx}",
    en: "🟠 <b>Impact withdrawn</b> ({chain}) by {by}. Reason: {reason}\nId: <code>{uid}</code> {_tx}",
  },
  reinstated: {
    ru: "🟠 <b>Запись возвращена</b> ({chain}) адресом {by}.\nНомер: <code>{uid}</code> {_tx}",
    en: "🟠 <b>Impact reinstated</b> ({chain}) by {by}.\nId: <code>{uid}</code> {_tx}",
  },
  paused: {
    ru: "🔴 <b>ПАУЗА</b> ({chain}): {contract} поставлен на паузу адресом {by}. Продажи и перепродажа остановлены. {_tx}",
    en: "🔴 <b>PAUSED</b> ({chain}): {contract} paused by {by}. Sales and resale are stopped. {_tx}",
  },
  unpaused: {
    ru: "🟠 <b>Пауза снята</b> ({chain}): {contract}, адрес {by}. {_tx}",
    en: "🟠 <b>Unpaused</b> ({chain}): {contract}, by {by}. {_tx}",
  },
  scheduled: {
    ru: "🟠 <b>Изменение админа ждёт в таймлоке</b> ({chain}). Что: {what}. Контракт: {target}. Можно отменить до {ready} UTC; после этого его исполнят.\nНомер: <code>{id}</code> {_tx}",
    en: "🟠 <b>Admin change waiting in the timelock</b> ({chain}). What: {what}. Contract: {target}. Can be cancelled until {ready} UTC; after that it can be executed.\nId: <code>{id}</code> {_tx}",
  },
  executed: {
    ru: "🟠 <b>Изменение админа исполнено</b> ({chain}). Что: {what}. Контракт: {target}.\nНомер: <code>{id}</code> {_tx}",
    en: "🟠 <b>Admin change executed</b> ({chain}). What: {what}. Contract: {target}.\nId: <code>{id}</code> {_tx}",
  },
  cancelled: {
    ru: "🟢 <b>Изменение админа отменено</b> ({chain}). Номер: <code>{id}</code> {_tx}",
    en: "🟢 <b>Admin change cancelled</b> ({chain}). Id: <code>{id}</code> {_tx}",
  },
  minDelay: {
    ru: "🔴 <b>Изменена задержка таймлока</b> ({chain}): было {old} с, стало {new} с. {_tx}",
    en: "🔴 <b>Timelock delay changed</b> ({chain}): was {old} s, now {new} s. {_tx}",
  },
  roleGranted: {
    ru: "🟠 <b>Роль выдана</b> ({chain}): {role} → {account} (в {contract}), выдал {by}. {_tx}",
    en: "🟠 <b>Role granted</b> ({chain}): {role} → {account} (in {contract}), by {by}. {_tx}",
  },
  roleRevoked: {
    ru: "🟠 <b>Роль отозвана</b> ({chain}): {role} у {account} (в {contract}), отозвал {by}. {_tx}",
    en: "🟠 <b>Role revoked</b> ({chain}): {role} from {account} (in {contract}), by {by}. {_tx}",
  },
  upgraded: {
    ru: "🔴 <b>Код контракта заменён</b> ({chain}): {contract}, новая реализация {impl}. {_tx}",
    en: "🔴 <b>Contract code replaced</b> ({chain}): {contract}, new implementation {impl}. {_tx}",
  },
  feeRecipient: {
    ru: "🔴 <b>Сменён получатель комиссии</b> ({chain}): {contract}, теперь {account}. {_tx}",
    en: "🔴 <b>Fee recipient changed</b> ({chain}): {contract}, now {account}. {_tx}",
  },
  currency: {
    ru: "🟠 <b>Список монет изменён</b> ({chain}): {contract}, {coin} — {state}. {_tx}",
    en: "🟠 <b>Coin list changed</b> ({chain}): {contract}, {coin} — {state}. {_tx}",
  },
  siteDown: {
    ru: "🔴 <b>Сайт не отвечает</b> уже {n} проверок подряд ({site}). Причина: {why}",
    en: "🔴 <b>The site is not answering</b> for {n} checks in a row ({site}). Reason: {why}",
  },
  siteUp: { ru: "🟢 Сайт снова отвечает.", en: "🟢 The site answers again." },
  recorderDown: {
    ru: "🔴 <b>Рекордер остановлен</b>: сеть {chain}, последнее чтение {mins} мин назад.",
    en: "🔴 <b>The recorder has stopped</b>: {chain}, last read {mins} min ago.",
  },
  recorderUp: { ru: "🟢 Рекордер снова читает сеть {chain}.", en: "🟢 The recorder reads {chain} again." },
  gasLow: {
    ru: "🟠 <b>Мало газа</b> ({chain}): кошелёк {wallet} {addr}, осталось {bal}, нужно не меньше {min}.",
    en: "🟠 <b>Low gas</b> ({chain}): wallet {wallet} {addr}, {bal} left, needs at least {min}.",
  },
  gasOk: { ru: "🟢 Газ пополнен ({chain}): кошелёк {wallet}.", en: "🟢 Gas topped up ({chain}): wallet {wallet}." },
  nsBad: {
    ru: "🔴 <b>Сменились серверы имён домена {domain}</b>. Сейчас: {now}. Ожидалось: {expected}. Возможен перехват домена.",
    en: "🔴 <b>Name servers of {domain} changed</b>. Now: {now}. Expected: {expected}. The domain may be hijacked.",
  },
  nsOk: { ru: "🟢 Серверы имён {domain} снова как ожидалось.", en: "🟢 Name servers of {domain} are as expected again." },
  rpcDown: {
    ru: "🟠 <b>Не читается сеть {chain}</b>: оба узла не отвечают {n} раз подряд. События не потеряны, чтение продолжится. {why}",
    en: "🟠 <b>Cannot read {chain}</b>: both nodes failed {n} runs in a row. No events are lost, reading resumes. {why}",
  },
  rpcUp: { ru: "🟢 Сеть {chain} снова читается.", en: "🟢 {chain} is readable again." },
  daily: {
    ru: "🟠 <b>Не всё исправлено.</b> Ежедневное напоминание наблюдателя Regen Bazaar.\n{lines}",
    en: "🟠 <b>Not everything is fixed.</b> Daily reminder from the Regen Bazaar watcher.\n{lines}",
  },
  acked: { ru: "✅ Принято: {who}", en: "✅ Seen by {who}" },
};

export function msg(lang: Lang, key: string, p: Params = {}): string {
  const tpl = T[key]?.[lang] ?? T[key]?.en ?? key;
  return tpl.replace(/\{(\w+)\}/g, (_, k: string) => (k.startsWith("_") ? String(p[k] ?? "") : esc(p[k] ?? "")));
}

export const link = (url: string, text: string): string => `<a href="${esc(url)}">${esc(text)}</a>`;
