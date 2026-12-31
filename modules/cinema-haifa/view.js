// מודול סינמטק חיפה: רשימת הקרנות לפי ימים וכפתור הזמנה בוואטסאפ.
//
// render(container, { data, prefs, general, config })
//   data    - התוכן של data/cinema-haifa.json
//   prefs   - ההעדפות של המשתמש למודול הזה (לפי prefs.schema.json)
//   general - ההעדפות הכלליות (displayName ועוד)
//   config  - ה-config מתוך module.json

import { el, message } from "../../core/ui.js";

// ---------- זיכרון בין כניסות (בדפדפן של המכשיר) ----------
// SENT_KEY:   הקרנות שנשלחה עליהן בקשת הזמנה  { [screeningId]: timestamp }
// RESUME_KEY: הכרטיס שהמסך צריך לחזור אליו      { id, at }
// BOOKED_KEY: הכרטיס הבא אחרי הזמנה שנשלחה זה עתה { id, at }
// BOOKINGS_KEY: כל ההזמנות עם פרטים מלאים, כדי שאפשר יהיה גם לבטל אותן
//               { [screeningId]: { id, title, weekday, date, time, starts_at,
//                                 hall_name, row, seats, tickets, name,
//                                 sent_at, canceled_at? } }
// כך, גם אם הדפדפן טוען את הדף מחדש אחרי המעבר לוואטסאפ, חוזרים לאותו מקום ברשימה.
const SENT_KEY = "saba_cinema_sent";
const RESUME_KEY = "saba_cinema_resume";
const BOOKED_KEY = "saba_cinema_just_booked";
const BOOKINGS_KEY = "saba_cinema_bookings";
const RESUME_FOR_MS = 3 * 36e5;   // חוזרים למקום אם עברו פחות משלוש שעות
const BOOKED_FOR_MS = 75 * 60e3;  // חזרה מוואטסאפ נספרת תוך שעה ורבע
const HISTORY_AFTER_MS = 24 * 36e5; // הקרנה שעברה יום ומשהו יורדת להיסטוריה
const MAX_BOOKINGS = 200;         // גבול עליון לגודל הרשימה בזיכרון

function load(key) {
  try { return JSON.parse(localStorage.getItem(key)) || null; } catch { return null; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch {}
}
function clear(key) {
  try { localStorage.removeItem(key); } catch {}
}

// הדפדפן לא משחזר את מיקום הגלילה בעצמו - אנחנו מנהלים את זה,
// כדי שהשחזור שלנו לא יידרס אחרי רענון או חזרה מוואטסאפ
try { history.scrollRestoration = "manual"; } catch {}

let detachScroll = null;
let currentCards = [];
let cancelAutoScroll = null;

function cardById(id) {
  return currentCards.find(c => c.dataset.id === id) || null;
}

// גלילה לכרטיס. בחזרה מהזמנה גם ממקדים אותו (חשוב לקורא מסך), ואפשר להדגיש לכמה שניות
function goToCard(c, { focus = false, highlight = false } = {}) {
  if (!c || !c.isConnected) return;
  c.scrollIntoView({ block: "start" });
  if (focus) {
    c.tabIndex = -1;
    try { c.focus({ preventScroll: true }); } catch { c.focus(); }
  }
  if (highlight) {
    c.classList.add("just-booked-next");
    setTimeout(() => c.classList.remove("just-booked-next"), 6000);
  }
}

// גלילה עם כמה ניסיונות, כי הדפדפן עלול לאפס את הגלילה אחרי שהדף נטען.
// נגיעה או גלילה של המשתמש מבטלים את הניסיונות - לא דורסים אותו.
function scrollWithRetries(c, opts) {
  if (cancelAutoScroll) cancelAutoScroll();
  let stopped = false;
  const timers = [];
  const stop = () => {
    if (stopped) return;
    stopped = true;
    timers.forEach(clearTimeout);
    window.removeEventListener("touchmove", stop);
    window.removeEventListener("wheel", stop);
  };
  window.addEventListener("touchmove", stop, { passive: true });
  window.addEventListener("wheel", stop, { passive: true });
  cancelAutoScroll = stop;
  goToCard(c, opts);
  timers.push(setTimeout(() => { if (!stopped) goToCard(c, opts); }, 350));
  timers.push(setTimeout(() => { if (!stopped) goToCard(c, opts); stop(); }, 900));
}

// הכרטיס שממשיכים אליו אחרי הזמנה, אם חזרנו מוואטסאפ לא מזמן.
// אם הכרטיס שנשמר כבר לא ברשימה (ההקרנה התחילה או ירדה מהעדכון) - הראשון שמתחיל
// אחרי ההקרנה שהוזמנה, כדי שלא לחזור סתם לראש הרשימה.
function bookedTarget() {
  const b = load(BOOKED_KEY);
  if (!b || Date.now() - b.at > BOOKED_FOR_MS) return null;
  return cardById(b.id) || firstCardAfter(b.after);
}

function firstCardAfter(startsAt) {
  const at = Date.parse(startsAt || "");
  if (!Number.isFinite(at)) return null;
  return currentCards.find(c => {
    const s = Date.parse(c.dataset.startsAt || "");
    return Number.isFinite(s) && s > at;
  }) || null;
}

// חזרה מוואטסאפ בלי טעינה מחדש של הדף (המסך חוזר להיות גלוי)
function returnFromBooking() {
  const c = bookedTarget();
  if (!c) return;
  clear(BOOKED_KEY);
  scrollWithRetries(c, { focus: true, highlight: true });
}

// מאזינים ברמת המודול, פעם אחת: חזרה מוואטסאפ מכל סוג
// visibilitychange - הדף נשאר פתוח ברקע (אנדרואיד עם intent)
// pageshow persisted - הדף חוזר מהזיכרון אחרי ניווט ל-wa.me
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") returnFromBooking();
});
window.addEventListener("pageshow", e => {
  if (e.persisted) returnFromBooking();
});

// ---------- "ההזמנות שלי": רשימת ההזמנות שנשלחו, עם כפתור ביטול ----------

function getBookings() {
  return load(BOOKINGS_KEY) || {};
}

function saveBookings(bookings) {
  // גבול עליון: משאירים את המאתיים האחרונות לפי מועד השליחה
  const ids = Object.keys(bookings);
  if (ids.length > MAX_BOOKINGS) {
    ids.sort((a, b) => (bookings[a].sent_at || 0) - (bookings[b].sent_at || 0));
    for (const id of ids.slice(0, ids.length - MAX_BOOKINGS)) delete bookings[id];
  }
  save(BOOKINGS_KEY, bookings);
}

// תמונת מצב של ההזמנה ברגע השליחה, כדי שהביטול ישתמש בפרטים שנשלחו בפועל
function snapshotOf(s, prefs, general, config) {
  const hall = seatsFor(s, prefs, config);
  return {
    id: s.id,
    title: s.title,
    weekday: s.weekday,
    date: s.date,
    time: s.time,
    starts_at: s.starts_at || "",
    hall_name: hall ? hall.name : s.hall_raw,
    row: hall ? hall.row : "",
    seats: hall ? hall.seats : "",
    tickets: Number(prefs.tickets) || 2,
    name: (prefs.bookingName || general.displayName || "").trim(),
  };
}

// הקרנות שסומנו כ"נשלחו" לפני שהתווסף ניהול ההזמנות מקבלות רשומה מהנתונים הנוכחיים
function migrateSentToBookings(sent, snapOf) {
  const bookings = getBookings();
  let changed = false;
  for (const [id, ts] of Object.entries(sent)) {
    if (!bookings[id] && snapOf.has(id)) {
      bookings[id] = { ...snapOf.get(id), sent_at: ts };
      changed = true;
    }
  }
  if (changed) saveBookings(bookings);
  return bookings;
}

// הודעת הביטול: אותו מבנה של הודעת ההזמנה, בלי מספר הזמנה (אין כזה בסינמטק)
export function buildCancelMessage(b) {
  const n = Number(b.tickets) || 2;
  const opening =
    n === 2 ? "שלום, אשמח לבטל את ההזמנה (כרטיס זוגי):" :
    n === 1 ? "שלום, אשמח לבטל את ההזמנה (כרטיס אחד):" :
              "שלום, אשמח לבטל את ההזמנה (" + n + " כרטיסים):";
  const lines = [opening];
  if (b.name) lines.push("- מזמין: " + b.name);
  lines.push("- שם הסרט: " + b.title);
  lines.push("- תאריך ושעה: " + b.weekday + ", " + b.date + ", " + b.time);
  lines.push("- אולם: " + b.hall_name);
  if (b.row && b.seats) {
    lines.push("- מקומות: שורה " + b.row + ", כיסאות " + b.seats);
  }
  lines.push("", "תודה!");
  return lines.join("\n");
}

function bookingRow(b, config, now) {
  const row = el("div", "booking-row" + (b.canceled_at ? " canceled" : ""));
  row.dataset.id = b.id;
  row.appendChild(el("div", "booking-title", b.title));
  let info = b.weekday + ", " + b.date + ", " + b.time + " · אולם: " + b.hall_name;
  if (b.row && b.seats) info += " (שורה " + b.row + ", כיסאות " + b.seats + ")";
  row.appendChild(el("div", "booking-info", info));

  if (b.canceled_at) {
    const when = new Date(b.canceled_at);
    row.appendChild(el("div", "canceled-badge",
      "מבוטל ✓ (בקשת הביטול נשלחה " + when.toLocaleDateString("he-IL", { day: "numeric", month: "numeric" }) +
      " " + when.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }) + ")"));
  }

  // כפתור ביטול רק להקרנות שעוד לא התחילו; אחרי ביטול אפשר לשלוח שוב
  const started = b.starts_at && new Date(b.starts_at).getTime() <= now;
  if (!started) {
    const a = el("a", "btn-cancel", b.canceled_at ? "📲 שלח שוב ביטול ב-WhatsApp" : "❌ בטל הזמנה ב-WhatsApp");
    a.setAttribute("aria-label", "ביטול ההזמנה לסרט " + b.title + " ב-" + b.weekday + " " + b.date + " בשעה " + b.time);
    whatsappLink(a, config.whatsapp, buildCancelMessage(b));
    row.appendChild(a);
  }
  return row;
}

// בונה (מחדש) את מדור "ההזמנות שלי". פעילות: עד יום אחרי ההקרנה. לפני כן: היסטוריה מכווצת.
function fillBookingsSection(section, config) {
  section.replaceChildren();
  const bookings = Object.values(getBookings());
  if (bookings.length === 0) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  const now = Date.now();
  const ts = b => b.starts_at ? new Date(b.starts_at).getTime() : 0;
  const active = bookings.filter(b => !b.starts_at || ts(b) > now - HISTORY_AFTER_MS)
    .sort((a, b2) => ts(a) - ts(b2));
  const history = bookings.filter(b => b.starts_at && ts(b) <= now - HISTORY_AFTER_MS)
    .sort((a, b2) => ts(b2) - ts(a));

  section.appendChild(el("h2", "bookings-title", "🎟️ ההזמנות שלי"));
  if (active.length === 0) {
    section.appendChild(el("div", "booking-info", "אין הזמנות קרובות."));
  }
  for (const b of active) section.appendChild(bookingRow(b, config, now));

  if (history.length > 0) {
    const d = el("details", "bookings-history");
    d.appendChild(el("summary", null, "היסטוריה - הקרנות שעברו (" + history.length + ")"));
    for (const b of history) d.appendChild(bookingRow(b, config, now));
    section.appendChild(d);
  }
}

// סימון שורת הזמנה אחרי שליחת ביטול, בלי לבנות מחדש את כל המדור
function markCanceled(row, ts) {
  if (row.classList.contains("canceled")) return;
  row.classList.add("canceled");
  const when = new Date(ts);
  const badge = el("div", "canceled-badge",
    "מבוטל ✓ (בקשת הביטול נשלחה " + when.toLocaleDateString("he-IL", { day: "numeric", month: "numeric" }) +
    " " + when.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }) + ")");
  const btn = row.querySelector(".btn-cancel");
  row.insertBefore(badge, btn);
  if (btn) btn.textContent = "📲 שלח שוב ביטול ב-WhatsApp";
}

export function render(container, { data, prefs, general, config }) {
  container.replaceChildren();
  if (detachScroll) { detachScroll(); detachScroll = null; }
  currentCards = [];

  // תמיכה גם בפורמט הישן (מערך פשוט)
  const screenings = Array.isArray(data) ? data : (data.screenings || []);

  if (data.updated_at) {
    const updated = new Date(data.updated_at);
    container.appendChild(el("div", "updated",
      "הרשימה עודכנה: " + updated.toLocaleDateString("he-IL") + " בשעה " +
      updated.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })));
    const staleHours = config.staleAfterHours || 48;
    if ((Date.now() - updated.getTime()) / 36e5 > staleHours) {
      container.appendChild(el("div", "warning",
        "שים לב: הרשימה לא התעדכנה כבר כמה ימים. כדאי לוודא את המועד מול הסינמטק."));
    }
  }

  const now = Date.now();
  const ratingAge = now - Date.parse(data.tmdb_ratings_at);
  const showRatings = ratingAge >= 0 && ratingAge <= 72 * 60 * 60 * 1000;
  const halls = prefs.halls || [];
  const earliest = prefs.earliestTime || "";

  const upcoming = screenings
    .filter(s => !s.starts_at || new Date(s.starts_at).getTime() > now)
    .sort((a, b) => (a.starts_at || "").localeCompare(b.starts_at || ""));

  const shown = upcoming.filter(s =>
    halls.includes(hallKey(s, config)) && (!earliest || (s.time || "") >= earliest));

  const filterNote = describeFilters(prefs, config);
  if (filterNote) {
    const note = el("div", "note", filterNote + " ");
    const link = el("a", null, "לשינוי");
    link.href = "#/settings";
    note.appendChild(link);
    container.appendChild(note);
  }

  if (upcoming.length === 0) {
    container.appendChild(el("p", "message", "לא נמצאו הקרנות קרובות כרגע."));
    return;
  }
  if (shown.length === 0) {
    container.appendChild(el("p", "message", "אין הקרנות קרובות שמתאימות להגדרות שלך."));
    return;
  }

  // מנקים סימונים של הקרנות שכבר עברו
  const sent = load(SENT_KEY) || {};
  const upcomingIds = new Set(upcoming.map(s => s.id));
  for (const id of Object.keys(sent)) if (!upcomingIds.has(id)) delete sent[id];
  save(SENT_KEY, sent);

  // תמונות מצב לכל הקרנה (גם כאלה שלא מוצגות בגלל סינון), ומיגרציה של סימונים ישנים
  const snapOf = new Map();
  for (const s of upcoming) snapOf.set(s.id, snapshotOf(s, prefs, general, config));
  migrateSentToBookings(sent, snapOf);

  // מדור "ההזמנות שלי" מעל רשימת ההקרנות
  const bookingsSection = el("section", "my-bookings");
  bookingsSection.setAttribute("aria-label", "ההזמנות שלי");
  fillBookingsSection(bookingsSection, config);
  container.appendChild(bookingsSection);

  const today = new Date();
  const todayKey = dayKey(today);
  const tomorrowKey = dayKey(new Date(today.getTime() + 864e5));

  const cards = [];
  let currentDay = null;
  for (const s of shown) {
    const d = s.starts_at ? new Date(s.starts_at) : null;
    const key = d ? dayKey(d) : s.date;
    if (key !== currentDay) {
      currentDay = key;
      const header = el("div", "day-header", s.weekday + ", " + s.date);
      if (key === todayKey) header.appendChild(el("span", "tag", "היום"));
      else if (key === tomorrowKey) header.appendChild(el("span", "tag", "מחר"));
      container.appendChild(header);
    }
    const c = card(s, prefs, general, config, sent[s.id], showRatings);
    container.appendChild(c);
    cards.push(c);
  }
  currentCards = cards;
  if (cards.some(c => c.querySelector(".movie-rating"))) container.appendChild(tmdbCredits());

  // לחיצה על "שלח הזמנה": מסמנים את הכרטיס, וקובעים שהמסך יחזור לסרט הבא
  container.addEventListener("click", e => {
    // כפתור ביטול במדור "ההזמנות שלי": מסמן מבוטל, ההודעה עצמה נפתחת בוואטסאפ כרגיל
    const cancelBtn = e.target.closest(".btn-cancel");
    if (cancelBtn) {
      const row = cancelBtn.closest(".booking-row");
      const all = getBookings();
      if (row && all[row.dataset.id]) {
        all[row.dataset.id].canceled_at = Date.now();
        saveBookings(all);
        markCanceled(row, all[row.dataset.id].canceled_at);
      }
      return;
    }
    const btn = e.target.closest(".btn-order");
    if (!btn) return;
    const c = btn.closest(".movie-card");
    const i = cards.indexOf(c);
    const sentNow = load(SENT_KEY) || {};
    sentNow[c.dataset.id] = Date.now();
    save(SENT_KEY, sentNow);
    markSent(c, sentNow[c.dataset.id]);
    // שומרים את ההזמנה עם כל הפרטים במדור "ההזמנות שלי" (הזמנה מחדש מבטלת סימון ביטול)
    const snap = snapOf.get(c.dataset.id);
    if (snap) {
      const all = getBookings();
      all[c.dataset.id] = { ...snap, sent_at: sentNow[c.dataset.id] };
      saveBookings(all);
      fillBookingsSection(bookingsSection, config);
    }
    const next = cards[i + 1] || c;
    save(RESUME_KEY, { id: next.dataset.id, at: Date.now() });
    save(BOOKED_KEY, { id: next.dataset.id, at: Date.now(), after: (snap && snap.starts_at) || "" });
    // אחרי שהוואטסאפ נפתח, מגלגלים את הרשימה לסרט הבא, כך שבחזרה הוא כבר בראש המסך
    setTimeout(() => goToCard(next, { focus: true }), 700);
  });

  // אם הדף נטען מחדש אחרי הזמנה (האפליקציה נפתחה מחדש) - ישר לסרט הבא, עם מיקוד
  const bookedMarker = load(BOOKED_KEY);
  const booked = bookedTarget();
  if (booked) {
    clear(BOOKED_KEY);
    scrollWithRetries(booked, { focus: true, highlight: true });
  } else if (bookedMarker && Date.now() - bookedMarker.at <= BOOKED_FOR_MS) {
    // יש סימון הזמנה אבל אין כרטיס מתאים: מתחילים מהראש עם מיקוד, ולא משאירים מסך בלי תגובה
    clear(BOOKED_KEY);
    scrollWithRetries(cards[0], { focus: true });
  } else {
    restorePosition(cards);
  }
  detachScroll = trackPosition(container, cards);
}

// חוזרים לכרטיס ששמרנו, אם עבר מעט זמן
function restorePosition(cards) {
  const r = load(RESUME_KEY);
  if (!r || Date.now() - r.at > RESUME_FOR_MS) return;
  const target = cards.find(c => c.dataset.id === r.id);
  if (target) scrollWithRetries(target, { focus: true });
}

// שומרים תוך כדי גלילה איזה כרטיס נמצא בראש המסך
function trackPosition(container, cards) {
  let timer = null;
  const onScroll = () => {
    if (!container.isConnected) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      const top = cards.find(c => c.getBoundingClientRect().bottom > 80);
      if (top) save(RESUME_KEY, { id: top.dataset.id, at: Date.now() });
    }, 400);
  };
  window.addEventListener("scroll", onScroll, { passive: true });
  return () => { clearTimeout(timer); window.removeEventListener("scroll", onScroll); };
}

function markSent(c, ts) {
  if (c.classList.contains("sent")) return;
  c.classList.add("sent");
  const when = new Date(ts);
  const badge = el("div", "sent-badge",
    "✓ שלחת בקשת הזמנה (" + when.toLocaleDateString("he-IL", { day: "numeric", month: "numeric" }) +
    " " + when.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }) + ")");
  c.insertBefore(badge, c.querySelector(".btn-order"));
  c.querySelector(".btn-order").textContent = "📲 שלח שוב ב-WhatsApp";
}

// קישור לוואטסאפ שלא פותח לשונית חדשה.
// באנדרואיד: intent שפותח את אפליקציית הוואטסאפ ישירות, והדף נשאר במקומו.
//   ציון החבילה package=com.whatsapp מונע מסך בחירה אם מותקן גם וואטסאפ עסקי.
//   אם וואטסאפ לא מותקן, הדפדפן עובר ל-wa.me (browser_fallback_url).
// באייפון: wa.me באותה לשונית (נפתח ישר באפליקציה).
// במחשב: wa.me בלשונית חדשה (WhatsApp Web).
function whatsappLink(a, phone, text) {
  const ua = navigator.userAgent;
  const wa = "https://wa.me/" + phone + "?text=" + encodeURIComponent(text);
  if (/Android/i.test(ua)) {
    a.href = "intent://send?phone=" + phone + "&text=" + encodeURIComponent(text) +
      "#Intent;scheme=whatsapp;package=com.whatsapp;S.browser_fallback_url=" +
      encodeURIComponent(wa) + ";end";
  } else if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    a.href = wa;
  } else {
    a.href = wa;
    a.target = "_blank";
    a.rel = "noopener";
  }
}

// cinematheque / rappaport / other
function hallKey(s, config) {
  return config.halls && config.halls[s.hall_key] ? s.hall_key : "other";
}

function seatsFor(s, prefs, config) {
  const key = hallKey(s, config);
  if (key === "other") return null;
  const seat = (prefs.seats || {})[key] || {};
  return {
    name: config.halls[key].name,
    row: (seat.row || "").trim(),
    seats: (seat.seats || "").trim(),
  };
}

function imdbFor(s, config) {
  const entry = config.imdb?.[s.event_id];
  if (entry?.title !== s.title || typeof entry?.id !== "string" || !/^tt[0-9]{7,10}$/.test(entry.id)) return null;
  return entry.id;
}

function tmdbCredits() {
  const credits = el("footer", "movie-credits");
  credits.setAttribute("aria-label", "מקור הציונים");
  credits.appendChild(el("h2", null, "מקור הציונים"));
  const link = el("a", null);
  link.href = "https://www.themoviedb.org/";
  link.rel = "noreferrer";
  const logo = el("img", null);
  logo.src = "assets/tmdb-logo.svg";
  logo.alt = "The Movie Database (TMDB)";
  link.appendChild(logo);
  const notice = el("p", null, "This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.");
  notice.lang = "en";
  notice.dir = "ltr";
  credits.append(link, notice);
  return credits;
}

function tmdbScore(s, imdbId) {
  const rating = s.tmdb_rating;
  if (!imdbId || rating?.imdb_id !== imdbId || typeof rating.value !== "number" ||
      !Number.isFinite(rating.value) || rating.value < 0.5 || rating.value > 10) return null;
  return rating.value.toLocaleString("he-IL", { maximumFractionDigits: 1 });
}

function card(s, prefs, general, config, sentAt, showRatings) {
  const hall = seatsFor(s, prefs, config);
  const c = el("div", "movie-card " + hallKey(s, config));
  c.dataset.id = s.id;
  c.dataset.startsAt = s.starts_at || "";

  c.appendChild(el("div", "movie-time", "⏰ " + s.time));
  c.appendChild(el("div", "movie-title", s.title));

  const imdbId = imdbFor(s, config);
  const rating = showRatings ? tmdbScore(s, imdbId) : null;
  if (rating !== null) {
    const score = el("p", "movie-rating", "ציון ");
    const source = el("bdi", null, "TMDB");
    source.lang = "en";
    score.append(source, ": ");
    const number = el("bdi", null, rating);
    number.dir = "ltr";
    const value = el("span", "nowrap");
    value.append(number, " מתוך 10");
    score.appendChild(value);
    c.appendChild(score);
  }

  const info = el("div", "movie-info", "🏛️ אולם: " + (hall ? hall.name : s.hall_raw));
  if (hall && hall.row && hall.seats) {
    // הטווח בתוך span שלא נשבר, כדי ש-17-18 לא יתפצל בין שורות
    info.append(" (שורה " + hall.row + ", כיסאות ", el("span", "nowrap", hall.seats), ")");
  }
  c.appendChild(info);

  if (prefs.showSynopsis !== false) {
    if (s.info) c.appendChild(el("div", "movie-meta", s.info));
    if (s.synopsis) c.appendChild(el("div", "movie-desc", s.synopsis));
  }

  const link = el("a", "btn-order", "📲 שלח הזמנה ב-WhatsApp");
  whatsappLink(link, config.whatsapp, buildMessage(s, hall, prefs, general));
  c.appendChild(link);
  if (sentAt) markSent(c, sentAt);
  if (imdbId) {
    const imdb = el("a", "movie-imdb", "עמוד הסרט ב־IMDb");
    imdb.href = "https://www.imdb.com/title/" + imdbId + "/";
    imdb.rel = "noreferrer";
    imdb.setAttribute("aria-label", "עמוד הסרט ב־IMDb: " + s.title);
    c.appendChild(imdb);
  }
  return c;
}

export function buildMessage(s, hall, prefs, general) {
  const n = Number(prefs.tickets) || 2;
  const opening =
    n === 2 ? "שלום, אשמח להזמין מקום (כרטיס זוגי):" :
    n === 1 ? "שלום, אשמח להזמין מקום (כרטיס אחד):" :
              "שלום, אשמח להזמין " + n + " מקומות:";

  const name = (prefs.bookingName || general.displayName || "").trim();
  const lines = [opening];
  if (name) lines.push("- מזמין: " + name);
  lines.push("- שם הסרט: " + s.title);
  lines.push("- תאריך ושעה: " + s.weekday + ", " + s.date + ", " + s.time);
  lines.push("- אולם: " + (hall ? hall.name : s.hall_raw));
  if (hall && hall.row && hall.seats) {
    lines.push("- מקומות מבוקשים: שורה " + hall.row + ", כיסאות " + hall.seats + " (או בסמוך אליהם)");
  }
  lines.push("", "תודה!");
  return lines.join("\n");
}

function describeFilters(prefs, config) {
  const parts = [];
  const all = ["cinematheque", "rappaport", "other"];
  const halls = prefs.halls || all;
  if (!all.every(h => halls.includes(h))) {
    const names = halls.map(h => h === "other" ? "אולמות אחרים" : config.halls[h].name);
    parts.push("מוצגות הקרנות רק ב: " + names.join(", "));
  }
  if (prefs.earliestTime) parts.push("רק מהשעה " + prefs.earliestTime + " ואילך");
  return parts.length ? parts.join(". ") + "." : "";
}

function dayKey(d) {
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}
