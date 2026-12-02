// R125: Abrechnung Heidelberg – nur Parkbelege. Die Kollegen in Heidelberg haben kein Konto: Hier steht ihre Namensliste
// (tt_station_people), je Person eine Belegblatt-Vorlage mit Name und Monat, das Büro lädt die Fotos hoch (officeSheets.js,
// die KI liest Name und Belege), am Ende Parkbelege-Vorlagen je Person, Liste und Excel. Keine Arbeitstage, keine Überstunden.
(function () {
    const $ = id => document.getElementById(id);
    const client = TerminCloud.client;
    const STATION = 'Heidelberg';
    const MONTH_KEY = 'terminTool.heidelberg.month';
    const STEP_KEY = 'terminTool.heidelberg.step';
    const STEPS = ['people', 'sheets', 'lists'];
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
    const euro = Abrechnung.euro;
    const key = Abrechnung.key;
    let profile = null;
    let month = '';
    let checkDate = '';
    let people = [];          // tt_station_people (Heidelberg)
    let receipts = [];        // tt_receipts des Monats mit station Heidelberg
    let sheets = [];          // tt_receipt_sheets des Monats mit station Heidelberg
    let peopleReady = true;   // false: Update 73 fehlt noch
    let tab = (() => { try { const saved = sessionStorage.getItem(STEP_KEY); return STEPS.includes(saved) ? saved : 'people'; } catch (error) { return 'people'; } })();

    function setStatus(message, kind = 'info') {
        const status = $('hdStatus');
        status.hidden = !message;
        status.textContent = message || '';
        status.dataset.kind = kind;
    }
    function defaultMonth() {
        try { const saved = sessionStorage.getItem(MONTH_KEY); if (/^\d{4}-\d{2}$/.test(saved || '')) return saved; } catch (error) { /* ohne Speicher */ }
        // In den ersten Tagen eines Monats geht es fast immer um den Vormonat.
        const now = new Date();
        const date = now.getDate() <= 10 ? new Date(now.getFullYear(), now.getMonth() - 1, 1) : now;
        return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
    }

    async function refresh() {
        setStatus('');
        if (!client) { setStatus('Die Verbindung zur Datenbank konnte nicht geladen werden. Prüfe das Internet und lade die Seite neu.', 'error'); return; }
        try { profile = await TerminCloud.getProfile(true); } catch (error) { setStatus(error.message, 'error'); return; }
        if (!TerminCloud.isStaff(profile)) { $('hdApp').hidden = true; setStatus('Bitte melde dich zuerst auf der Seite „Team“ an.', 'error'); return; }
        if (!month) month = defaultMonth();
        $('hdMonth').value = month;
        const range = Abrechnung.monthRange(month);
        const [peopleResult, receiptResult, sheetResult, monthResult] = await Promise.all([
            client.from('tt_station_people').select('*').eq('station', STATION).order('full_name'),
            client.from('tt_receipts').select('*').eq('station', STATION).gte('date', range.start).lte('date', range.end).order('date'),
            client.from('tt_receipt_sheets').select('*').eq('station', STATION).eq('month', month).order('person_name').order('page'),
            client.from('tt_payroll_months').select('check_date').eq('month', month).maybeSingle()
        ]);
        peopleReady = !peopleResult.error;
        if (!peopleReady) { setStatus('Die Abrechnung Heidelberg ist in der Datenbank noch nicht eingerichtet: supabase/update-73.sql im SQL Editor ausführen.', 'error'); $('hdApp').hidden = true; return; }
        people = peopleResult.data || [];
        receipts = receiptResult.error ? [] : (receiptResult.data || []);
        sheets = sheetResult.error ? [] : (sheetResult.data || []);
        checkDate = monthResult.data?.check_date || checkDate || '';
        $('hdCheckDate').value = checkDate;
        $('hdApp').hidden = false;
        render();
    }

    // Zeilen je Person: alle aktiven Personen plus Namen, die nur auf Belegen stehen (z. B. falsch getippt).
    function rows() {
        const map = new Map();
        people.forEach(person => map.set(key(person.full_name), { name: person.full_name, person, receipts: [] }));
        receipts.filter(item => item.status !== 'abgelehnt').forEach(item => {
            const k = key(item.person_name);
            if (!map.has(k)) map.set(k, { name: item.person_name, person: null, receipts: [] });
            map.get(k).receipts.push(item);
        });
        return [...map.values()].map(row => ({ ...row, receiptSum: Abrechnung.round(row.receipts.reduce((sum, item) => sum + Number(item.amount || 0), 0)), receiptCount: row.receipts.length }))
            .filter(row => row.person?.active !== false || row.receiptCount)
            .sort((a, b) => a.name.localeCompare(b.name, 'de'));
    }

    function render() {
        const list = rows();
        const range = Abrechnung.monthRange(month);
        const total = Abrechnung.round(list.reduce((sum, row) => sum + row.receiptSum, 0));
        const withReceipts = list.filter(row => row.receiptCount);
        const unknown = list.filter(row => !row.person);
        $('hdSummary').textContent = `${range.label}: ${people.filter(p => p.active !== false).length} Personen · ${receipts.length} ${receipts.length === 1 ? 'Parkbeleg' : 'Parkbelege'} auf ${sheets.length} ${sheets.length === 1 ? 'Blatt' : 'Blättern'} · zusammen ${euro(total)}${unknown.length ? ` · ${unknown.length} ${unknown.length === 1 ? 'Name' : 'Namen'} ohne Eintrag in der Liste` : ''}`;
        document.querySelectorAll('[data-hd-tab]').forEach(button => button.classList.toggle('is-active', button.dataset.hdTab === tab));
        document.querySelectorAll('[data-hd-panel]').forEach(panel => { panel.hidden = panel.dataset.hdPanel !== tab; });
        const badge = (step, count) => { const node = document.querySelector(`[data-hd-tab="${step}"] .pay-wiz-badge`); if (node) { node.hidden = !count; node.textContent = String(count || ''); } };
        badge('people', unknown.length);
        badge('sheets', 0);
        badge('lists', 0);
        $('hdPrev').disabled = tab === STEPS[0];
        $('hdNext').textContent = tab === STEPS.at(-1) ? 'Fertig' : 'Weiter →';
        // Schritt 1
        const totals = $('hdTotals');
        totals.replaceChildren(
            Object.assign(el('span', null, `${withReceipts.length} ${withReceipts.length === 1 ? 'Person' : 'Personen'} mit Belegen`), { title: 'Personen mit mindestens einem Parkbeleg in diesem Monat' }),
            el('span', null, `${receipts.length} ${receipts.length === 1 ? 'Beleg' : 'Belege'}`),
            el('span', null, `${euro(total)} Parkgebühren`)
        );
        const ul = $('hdPeople');
        ul.replaceChildren(...list.map(row => {
            const li = el('li', 'hd-person');
            li.dataset.state = row.person?.active === false ? 'inaktiv' : 'aktiv';
            const name = el('div');
            name.append(el('strong', null, row.name), el('small', null, row.person ? (row.person.active ? `${row.receiptCount} ${row.receiptCount === 1 ? 'Beleg' : 'Belege'} in ${range.label}` : 'nicht mehr aktiv') : 'steht nur auf Belegen – nicht in der Namensliste'));
            const sum = el('span', 'payroll-number', euro(row.receiptSum));
            const print = el('button', 'button-secondary fleet-end-button', 'Vorlage drucken'); print.type = 'button';
            print.title = 'Belegblatt-Vorlage mit Name und Monat drucken';
            print.addEventListener('click', () => printSheet(templatePage(row.name)));
            const more = el('button', 'button-quiet', row.person ? (row.person.active ? 'Deaktivieren' : 'Wieder aktiv') : 'In die Liste'); more.type = 'button';
            more.addEventListener('click', async () => {
                if (!row.person) { const { error } = await client.from('tt_station_people').insert({ station: STATION, full_name: row.name, created_by: profile?.full_name || '' }); if (error) { showToast(TerminCloud.germanError(error), 'error'); return; } showToast(`${row.name} steht jetzt in der Liste`, 'success'); await refresh(); return; }
                if (row.person.active && row.receiptCount === 0 && await confirmDialog(`${row.name} ganz aus der Liste entfernen? (Es gibt in diesem Monat keine Belege. Zum Pausieren stattdessen „Deaktivieren“ wählen.)`, 'Entfernen', 'Nur deaktivieren')) {
                    const { error } = await client.from('tt_station_people').delete().eq('id', row.person.id);
                    if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                    showToast(`${row.name} entfernt`, 'success'); await refresh(); return;
                }
                const { error } = await client.from('tt_station_people').update({ active: !row.person.active }).eq('id', row.person.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                await refresh();
            });
            li.append(name, sum, print, more);
            return li;
        }));
        $('hdPeopleEmpty').hidden = list.length > 0;
        $('hdPrintTemplates').disabled = !people.some(p => p.active !== false);
        // Schritt 2
        const sheetList = $('hdSheets');
        sheetList.replaceChildren(...sheets.map(sheet => {
            const li = el('li');
            const text = el('div');
            const own = receipts.filter(item => item.sheet_id === sheet.id);
            text.append(el('strong', null, `${sheet.person_name || '–'} · Blatt ${sheet.page}`), el('small', 'payroll-sub', ` ${own.length} ${own.length === 1 ? 'Beleg' : 'Belege'} · ${euro(own.reduce((sum, item) => sum + Number(item.amount || 0), 0))}${sheet.note ? ` · ${sheet.note}` : ''} · hochgeladen ${new Date(sheet.created_at).toLocaleDateString('de-DE')}`));
            const actions = el('div', 'archive-actions');
            const open = el('button', 'button-secondary fleet-end-button', 'Blatt ansehen'); open.type = 'button';
            open.addEventListener('click', () => showPhoto(sheet.file_path));
            const remove = el('button', 'button-quiet-danger', 'Löschen'); remove.type = 'button';
            remove.addEventListener('click', async () => {
                if (!await confirmDialog(`Blatt ${sheet.page} von ${sheet.person_name} mit ${own.length} Belegen löschen?`, 'Löschen')) return;
                const first = await client.from('tt_receipts').delete().eq('sheet_id', sheet.id);
                const second = first.error ? first : await client.from('tt_receipt_sheets').delete().eq('id', sheet.id);
                if (second.error) { showToast(TerminCloud.germanError(second.error), 'error'); return; }
                showToast('Blatt gelöscht', 'success'); await refresh();
            });
            actions.append(open, remove);
            li.append(text, actions);
            return li;
        }));
        $('hdSheetsEmpty').hidden = sheets.length > 0;
        const body = $('hdReceiptBody');
        body.replaceChildren(...receipts.map(item => {
            const tr = el('tr');
            const photo = el('td');
            if (item.photo_path) { const button = el('button', 'button-quiet', 'Foto'); button.type = 'button'; button.addEventListener('click', () => showPhoto(item.photo_path)); photo.append(button); } else photo.textContent = '–';
            const actions = el('td');
            const remove = el('button', 'button-quiet-danger', 'Löschen'); remove.type = 'button';
            remove.addEventListener('click', async () => {
                if (!await confirmDialog(`Beleg vom ${Abrechnung.shortDate(item.date)} (${euro(item.amount)}) von ${item.person_name} löschen?`, 'Löschen')) return;
                const { error } = await client.from('tt_receipts').delete().eq('id', item.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                await refresh();
            });
            actions.append(remove);
            tr.append(el('td', null, item.person_name), el('td', null, Abrechnung.shortDate(item.date)), el('td', null, item.place || ''), el('td', 'payroll-number', euro(item.amount)), photo, actions);
            return tr;
        }));
        if (!receipts.length) { const tr = el('tr'); const td = el('td', 'fleet-empty', 'Noch keine Parkbelege in diesem Monat.'); td.colSpan = 6; tr.append(td); body.append(tr); }
        // Schritt 3
        $('hdListsInfo').textContent = `${range.label}: ${withReceipts.length} ${withReceipts.length === 1 ? 'Parkbelege-Vorlage' : 'Parkbelege-Vorlagen'} · ${receipts.length} Belege · ${euro(total)} · Bearbeiter/in: ${profile?.full_name || '–'}${checkDate ? ` · Prüfdatum ${Abrechnung.longDate(checkDate)}` : ''}`;
        $('hdPrintReceipts').disabled = !withReceipts.length;
        $('hdPrintReceipts').textContent = withReceipts.length ? `Alle Parkbelege-Vorlagen drucken (${withReceipts.length})` : 'Keine Parkbelege in diesem Monat';
        $('hdPrintList').disabled = !list.length;
        $('hdExcel').disabled = !list.length;
    }

    async function showPhoto(path) {
        if (!path) return;
        if (/\.pdf$/i.test(path)) { const link = await TerminCloud.photoUrl(path); if (link) window.open(link, '_blank', 'noopener'); else showToast('Das Blatt konnte nicht geöffnet werden.', 'error'); return; }
        const url = await TerminCloud.photoUrl(path);
        if (!url) { showToast('Das Foto konnte nicht geladen werden.', 'error'); return; }
        $('photoDialogImage').src = url;
        $('photoDialog').showModal();
    }
    $('photoDialogClose').addEventListener('click', () => $('photoDialog').close());

    // ---------- Druck ----------
    function printSheet(nodes) {
        $('printArea').replaceChildren(...nodes);
        document.body.classList.add('is-printing-sheet');
        const done = () => { document.body.classList.remove('is-printing-sheet'); window.removeEventListener('afterprint', done); };
        window.addEventListener('afterprint', done);
        window.print();
    }
    function printTable(headers, rowsData, footer) {
        const table = el('table', 'print-table');
        const head = el('tr'); headers.forEach(text => head.append(el('th', null, text)));
        const thead = el('thead'); thead.append(head);
        const tbody = el('tbody');
        rowsData.forEach(cells => { const tr = el('tr'); cells.forEach(text => tr.append(el('td', null, String(text)))); tbody.append(tr); });
        table.append(thead, tbody);
        if (footer) { const tfoot = el('tfoot'); const tr = el('tr'); footer.forEach(text => tr.append(el('td', null, String(text)))); tfoot.append(tr); table.append(tfoot); }
        return table;
    }
    function signatureBlock() {
        const signature = el('div', 'print-signature');
        signature.append(el('p', null, 'Sachlich und rechnerisch richtig.'),
            el('p', 'print-sign-meta', `Bearbeitet von: ${profile?.full_name || '____________________'}`),
            el('p', 'print-sign-line', `${checkDate ? Abrechnung.longDate(checkDate) : '____________'}        ______________________________`),
            el('p', 'print-sign-caption', 'Datum                       Unterschrift Bearbeiter/in'));
        return signature;
    }
    // Belegblatt-Vorlage: Kopfzeile mit Name, Monat und Standort (liest die KI später), darunter Platz zum Aufkleben.
    function templatePage(name, pageBreak = false) {
        const range = Abrechnung.monthRange(month);
        const wrap = el('section', 'print-sheet-template');
        if (pageBreak) wrap.classList.add('print-page-break');
        const title = el('h1', null, 'Belegblatt · Parkbelege');
        const head = el('div', 'print-sheet-head');
        const line = (label, value) => { const p = el('p'); p.append(el('span', null, `${label}: `), el('b', null, value)); return p; };
        head.append(line('Name', name), line('Monat', range.label), line('Standort', 'Heidelberg'), line('Zeitraum', range.period));
        wrap.append(title, head, el('div', 'print-sheet-space'),
            el('p', 'print-sheet-note', 'Alle Parkbelege des Monats hier aufkleben – nebeneinander und untereinander, nicht überlappend, Schrift nach oben. Reicht der Platz nicht: zweites Blatt mit demselben Kopf. Das Blatt fotografieren oder abgeben.'));
        return [wrap];
    }
    function personSheet(row, pageBreak = false) {
        const range = Abrechnung.monthRange(month);
        const own = [...row.receipts].sort((a, b) => String(a.date).localeCompare(String(b.date)));
        const title = el('h1', null, 'Abrechnung Parkgebühren');
        if (pageBreak) title.classList.add('print-page-break');
        return [
            title,
            el('p', null, 'Dolmetscher/innen Heidelberg · Erstattung von Parkgebühren'),
            el('p', 'print-meta', `Dolmetscher/in: ${row.name}   ·   Monat: ${range.label}   ·   Zeitraum: ${range.period}   ·   Belege: ${own.length}`),
            printTable(['Nr.', 'Datum', 'Ort / Parkplatz', 'Nachweis', 'Betrag'], own.map((item, index) => [index + 1, Abrechnung.longDate(item.date), item.place, item.proof || 'Parkbeleg', euro(item.amount)]), ['', '', '', 'Gesamtbetrag', euro(row.receiptSum)])
            // R131: Unterschrift nur auf der Endliste – nicht auf jeder Parkbelege-Vorlage.
        ];
    }
    // R131: Die Endliste hat genau dasselbe Schema wie bei den temporären Dolmetschern (Arbeitstage und Salary sind hier 0).
    const GROUP = 'Dolmetscher/innen Heidelberg';
    const endlisteRows = () => rows().map(row => ({ name: row.name, fullName: row.name, workdays: 0, specialCount: 0, specialSum: 0, specialText: '', receiptSum: row.receiptSum, salary: 0, total: row.receiptSum, remark: row.receiptCount ? '' : 'keine Parkbelege',
        receipts: row.receipts.map(item => ({ date: item.date, place: item.place || '', proof: item.proof || 'Parkbeleg', amount: Number(item.amount) })) }));
    $('hdPrintTemplates').addEventListener('click', () => {
        const active = people.filter(p => p.active !== false);
        if (!active.length) { showToast('Trag zuerst die Personen ein.', 'info'); return; }
        printSheet(active.flatMap((p, index) => templatePage(p.full_name, index > 0)));
    });
    $('hdPrintReceipts').addEventListener('click', () => {
        const withReceipts = rows().filter(row => row.receiptCount);
        if (!withReceipts.length) { showToast('In diesem Monat gibt es keine Parkbelege.', 'info'); return; }
        printSheet(withReceipts.flatMap((row, index) => personSheet(row, index > 0)));
    });
    $('hdPrintList').addEventListener('click', () => {
        const list = endlisteRows();
        const range = Abrechnung.monthRange(month);
        const total = list.reduce((sum, row) => sum + row.receiptSum, 0);
        printSheet([
            el('h1', null, `Endliste · ${GROUP}`),
            el('p', 'print-meta', `Parkgebühren · ${range.label} · Zeitraum ${range.period} · ${list.length} ${list.length === 1 ? 'Person' : 'Personen'}`),
            printTable(['Nr.', 'Name of Employee', 'Arbeitstage', 'Sondertage', 'Parkgebühr', 'Salary', 'Total Amount', 'Bemerkung'],
                list.map((row, index) => [index + 1, row.name, 0, '', euro(row.receiptSum), euro(0), euro(row.total), row.remark]),
                ['', 'Summe', 0, '', euro(total), euro(0), euro(total), '']),
            signatureBlock()
        ]);
    });
    $('hdExcel').addEventListener('click', async event => {
        const button = event.currentTarget;
        if (typeof XlsxEndliste === 'undefined' || !XlsxEndliste.build) { showToast('Die Excel-Funktion konnte nicht geladen werden. Seite neu laden.', 'error'); return; }
        const range = Abrechnung.monthRange(month);
        const data = { month, label: range.label, period: range.period, rate: 0, checkDate, bearbeiter: profile?.full_name || '', station: STATION, group: GROUP, rows: endlisteRows() };
        button.disabled = true;
        try {
            const blob = await XlsxEndliste.build(data);
            const url = URL.createObjectURL(blob);
            const link = el('a'); link.href = url; link.download = XlsxEndliste.fileName(range.label, 'Heidelberg'); link.rel = 'noopener';
            document.body.append(link); link.click(); link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 60000);
            showToast('Excel heruntergeladen – Endliste und Parkbelege-Vorlagen.', 'success');
        } catch (error) { showToast(error.message || 'Die Excel-Datei konnte nicht erstellt werden.', 'error'); }
        finally { button.disabled = false; }
    });

    // ---------- Bedienung ----------
    $('hdMonth').addEventListener('change', () => { if (/^\d{4}-\d{2}$/.test($('hdMonth').value)) { month = $('hdMonth').value; try { sessionStorage.setItem(MONTH_KEY, month); } catch (error) { /* nur bis zum Neuladen */ } refresh(); } });
    $('hdCheckDate').addEventListener('change', async () => {
        checkDate = $('hdCheckDate').value;
        const { error } = await client.from('tt_payroll_months').upsert({ month, check_date: checkDate || null }, { onConflict: 'month' });
        if (error) showToast(TerminCloud.germanError(error), 'error');
        render();
    });
    $('hdAddForm').addEventListener('submit', async event => {
        event.preventDefault();
        const name = $('hdAddName').value.trim().replace(/\s+/g, ' ');
        if (name.length < 3) { showToast('Bitte Vor- und Nachname eintragen.', 'error'); return; }
        if (people.some(p => key(p.full_name) === key(name))) { showToast(`${name} steht schon in der Liste.`, 'info'); return; }
        const { error } = await client.from('tt_station_people').insert({ station: STATION, full_name: name, created_by: profile?.full_name || '' });
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        $('hdAddName').value = '';
        showToast(`${name} hinzugefügt`, 'success');
        await refresh();
    });
    $('hdUpload').addEventListener('click', () => {
        if (typeof OfficeSheets === 'undefined') { showToast('Der Upload konnte nicht geladen werden. Seite neu laden.', 'error'); return; }
        const range = Abrechnung.monthRange(month);
        OfficeSheets.open({ station: STATION, parkingOnly: true, month, months: [{ value: month, label: range.label }], people: people.filter(p => p.active !== false).map(p => ({ name: p.full_name, profileId: null })), bearbeiter: profile?.full_name || '', title: 'Belegblätter Heidelberg hochladen', onDone: refresh });
    });
    document.querySelectorAll('[data-hd-tab]').forEach(button => button.addEventListener('click', () => { tab = button.dataset.hdTab; try { sessionStorage.setItem(STEP_KEY, tab); } catch (error) { /* egal */ } render(); }));
    $('hdPrev').addEventListener('click', () => { const index = STEPS.indexOf(tab); if (index > 0) { tab = STEPS[index - 1]; render(); } });
    $('hdNext').addEventListener('click', () => { const index = STEPS.indexOf(tab); if (index < STEPS.length - 1) { tab = STEPS[index + 1]; render(); } else { tab = STEPS[0]; render(); } });

    refresh();
})();
