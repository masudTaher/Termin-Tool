// Rechenlogik der Monatsabrechnung für temporäre Dolmetscher – dieselben Regeln wie in der
// Excel-Vorlage „… Temporär ….xlsx“:  Salary = (Arbeitstage − Sondertage) × Tagessatz + Beträge der Sondertage,
// Total = Salary + Belege.  Ohne Seitenbezug, damit die Regeln einzeln prüfbar bleiben.
const Abrechnung = (() => {
    const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
    const key = name => String(name || '').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de');
    const round = value => Math.round((Number(value) || 0) * 100) / 100;
    const euro = value => `${round(value).toLocaleString('de-DE', { minimumFractionDigits: Number.isInteger(round(value)) ? 0 : 2, maximumFractionDigits: 2 })} €`;
    const shortDate = iso => { const [, month, day] = String(iso).split('-'); return `${day}.${month}.`; };
    const longDate = iso => { const [year, month, day] = String(iso).split('-'); return `${day}.${month}.${year}`; };

    function monthRange(month) {
        const [year, number] = month.split('-').map(Number);
        const last = new Date(year, number, 0).getDate();
        return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, '0')}`, label: `${MONTHS[number - 1]} ${year}`, period: `01.${String(number).padStart(2, '0')}.${year} – ${String(last).padStart(2, '0')}.${String(number).padStart(2, '0')}.${year}` };
    }

    // Arbeitstage aus dem Online-Archiv: Tage, an denen die Person mindestens einen beendeten Termin hatte.
    // Zusätzliche Arbeitstage (Update 43): vom Büro eingetragen oder vom Dolmetscher gemeldet und bestätigt – zählen wie ein
    // Tag mit beendetem Termin. Ein Tag zählt pro Person nur einmal.
    function workdayDates(days, extraDays) {
        const perPerson = new Map();
        const add = (name, date) => { const id = key(name); if (!id || !date) return; const list = perPerson.get(id) || []; if (!list.includes(date)) perPerson.set(id, [...list, date].sort()); };
        (days || []).forEach(day => {
            (Array.isArray(day.records) ? day.records : []).forEach(record => {
                // Auch die zweite Person im Auftrag (Transport / Dolmetschen / zweites Fahrzeug) hat an dem Tag gearbeitet.
                if (String(record.Status || '').toLocaleLowerCase('de') === 'beendet') [record.Übersetzer, record._zweit].forEach(name => add(name, day.date));
            });
        });
        (extraDays || []).filter(item => item.status === 'bestätigt').forEach(item => add(item.person_name, item.date));
        return perPerson;
    }
    function countWorkdays(days, extraDays) {
        return new Map([...workdayDates(days, extraDays)].map(([id, dates]) => [id, dates.length]));
    }

    // Sondertage aus dem Live-Tracking: Termine mit eingetragenem Sonderbetrag.
    // Pro Person und Tag zählt ein Sondertag (der höchste Betrag); ein von Hand eingetragener Sondertag hat Vorrang.
    function specialFromDays(days, storedSpecialDays) {
        const taken = new Set((storedSpecialDays || []).map(item => `${key(item.person_name)}|${item.date}`));
        const found = new Map();
        (days || []).forEach(day => {
            (Array.isArray(day.records) ? day.records : []).forEach(record => {
                const amount = Number(record.Sonderbetrag);
                const name = String(record.Übersetzer || '').trim().replace(/\s+/g, ' ');
                if (!(amount > 0) || !name || String(record.Status || '').toLocaleLowerCase('de') === 'storniert') return;
                const id = `${key(name)}|${day.date}`;
                if (taken.has(id) || (found.get(id)?.amount ?? 0) >= amount) return;
                found.set(id, {
                    id: null, person_name: name, date: day.date, amount: round(amount), counts: 'Ja', source: 'tracking',
                    job: [String(record.Termin_Uhrzeit || '').slice(0, 5), record['Arzt Nr::Name'], record['Arzt Nr::Ort'] || record.Ort].filter(Boolean).join(' · '),
                    mark: 'aus dem Live-Tracking', hint: String(record.Sondergrund || '').trim()
                });
            });
        });
        return [...found.values()];
    }

    function compute({ rate, receipts, specialDays, payroll, autoWorkdays, extraNames }) {
        const names = new Map();
        const remember = name => { if (key(name) && !names.has(key(name))) names.set(key(name), String(name).trim().replace(/\s+/g, ' ')); };
        (payroll || []).forEach(item => remember(item.person_name));
        (receipts || []).forEach(item => remember(item.person_name));
        (specialDays || []).forEach(item => remember(item.person_name));
        (extraNames || []).forEach(remember);

        const rows = [...names.entries()].map(([id, name]) => {
            const entry = (payroll || []).find(item => key(item.person_name) === id);
            const ownReceipts = (receipts || []).filter(item => key(item.person_name) === id && item.status !== 'abgelehnt');
            const ownSpecial = (specialDays || []).filter(item => key(item.person_name) === id).sort((a, b) => String(a.date).localeCompare(String(b.date)));
            const counted = ownSpecial.filter(item => item.counts === 'Ja');
            const auto = autoWorkdays?.get(id) ?? null;
            const workdays = entry?.workdays ?? auto;
            const specialSum = round(counted.reduce((sum, item) => sum + Number(item.amount), 0));
            const receiptSum = round(ownReceipts.reduce((sum, item) => sum + Number(item.amount), 0));
            const salary = workdays == null ? null : round((workdays - counted.length) * rate + specialSum);
            return {
                name, fullName: entry?.full_name || '', remark: entry?.remark || '', status: entry?.status || '',
                workdays, workdaysManual: entry?.workdays ?? null, workdaysAuto: auto,
                specialCount: counted.length, specialSum,
                specialText: ownSpecial.filter(item => item.counts !== 'Nein').map(item => `${shortDate(item.date)}: ${euro(item.amount)}${item.counts === 'prüfen' ? ' (prüfen)' : ''}`).join(' · '),
                receiptCount: ownReceipts.length, receiptSum,
                salary, total: salary == null ? null : round(salary + receiptSum)
            };
        }).sort((left, right) => left.name.localeCompare(right.name, 'de'));

        return summarize(rows, receipts, specialDays);
    }

    // Summen und offene Punkte für eine Menge von Zeilen (auch nach dem Herausnehmen einzelner Personen).
    function summarize(rows, receipts, specialDays) {
        const names = new Set(rows.map(row => key(row.name)));
        const active = (receipts || []).filter(item => item.status !== 'abgelehnt' && names.has(key(item.person_name)));
        const checks = [];
        const without = rows.filter(row => row.workdays == null || row.workdays === 0);
        const tooMany = rows.filter(row => row.workdays != null && row.specialCount > row.workdays);
        const toCheck = (specialDays || []).filter(item => item.counts === 'prüfen' && names.has(key(item.person_name))).length;
        const unreviewed = active.filter(item => item.status === 'eingereicht').length;
        if (unreviewed) checks.push(`${unreviewed} ${unreviewed === 1 ? 'Beleg ist' : 'Belege sind'} noch nicht geprüft`);
        if (toCheck) checks.push(`${toCheck} ${toCheck === 1 ? 'Sondertag' : 'Sondertage'} noch auf „prüfen“`);
        if (without.length) checks.push(`ohne Arbeitstage: ${without.map(row => row.name).join(', ')}`);
        if (tooMany.length) checks.push(`mehr Sondertage als Arbeitstage: ${tooMany.map(row => row.name).join(', ')}`);
        return {
            rows, checks,
            totals: {
                receipts: round(active.reduce((sum, item) => sum + Number(item.amount), 0)),
                receiptCount: active.length,
                personsWithReceipts: rows.filter(row => row.receiptCount > 0).length,
                salary: round(rows.reduce((sum, row) => sum + (row.salary || 0), 0)),
                total: round(rows.reduce((sum, row) => sum + (row.total || 0), 0))
            }
        };
    }

    // ---------- Excel-Vorlage einlesen ----------
    // `sheets` = { Blattname: Zeilen[][] } (SheetJS: sheet_to_json(..., { header: 1 })).
    const serialToIso = value => {
        if (value instanceof Date) return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`;
        if (typeof value === 'number' && Number.isFinite(value)) {
            const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
            return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
        }
        const text = String(value || '').trim();
        const german = text.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
        if (german) return `${german[3]}-${german[2].padStart(2, '0')}-${german[1].padStart(2, '0')}`;
        return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : '';
    };

    function readTable(rows, requiredHeaders) {
        const headerIndex = (rows || []).findIndex(row => requiredHeaders.every(header => (row || []).some(cell => String(cell ?? '').trim() === header)));
        if (headerIndex < 0) return [];
        const headers = rows[headerIndex].map(cell => String(cell ?? '').trim());
        const result = [];
        for (const row of rows.slice(headerIndex + 1)) {
            const record = {};
            headers.forEach((header, column) => { if (header) record[header] = row?.[column] ?? null; });
            if (!String(record[requiredHeaders[0]] ?? '').trim()) break;   // Tabelle endet an der ersten leeren Zeile
            result.push(record);
        }
        return result;
    }

    const findRight = (rows, label, offset = 1) => {
        for (const row of rows || []) {
            const column = (row || []).findIndex(cell => String(cell ?? '').trim() === label);
            if (column >= 0) return row[column + offset];
        }
        return null;
    };

    function parseWorkbook(sheets) {
        const overview = sheets['Übersicht'] || [];
        const monthName = String(findRight(overview, 'Abrechnungsmonat') || '').trim();
        const year = Number(findRight(overview, 'Abrechnungsmonat', 2));
        const monthNumber = MONTHS.indexOf(monthName) + 1;
        if (!monthNumber || !year) throw new Error('In der Datei fehlt der Abrechnungsmonat (Blatt „Übersicht“).');
        const month = `${year}-${String(monthNumber).padStart(2, '0')}`;
        const text = value => String(value ?? '').trim();

        const receipts = readTable(sheets['Belege'], ['Name', 'Datum', 'Betrag']).filter(row => typeof row.Betrag === 'number').map(row => ({
            person_name: text(row.Name), date: serialToIso(row.Datum), place: text(row.Ort), amount: round(row.Betrag),
            kind: /diesel|benzin|tank|aral|shell|esso|jet\b/i.test(text(row.Ort)) ? 'Tanken' : 'Parken',
            proof: text(row.Nachweis) || 'Parkbeleg', note: text(row.Bemerkung)
        }));
        const specialDays = readTable(sheets['Sondertage'], ['Name', 'Datum', 'Einsatz']).map(row => ({
            person_name: text(row.Name), date: serialToIso(row.Datum), job: text(row.Einsatz), amount: round(row['Betrag für den Tag']),
            counts: ['Ja', 'Nein', 'prüfen'].includes(text(row['Zählt'])) ? text(row['Zählt']) : 'prüfen',
            mark: text(row['Vermerk auf dem Tagesblatt']), hint: text(row.Hinweis)
        }));
        const people = new Map(readTable(overview, ['Name', 'Vollständiger Name', 'Belege']).map(row => [key(row.Name), row]));
        const payroll = readTable(sheets['Endliste'], ['Name of Employee', 'Arbeitstage'])
            .filter(row => !/^(summe|gesamt|total)$/i.test(text(row['Name of Employee']))).map(row => {
            const person = people.get(key(row['Name of Employee']));
            return {
                month, person_name: text(row['Name of Employee']), full_name: text(person?.['Vollständiger Name']),
                workdays: typeof row.Arbeitstage === 'number' ? Math.round(row.Arbeitstage) : null,
                status: text(person?.Status), remark: [text(row.Bemerkung), text(person?.Bemerkung)].filter(Boolean).join(' · ')
            };
        });
        // Personen, die nur in der Übersicht stehen (z. B. Belege, aber noch keine Arbeitstage).
        people.forEach((row, id) => {
            if (!payroll.some(item => key(item.person_name) === id)) {
                payroll.push({ month, person_name: text(row.Name), full_name: text(row['Vollständiger Name']), workdays: null, status: text(row.Status), remark: text(row.Bemerkung) });
            }
        });
        const rate = Number(findRight(sheets['Endliste'] || [], 'Tagessatz'));
        return { month, rate: Number.isFinite(rate) && rate > 0 ? rate : 80, checkDate: serialToIso(findRight(overview, 'Prüfdatum')), receipts, specialDays, payroll };
    }

    // ---------- Einzelheiten je Person ----------
    // Je Person und Tag die Termine aus dem Tagesarchiv: beendete (zählen) und noch nicht beendete (zählen noch nicht).
    function dayJobs(days) {
        const perPerson = new Map();
        (days || []).forEach(day => {
            (Array.isArray(day.records) ? day.records : []).forEach(record => {
                const status = String(record.Status || '').toLocaleLowerCase('de');
                const text = [String(record.Termin_Uhrzeit || '').slice(0, 5), record['Arzt Nr::Name'], record['Arzt Nr::Ort'] || record.Ort].filter(Boolean).join(' · ') || 'Termin';
                // Erste und zweite Person im Auftrag: Der Termin steht bei beiden.
                [...new Set([key(record.Übersetzer), key(record._zweit)])].forEach((id, position) => {
                    if (!id || status === 'storniert') return;
                    if (!perPerson.has(id)) perPerson.set(id, new Map());
                    const dates = perPerson.get(id);
                    if (!dates.has(day.date)) dates.set(day.date, { date: day.date, done: [], open: [] });
                    dates.get(day.date)[status === 'beendet' ? 'done' : 'open'].push(position && record._zweitAufgabe ? `${text} (${record._zweitAufgabe})` : text);
                });
            });
        });
        perPerson.forEach((dates, id) => perPerson.set(id, [...dates.values()].sort((a, b) => String(a.date).localeCompare(String(b.date)))));
        return perPerson;
    }

    // Die Zeilen der Liste: wer steht drin, mit welchem Konto, welcher Abrechnung im Portal und welchen Belegen.
    const HIDDEN = 'ausgeblendet';
    // R117: `checks` = Monatsprüfungen (tt_month_checks). Wer in diesem Monat nicht gearbeitet hat (keine Tage, Belege,
    // Sondertage), steht nicht in der Endliste (`emptyPeople`); wer vom Büro in den nächsten Monat verschoben wurde, auch
    // nicht (`deferred`).
    function buildRows({ month, rate, receipts, specialDays, trackingSpecial, payroll, profiles, autoWorkdays, statements, checks, keepEmpty }) {
        // Zeilen können mit einem Portal-Konto verknüpft sein (Name auf dem Tagesblatt ↔ Konto).
        // Belege aus dem Portal zählen dann zu dieser Zeile, auch wenn der Name anders geschrieben ist.
        const linkedName = new Map((payroll || []).filter(item => item.profile_id).map(item => [item.profile_id, item.person_name]));
        const receiptsAll = (receipts || []).map(item => linkedName.has(item.profile_id) ? { ...item, person_name: linkedName.get(item.profile_id) } : item);
        const hiddenPeople = (payroll || []).filter(item => item.status === HIDDEN);
        const hiddenKeys = new Set(hiddenPeople.map(item => key(item.person_name)));
        hiddenPeople.forEach(item => { const account = (profiles || []).find(person => person.id === item.profile_id); if (account) hiddenKeys.add(key(account.full_name)); });
        const shown = item => !hiddenKeys.has(key(item.person_name));
        const receiptsByRow = receiptsAll.filter(shown);
        // Temporäre Dolmetscher mit Portal-Konto stehen automatisch in der Liste (erst ab dem Monat, in dem das Konto angelegt wurde).
        const temporary = (profiles || []).filter(item => item.active && item.role === 'dolmetscher' && item.employment !== 'fest' && item.full_name
            && !linkedName.has(item.id) && (!item.created_at || String(item.created_at).slice(0, 7) <= month)).map(item => item.full_name).filter(name => !hiddenKeys.has(key(name)));
        const autoShown = new Map([...(autoWorkdays || new Map())].filter(([id]) => !hiddenKeys.has(id)));
        const allSpecial = [...(specialDays || []), ...(trackingSpecial || [])];
        const autoNames = new Set([...temporary, ...receiptsByRow.map(item => item.person_name), ...allSpecial.map(item => item.person_name)].map(name => key(name)));
        autoShown.forEach((count, id) => autoNames.add(id));
        const result = compute({ rate, receipts: receiptsByRow, specialDays: allSpecial.filter(shown), payroll: (payroll || []).filter(item => item.status !== HIDDEN), autoWorkdays: autoShown, extraNames: temporary });
        result.rows.forEach(row => {
            const entry = (payroll || []).find(item => key(item.person_name) === key(row.name));
            row.profileId = entry?.profile_id || (profiles || []).find(item => key(item.full_name) === key(row.name))?.id || null;
            row.statement = (statements || []).find(item => item.profile_id === row.profileId) || null;
            row.receipts = receiptsByRow.filter(item => key(item.person_name) === key(row.name) && item.status !== 'abgelehnt');
            row.special = allSpecial.filter(item => key(item.person_name) === key(row.name)).sort((a, b) => String(a.date).localeCompare(String(b.date)));
            row.check = (checks || []).find(item => item.profile_id && item.profile_id === row.profileId) || null;
        });
        const worked = row => (row.workdays != null && row.workdays > 0) || row.receiptCount > 0 || row.specialCount > 0 || Boolean(row.statement);
        // R141: Wen das Büro von Hand in die Liste gesetzt hat (Eintrag in tt_payroll), der bleibt sichtbar – auch ohne Arbeitstage,
        // sonst „verschwindet“ eine gerade hinzugefügte Person sofort wieder.
        const manual = new Set((payroll || []).filter(item => item.status !== HIDDEN).map(item => key(item.person_name)));
        const emptyPeople = keepEmpty ? [] : result.rows.filter(row => !worked(row) && !manual.has(key(row.name)));
        const deferred = result.rows.filter(row => worked(row) && row.check?.status === 'nächster_monat');
        const kept = result.rows.filter(row => !emptyPeople.includes(row) && !deferred.includes(row));
        const final = kept.length === result.rows.length ? result : summarize(kept, receiptsByRow, allSpecial.filter(shown));
        return { result: final, hiddenPeople, autoNames, emptyPeople, deferred };
    }

    // Fester Stand einer Abrechnung für das Portal: genau das, was die Person sieht.
    function statementData(row, { month, rate, dayDates, running }) {
        const range = monthRange(month);
        const data = {
            label: range.label, period: range.period, rate,
            workdays: row.workdays, dates: dayDates?.get(key(row.name)) || [],
            specialDays: (row.special || []).filter(item => item.counts !== 'Nein').map(item => ({ date: item.date, job: item.job, amount: Number(item.amount), counts: item.counts })),
            specialCount: row.specialCount, specialSum: row.specialSum,
            receipts: (row.receipts || []).map(item => ({ date: item.date, place: item.place, amount: Number(item.amount), kind: item.kind })),
            receiptSum: row.receiptSum, salary: row.salary, total: row.total, remark: row.remark
        };
        if (running) data.running = true;
        return data;
    }

    // Vergleich zweier Stände – ohne die Merkmale „laufend“ und „ausgeblendet“.
    const deep = value => JSON.stringify(value, (name, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.keys(item).sort().map(id => [id, item[id]])) : item);
    const sameStatement = (left, right) => { const strip = data => { const { running, paused, reply, ...rest } = data || {}; return deep(rest); }; return strip(left) === strip(right); };

    // Der laufende Stand steht von selbst im Portal. Welche Zeilen müssen dafür geschrieben werden?
    //   • noch nichts im Portal            → laufenden Stand anlegen
    //   • laufender Stand, Zahlen geändert → aktualisieren
    //   • abgeschlossen (zum Bestätigen gesendet) oder ausgeblendet → nie anfassen
    function planSync(rows, context) {
        const writes = [];
        (rows || []).forEach(row => {
            row.changedSince = false;
            if (!row.profileId || row.salary == null) return;
            const data = statementData(row, { ...context, running: true });
            const current = row.statement;
            if (current?.data?.paused) return;
            if (!current) { if (row.workdays || row.receiptCount || row.specialCount) writes.push({ row, data }); return; }
            if (sameStatement(current.data, data)) return;
            if (current.data?.running) writes.push({ row, data }); else row.changedSince = true;
        });
        return writes;
    }

    // ---------- Monatsprüfung (R117) ----------
    // Stand der Prüfung einer Zeile: { code, text, kind (Farbe des Schilds) }
    function checkState(row, { reminderSent = false, over = false } = {}) {
        const check = row.check;
        const feedback = Array.isArray(check?.feedback) ? check.feedback : [];
        const openFeedback = feedback.filter(item => !item.done).length;
        if (!row.profileId) return { code: 'ohne', text: 'kein Portal-Konto', kind: 'bekannt' };
        if (check?.status === 'nächster_monat') return { code: 'nächster_monat', text: 'nächster Monat', kind: 'bekannt' };
        if (check?.status === 'erledigt') return { code: 'erledigt', text: 'geprüft ✓', kind: 'erledigt' };
        if (check?.status === 'bestätigt') return { code: 'bestätigt', text: 'bestätigt ✓', kind: 'erledigt' };
        if (check?.status === 'rückmeldung') return { code: 'rückmeldung', text: openFeedback ? `${openFeedback} ${openFeedback === 1 ? 'Rückmeldung' : 'Rückmeldungen'}` : 'Rückmeldung geklärt', kind: openFeedback ? 'offen' : 'in Arbeit' };
        // R133: Zwischenstand der zwei Runden (Tage, Parkbelege)
        const partial = check?.days_confirmed_at ? 'Tage ✓ · Parkbelege offen' : check?.receipts_done_at ? 'Parkbelege ✓ · Tage offen' : '';
        if (!reminderSent) return { code: 'nicht_gestartet', text: partial ? `${partial} (vorab)` : 'Prüfung nicht gestartet', kind: partial ? 'in Arbeit' : 'bekannt' };
        return over ? { code: 'verspätet', text: `verspätet – ${partial || 'nicht bestätigt'}`, kind: 'offen' } : { code: 'offen', text: partial || 'wartet auf Bestätigung', kind: 'in Arbeit' };
    }
    // Die Endliste gibt es erst, wenn jede Person mit Konto bestätigt hat (oder das Büro ihre Prüfung abgeschlossen hat).
    const checkDone = row => !row.profileId || ['bestätigt', 'erledigt'].includes(row.check?.status || '');
    const checksOpen = rows => (rows || []).filter(row => !checkDone(row));

    const currentMonth = (now = new Date()) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const previousMonth = (now = new Date()) => currentMonth(new Date(now.getFullYear(), now.getMonth() - 1, 1));
    // Von selbst aktualisiert werden nur der laufende Monat und der Monat davor.
    const autoMonth = (month, now = new Date()) => month === currentMonth(now) || month === previousMonth(now);

    return { MONTHS, HIDDEN, key, round, euro, shortDate, longDate, monthRange, countWorkdays, workdayDates, specialFromDays, compute, summarize, parseWorkbook,
        dayJobs, buildRows, statementData, sameStatement, planSync, checkState, checkDone, checksOpen, currentMonth, previousMonth, autoMonth };
})();

if (typeof module !== 'undefined') module.exports = Abrechnung;
