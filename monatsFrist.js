// Frist der Monatsprüfung (R117): Die Dolmetscher prüfen und bestätigen ihren Monat bis zum Ende des 3. Werktags nach dem 1.
// des Folgemonats. Fällt der 1. auf ein Wochenende oder einen Feiertag, wird ab dem nächsten Werktag gezählt.
//   Beispiel: 1.12.2026 ist ein Dienstag → Mi, Do, Fr → Frist Freitag, 4.12.2026, 23:59 Uhr.
//   Beispiel: 1.11.2026 ist ein Sonntag → ab Montag 2.11. → Di, Mi, Do → Frist Donnerstag, 5.11.2026, 23:59 Uhr.
// Feiertage: bundesweite und die in Nordrhein-Westfalen (Bonn). Ohne Seitenbezug, damit die Regel einzeln prüfbar bleibt.
const MonatsFrist = (() => {
    'use strict';
    const pad = value => String(value).padStart(2, '0');
    const iso = date => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    const fromIso = text => new Date(`${String(text).slice(0, 10)}T00:00:00`);
    const addDays = (date, days) => { const next = new Date(date); next.setDate(next.getDate() + days); return next; };

    // Ostersonntag (Gauß) – Grundlage für Karfreitag, Ostermontag, Christi Himmelfahrt, Pfingstmontag, Fronleichnam.
    function easter(year) {
        const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25);
        const g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
        const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
        const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
        return new Date(year, month - 1, day);
    }
    const holidayCache = new Map();
    function holidays(year) {
        if (holidayCache.has(year)) return holidayCache.get(year);
        const sunday = easter(year);
        const set = new Set([
            `${year}-01-01`, `${year}-05-01`, `${year}-10-03`, `${year}-11-01`, `${year}-12-25`, `${year}-12-26`,
            iso(addDays(sunday, -2)), iso(addDays(sunday, 1)), iso(addDays(sunday, 39)), iso(addDays(sunday, 50)), iso(addDays(sunday, 60))
        ]);
        holidayCache.set(year, set);
        return set;
    }
    const isHoliday = date => holidays(date.getFullYear()).has(iso(date));
    const isWorkday = date => date.getDay() !== 0 && date.getDay() !== 6 && !isHoliday(date);

    // Frist für den Monat 'JJJJ-MM' als ISO-Datum (gilt bis 23:59 Uhr dieses Tages).
    function deadline(month) {
        const [year, number] = String(month).split('-').map(Number);
        if (!year || !number) return '';
        let day = new Date(year, number, 1);                       // der 1. des Folgemonats
        while (!isWorkday(day)) day = addDays(day, 1);             // Wochenende/Feiertag: ab dem nächsten Werktag zählen
        let counted = 0;
        while (counted < 3) { day = addDays(day, 1); if (isWorkday(day)) counted += 1; }
        return iso(day);
    }
    const deadlineEnd = dateIso => { const end = fromIso(dateIso); end.setHours(23, 59, 59, 999); return end; };
    const label = dateIso => dateIso ? `${fromIso(dateIso).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })}, 23:59 Uhr` : '';
    const shortLabel = dateIso => dateIso ? fromIso(dateIso).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '';

    // Verbleibende Zeit – als Text für den Zähler.  { over, ms, text }
    function countdown(dateIso, now = new Date()) {
        if (!dateIso) return { over: false, ms: Infinity, text: '' };
        const ms = deadlineEnd(dateIso).getTime() - now.getTime();
        const hours = Math.abs(ms) / 3600000;
        const days = Math.floor(hours / 24);
        const rest = Math.floor(hours % 24);
        const unit = (count, one, many) => `${count} ${count === 1 ? one : many}`;
        if (ms < 0) return { over: true, ms, text: days >= 1 ? `abgelaufen seit ${unit(days, 'Tag', 'Tagen')}` : 'heute abgelaufen' };
        if (days >= 1) return { over: false, ms, text: `noch ${unit(days, 'Tag', 'Tage')}${rest ? ` und ${unit(rest, 'Stunde', 'Stunden')}` : ''}` };
        if (hours >= 1) return { over: false, ms, text: `noch ${unit(Math.floor(hours), 'Stunde', 'Stunden')}` };
        return { over: false, ms, text: `noch ${Math.max(1, Math.floor(ms / 60000))} Minuten` };
    }
    // Ist der Monat vorbei (die Prüfung kann beginnen)?  Ab dem letzten Tag des Monats.
    const monthOver = (month, now = new Date()) => { const [year, number] = String(month).split('-').map(Number); return now >= new Date(year, number, 0); };
    const currentMonth = (now = new Date()) => `${now.getFullYear()}-${pad(now.getMonth() + 1)}`;
    const previousMonth = (now = new Date()) => currentMonth(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    const nextMonth = month => { const [year, number] = String(month).split('-').map(Number); return currentMonth(new Date(year, number, 1)); };
    const RULE = 'Frist: bis zum Ende des 3. Werktags nach dem 1. des Folgemonats (fällt der 1. auf ein Wochenende oder einen Feiertag, zählt es ab dem nächsten Werktag).';

    return { easter, holidays, isHoliday, isWorkday, deadline, deadlineEnd, label, shortLabel, countdown, monthOver, currentMonth, previousMonth, nextMonth, RULE };
})();
if (typeof module !== 'undefined') module.exports = MonatsFrist;
