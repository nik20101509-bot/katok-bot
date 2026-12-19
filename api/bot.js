// Telegram-бот для сайта катка. Работает на Vercel без сервера: Telegram сам присылает сюда сообщения.
// Бот пишет в репозиторий GitHub файл content.json и папку photos/. Сайт читает этот файл.
// Управление кнопками: бот задаёт вопросы по порядку, ответы собираются в одну запись.
const T = process.env.BOT_TOKEN, REPO = process.env.GH_REPO, GH = process.env.GH_TOKEN;
const BR = process.env.GH_BRANCH || "main";
const ADMINS = (process.env.ADMIN_IDS || "").split(",").map(s => s.trim()).filter(Boolean);
const KEYS = ["events", "promos", "news", "reviews", "rules", "photos"];
const K = { news: "news", новости: "news", event: "events", events: "events", событие: "events", promo: "promos", promos: "promos", акции: "promos",
  review: "reviews", reviews: "reviews", отзывы: "reviews", rule: "rules", rules: "rules", правила: "rules", photo: "photos", photos: "photos", фото: "photos" };
const TITLES = { events: "События", promos: "Акции", photos: "Фото", reviews: "Отзывы", rules: "Правила" };

const tg = (m, b) => fetch(`https://api.telegram.org/bot${T}/${m}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }).then(r => r.json());
const say = (chat, text, extra = {}) => tg("sendMessage", { chat_id: chat, text, disable_web_page_preview: true, ...extra });
const gh = (path, o = {}) => fetch(`https://api.github.com/repos/${REPO}/contents/${path}`, { ...o, headers: { Authorization: `Bearer ${GH}`, Accept: "application/vnd.github+json", "User-Agent": "katok-bot" } });
const wait = ms => new Promise(r => setTimeout(r, ms));
const today = () => new Date(Date.now() + 3 * 36e5).toISOString().slice(0, 10); // по Москве
const pdate = s => { const m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec((s || "").trim()); if (m) { const d = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`; const t = new Date(d + "T00:00:00Z"); return !isNaN(t) && t.toISOString().slice(0, 10) === d ? d : null; } return /^\d{4}-\d{2}-\d{2}$/.test(s || "") ? s : null; };
const one = s => String(s || "").replace(/\s+/g, " ").trim().slice(0, 300);

// Почему GitHub отказал, понятным языком
async function ghError(r) {
  let t = ""; try { t = (await r.json()).message || ""; } catch (_) {}
  const hint = r.status === 401 ? "Ключ GitHub неверный или истёк: создайте новый и обновите GH_TOKEN на Vercel."
    : r.status === 403 || r.status === 404 ? "У ключа GitHub нет права записи в katok-content. Нужно: доступ к этому репозиторию и Contents: Read and write. Затем обновите GH_TOKEN на Vercel и сделайте Redeploy."
    : "";
  return new Error(`GitHub ${r.status}${t ? " (" + t + ")" : ""}. ${hint}`.trim());
}
async function load() {
  const r = await gh(`content.json?ref=${BR}`);
  if (r.status === 404) return { c: {}, sha: undefined };
  if (!r.ok) throw await ghError(r);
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
    if (r.status !== 409 && r.status !== 422) throw await ghError(r);
    await wait(300 + Math.random() * 900);
  }
  throw new Error("Не удалось сохранить, отправьте ещё раз");
}
const label = (k, x) => k === "events" ? `${x.d.slice(8)}.${x.d.slice(5, 7)} ${x.t}` : k === "reviews" ? `${x.n} (${x.s}): ${x.x}` : k === "photos" ? (x.cap || x.src.split("/").pop()) : typeof x === "string" ? x : (x.t || x.big);
const hs = x => { let h = 0; for (const ch of JSON.stringify(x)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return String(h % 10000).padStart(4, "0"); };

// ---------- кнопки и пошаговые вопросы ----------
const MENU = { keyboard: [[{ text: "Событие" }, { text: "Акция" }], [{ text: "Фото" }, { text: "Отзыв" }], [{ text: "Правило" }, { text: "Список и удаление" }]], resize_keyboard: true, is_persistent: true };
const FLOWS = {
  "Событие": { key: "events", steps: [
    { f: "Дата", q: "Какая дата события?", ex: "31.12.2026", check: v => pdate(v) ? "" : "Нужна дата в виде 31.12.2026" },
    { f: "Название", q: "Как называется событие?", ex: "Новогодняя ночь на льду" },
    { f: "Описание", q: "Что будет на событии? Коротко.", ex: "Музыка, диджей и фейерверк" },
    { f: "Метка", q: "Метка на карточке (можно пропустить, отправьте -).", ex: "Вечеринка", optional: true }],
    make: v => ({ d: pdate(v["Дата"]), t: v["Название"], x: v["Описание"], tag: v["Метка"] || "" }),
    save: (c, it) => { c.events.push(it); c.events.sort((a, b) => a.d.localeCompare(b.d)); } },
  "Акция": { key: "promos", steps: [
    { f: "Выгода", q: "Короткая выгода крупным текстом.", ex: "1+1" },
    { f: "Название", q: "Как называется акция?", ex: "Второй билет в подарок" },
    { f: "Описание", q: "Условия акции. Коротко.", ex: "При покупке двух билетов в будни до 15:00" }],
    make: v => ({ big: v["Выгода"], t: v["Название"], x: v["Описание"], d: today() }),
    save: (c, it) => c.promos.unshift(it) },
  "Отзыв": { key: "reviews", steps: [
    { f: "Имя", q: "Как зовут автора отзыва?", ex: "Анна" },
    { f: "Оценка", q: "Оценка от 1 до 5.", ex: "5", check: v => /^[1-5]$/.test(v.trim()) ? "" : "Нужна цифра от 1 до 5" },
    { f: "Текст", q: "Текст отзыва.", ex: "Чистый лёд и приятная музыка" }],
    make: v => ({ n: v["Имя"], s: Number(v["Оценка"]), x: v["Текст"] }),
    save: (c, it) => c.reviews.unshift(it) },
  "Правило": { key: "rules", steps: [
    { f: "Правило", q: "Текст правила безопасности.", ex: "Катайтесь только в одном направлении" }],
    make: v => v["Правило"],
    save: (c, it) => c.rules.push(it) },
};
const prompt = (name, i, got, err) => {
  const fl = FLOWS[name], s = fl.steps[i];
  const lines = [`${name}, шаг ${i + 1} из ${fl.steps.length}`, ...fl.steps.slice(0, i).map(p => `${p.f}: ${got[p.f] ?? ""}`), "", `${s.q}`, `Например: ${s.ex}`];
  if (err) lines.push("", "Не подошло: " + err);
  return { text: lines.join("\n"), reply_markup: { force_reply: true, input_field_placeholder: ("Например: " + s.ex).slice(0, 64) } };
};
// собранные ответы читаем обратно из текста вопроса, ответившего бота
const parseReply = t => {
  const mt = /^(.+?), шаг (\d+) из (\d+)/.exec(t || ""); if (!mt || !FLOWS[mt[1]]) return null;
  const name = mt[1], i = Number(mt[2]) - 1, got = {};
  FLOWS[name].steps.slice(0, i).forEach(s => { const l = t.split("\n").find(x => x.startsWith(s.f + ": ")); got[s.f] = l ? l.slice(s.f.length + 2) : ""; });
  return { name, i, got };
};
async function advance(chat, r, answer) {
  const fl = FLOWS[r.name], s = fl.steps[r.i];
  let v = one(answer);
  const ask = (i, err) => { const p = prompt(r.name, i, r.got, err); return say(chat, p.text, { reply_markup: p.reply_markup }); };
  if (s.optional && (v === "-" || v === "")) v = ""; else if (!v) return ask(r.i, "Ответ пустой");
  const err = s.check && s.check(v); if (err) return ask(r.i, err);
  r.got[s.f] = v;
  if (r.i + 1 < fl.steps.length) return ask(r.i + 1);
  const it = fl.make(r.got);
  await edit(c => fl.save(c, it), fl.key);
  return say(chat, `Готово: ${r.name.toLowerCase()} добавлено. На сайте появится в течение нескольких минут.`, { reply_markup: MENU });
}
const startFlow = (chat, name) => { const p = prompt(name, 0, {}); return say(chat, p.text, { reply_markup: p.reply_markup }); };

// список и удаление кнопками
async function showList(chat, key, mid) {
  const { c } = await load(); const a = c[key] || [];
  const kb = a.slice(0, 20).map((x, i) => [{ text: ("Удалить: " + label(key, x)).slice(0, 60), callback_data: `del:${key}:${i}:${hs(x)}` }]);
  const nav = Object.entries(TITLES).map(([k, t]) => ({ text: t, callback_data: "ls:" + k }));
  kb.push(nav.slice(0, 3), nav.slice(3));
  const text = a.length ? `${TITLES[key]}: ${a.length}. Нажмите на запись, чтобы удалить.` : `${TITLES[key]}: пока пусто.`;
  return mid ? tg("editMessageText", { chat_id: chat, message_id: mid, text, reply_markup: { inline_keyboard: kb } }) : say(chat, text, { reply_markup: { inline_keyboard: kb } });
}
async function delPhotoFile(src) {
  const p = src.replace(`https://raw.githubusercontent.com/${REPO}/${BR}/`, ""); if (!p.startsWith("photos/")) return;
  const r = await gh(`${p}?ref=${BR}`); if (!r.ok) return;
  const { sha } = await r.json(); await gh(p, { method: "DELETE", body: JSON.stringify({ message: "delete photo", sha, branch: BR }) });
}
async function onCallback(q) {
  await tg("answerCallbackQuery", { callback_query_id: q.id });
  if (!ADMINS.includes(String(q.from.id))) return;
  const chat = q.message.chat.id, mid = q.message.message_id, d = (q.data || "").split(":");
  if (d[0] === "ls" && TITLES[d[1]]) return showList(chat, d[1], mid);
  if (d[0] === "del" && TITLES[d[1]]) {
    const key = d[1], idx = Number(d[2]);
    const gone = await edit(c => { const x = c[key][idx]; if (x === undefined || hs(x) !== d[3]) return null; return c[key].splice(idx, 1)[0]; }, "delete");
    if (!gone) { await say(chat, "Список изменился, откройте его заново."); return showList(chat, key, mid); }
    if (key === "photos") { try { await delPhotoFile(gone.src); } catch (_) {} }
    return showList(chat, key, mid);
  }
}

async function addPhoto(chat, m) {
  const f = m.photo[m.photo.length - 1];
  const fi = await tg("getFile", { file_id: f.file_id });
  const buf = Buffer.from(await (await fetch(`https://api.telegram.org/file/bot${T}/${fi.result.file_path}`)).arrayBuffer());
  const name = `photos/${Date.now()}-${f.file_unique_id}.jpg`;
  const r = await gh(name, { method: "PUT", body: JSON.stringify({ message: "photo", branch: BR, content: buf.toString("base64") }) });
  if (!r.ok) throw await ghError(r);
  const src = `https://raw.githubusercontent.com/${REPO}/${BR}/${name}`;
  await edit(c => c.photos.unshift({ src, cap: (m.caption || "").slice(0, 120) }), "photo");
  return say(chat, "Фото добавлено в ленту. На сайте появится в течение нескольких минут.", { reply_markup: MENU });
}

async function handle(m) {
  const chat = m.chat.id, id = String(m.from.id);
  if (!ADMINS.includes(id)) return say(chat, `Нет доступа. Ваш номер: ${id}. Передайте его владельцу бота.`);
  if (m.photo) return addPhoto(chat, m);
  const text = (m.text || "").trim();
  if (text === "Фото") return say(chat, "Пришлите фото (можно несколько). Подпись к фото, если нужна, напишите при отправке.\nНапример: Вечерний каток", { reply_markup: MENU });
  if (text === "Список и удаление") return say(chat, "Что показать?", { reply_markup: { inline_keyboard: [Object.entries(TITLES).slice(0, 3).map(([k, t]) => ({ text: t, callback_data: "ls:" + k })), Object.entries(TITLES).slice(3).map(([k, t]) => ({ text: t, callback_data: "ls:" + k }))] } });
  if (FLOWS[text]) return startFlow(chat, text);
  const mt = /^\/(\S+?)(?:@\w+)?(?:\s+([\s\S]*))?$/.exec(text);
  if (!mt) {
    const rep = m.reply_to_message && m.reply_to_message.from && m.reply_to_message.from.is_bot ? parseReply(m.reply_to_message.text) : null;
    if (rep) return advance(chat, rep, text);
    return say(chat, "Выберите кнопку внизу: я задам вопросы по порядку.", { reply_markup: MENU });
  }
  const cmd = mt[1].toLowerCase(), arg = (mt[2] || "").trim(), p = arg.split("|").map(s => s.trim());
  const bad = f => say(chat, "Не хватает данных. Формат: " + f);
  const ok = () => say(chat, "Готово. На сайте появится в течение нескольких минут.", { reply_markup: MENU });
  if (cmd === "start" || cmd === "help") return say(chat, "Привет! Это управление сайтом катка.\nНажмите кнопку внизу, и я задам вопросы по порядку. К каждому вопросу есть пример ответа.\nФото можно просто прислать.", { reply_markup: MENU });
  if (cmd === "event" || cmd === "promo" || cmd === "review" || cmd === "rule") { // быстрые команды одной строкой
    if (cmd === "event") { const d = pdate(p[0]); if (!d || !p[1]) return bad("/event 31.12.2026 | Название | Описание | Метка"); await edit(c => FLOWS["Событие"].save(c, { d, t: p[1], x: p[2] || "", tag: p[3] || "" }), "event"); return ok(); }
    if (cmd === "promo") { if (!p[0] || !p[1]) return bad("/promo 1+1 | Название | Описание"); await edit(c => c.promos.unshift({ big: p[0], t: p[1], x: p[2] || "", d: today() }), "promo"); return ok(); }
    if (cmd === "review") { const s = Number(p[1]); if (!p[0] || !(s >= 1 && s <= 5) || !p[2]) return bad("/review Имя | 5 | Текст отзыва"); await edit(c => c.reviews.unshift({ n: p[0], s, x: p.slice(2).join(" | ") }), "review"); return ok(); }
    if (!arg) return bad("/rule Текст правила"); await edit(c => c.rules.push(arg), "rule"); return ok();
  }
  if (cmd === "list" || cmd === "del") {
    const parts = arg.split(/\s+/), k = K[(parts[0] || "").toLowerCase()];
    if (!k || !TITLES[k]) return bad(cmd === "list" ? "/list event" : "/del event 2");
    if (cmd === "list") return showList(chat, k);
    const n = Number(parts[1]); if (!n) return bad("/del event 2");
    const gone = await edit(c => { if (n < 1 || n > c[k].length) return null; return c[k].splice(n - 1, 1)[0]; }, "delete");
    if (gone && k === "photos") { try { await delPhotoFile(gone.src); } catch (_) {} }
    return say(chat, gone ? "Удалено: " + label(k, gone) : "Записи с таким номером нет.");
  }
  return say(chat, "Выберите кнопку внизу: я задам вопросы по порядку.", { reply_markup: MENU });
}

module.exports = async (req, res) => {
  if (req.method !== "POST") return res.status(200).send("ok");
  if (process.env.WEBHOOK_SECRET && req.headers["x-telegram-bot-api-secret-token"] !== process.env.WEBHOOK_SECRET) return res.status(401).end();
  const b = req.body || {}, m = b.message, q = b.callback_query;
  try { if (q) await onCallback(q); else if (m) await handle(m); }
  catch (e) { try { await say((m || q.message).chat.id, "Ошибка: " + e.message); } catch (_) {} }
  res.status(200).send("ok");
};
