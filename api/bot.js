// Telegram-бот для сайта катка. Работает на Vercel без сервера: Telegram сам присылает сюда сообщения.
// Бот пишет в репозиторий GitHub файл content.json и папку photos/. Сайт читает этот файл.
const T = process.env.BOT_TOKEN, REPO = process.env.GH_REPO, GH = process.env.GH_TOKEN;
const BR = process.env.GH_BRANCH || "main";
const ADMINS = (process.env.ADMIN_IDS || "").split(",").map(s => s.trim()).filter(Boolean);
const KEYS = ["events", "promos", "news", "reviews", "rules", "photos"];
const K = { news: "news", новости: "news", event: "events", events: "events", событие: "events", promo: "promos", promos: "promos", акции: "promos",
  review: "reviews", reviews: "reviews", отзывы: "reviews", rule: "rules", rules: "rules", правила: "rules", photo: "photos", photos: "photos", фото: "photos" };
const HELP = `Что умею (части команды разделяйте знаком |):

/news Заголовок | Текст
/alert Заголовок | Текст  (важное: закрыто, переносится)
/event 31.12.2026 | Название | Описание | Тег
/promo 1+1 | Название | Описание
/review Имя | 5 | Текст отзыва
/rule Текст правила
Фото: просто пришлите фото (подпись по желанию)

/list news — показать записи (news, event, promo, review, rule, photo)
/del news 2 — удалить запись номер 2`;

const tg = (m, b) => fetch(`https://api.telegram.org/bot${T}/${m}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(r => r.json());
const say = (chat, text) => tg("sendMessage", { chat_id: chat, text, disable_web_page_preview: true });
const gh = (path, o = {}) => fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, { ...o, headers: { Authorization: `Bearer ${GH}`, Accept: "application/vnd.github+json", "User-Agent": "katok-bot" } });
const wait = ms => new Promise(r => setTimeout(r, ms));
const today = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10); // по Москве
const pdate = s => { const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(s || ""); if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; return /^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s : null; };

async function load() {
  const r = await gh(`content.json?ref=${BR}`);
  if (r.status === 404) return { c: {}, sha: undefined };
  if (!r.ok) throw new Error("GitHub " + r.status);
  const j = await r.json();
  return { c: JSON.parse(Buffer.from(j.content, "base64").toString("utf8")), sha: j.sha };
}
// читаем, меняем, сохраняем; при одновременной записи (альбом фото) повторяем
async function edit(fn, msg) {
  for (let i = 0; i < 5; i++) {
    const { c, sha } = await load();
    KEYS.forEach(k => c[k] = c[k] || []);
    const out = fn(c);
    const r = await gh("content.json", { method: "PUT", body: JSON.stringify({ message: msg, branch: BR, sha, content: Buffer.from(JSON.stringify(c, null, 1)).toString("base64") }) });
    if (r.ok) return out;
    if (r.status !== 409 && r.status !== 422) throw new Error("GitHub " + r.status);
    await wait(300 + Math.random() * 900);
  }
  throw new Error("Не удалось сохранить, отправьте ещё раз");
}
const label = (k, x) => k === "events" ? `${x.d} ${x.t}` : k === "reviews" ? `${x.n} (${x.s}): ${x.x}` : k === "photos" ? (x.cap || x.src.split("/").pop()) : typeof x === "string" ? x : (x.t || x.big);

async function handle(m) {
  const chat = m.chat.id, id = String(m.from.id);
  if (!ADMINS.includes(id)) return say(chat, `Нет доступа. Ваш номер: ${id}. Передайте его владельцу бота.`);
  if (m.photo) {
    const f = m.photo[m.photo.length - 1];
    const fi = await tg("getFile", { file_id: f.file_id });
    const buf = Buffer.from(await (await fetch(`https://api.telegram.org/file/bot${T}/${fi.result.file_path}`)).arrayBuffer());
    const name = `photos/${Date.now()}-${f.file_unique_id}.jpg`;
    const r = await gh(name, { method: "PUT", body: JSON.stringify({ message: "photo", branch: BR, content: buf.toString("base64") }) });
    if (!r.ok) throw new Error("GitHub " + r.status);
    const src = `https://raw.githubusercontent.com/${REPO}/${BR}/${name}`;
    await edit(c => c.photos.unshift({ src, cap: (m.caption || "").slice(0, 120) }), "photo");
    return say(chat, "Фото добавлено в ленту. На сайте появится в течение нескольких минут.");
  }
  const mt = /^\/(\S+?)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec((m.text || "").trim());
  if (!mt) return say(chat, HELP);
  const cmd = mt[1].toLowerCase(), arg = (mt[2] || "").trim(), p = arg.split("|").map(s => s.trim());
  const bad = f => say(chat, "Не хватает данных. Формат: " + f);
  const ok = () => say(chat, "Готово. На сайте появится в течение нескольких минут.");
  if (cmd === "start" || cmd === "help") return say(chat, HELP);
  if (cmd === "news" || cmd === "alert") {
    if (!p[0] || !p[1]) return bad(`/${cmd} Заголовок | Текст`);
    await edit(c => c.news.unshift({ d: today(), t: p[0], x: p.slice(1).join(" | "), alert: cmd === "alert" }), "news"); return ok();
  }
  if (cmd === "event") {
    const d = pdate(p[0]); if (!d || !p[1]) return bad("/event 31.12.2026 | Название | Описание | Тег");
    await edit(c => { c.events.push({ d, t: p[1], x: p[2] || "", tag: p[3] || "" }); c.events.sort((a, b) => a.d.localeCompare(b.d)); }, "event"); return ok();
  }
  if (cmd === "promo") {
    if (!p[0] || !p[1]) return bad("/promo 1+1 | Название | Описание");
    await edit(c => c.promos.unshift({ big: p[0], t: p[1], x: p[2] || "", d: today() }), "promo"); return ok();
  }
  if (cmd === "review") {
    const s = Number(p[1]); if (!p[0] || !(s >= 1 && s <= 5) || !p[2]) return bad("/review Имя | 5 | Текст отзыва");
    await edit(c => c.reviews.unshift({ n: p[0], s, x: p.slice(2).join(" | ") }), "review"); return ok();
  }
  if (cmd === "rule") {
    if (!arg) return bad("/rule Текст правила");
    await edit(c => c.rules.push(arg), "rule"); return ok();
  }
  if (cmd === "list" || cmd === "del") {
    const parts = arg.split(/\s+/), k = K[(parts[0] || "").toLowerCase()];
    if (!k) return bad(cmd === "list" ? "/list news" : "/del news 2");
    if (cmd === "list") {
      const { c } = await load(); const a = c[k] || [];
      return say(chat, a.length ? a.slice(0, 40).map((x, i) => `${i + 1}. ${label(k, x)}`).join("\n") : "Пока пусто.");
    }
    const n = Number(parts[1]); if (!n) return bad("/del news 2");
    const gone = await edit(c => { if (n < 1 || n > c[k].length) return null; return c[k].splice(n - 1, 1)[0]; }, "delete");
    return say(chat, gone ? "Удалено: " + label(k, gone) : "Записи с таким номером нет.");
  }
  return say(chat, HELP);
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(200).send("ok");
  if (process.env.WEBHOOK_SECRET && req.headers["x-telegram-bot-api-secret-token"] !== process.env.WEBHOOK_SECRET) return res.status(401).end();
  const m = req.body && req.body.message;
  try { if (m) await handle(m); } catch (e) { try { await say(m.chat.id, "Ошибка: " + e.message); } catch (_) {} }
  res.status(200).send("ok");
};
