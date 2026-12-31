(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.TochkaSchedule = api;
})(typeof window === "object" ? window : globalThis, function () {
  const day = 86400000;
  const configuredTimeZone = globalThis.__SKATOCHKA_CONFIG__?.timeZone || globalThis.process?.env?.SKATOCHKA_TIME_ZONE;
  const fallbackTimeZone = validTimeZone(configuredTimeZone) ? configuredTimeZone : "UTC";
  const formatterCache = new Map();
  function dayValue(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return NaN;
    const time = Date.parse(value + "T00:00:00Z");
    return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value ? time : NaN;
  }
  function safeUrl(value) {
    if (!value) return "";
    try { const url = new URL(String(value)); return ["http:", "https:"].includes(url.protocol) ? url.href : ""; }
    catch (_) { return ""; }
  }
  function validTimeZone(value) {
    if (!value) return false;
    try { new Intl.DateTimeFormat("en-US", { timeZone: String(value) }).format(); return true; }
    catch (_) { return false; }
  }
  function timeZoneOf(value) {
    const timezone = typeof value === "string" ? value : value?.timezone;
    return validTimeZone(timezone) ? timezone : fallbackTimeZone;
  }
  function formatter(timezone) {
    const zone = timeZoneOf(timezone);
    if (!formatterCache.has(zone)) formatterCache.set(zone, new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    }));
    return formatterCache.get(zone);
  }
  function partsAt(value, timezone) {
    const parts = Object.fromEntries(formatter(timezone).formatToParts(new Date(value)).filter(part => part.type !== "literal").map(part => [part.type, part.value]));
    const date = `${parts.year}-${parts.month}-${parts.day}`;
    const time = `${parts.hour}:${parts.minute}`;
    return { date, time, year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour), minute: Number(parts.minute) };
  }
  function instantFor(date, time, timezone) {
    if (!Number.isFinite(dayValue(date)) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time || "")) return null;
    const zone = timeZoneOf(timezone);
    const [year, month, dateNumber] = date.split("-").map(Number);
    const [hour, minute] = time.split(":").map(Number);
    const target = Date.UTC(year, month - 1, dateNumber, hour, minute);
    let guess = target;
    for (let index = 0; index < 4; index += 1) {
      const shown = partsAt(guess, zone);
      const difference = target - Date.UTC(shown.year, shown.month - 1, shown.day, shown.hour, shown.minute);
      guess += difference;
      if (!difference) break;
    }
    const exact = partsAt(guess, zone);
    if (exact.date === date && exact.time === time) return new Date(guess);
    for (let offset = -240; offset <= 240; offset += 15) {
      const candidate = guess + offset * 60000;
      const shown = partsAt(candidate, zone);
      if (shown.date === date && shown.time === time) return new Date(candidate);
    }
    return null;
  }
  function shiftDate(date, amount) {
    const value = dayValue(date);
    return Number.isFinite(value) ? new Date(value + amount * day).toISOString().slice(0, 10) : "";
  }
  const weekday = value => { const dayNumber = new Date(value + "T12:00:00Z").getUTCDay(); return dayNumber === 0 ? 7 : dayNumber; };
  function recurrence(event) {
    if (event.recurrence?.frequency) return event.recurrence;
    if (event.repeatType === "regular") return { frequency: "weekly", interval: 1, weekdays: [weekday(event.date)], until: event.repeatUntil || "" };
    return null;
  }
  function baseOccurrence(event, date) {
    if (event.date === date) return true;
    const rule = recurrence(event), difference = dayValue(date) - dayValue(event.date);
    if (!rule || difference < 0 || (rule.until && date > rule.until)) return false;
    const days = Math.floor(difference / day), interval = Math.max(1, Number(rule.interval) || 1);
    if (rule.frequency === "daily") return days % interval === 0;
    if (rule.frequency === "monthly") {
      const start = new Date(event.date + "T12:00:00Z"), current = new Date(date + "T12:00:00Z");
      const months = (current.getUTCFullYear() - start.getUTCFullYear()) * 12 + current.getUTCMonth() - start.getUTCMonth();
      return current.getUTCDate() === start.getUTCDate() && months >= 0 && months % interval === 0;
    }
    const daysOfWeek = Array.isArray(rule.weekdays) && rule.weekdays.length ? rule.weekdays.map(Number) : [weekday(event.date)];
    if (!daysOfWeek.includes(weekday(date)) || Math.floor(days / 7) % interval !== 0) return false;
    if (rule.count) {
      let count = 0;
      for (let cursor = dayValue(event.date); cursor <= dayValue(date); cursor += day) {
        const key = new Date(cursor).toISOString().slice(0, 10);
        if (baseOccurrence({ ...event, recurrence: { ...rule, count: 0 } }, key)) count += 1;
      }
      return count <= Number(rule.count);
    }
    return true;
  }
  function occurs(event, date) {
    const exception = event.exceptions?.[date];
    if (exception?.status === "cancelled" || exception?.status === "moved") return false;
    if (Object.values(event.exceptions || {}).some(item => item?.status === "moved" && item.date === date)) return true;
    return baseOccurrence(event, date);
  }
  function occurrence(event, date) {
    const moved = Object.entries(event.exceptions || {}).find(([, item]) => item?.status === "moved" && item.date === date);
    if (moved) return { ...event, ...moved[1], occurrenceDate: date, originalDate: moved[0], moved: true };
    if (!occurs(event, date)) return null;
    return { ...event, ...(event.exceptions?.[date] || {}), occurrenceDate: date };
  }
  function occurrenceInstant(event, date = event?.occurrenceDate || event?.date) {
    return instantFor(date, event?.time, timeZoneOf(event));
  }
  function viewerOccurrence(event, viewerTimeZone) {
    if (!event) return null;
    const sourceDate = event.occurrenceDate || event.date;
    const start = occurrenceInstant(event, sourceDate);
    if (!start) return null;
    const display = partsAt(start, viewerTimeZone);
    const duration = Number(String(event.duration || "60").match(/^\d+/)?.[0]) || 60;
    return {
      ...event,
      sourceDate,
      displayDate: display.date,
      displayTime: display.time,
      startAt: start.toISOString(),
      endAt: new Date(start.getTime() + duration * 60000).toISOString(),
      viewerTimezone: timeZoneOf(viewerTimeZone)
    };
  }
  function occurrencesForViewerDate(event, viewerDate, viewerTimeZone) {
    const rows = [], seen = new Set();
    for (let offset = -2; offset <= 2; offset += 1) {
      const sourceDate = shiftDate(viewerDate, offset);
      const item = occurrence(event, sourceDate);
      const viewed = viewerOccurrence(item, viewerTimeZone);
      if (!viewed || viewed.displayDate !== viewerDate) continue;
      const key = `${event.id}:${viewed.sourceDate}:${viewed.displayTime}`;
      if (!seen.has(key)) { seen.add(key); rows.push(viewed); }
    }
    return rows;
  }
  function timeZoneLabel(timezone, at = Date.now()) {
    const zone = timeZoneOf(timezone);
    let offset = "";
    try {
      offset = new Intl.DateTimeFormat("ru-RU", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(new Date(at)).find(part => part.type === "timeZoneName")?.value || "";
    } catch (_) {}
    return `${zone.replaceAll("_", " ")}${offset ? ` · ${offset.replace("GMT", "UTC")}` : ""}`;
  }
  function validate(events) {
    if (!Array.isArray(events) || events.length > 5000) throw new Error("Некорректное расписание");
    const ids = new Set();
    for (const event of events) {
      if (!event || !event.id || ids.has(event.id) || !Number.isFinite(dayValue(event.date)) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(event.time || "")) throw new Error("Проверьте дату и время занятия");
      ids.add(event.id);
      if (event.timezone && !validTimeZone(event.timezone)) throw new Error("Проверьте часовой пояс занятия");
      const duration = Number(String(event.duration || "60").match(/^\d+/)?.[0]);
      const [hour, minute] = event.time.split(":").map(Number);
      if (!Number.isFinite(duration) || duration < 15 || duration > 240 || hour * 60 + minute + duration > 1440) throw new Error("Занятие должно длиться от 15 до 240 минут и закончиться в тот же день");
      if (event.repeatUntil && (!Number.isFinite(dayValue(event.repeatUntil)) || event.repeatUntil < event.date)) throw new Error("Дата окончания повторов раньше первого занятия");
      const rule = recurrence(event);
      if (rule) {
        if (!["daily", "weekly", "monthly"].includes(rule.frequency) || Number(rule.interval || 0) < 1 || Number(rule.interval || 1) > 52) throw new Error("Проверьте настройку повторения");
        if (rule.until && (!Number.isFinite(dayValue(rule.until)) || rule.until < event.date)) throw new Error("Дата окончания повторов раньше первого занятия");
        if (rule.count && (Number(rule.count) < 1 || Number(rule.count) > 500)) throw new Error("Количество повторов должно быть от 1 до 500");
      }
      if (event.participantType === "group" && !event.groupId) throw new Error("Выберите группу");
      for (const key of ["link", "resourceLink"]) if (event[key] && !safeUrl(event[key])) throw new Error("Ссылки должны начинаться с https:// или http://");
      if (event.files && (!Array.isArray(event.files) || event.files.length > 10 || event.files.reduce((sum, file) => sum + Number(file.size || 0), 0) > 25 * 1024 * 1024)) throw new Error("До 10 файлов общим размером 25 МБ");
    }
    return events;
  }
  function publicEvent(event, allowedIds) {
    const value = { ...event }; delete value.privateNote;
    if (allowedIds && value.attendance) value.attendance = Object.fromEntries(Object.entries(value.attendance).map(([date, status]) => [date, status && typeof status === "object" ? Object.fromEntries(Object.entries(status).filter(([id]) => allowedIds.has(id))) : status]));
    return value;
  }
  const fileIds = events => (Array.isArray(events) ? events : []).flatMap(event => (event.files || []).map(file => file.id)).filter(Boolean);
  return { dayValue, safeUrl, validTimeZone, timeZoneOf, partsAt, instantFor, recurrence, occurs, occurrence, occurrenceInstant, viewerOccurrence, occurrencesForViewerDate, timeZoneLabel, validate, publicEvent, fileIds };
});
