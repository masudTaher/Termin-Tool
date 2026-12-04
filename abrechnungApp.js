// Monatsabrechnung: Endliste, Sondertage und Belege der temporären Dolmetscher.
(function () {
    const $ = id => document.getElementById(id);
    const client = TerminCloud.client;
    const MONTH_KEY = 'terminTool.payroll.month';
    let profile = null;
    let month = '';
    let rate = 80;
    let checkDate = '';
    let receipts = [];
    let sheets = [];            // R110: Belegblätter des Monats (tt_receipt_sheets) – die Originale für die Buchhaltung
    let specialDays = [];
    let trackingSpecial = [];
    let statements = [];
    let dayDates = new Map();
    let payroll = [];
    let profiles = [];
    let autoWorkdays = new Map();
    let result = null;
    const HIDDEN = Abrechnung.HIDDEN;
    let dayJobs = new Map();
    let extraDays = [];            // zusätzliche Arbeitstage (Update 43): vom Büro eingetragen oder von Dolmetschern gemeldet
    let extraDaysReady = true;
    let openPerson = '';
    let personQuery = '';
    let moreDetails = false;          // „Mehr Details“ in der aufgeklappten Person
    let hiddenPeople = [];
    let autoNames = new Set();
    // R117: Monatsprüfung durch die Dolmetscher – vor der Endliste.
    let checks = [];                  // tt_month_checks dieses Monats
    let checksReady = true;           // false: Update 69 fehlt noch
    let monthInfo = null;             // tt_payroll_months (reminder_sent_at, deadline, closed_at …)
    let carried = [];                 // aus dem Vormonat in diesen Monat verschoben (Entscheidung des Büros)
    let emptyPeople = [];             // in diesem Monat nicht gearbeitet – nicht in der Endliste
    let deferred = [];                // in den nächsten Monat verschoben
    const Frist = typeof MonatsFrist !== 'undefined' ? MonatsFrist : null;
    const deadlineOf = () => monthInfo?.deadline || (Frist ? Frist.deadline(month) : '');
    const reminderSent = () => Boolean(monthInfo?.reminder_sent_at);
    const deadlineOver = () => Boolean(Frist && deadlineOf() && Frist.countdown(deadlineOf()).over);
    let countdownTimer = null;
    // Schritte der Seite (R84): month → list → special → receipts → lists → send. Der zuletzt offene Schritt bleibt bis zum Neuladen.
    // R133: month → list → special → receipts → check (Überprüfung durch die Dolmetscher: Tage, dann Parkbelege) → close (Endliste & Abschluss)
    const STEPS = ['month', 'list', 'special', 'receipts', 'check', 'close'];
    const STEP_KEY = 'terminTool.payroll.step';
    const savedStep = () => { try { const saved = { lists: 'close', send: 'close' }[sessionStorage.getItem(STEP_KEY)] || sessionStorage.getItem(STEP_KEY); return STEPS.includes(saved) ? saved : 'month'; } catch (error) { return 'month'; } };
    let tab = savedStep();
    // Archiv: alle freigegebenen Abrechnungen über alle Monate (null = noch nicht geladen)
    let archive = null;
    let archiveQuery = '';
    const archiveOpen = new Set();

    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    };
    const euro = Abrechnung.euro;

    function setStatus(message, kind = 'info') {
        const status = $('payrollStatus');
        status.hidden = !message;
        status.textContent = message || '';
        status.dataset.kind = kind;
    }

    function defaultMonth() {
        try { const saved = sessionStorage.getItem(MONTH_KEY); if (/^\d{4}-\d{2}$/.test(saved || '')) return saved; } catch (error) { /* ohne Speicher: aktueller Monat */ }
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    }

    async function refresh() {
        setStatus('');
        if (!client) { setStatus('Die Verbindung zur Datenbank konnte nicht geladen werden. Prüfe das Internet und lade die Seite neu.', 'error'); return; }
        try { profile = await TerminCloud.getProfile(true); } catch (error) { setStatus(error.message, 'error'); return; }
        if (!TerminCloud.isStaff(profile)) { $('payrollApp').hidden = true; setStatus('Bitte melde dich zuerst auf der Seite „Team“ an.', 'error'); return; }
        if (!month) month = defaultMonth();
        $('payrollMonth').value = month;
        const range = Abrechnung.monthRange(month);
        const [receiptResult, specialResult, payrollResult, monthResult, dayResult, profileResult] = await Promise.all([
            client.from('tt_receipts').select('*').gte('date', range.start).lte('date', range.end).order('date'),
            client.from('tt_special_days').select('*').gte('date', range.start).lte('date', range.end).order('date'),
            client.from('tt_payroll').select('*').eq('month', month),
            client.from('tt_payroll_months').select('*').eq('month', month).maybeSingle(),
            client.from('tt_days').select('*').gte('date', range.start).lte('date', range.end),
            client.from('tt_profiles').select('*').order('full_name')
        ]);
        if (window.PhotoRequest) await PhotoRequest.load().catch(() => []);
        const statementResult = await client.from('tt_statements').select('*').eq('month', month);
        const extraResult = await client.from('tt_extra_days').select('*').eq('month', month).order('date');
        const sheetResult = await client.from('tt_receipt_sheets').select('*').eq('month', month).order('person_name').order('page');
        sheets = sheetResult.error ? [] : (sheetResult.data || []).filter(item => (item.station || 'Bonn') === 'Bonn');
        // R117: Monatsprüfungen dieses Monats – und wer aus dem Vormonat hierher verschoben wurde.
        const checkResult = await client.from('tt_month_checks').select('*').eq('month', month);
        checksReady = !checkResult.error;
        checks = checksReady ? (checkResult.data || []) : [];
        const carriedResult = checksReady && Frist ? await client.from('tt_month_checks').select('*').eq('month', Frist.previousMonth(new Date(`${month}-15T12:00:00`))).eq('status', 'nächster_monat') : { data: [] };
        carried = carriedResult.error ? [] : (carriedResult.data || []);
        monthInfo = monthResult.error ? null : (monthResult.data || null);
        extraDaysReady = !extraResult.error;
        extraDays = extraDaysReady ? (extraResult.data || []) : [];
        // Im Portal steht eine Abrechnung erst, wenn sie nach der Prüfung gesendet wurde. Reste des früheren „laufenden Stands“
        // (von selbst geschrieben oder ausgeblendet) zählen nicht und werden entfernt.
        const allStatements = statementResult.error ? [] : statementResult.data;
        const leftover = item => Boolean(item.data?.running || item.data?.paused);
        statements = allStatements.filter(item => !leftover(item));
        allStatements.filter(leftover).forEach(item => { client.from('tt_statements').delete().eq('month', item.month).eq('profile_id', item.profile_id).then(() => null, () => null); });
        archive = null;
        const failed = [receiptResult, specialResult, payrollResult, monthResult].find(item => item.error);
        if (failed) { setStatus(`${TerminCloud.germanError(failed.error)} Falls Tabellen fehlen: supabase/update-5.sql im SQL Editor ausführen.`, 'error'); return; }
        // Belege der Festangestellten gehören nicht in die Abrechnung der Temporären – sie stehen unter „Überstunden & Belege“.
        const festIds = new Set((profileResult.data || []).filter(item => item.employment === 'fest').map(item => item.id));
        // Update 73: Heidelberger Belege laufen auf der eigenen Seite „Abrechnung Heidelberg“.
        receipts = receiptResult.data.filter(item => !festIds.has(item.profile_id) && (item.station || 'Bonn') === 'Bonn');
        specialDays = specialResult.data;
        payroll = payrollResult.data;
        rate = Number(monthResult.data?.daily_rate ?? 80);
        checkDate = monthResult.data?.check_date || '';
        profiles = profileResult.data || [];
        autoWorkdays = Abrechnung.countWorkdays(dayResult.error ? [] : dayResult.data, extraDays);
        dayDates = Abrechnung.workdayDates(dayResult.error ? [] : dayResult.data, extraDays);
        trackingSpecial = Abrechnung.specialFromDays(dayResult.error ? [] : dayResult.data, specialDays);
        dayJobs = Abrechnung.dayJobs(dayResult.error ? [] : dayResult.data);
        $('payrollRate').value = rate;
        $('payrollCheckDate').value = checkDate;
        $('payrollApp').hidden = false;
        render();
    }

    function render() {
        const built = Abrechnung.buildRows({ month, rate, receipts, specialDays, trackingSpecial, payroll, profiles, autoWorkdays, statements, checks });
        result = built.result;
        hiddenPeople = built.hiddenPeople;
        autoNames = built.autoNames;
        emptyPeople = built.emptyPeople;
        deferred = built.deferred;
        // Hat sich seit dem Senden etwas geändert? (row.changedSince)
        Abrechnung.planSync(result.rows, { month, rate, dayDates });
        const objections = result.rows.filter(row => row.statement?.response === 'einwand');
        if (objections.length) result.checks.unshift(`Einwand von: ${objections.map(row => row.name).join(', ')}`);
        const range = Abrechnung.monthRange(month);
        $('sumReceipts').textContent = euro(result.totals.receipts);
        $('sumReceiptCount').textContent = `${result.totals.receiptCount} Belege · ${result.totals.personsWithReceipts} Personen`;
        $('sumSalary').textContent = euro(result.totals.salary);
        $('sumPersons').textContent = `${result.rows.length} Personen · ${range.label}`;
        $('sumTotal').textContent = euro(result.totals.total);
        const check = $('payrollCheck');
        // Bei vielen Personen wird die Namensliste gekürzt (die volle Liste steht im Hinweis beim Darüberfahren und unten in der Endliste).
        const compactCheck = text => {
            const cut = text.indexOf(': ');
            if (cut < 0) return text;
            const names = text.slice(cut + 2).split(', ');
            return names.length > 6 ? `${text.slice(0, cut)}: ${names.length} Personen (${names.slice(0, 3).join(', ')} und ${names.length - 3} weitere)` : text;
        };
        check.textContent = result.checks.length ? `Noch offen: ${result.checks.map(compactCheck).join(' · ')}` : 'Alles in Ordnung – alle Belege und Sondertage sind geklärt.';
        check.title = result.checks.length ? result.checks.join('\n') : '';
        check.dataset.kind = result.checks.length ? 'warn' : 'ok';
        renderCheckBox();
        renderCloseBox();

        $('payrollNames').replaceChildren(...result.rows.map(row => { const option = el('option'); option.value = row.name; return option; }));
        $('payrollPlaces').replaceChildren(...[...new Set(receipts.map(item => item.place).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de')).map(place => { const option = el('option'); option.value = place; return option; }));
        document.querySelectorAll('[data-payroll-tab]').forEach(button => button.classList.toggle('is-active', button.dataset.payrollTab === tab));
        document.querySelectorAll('[data-payroll-panel]').forEach(panel => { panel.hidden = panel.dataset.payrollPanel !== tab; });
        renderTodo();
        renderLists();
        renderDaysList();
        renderList();
        renderSpecial();
        renderReceipts();
        renderArchive();
        renderWizard();
        // Das Archiv wird geholt, sobald der Schritt „Senden“ zum ersten Mal offen ist – und nach jeder Freigabe neu.
        if (tab === 'close' && archive == null) loadArchive();
    }

    // Schrittleiste: welcher Schritt ist offen, wo wartet noch etwas, „Zurück“/„Weiter“.
    const stepBadges = {};
    function renderWizard() {
        document.querySelectorAll('.pay-wiz').forEach(button => {
            const key = button.dataset.payrollTab;
            const info = stepBadges[key] || { open: 0, waiting: 0 };
            const badge = button.querySelector('.pay-wiz-badge');
            badge.hidden = !(info.open || info.waiting);
            badge.textContent = String(info.open || info.waiting);
            badge.dataset.kind = info.open ? 'offen' : 'warte';
            button.dataset.state = info.open ? 'offen' : (key === 'month' || info.done ? 'fertig' : '');
        });
        const index = STEPS.indexOf(tab);
        $('payPrev').hidden = index <= 0;
        $('payNext').hidden = index >= STEPS.length - 1;
        const titles = { month: 'Monat', list: 'Arbeitstage', special: 'Sondertage', receipts: 'Parkbelege', check: 'Überprüfung', close: 'Endliste & Abschluss' };
        $('payPrev').textContent = index > 0 ? `← Zurück: ${titles[STEPS[index - 1]]}` : '← Zurück';
        $('payNext').textContent = index < STEPS.length - 1 ? `Weiter: ${titles[STEPS[index + 1]]} →` : 'Weiter →';
        try { sessionStorage.setItem(STEP_KEY, tab); } catch (error) { /* gilt dann nur bis zum Neuladen */ }
    }
    function goStep(target) {
        if (!STEPS.includes(target)) return;
        tab = target;
        render();
        $('payWizard').scrollIntoView({ block: 'start', behavior: 'smooth' });
    }
    $('payPrev').addEventListener('click', () => goStep(STEPS[STEPS.indexOf(tab) - 1]));
    $('payNext').addEventListener('click', () => goStep(STEPS[STEPS.indexOf(tab) + 1]));
    document.querySelectorAll('[data-goto]').forEach(button => button.addEventListener('click', () => goStep(button.dataset.goto)));

    // ---------- Überprüfung durch die Dolmetscher (R117 / R133) ----------
    // Schritt 5: zwei Runden – 1) Arbeitstage prüfen, 2) Parkbelege. Jede Runde geht nur an die, die sie noch nicht erledigt haben.
    const temporaryPeople = () => profiles.filter(item => item.active && item.role === 'dolmetscher' && item.employment !== 'fest');
    const STAGE = {
        tage: { title: 'Arbeitstage prüfen', page: 'abrechnungTage', short: 'Tage' },
        belege: { title: 'Parkbelege', page: 'abrechnungBelege', short: 'Parkbelege' }
    };
    const stageSentAt = stage => stage === 'tage' ? (monthInfo?.days_sent_at || monthInfo?.reminder_sent_at || null) : (monthInfo?.receipts_sent_at || null);
    const stageSent = stage => Boolean(stageSentAt(stage));
    const checkRows = () => result.rows.filter(row => row.profileId);
    const stageDone = (row, stage) => Abrechnung.checkDone(row) || row.check?.status === 'rückmeldung' || Boolean(stage === 'tage' ? row.check?.days_confirmed_at : row.check?.receipts_done_at);
    const stageOpen = stage => checkRows().filter(row => !stageDone(row, stage) && row.check?.status !== 'nächster_monat');
    // „Bestätigt“ im Sinne der Dolmetscher: beide Schritte erledigt (auch mit offenen Rückmeldungen – die klärt das Büro in Schritt 5).
    const personDone = row => Abrechnung.checkDone(row) || (stageDone(row, 'tage') && stageDone(row, 'belege'));
    const fullyDone = () => checkRows().filter(personDone);
    const missingText = row => { const parts = []; if (!stageDone(row, 'tage')) parts.push('Tage bestätigen'); if (!stageDone(row, 'belege')) parts.push('Parkbelege (scannen oder „keine“)'); return parts.join(' + ') || 'fertig'; };
    const stampShort = value => value ? new Date(value).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) : '';
    // R138: Das Büro bestätigt einen Schritt für eine Person selbst (reagiert nicht, oder das Büro hat ihre Tage ohnehin eingetragen).
    const byOffice = (row, stage) => stage === 'tage' ? row.check?.days_confirmed_by : row.check?.receipts_done_by;
    async function officeStep(rows, step, button) {
        const list = rows.filter(row => row.profileId);
        if (!list.length) return false;
        const what = { tage: 'Arbeitstage als bestätigt eintragen', belege: 'Parkbelege als vollständig eintragen', keine_belege: '„Keine Parkbelege“ (0 €) eintragen', alles: 'Arbeitstage und Parkbelege als bestätigt eintragen (Belege vorhanden → wie eingereicht, sonst 0 €)' }[step];
        const ok = await confirmDialog(`${Abrechnung.monthRange(month).label} · Für ${list.length === 1 ? list[0].name : `${list.length} Personen`} ${what}?\n\n${list.length === 1 ? 'Die Person sieht in der App: „vom Büro bestätigt“.' : list.map(row => row.name).join(', ') + '\n\nDie Personen sehen in der App: „vom Büro bestätigt“.'}`, 'Vom Büro bestätigen');
        if (!ok) return false;
        if (button) button.disabled = true;
        let failed = 0;
        for (const row of list) {
            const { error } = await client.rpc('tt_month_step_office', { p_month: month, p_profile_id: row.profileId, p_step: step });
            if (error) { failed += 1; showToast(/tt_month_step_office/.test(error.message || '') ? 'Dafür fehlt noch Update 76 in der Datenbank.' : `${row.name}: ${TerminCloud.germanError(error)}`, 'error'); if (/tt_month_step_office/.test(error.message || '')) break; }
        }
        if (button) button.disabled = false;
        if (failed < list.length) showToast(`Vom Büro bestätigt: ${list.length - failed} ${list.length - failed === 1 ? 'Person' : 'Personen'}.`, 'success');
        await refresh();
        return failed === 0;
    }

    function progressBar(done, total) {
        const wrap = el('div', 'pay-progress');
        const percent = total ? Math.round(done / total * 100) : 0;
        const bar = el('div', 'pay-progress-bar'); const fill = el('i'); fill.style.width = `${percent}%`; bar.append(fill);
        wrap.append(bar, el('strong', 'pay-progress-text', `${percent} % erledigt · ${done} von ${total} ${total === 1 ? 'Person hat' : 'Personen haben'} bestätigt`));
        wrap.dataset.state = total && done === total ? 'fertig' : '';
        return wrap;
    }

    function renderCheckBox() {
        const box = $('payCheckBox');
        if (!box) return;
        if (countdownTimer) { clearInterval(countdownTimer); countdownTimer = null; }
        box.replaceChildren();
        if (!checksReady) { box.append(el('p', 'payroll-check', 'Für die Überprüfung fehlt noch ein Datenbank-Update (Update 69/75). Bitte supabase/update-75.sql im SQL Editor ausführen.')); box.firstChild.dataset.kind = 'warn'; return; }
        const range = Abrechnung.monthRange(month);
        const deadline = deadlineOf();
        const rows = checkRows();
        // Frist + Zähler
        const head = el('div', 'pay-check-head');
        head.append(el('h3', null, `Überprüfung ${range.label}`), el('p', 'pay-check-rule', Frist?.RULE || ''));
        const fields = el('div', 'payroll-settings pay-check-fields');
        const field = el('div', 'fleet-field');
        const label = el('label', null, 'Frist für die Dolmetscher'); label.htmlFor = 'payrollDeadline';
        const input = el('input'); input.type = 'date'; input.id = 'payrollDeadline'; input.value = deadline;
        input.addEventListener('change', async () => {
            const value = input.value || null;
            const { error } = await client.from('tt_payroll_months').upsert({ month, daily_rate: rate, check_date: checkDate || null, deadline: value }, { onConflict: 'month' });
            if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
            monthInfo = { ...(monthInfo || {}), deadline: value };
            showToast(value ? `Frist: ${Frist.label(value)}` : 'Frist auf die Regel zurückgesetzt.', 'success');
            render();
        });
        field.append(label, input);
        fields.append(field);
        const counter = el('p', 'pay-check-counter');
        const tick = () => {
            const state = Frist ? Frist.countdown(deadline) : { text: '', over: false };
            counter.textContent = deadline ? `${Frist.label(deadline)} · ${state.text}` : 'Keine Frist';
            counter.dataset.state = state.over ? 'over' : (state.ms < 86400000 ? 'soon' : 'ok');
        };
        tick();
        countdownTimer = setInterval(tick, 60000);
        box.append(head, fields, counter, progressBar(fullyDone().length, rows.length));
        if (!rows.length) { box.append(el('p', 'fleet-footnote', 'In diesem Monat steht noch niemand mit Portal-Konto in der Liste.')); return; }

        // Runde 1 und 2
        const stageBox = (stage, number, hint) => {
            const info = STAGE[stage];
            const open = stageOpen(stage);
            const done = rows.length - open.length;
            const sentAt = stageSentAt(stage);
            const locked = stage === 'belege' && !stageSent('tage');
            const card = el('section', 'pay-stage');
            card.dataset.stage = stage;
            card.dataset.state = locked ? 'gesperrt' : !sentAt ? 'bereit' : open.length ? 'offen' : 'fertig';
            const top = el('div', 'pay-stage-head');
            top.append(el('span', 'pay-stage-no', open.length || !sentAt ? String(number) : '✓'), el('h4', null, `${info.title}`), el('span', 'pay-stage-count', `${done} von ${rows.length} fertig`));
            card.append(top, el('p', 'pay-stage-hint', hint));
            const status = el('p', 'pay-check-status');
            status.dataset.state = sentAt ? (open.length ? 'offen' : 'fertig') : '';
            status.textContent = locked ? 'Erst, wenn die Tage-Prüfung gesendet ist.' : sentAt ? `Gesendet am ${new Date(sentAt).toLocaleDateString('de-DE')}${(stage === 'tage' ? (monthInfo?.days_sent_by || monthInfo?.reminder_sent_by) : monthInfo?.receipts_sent_by) ? ` von ${stage === 'tage' ? (monthInfo.days_sent_by || monthInfo.reminder_sent_by) : monthInfo.receipts_sent_by}` : ''} · ${open.length ? `noch offen: ${open.map(row => row.name).join(', ')}` : 'alle fertig ✓'}` : `Noch nicht gesendet. ${open.length === rows.length ? `Alle ${rows.length}` : `${open.length} von ${rows.length}`} ${open.length === 1 ? 'Person bekommt' : 'Personen bekommen'} die Nachricht${done ? ` – ${done} ${done === 1 ? 'hat' : 'haben'} diesen Schritt schon vorab erledigt und ${done === 1 ? 'bekommt' : 'bekommen'} nichts` : ''}.`;
            card.append(status);
            const actions = el('div', 'pay-check-actions');
            const send = el('button', sentAt ? 'button-secondary' : 'button-primary', sentAt ? `Noch einmal senden (${open.length})` : `${info.title} senden · an ${open.length} ${open.length === 1 ? 'Person' : 'Personen'}`);
            send.type = 'button'; send.id = stage === 'tage' ? 'payCheckStart' : 'payCheckStartReceipts'; send.disabled = locked || !open.length;
            if (!open.length && !sentAt) send.textContent = 'Alle haben diesen Schritt schon erledigt';
            send.addEventListener('click', () => sendStage(stage, send));
            actions.append(send);
            if (sentAt && open.length) {
                const remind = el('button', 'button-secondary', `Alle erinnern (${open.length})`);
                remind.type = 'button'; remind.id = stage === 'tage' ? 'payCheckRemind' : 'payCheckRemindReceipts';
                remind.addEventListener('click', () => remindPeople(open.map(row => row.profileId), remind, stage));
                actions.append(remind);
            }
            card.append(actions);
            if (sentAt && open.length) {
                const list = el('ul', 'pay-stage-list');
                open.forEach(row => {
                    const item = el('li');
                    const text = el('span'); text.append(el('strong', null, row.name), el('small', null, stage === 'belege' && row.check?.days_confirmed_at ? `Tage bestätigt ${stampShort(row.check.days_confirmed_at)}${row.check.days_confirmed_by ? ' (Büro)' : ''} · Parkbelege fehlen` : `${info.short} fehlen`));
                    const remind = el('button', 'button-quiet', 'Erinnern'); remind.type = 'button';
                    remind.addEventListener('click', event => remindPeople([row.profileId], event.currentTarget, stage));
                    item.append(text, remind);
                    // R138: Das Büro bestätigt den Schritt für die Person selbst
                    if (stage === 'tage') {
                        const office = el('button', 'button-quiet pay-office-confirm', 'Vom Büro bestätigen'); office.type = 'button';
                        office.addEventListener('click', event => officeStep([row], 'tage', event.currentTarget));
                        item.append(office);
                    } else {
                        const hasReceipts = (row.receipts || []).length > 0;
                        const office = el('button', 'button-quiet pay-office-confirm', hasReceipts ? `Belege da (${(row.receipts || []).length}) – vom Büro` : 'Keine Belege – vom Büro'); office.type = 'button';
                        office.addEventListener('click', event => officeStep([row], hasReceipts ? 'belege' : 'keine_belege', event.currentTarget));
                        item.append(office);
                    }
                    list.append(item);
                });
                card.append(list);
                const bulk = el('button', 'button-secondary pay-office-bulk', `Alle Offenen vom Büro bestätigen (${open.length})`); bulk.type = 'button'; bulk.id = stage === 'tage' ? 'payOfficeAllDays' : 'payOfficeAllReceipts';
                bulk.addEventListener('click', event => officeStep(open, stage === 'tage' ? 'tage' : 'alles', event.currentTarget));
                card.append(bulk, el('p', 'field-hint', 'Für Personen, die nicht reagieren oder deren Tage du selbst eingetragen hast: Das Büro bestätigt den Schritt – es geht ohne ihre Bestätigung weiter, in der App steht dann „vom Büro bestätigt“.'));
            }
            if (stage === 'belege') {
                const none = rows.filter(row => row.check?.no_receipts);
                if (none.length) card.append(el('p', 'fleet-footnote', `„Keine Parkbelege“ (0 €): ${none.map(row => row.name).join(', ')}`));
            }
            return card;
        };
        box.append(
            stageBox('tage', 1, 'Jede Person bestätigt in der App ihre Arbeitstage des Monats – oder meldet beim Tag, was nicht stimmt (Tag fehlt, Sondertag, falsch gerechnet). Geht schon am letzten Tag des Monats.'),
            stageBox('belege', 2, 'Belegblatt scannen – oder „Keine Parkbelege“ antippen (dann 0 €). Erst senden, wenn die Tage-Prüfung raus ist.')
        );
        if (carried.length) box.append(el('p', 'pay-check-carried', `Aus dem Vormonat hierher verschoben: ${carried.map(item => item.person_name).join(', ')} – ihre Tage und Belege des Vormonats bitte bei der Person als Bemerkung aufnehmen.`));
        if (emptyPeople.length) box.append(el('p', 'fleet-footnote', `Nicht in der Endliste (in diesem Monat keine Arbeitstage, Belege oder Sondertage): ${emptyPeople.map(row => row.name).join(', ')}.`));
    }

    // Eine Runde senden: Nachricht in der App + Mitteilung aufs Handy – nur an die, die den Schritt noch nicht erledigt haben.
    async function sendStage(stage, button) {
        const range = Abrechnung.monthRange(month);
        const deadline = deadlineOf();
        const info = STAGE[stage];
        const open = stageOpen(stage);
        if (!open.length) { showToast('Alle haben diesen Schritt schon erledigt.', 'info'); return; }
        const text = stage === 'tage'
            ? `${info.title} ${range.label}: Bitte bis ${Frist.label(deadline)} in der App unter „Abrechnung“ deine Arbeitstage prüfen und bestätigen. Stimmt ein Tag nicht (Tag fehlt, Sondertag, falsch gerechnet), tippe beim Tag auf „Stimmt nicht“.`
            : `${info.title} ${range.label}: Bitte bis ${Frist.label(deadline)} alle Parkbelege des Monats auf das Belegblatt kleben und in der App scannen – oder „Keine Parkbelege“ antippen, wenn du keine hast.`;
        const ok = await confirmDialog(`${range.label} · ${info.title}: Nachricht an ${open.length} ${open.length === 1 ? 'Person' : 'Personen'} senden?\n\n„${text}“`, 'Nachricht senden');
        if (!ok) return;
        button.disabled = true;
        const ids = open.map(row => row.profileId);
        const message = await client.from('tt_messages').insert({ sender_name: profile.full_name || 'Einsatzleitung', audience: 'einzeln', recipient_ids: ids, body: text });
        if (message.error) { showToast(TerminCloud.germanError(message.error), 'error'); button.disabled = false; return; }
        const now = new Date().toISOString();
        const fields = stage === 'tage'
            ? { month, daily_rate: rate, check_date: checkDate || null, deadline, days_sent_at: now, days_sent_by: profile.full_name || '', reminder_sent_at: monthInfo?.reminder_sent_at || now, reminder_sent_by: monthInfo?.reminder_sent_by || profile.full_name || '' }
            : { month, daily_rate: rate, check_date: checkDate || null, deadline, receipts_sent_at: now, receipts_sent_by: profile.full_name || '' };
        let saved = await client.from('tt_payroll_months').upsert(fields, { onConflict: 'month' });
        if (saved.error && /days_sent|receipts_sent/i.test(saved.error.message || '')) {
            // Ohne Update 75: wenigstens „Prüfung gestartet“ merken.
            saved = await client.from('tt_payroll_months').upsert({ month, daily_rate: rate, check_date: checkDate || null, deadline, reminder_sent_at: now, reminder_sent_by: profile.full_name || '' }, { onConflict: 'month' });
            if (!saved.error) showToast('Hinweis: Für die zwei Runden fehlt noch Update 75 in der Datenbank.', 'info');
        }
        if (saved.error) { showToast(TerminCloud.germanError(saved.error), 'error'); button.disabled = false; return; }
        const sent = await TerminCloud.callFunction({ action: 'notify', audience: 'einzeln', recipientIds: ids, title: `${info.title} ${range.label}`, body: stage === 'tage' ? `Bitte bis ${Frist.shortLabel(deadline)}: Arbeitstage prüfen und bestätigen.` : `Bitte bis ${Frist.shortLabel(deadline)}: Belegblatt scannen – oder „Keine Parkbelege“ antippen.`, page: info.page });
        showToast(sent.ok ? `${info.title}: Nachricht an ${ids.length} ${ids.length === 1 ? 'Person' : 'Personen'} gesendet${sent.data?.sent ? ` · ${sent.data.sent} aufs Handy` : ''}.` : `Nachricht in der App gespeichert – Handy-Mitteilung nicht gesendet: ${sent.reason}`, 'success');
        await refresh();
        window.refreshCloudInbox?.();
    }
    // Erinnerung an einzelne Personen – genau mit dem Schritt, der fehlt; ein Tipp auf die Mitteilung öffnet diesen Schritt in der App.
    async function remindPeople(ids, button, stage = '') {
        if (button) button.disabled = true;
        const range = Abrechnung.monthRange(month);
        const rows = checkRows().filter(row => ids.includes(row.profileId));
        const which = stage || (rows.length && rows.every(row => stageDone(row, 'tage')) ? 'belege' : 'tage');
        const info = STAGE[which];
        const sent = await TerminCloud.callFunction({ action: 'notify', audience: 'einzeln', recipientIds: ids, title: `Erinnerung: ${info.title} ${range.label}`, body: which === 'tage' ? `Deine Arbeitstage sind noch nicht bestätigt – Frist ${Frist.shortLabel(deadlineOf())}. Tippe hier, dann bist du direkt beim richtigen Schritt.` : `Deine Parkbelege fehlen noch – Belegblatt scannen oder „Keine Parkbelege“ antippen. Frist ${Frist.shortLabel(deadlineOf())}.`, page: info.page });
        showToast(sent.ok ? (sent.data?.sent ? `Erinnerung (${info.short}) an ${sent.data.sent} ${sent.data.sent === 1 ? 'Person' : 'Personen'} gesendet.` : 'Niemand hat Mitteilungen eingeschaltet – bitte anrufen oder schreiben.') : `Erinnerung nicht gesendet: ${sent.reason}`, sent.ok && sent.data?.sent ? 'success' : 'info');
        if (button) button.disabled = false;
    }
    // Schritt 6: Wer ist fertig, wer fehlt – mit Prozent.
    function renderCloseBox() {
        const box = $('payCloseBox');
        if (!box) return;
        box.replaceChildren();
        const rows = checkRows();
        const done = rows.filter(personDone);
        const open = rows.filter(row => !personDone(row));
        box.append(progressBar(done.length, rows.length));
        const pending = done.filter(row => row.check?.status === 'rückmeldung');
        if (pending.length) { const warn = el('p', 'payroll-check', `${pending.length} ${pending.length === 1 ? 'Person hat' : 'Personen haben'} bestätigt, aber mit Rückmeldung – bitte in Schritt 5 klären, dann zählt die Endliste sie als geprüft: ${pending.map(row => row.name).join(', ')}.`); warn.dataset.kind = 'warn'; box.append(warn); }
        const lists = el('div', 'pay-close-lists');
        const column = (title, items, render) => {
            const col = el('section', 'pay-close-col');
            col.append(el('h4', null, `${title} (${items.length})`));
            const ul = el('ul', 'pay-stage-list');
            if (!items.length) ul.append(el('li', 'pay-stage-empty', title.startsWith('Fertig') ? 'Noch niemand.' : 'Niemand – alle fertig ✓'));
            items.forEach(row => ul.append(render(row)));
            col.append(ul);
            return col;
        };
        lists.append(
            column('Fertig – bestätigt', done, row => { const item = el('li'); const text = el('span'); const openFb = (row.check?.feedback || []).filter(f => !f.done).length; text.append(el('strong', null, row.name), el('small', null, row.check?.status === 'erledigt' ? `vom Büro abgeschlossen${row.check.decided_by ? ` (${row.check.decided_by})` : ''}` : `bestätigt am ${stampShort(row.check?.confirmed_at)}${byOffice(row, 'tage') || byOffice(row, 'belege') ? ` · vom Büro (${byOffice(row, 'tage') || byOffice(row, 'belege')})` : ''}${row.check?.no_receipts ? ' · keine Parkbelege' : ''}${openFb ? ` · ${openFb} ${openFb === 1 ? 'Rückmeldung' : 'Rückmeldungen'} offen (Schritt 5)` : ''}`)); item.append(text); item.dataset.state = openFb ? 'offen' : 'fertig'; return item; }),
            column('Fehlt noch', open, row => {
                const item = el('li'); item.dataset.state = 'offen';
                const text = el('span'); text.append(el('strong', null, row.name), el('small', null, row.check?.status === 'nächster_monat' ? 'in den nächsten Monat verschoben' : missingText(row)));
                item.append(text);
                if (row.check?.status !== 'nächster_monat') {
                    const remind = el('button', 'button-quiet', 'Erinnern'); remind.type = 'button'; remind.addEventListener('click', event => remindPeople([row.profileId], event.currentTarget)); item.append(remind);
                    const office = el('button', 'button-quiet pay-office-confirm', 'Vom Büro bestätigen'); office.type = 'button'; office.addEventListener('click', event => officeStep([row], 'alles', event.currentTarget)); item.append(office);
                }
                return item;
            })
        );
        box.append(lists);
        const openForOffice = open.filter(row => row.check?.status !== 'nächster_monat');
        if (openForOffice.length) {
            const bulk = el('button', 'button-secondary pay-office-bulk', `Alle Offenen vom Büro bestätigen (${openForOffice.length})`); bulk.type = 'button'; bulk.id = 'payOfficeAll';
            bulk.addEventListener('click', event => officeStep(openForOffice, 'alles', event.currentTarget));
            box.append(bulk, el('p', 'field-hint', 'Damit geht es ohne die Bestätigung dieser Personen weiter: Tage gelten als bestätigt, Parkbelege wie eingereicht (keine Belege → 0 €). In der App steht bei ihnen „vom Büro bestätigt“.'));
        }
        const noAccount = result.rows.filter(row => !row.profileId);
        if (noAccount.length) box.append(el('p', 'fleet-footnote', `Ohne Portal-Konto – trägst du selbst ein, gelten ohne Bestätigung als geprüft: ${noAccount.map(row => row.name).join(', ')}`));
    }
    // Entscheidung des Büros: Prüfung abschließen ('erledigt') oder in den nächsten Monat verschieben ('nächster_monat'), zurückholen ('offen').
    async function decideCheck(row, status, note = '') {
        const existing = row.check;
        const fields = { status, office_note: note || existing?.office_note || '', decided_at: new Date().toISOString(), decided_by: profile.full_name || '', updated_at: new Date().toISOString() };
        const { error } = existing
            ? await client.from('tt_month_checks').update(fields).eq('id', existing.id)
            : await client.from('tt_month_checks').insert({ month, profile_id: row.profileId, person_name: row.name, feedback: [], ...fields });
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return false; }
        return true;
    }
    async function markFeedback(row, index, done) {
        const feedback = Array.isArray(row.check?.feedback) ? row.check.feedback.map((item, position) => position === index ? { ...item, done } : item) : [];
        const { error } = await client.from('tt_month_checks').update({ feedback, updated_at: new Date().toISOString() }).eq('id', row.check.id);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        row.check.feedback = feedback;
        render();
    }
    const FEEDBACK_KIND = { fehlt: 'Tag fehlt', sondertag: 'Sondertag', falsch: 'Falsch gerechnet / anderes' };

    // ---------- Endliste ----------
    async function savePayroll(name, changes) {
        const existing = payroll.find(item => Abrechnung.key(item.person_name) === Abrechnung.key(name));
        const row = { month, person_name: existing?.person_name || name, full_name: existing?.full_name || '', workdays: existing?.workdays ?? null, status: existing?.status || '', remark: existing?.remark || '', profile_id: existing?.profile_id ?? null, ...changes };
        const { error } = await client.from('tt_payroll').upsert(row, { onConflict: 'month,person_name' });
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return false; }
        if (existing) Object.assign(existing, row); else payroll.push(row);
        render();
        return true;
    }

    // Eine ausgeblendete Person wieder in die Endliste holen (ihre Angaben waren nie gelöscht).
    async function showAgain(name) {
        const entry = payroll.find(item => item.person_name === name);
        if (!entry) return;
        const empty = entry.workdays == null && !entry.remark && !entry.profile_id && !entry.full_name;
        const { error } = empty ? await client.from('tt_payroll').delete().eq('month', month).eq('person_name', name)
            : await client.from('tt_payroll').update({ status: '' }).eq('month', month).eq('person_name', name);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        showToast(`${name} steht wieder in der Endliste.`, 'success');
        await refresh();
    }

    // Stand im Portal: [Text, Farbe des Schilds]
    function portalState(row) {
        const statement = row.statement;
        if (!row.profileId) return ['kein Portal-Konto', 'bekannt'];
        // Nach dem Abschluss zählt der Stand der Abrechnung im Portal; vorher der Stand der Monatsprüfung (R117).
        if (statement) {
            if (statement.response === 'einwand') return ['Korrektur angefragt', 'offen'];
            return statement.response === 'bestätigt' ? ['abgeschlossen ✓', 'erledigt'] : ['Abrechnung gesendet – wartet', 'in Arbeit'];
        }
        const state = Abrechnung.checkState(row, { reminderSent: reminderSent(), over: deadlineOver() });
        return [state.text, state.kind];
    }
    const isClosed = row => Boolean(row.statement);
    // Gesendet wird erst am Monatsende – vorher nur nach ausdrücklicher Rückfrage.
    const monthOver = () => { const now = new Date(); const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; return today >= Abrechnung.monthRange(month).end; };
    const earlyText = () => { const range = Abrechnung.monthRange(month); return `${range.label} läuft noch bis ${Abrechnung.longDate(range.end)}. Die Abrechnung geht normalerweise erst am letzten Tag des Monats an die Dolmetscher.\n\nTrotzdem jetzt schon senden?`; };
    const weekday = iso => new Date(`${iso}T00:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
    const todayIso = () => { const now = new Date(); return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`; };

    function statementLine(term, value, total) {
        const line = el('div', `statement-line${total ? ' is-total' : ''}`);
        line.append(el('span', null, term), el('span', null, value));
        return line;
    }

    // ---------- Zusätzliche Arbeitstage (Update 43) ----------
    function actionButton(text, className, onClick) { const node = el('button', className, text); node.type = 'button'; node.addEventListener('click', onClick); return node; }
    let extraDayRow = null;
    function openExtraDay(row) {
        if (!extraDaysReady) { showToast('Dafür fehlt noch ein Datenbank-Update (Update 43). Bitte supabase/update-43.sql im SQL Editor ausführen.', 'error'); return; }
        extraDayRow = row;
        const range = Abrechnung.monthRange(month);
        $('extraDayInfo').textContent = `${row.name} · ${range.label}`;
        $('extraDayDate').min = range.start; $('extraDayDate').max = range.end; $('extraDayDate').value = '';
        $('extraDayNote').value = '';
        $('extraDayDialog').showModal();
        $('extraDayDate').focus();
    }
    $('extraDayCancel')?.addEventListener('click', () => $('extraDayDialog').close());
    $('extraDayForm')?.addEventListener('submit', async event => {
        event.preventDefault();
        const date = $('extraDayDate').value;
        if (!date) { showToast('Bitte das Datum wählen.', 'error'); $('extraDayDate').focus(); return; }
        if (!extraDayRow) return;
        $('extraDaySave').disabled = true;
        const { error } = await client.from('tt_extra_days').insert({ date, person_name: extraDayRow.name, profile_id: extraDayRow.profileId || null, note: $('extraDayNote').value.trim(), source: 'büro', status: 'bestätigt' });
        $('extraDaySave').disabled = false;
        if (error) { showToast(/schon einen Eintrag/.test(error.message || '') ? 'Für diesen Tag gibt es schon einen Eintrag bei dieser Person.' : TerminCloud.germanError(error), 'error'); return; }
        $('extraDayDialog').close();
        showToast(`${Abrechnung.longDate(date)} als Arbeitstag für ${extraDayRow.name} eingetragen.`, 'success');
        await refresh();
    });
    async function decideExtraDay(item, status) {
        let officeNote = '';
        if (status === 'abgelehnt') { officeNote = await askReply({ name: item.person_name, statement: { response_note: item.note } }, 'Warum zählt der Tag nicht? (die Person sieht das)'); if (officeNote === null) return; }
        const { error } = await client.from('tt_extra_days').update({ status, office_note: officeNote || '' }).eq('id', item.id);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        showToast(status === 'bestätigt' ? `${Abrechnung.longDate(item.date)} zählt jetzt als Arbeitstag für ${item.person_name}.` : `${Abrechnung.longDate(item.date)} für ${item.person_name} abgelehnt.`, 'success');
        await refresh();
        window.refreshCloudInbox?.();
    }
    async function removeExtraDay(item) {
        if (!await confirmDialog(`Den ${item.status === 'gemeldet' ? 'gemeldeten' : 'zusätzlichen'} Tag ${Abrechnung.longDate(item.date)} bei ${item.person_name} entfernen?${item.status === 'bestätigt' ? '\n\nEr zählt danach nicht mehr.' : ''}`, 'Entfernen')) return;
        const { error } = await client.from('tt_extra_days').delete().eq('id', item.id);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        await refresh();
        window.refreshCloudInbox?.();
    }

    // ---------- R107: Kalender je Person ----------
    // Grün = Termin beendet (zählt von selbst). Blau = vom Büro eingetragener Tag (Klick entfernt ihn). Gelb = vom Dolmetscher
    // gemeldet, noch zu prüfen. Stern = Sondertag mit Betrag. Leerer Tag: Klick trägt ihn als Arbeitstag ein.
    // Schalter „Sondertag“: Klick auf einen Tag öffnet Betrag und Grund; ein vorhandener Sondertag lässt sich ändern oder entfernen.
    const calendarMode = new Map();   // je Person: 'day' | 'special'
    function buildCalendar(row, { days, specialByDate, extraByDate }) {
        const id = Abrechnung.key(row.name);
        const range = Abrechnung.monthRange(month);
        const [year, monthNumber] = month.split('-').map(Number);
        const daysInMonth = new Date(year, monthNumber, 0).getDate();
        const firstWeekday = (new Date(year, monthNumber - 1, 1).getDay() + 6) % 7;   // Montag = 0
        const today = todayIso();
        const mode = calendarMode.get(id) || 'day';
        const wrap = el('div', 'pay-calendar');
        wrap.dataset.mode = mode;
        wrap.dataset.person = id;
        const head = el('div', 'pay-calendar-head');
        head.append(el('strong', null, range.label));
        const modes = el('div', 'view-switch pay-calendar-modes');
        modes.setAttribute('role', 'group'); modes.setAttribute('aria-label', 'Was ein Klick auf einen Tag macht');
        [['day', 'Arbeitstag'], ['special', 'Sondertag €']].forEach(([value, label]) => {
            const button = el('button', null, label); button.type = 'button'; button.dataset.calendarMode = value;
            button.setAttribute('aria-pressed', String(value === mode));
            button.addEventListener('click', () => { calendarMode.set(id, value); renderList(); });
            modes.append(button);
        });
        head.append(modes);
        wrap.append(head);
        const grid = el('div', 'pay-calendar-grid');
        ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'].forEach(name => grid.append(el('span', 'pay-calendar-weekday', name)));
        for (let i = 0; i < firstWeekday; i++) grid.append(el('span', 'pay-calendar-empty'));
        for (let dayNumber = 1; dayNumber <= daysInMonth; dayNumber++) {
            const date = `${month}-${String(dayNumber).padStart(2, '0')}`;
            const day = days.find(item => item.date === date) || { done: [], open: [] };
            const special = specialByDate.get(date);
            const extra = extraByDate.get(date);
            const auto = day.done.length > 0;
            const cell = el('button', 'pay-calendar-day'); cell.type = 'button'; cell.dataset.date = date;
            const weekendDay = [5, 6].includes((firstWeekday + dayNumber - 1) % 7);
            if (weekendDay) cell.classList.add('is-weekend');
            if (date > today) cell.classList.add('is-future');
            if (auto) cell.classList.add('is-auto');
            else if (extra?.status === 'bestätigt') cell.classList.add('is-extra');
            else if (extra?.status === 'gemeldet') cell.classList.add('is-wait');
            else if (extra?.status === 'abgelehnt') cell.classList.add('is-no');
            else if (day.open.length) cell.classList.add('is-open');
            if (special) cell.classList.add('is-special');
            cell.append(el('span', 'pay-calendar-num', String(dayNumber)));
            if (special) cell.append(el('span', 'pay-calendar-amount', euro(special.amount)));
            cell.title = [auto ? `Termin beendet: ${day.done.join(' · ')}` : extra ? (extra.status === 'bestätigt' ? 'Zusätzlicher Arbeitstag (Büro) – Klick entfernt ihn' : extra.status === 'gemeldet' ? 'Vom Dolmetscher gemeldet – unten bestätigen oder ablehnen' : 'Abgelehnt') : day.open.length ? 'Termin geplant, noch nicht beendet' : 'Klick: als Arbeitstag eintragen', special ? `Sondertag ${euro(special.amount)}${special.job ? ` · ${special.job}` : ''}` : ''].filter(Boolean).join(' — ');
            cell.addEventListener('click', () => onCalendarClick(row, { date, auto, extra, special, mode: calendarMode.get(id) || 'day' }));
            grid.append(cell);
        }
        wrap.append(grid);
        const legend = el('p', 'pay-calendar-legend');
        legend.innerHTML = '<i class="is-auto"></i> Termin beendet · <i class="is-extra"></i> vom Büro eingetragen · <i class="is-wait"></i> gemeldet · <i class="is-special"></i> Sondertag · Klick auf einen leeren Tag trägt ihn ein, Klick auf einen blauen entfernt ihn.';
        wrap.append(legend);
        return wrap;
    }
    async function onCalendarClick(row, { date, auto, extra, special, mode }) {
        if (mode === 'special') { await quickSpecialDay(row, date, special, { hasWorkday: auto || extra?.status === 'bestätigt' }); return; }
        if (auto) { showToast('Dieser Tag zählt schon von selbst (Termin beendet).', 'info'); return; }
        if (extra) {
            if (extra.status === 'gemeldet') { showToast('Diesen Tag hat der Dolmetscher gemeldet – bitte unten in der Liste bestätigen oder ablehnen.', 'info'); return; }
            await removeExtraDay(extra); return;
        }
        if (!extraDaysReady) { showToast('Dafür fehlt noch ein Datenbank-Update (Update 43). Bitte supabase/update-43.sql im SQL Editor ausführen.', 'error'); return; }
        const { error } = await client.from('tt_extra_days').insert({ date, person_name: row.name, profile_id: row.profileId || null, note: '', source: 'büro', status: 'bestätigt', created_by: profile?.full_name || 'Büro' });
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        showToast(`${Abrechnung.longDate(date)} als Arbeitstag für ${row.name} eingetragen.`, 'success');
        await refresh();
    }
    // Sondertag direkt aus dem Kalender: Betrag und Grund – vorhandener Sondertag lässt sich ändern oder entfernen.
    function quickSpecialDay(row, date, existing, { hasWorkday = true } = {}) {
        return new Promise(resolve => {
            const dialog = el('dialog', 'confirm-dialog special-quick');
            dialog.setAttribute('aria-labelledby', 'specialQuickTitle');
            const title = el('h2', null, existing ? 'Sondertag ändern' : 'Sondertag eintragen'); title.id = 'specialQuickTitle';
            const info = el('p', 'field-hint', `${row.name} · ${Abrechnung.longDate(date)} – der Betrag ersetzt an diesem Tag den Tagessatz (${euro(rate)}).`);
            const amountLabel = el('label', 'field-label', 'Betrag (€)'); amountLabel.htmlFor = 'specialQuickAmount';
            const amount = el('input'); amount.type = 'number'; amount.id = 'specialQuickAmount'; amount.min = '0'; amount.step = '0.01'; amount.required = true; amount.value = existing ? String(existing.amount) : '';
            const jobLabel = el('label', 'field-label', 'Grund / Einsatz'); jobLabel.htmlFor = 'specialQuickJob';
            const job = el('input'); job.type = 'text'; job.id = 'specialQuickJob'; job.maxLength = 160; job.placeholder = 'zum Beispiel: Flughafen Frankfurt, Abflug 21:55'; job.value = existing?.job || '';
            const countsLabel = el('label', 'field-label', 'Zählt'); countsLabel.htmlFor = 'specialQuickCounts';
            const counts = el('select'); counts.id = 'specialQuickCounts';
            [['Ja', 'Ja – wird so gerechnet'], ['prüfen', 'prüfen – noch offen'], ['Nein', 'Nein – zählt nicht']].forEach(([value, text]) => { const option = el('option', null, text); option.value = value; counts.append(option); });
            counts.value = existing?.counts || 'Ja';
            const status = el('p', 'gate-sheet-status'); status.setAttribute('role', 'alert');
            const buttons = el('div', 'modal-buttons');
            const cancel = el('button', 'button-secondary', 'Abbrechen'); cancel.type = 'button';
            const ok = el('button', 'button-primary', existing ? 'Speichern' : 'Sondertag eintragen'); ok.type = 'button';
            buttons.append(cancel, ok);
            if (existing && existing.id) { const remove = el('button', 'button-quiet-danger', 'Sondertag entfernen'); remove.type = 'button'; buttons.prepend(remove); remove.addEventListener('click', async () => { const { error } = await client.from('tt_special_days').delete().eq('id', existing.id); if (error) { status.textContent = TerminCloud.germanError(error); return; } finish(true); showToast('Sondertag entfernt.', 'success'); await refresh(); }); }
            dialog.append(title, info, amountLabel, amount, jobLabel, job, countsLabel, counts, status, buttons);
            document.body.append(dialog);
            const finish = result => { dialog.close(); dialog.remove(); resolve(result); };
            cancel.addEventListener('click', () => finish(false));
            dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
            ok.addEventListener('click', async () => {
                const value = Number(amount.value);
                if (!(value > 0)) { status.textContent = 'Bitte den Betrag eintragen.'; amount.focus(); return; }
                ok.disabled = true;
                const rowData = { person_name: row.name, date, job: job.value.trim(), amount: value, counts: counts.value, hint: '' };
                const { error } = existing && existing.id
                    ? await client.from('tt_special_days').update(rowData).eq('id', existing.id)
                    : await client.from('tt_special_days').insert({ ...rowData, source: 'manuell' });
                // Ein Sondertag ist auch ein Arbeitstag: Fehlt der Tag noch, wird er mit eingetragen (sonst würde er vom Tagessatz abgezogen).
                if (!error && !existing && !hasWorkday && extraDaysReady) await client.from('tt_extra_days').insert({ date, person_name: row.name, profile_id: row.profileId || null, note: 'Sondertag', source: 'büro', status: 'bestätigt', created_by: profile?.full_name || 'Büro' });
                ok.disabled = false;
                if (error) { status.textContent = TerminCloud.germanError(error); return; }
                finish(true);
                showToast(existing ? 'Sondertag geändert.' : `Sondertag ${euro(value)} am ${Abrechnung.longDate(date)} für ${row.name} eingetragen.`, 'success');
                await refresh();
            });
            dialog.showModal();
            amount.focus();
        });
    }

    function payBox(title, ...nodes) {
        const box = el('section', 'pay-box');
        box.append(el('h3', null, title), ...nodes);
        return box;
    }

    function tabLink(text, target) {
        const button = el('button', 'button-quiet pay-link', text);
        button.type = 'button';
        button.addEventListener('click', () => { tab = target; render(); });
        return button;
    }

    // Alles zu einer Person: Rechnung, die einzelnen Tage mit ihren Terminen, Belege, Einstellungen und Aktionen.
    function personDetail(row) {
        const id = Abrechnung.key(row.name);
        const detail = el('div', 'pay-detail');
        const grid = el('div', 'pay-detail-grid');

        // 1 · Rechnung
        const normal = row.workdays == null ? null : row.workdays - row.specialCount;
        const bill = payBox('Rechnung',
            statementLine(`Normale Tage × ${euro(rate)}`, normal == null ? '–' : `${normal} ${normal === 1 ? 'Tag' : 'Tage'} = ${euro(normal * rate)}`),
            ...row.special.filter(item => item.counts !== 'Nein').map(item => statementLine(`Sondertag ${Abrechnung.shortDate(item.date)}${item.job ? ` · ${item.job}` : ''}`, `${euro(item.amount)}${item.counts === 'prüfen' ? ' (prüfen)' : ''}`)),
            statementLine('Salary', row.salary == null ? '–' : euro(row.salary)),
            statementLine(`Belege (${row.receiptCount})`, euro(row.receiptSum)),
            statementLine('Gesamt', row.total == null ? '–' : euro(row.total), true));

        // 2 · Arbeitstage mit den Terminen des Tages
        const days = dayJobs.get(id) || [];
        const specialByDate = new Map(row.special.filter(item => item.counts !== 'Nein').map(item => [item.date, item]));
        // Zusätzliche Arbeitstage dieser Person (Update 43): bestätigt zählt, gemeldet wartet, abgelehnt zählt nicht.
        const ownExtra = extraDays.filter(item => Abrechnung.key(item.person_name) === id || (row.profileId && item.profile_id === row.profileId));
        const extraByDate = new Map(ownExtra.map(item => [item.date, item]));
        const dates = [...new Set([...days.map(day => day.date), ...specialByDate.keys(), ...extraByDate.keys()])].sort();
        const dayList = el('ul', 'pay-days');
        const today = todayIso();
        dates.forEach(date => {
            const day = days.find(item => item.date === date) || { done: [], open: [] };
            const special = specialByDate.get(date);
            const extra = extraByDate.get(date);
            const counts = day.done.length > 0 || extra?.status === 'bestätigt';
            const item = el('li', counts ? 'pay-day' : special ? 'pay-day is-special-only' : 'pay-day is-open');
            if (extra) item.dataset.extra = extra.status;
            item.append(el('span', 'pay-day-date', weekday(date)));
            const extraText = extra ? `${extra.source === 'dolmetscher' ? `Fehlender Tag, gemeldet von ${extra.person_name}` : `Zusätzlicher Tag, eingetragen von ${extra.created_by || 'Büro'}`}${extra.note ? ` – „${extra.note}“` : ''}` : '';
            const what = el('span', 'pay-day-jobs', (day.done.length ? day.done : day.open.length ? day.open : extra ? [extraText] : [special?.job || 'Sondertag']).join('  ·  '));
            item.append(what);
            if (special) item.append(el('span', 'pay-chip is-special', `Sondertag ${euro(special.amount)}`));
            if (!counts && day.open.length) item.append(el('span', 'pay-chip', date > today ? 'geplant' : 'nicht beendet – zählt noch nicht'));
            if (extra) {
                const chip = el('span', `pay-chip is-extra is-${extra.status === 'bestätigt' ? 'ok' : extra.status === 'gemeldet' ? 'wait' : 'no'}`, extra.status === 'bestätigt' ? `zählt · bestätigt von ${extra.decided_by || 'Büro'}` : extra.status === 'gemeldet' ? 'gemeldet – bitte prüfen' : `abgelehnt${extra.office_note ? ` – „${extra.office_note}“` : ''}`);
                item.append(chip);
                const actions = el('span', 'pay-day-actions');
                if (extra.status === 'gemeldet') {
                    actions.append(actionButton('Bestätigen', 'button-primary', () => decideExtraDay(extra, 'bestätigt')), actionButton('Ablehnen', 'button-quiet-danger', () => decideExtraDay(extra, 'abgelehnt')));
                } else if (extra.status === 'bestätigt' && extra.source === 'dolmetscher') {
                    actions.append(actionButton('Doch ablehnen', 'button-quiet', () => decideExtraDay(extra, 'abgelehnt')));
                } else if (extra.status === 'abgelehnt') {
                    actions.append(actionButton('Doch bestätigen', 'button-quiet', () => decideExtraDay(extra, 'bestätigt')));
                }
                actions.append(actionButton('Entfernen', 'button-quiet-danger', () => removeExtraDay(extra)));
                item.append(actions);
            }
            dayList.append(item);
        });
        if (!dates.length) dayList.append(el('li', 'directory-empty', 'In diesem Monat gibt es noch keinen Termin für diese Person.'));
        const counted = row.workdaysAuto ?? 0;
        const extraCount = ownExtra.filter(item => item.status === 'bestätigt').length;
        const dayNote = el('p', 'pay-hint', row.workdaysManual != null
            ? `Von Hand eingetragen: ${row.workdaysManual} ${row.workdaysManual === 1 ? 'Tag' : 'Tage'} – das gilt. Aus den beendeten Terminen${extraCount ? ' und Zusatztagen' : ''} wären es ${counted}.`
            : `Jeder Tag mit einem beendeten Termin zählt von selbst${extraCount ? ` – dazu ${extraCount} ${extraCount === 1 ? 'zusätzlicher Tag' : 'zusätzliche Tage'}` : ''}: ${counted} ${counted === 1 ? 'Tag' : 'Tage'}.`);
        const addDay = el('button', 'button-quiet pay-link pay-extra-add', '+ Arbeitstag hinzufügen');
        addDay.type = 'button';
        addDay.addEventListener('click', () => openExtraDay(row));
        const dayLinks = el('div', 'pay-links');
        dayLinks.append(addDay, tabLink('Sondertag eintragen oder ändern', 'special'));
        // R107: Kalender – Tage anklicken statt Datum tippen (für Personen ohne App trägt das Büro so den ganzen Monat ein).
        const calendar = buildCalendar(row, { days, specialByDate, extraByDate });
        const dayBox = payBox(`Arbeitstage (${row.workdays ?? '–'})`, dayNote, dayList, dayLinks);

        // 3 · Belege
        const receiptList = el('ul', 'pay-days');
        row.receipts.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach(item => {
            const line = el('li', 'pay-day');
            line.append(el('span', 'pay-day-date', weekday(item.date)), el('span', 'pay-day-jobs', [item.place || item.kind, item.status === 'eingereicht' ? 'noch nicht geprüft' : ''].filter(Boolean).join(' · ')), el('span', 'pay-day-amount', euro(item.amount)));
            receiptList.append(line);
        });
        if (!row.receipts.length) receiptList.append(el('li', 'directory-empty', 'Keine Belege in diesem Monat.'));
        const receiptBox = payBox(`Belege (${row.receiptCount})`, receiptList, tabLink('Belege prüfen oder ändern', 'receipts'));

        // 4 · Einstellungen: Arbeitstage von Hand, Bemerkung, Portal-Konto
        const daysField = el('label', 'pay-field');
        const daysInput = el('input');
        daysInput.type = 'number';
        daysInput.min = '0';
        daysInput.step = '1';
        daysInput.className = 'payroll-days';
        daysInput.value = row.workdaysManual ?? '';
        daysInput.placeholder = row.workdaysAuto != null ? `${row.workdaysAuto} (von selbst)` : '–';
        daysInput.setAttribute('aria-label', `Arbeitstage für ${row.name}`);
        daysInput.addEventListener('change', () => savePayroll(row.name, { workdays: daysInput.value === '' ? null : Math.max(0, Math.round(Number(daysInput.value))) }));
        daysField.append(el('span', null, 'Arbeitstage von Hand (leer = von selbst zählen)'), daysInput);
        const remarkField = el('label', 'pay-field');
        const remark = el('input');
        remark.type = 'text';
        remark.maxLength = 200;
        remark.value = row.remark;
        remark.setAttribute('aria-label', `Bemerkung für ${row.name}`);
        remark.addEventListener('change', () => savePayroll(row.name, { remark: remark.value.trim() }));
        remarkField.append(el('span', null, 'Bemerkung'), remark);
        const portalField = el('div', 'pay-field payroll-portal');
        const account = el('select');
        account.setAttribute('aria-label', `Portal-Konto für ${row.name}`);
        account.append(...[{ id: '', full_name: 'kein Konto' }, ...profiles.filter(item => item.active && item.role === 'dolmetscher')].map(item => {
            const option = el('option', null, item.full_name || '(ohne Namen)');
            option.value = item.id;
            return option;
        }));
        account.value = row.profileId || '';
        account.addEventListener('change', () => savePayroll(row.name, { profile_id: account.value || null }));
        const [stateText, stateKind] = portalState(row);
        const state = el('span', 'status-pill', stateText);
        state.dataset.status = stateKind;
        if (row.statement?.response_note) state.title = row.statement.response_note;
        portalField.append(el('span', null, 'Portal-Konto'), account, state);
        if (row.statement?.response === 'einwand') portalField.append(el('small', 'payroll-sub payroll-objection', `„${row.statement.response_note}“`));
        if (row.changedSince) portalField.append(el('small', 'payroll-sub payroll-changed', 'Seit dem Senden haben sich die Zahlen geändert – mit „Neu senden“ bekommt die Person den neuen Stand.'));
        // R139: Arbeitstage dieser Person – schon hier vom Büro bestätigen (ohne auf die Person zu warten).
        if (row.profileId && !['erledigt', 'nächster_monat'].includes(row.check?.status || '')) {
            const daysLine = el('small', 'payroll-sub pay-days-line');
            if (stageDone(row, 'tage')) {
                daysLine.textContent = `Arbeitstage bestätigt ${stampShort(row.check?.days_confirmed_at || row.check?.confirmed_at)}${byOffice(row, 'tage') ? ` vom Büro (${byOffice(row, 'tage')})` : ' von der Person'} ✓`;
                daysLine.dataset.state = 'ok';
            } else {
                daysLine.textContent = 'Arbeitstage noch nicht bestätigt';
                daysLine.dataset.state = 'offen';
                const office = el('button', 'button-quiet pay-office-confirm', 'Tage bestätigen (Büro)'); office.type = 'button';
                office.addEventListener('click', event => { event.stopPropagation(); officeStep([row], 'tage', event.currentTarget); });
                daysLine.append(' ', office);
            }
            portalField.append(daysLine);
        }
        // R117: Monatsprüfung dieser Person – Stand und Rückmeldungen je Tag.
        if (row.check) {
            const feedback = Array.isArray(row.check.feedback) ? row.check.feedback : [];
            const when = row.check.confirmed_at ? ` am ${new Date(row.check.confirmed_at).toLocaleDateString('de-DE')}` : '';
            const text = { 'bestätigt': `Monat bestätigt${when}`, 'rückmeldung': `Bestätigt mit Rückmeldung${when}`, erledigt: `Prüfung vom Büro abgeschlossen${row.check.decided_by ? ` (${row.check.decided_by})` : ''}`, 'nächster_monat': 'In den nächsten Monat verschoben', offen: 'Noch nicht bestätigt' }[row.check.status] || row.check.status;
            portalField.append(el('small', 'payroll-sub pay-check-note', `Monatsprüfung: ${text}${row.check.office_note ? ` · ${row.check.office_note}` : ''}`));
            feedback.forEach(item => portalField.append(el('small', `payroll-sub pay-feedback${item.done ? ' is-done' : ''}`, `${item.done ? '✓ ' : '• '}${item.date ? Abrechnung.longDate(item.date) : ''} ${FEEDBACK_KIND[item.kind] || item.kind}${item.note ? `: „${item.note}“` : ''}`)));
        }
        const settings = payBox('Einstellungen', daysField, remarkField, portalField);

        // Auf einen Blick: Rechnung, alle Arbeitstage klein nebeneinander, Belege in einer Zeile. Alles Weitere unter „Mehr Details“.
        const glance = el('div', 'pay-glance');
        const chips = el('div', 'pay-daychips');
        dates.forEach(date => {
            const day = days.find(item => item.date === date) || { done: [], open: [] };
            const special = specialByDate.get(date);
            const counts = day.done.length > 0;
            const chip = el('span', `pay-daychip${special ? ' is-special' : ''}${!counts && !special ? ' is-open' : ''}`, `${Abrechnung.shortDate(date)}${special ? ` · ${euro(special.amount)}` : ''}`);
            chip.title = [weekday(date), ...(counts ? day.done : day.open), special ? `Sondertag ${euro(special.amount)}` : '', !counts && day.open.length ? (date > today ? 'geplant' : 'nicht beendet – zählt noch nicht') : ''].filter(Boolean).join(' · ');
            chips.append(chip);
        });
        if (!dates.length) chips.append(el('span', 'pay-hint', 'noch kein Termin in diesem Monat'));
        const receiptChips = el('div', 'pay-daychips');
        row.receipts.slice().sort((a, b) => String(a.date).localeCompare(String(b.date))).forEach(item => {
            const chip = el('span', `pay-daychip is-receipt${item.status === 'eingereicht' ? ' is-open' : ''}`, `${Abrechnung.shortDate(item.date)} · ${euro(item.amount)}`);
            chip.title = [item.place || item.kind, item.status === 'eingereicht' ? 'noch nicht geprüft' : ''].filter(Boolean).join(' · ');
            receiptChips.append(chip);
        });
        const side = el('section', 'pay-box pay-glance-side');
        // R107: statt der Datums-Chips der anklickbare Kalender (die Chips bleiben als Tooltip-Quelle in der Detailliste erhalten).
        side.append(el('h3', null, `Arbeitstage (${row.workdays ?? '–'})`), calendar, el('h3', 'pay-glance-second', `Belege (${row.receiptCount}) · ${euro(row.receiptSum)}`), receiptChips);
        if (!row.receipts.length) receiptChips.append(el('span', 'pay-hint', 'keine'));
        glance.append(bill, side);
        const more = el('button', 'button-secondary fleet-end-button pay-more', moreDetails ? 'Weniger Details' : 'Mehr Details');
        more.type = 'button';
        more.setAttribute('aria-expanded', String(moreDetails));
        more.title = 'Jeder Tag mit seinen Terminen, die einzelnen Belege und die Einstellungen (Arbeitstage von Hand, Bemerkung, Portal-Konto)';
        more.addEventListener('click', () => { moreDetails = !moreDetails; renderList(); });
        grid.hidden = !moreDetails;
        // R141: Ohne Termine in der App (von Hand hinzugefügte Person) stehen die Einstellungen sofort da – sonst findet man das Feld
        // „Arbeitstage von Hand“ nicht, weil es hinter „Mehr Details“ liegt.
        const needsSetup = row.workdaysAuto == null && row.workdaysManual == null;
        if (needsSetup) {
            settings.prepend(el('p', 'field-hint pay-setup-hint', 'Diese Person hat in diesem Monat keine Termine in der App. Trag die Arbeitstage hier von Hand ein – und ordne, falls vorhanden, das Portal-Konto zu.'));
            glance.append(settings);
            grid.append(dayBox, receiptBox);
        } else {
            grid.append(dayBox, receiptBox, settings);
        }

        // Aktionen
        const actionCell = el('div', 'payroll-actions');
        const mainActions = el('div', 'payroll-actions-main');
        const moreActions = el('div', 'payroll-actions-more');
        actionCell.append(mainActions, moreActions);
        const closed = isClosed(row);
        const release = el('button', 'button-primary fleet-end-button', closed ? 'Neu senden' : 'Zum Bestätigen senden');
        release.type = 'button';
        release.title = 'Abrechnung abschließen: Die Person prüft sie im Portal und bestätigt sie';
        release.disabled = !row.profileId || row.salary == null;
        release.addEventListener('click', async () => { if (!monthOver() && !await confirmDialog(earlyText(), 'Trotzdem senden')) return; if (await releaseStatement(row)) { showToast(`Abrechnung für ${row.name} zum Bestätigen gesendet – sie steht jetzt auch im Archiv unter diesem Namen`, 'success'); await refresh(); } });
        mainActions.append(release);
        const why = !row.profileId ? 'Senden geht erst mit Portal-Konto (unter „Einstellungen“).' : row.salary == null ? 'Senden geht erst mit Arbeitstagen.' : '';
        if (why) release.title = why;
        const print = el('button', 'button-secondary fleet-end-button payroll-icon-button');
        print.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 8V4h10v4"/><rect x="4" y="8" width="16" height="8" rx="2"/><path d="M7 14h10v6H7z"/></svg><span>Drucken</span>';
        print.type = 'button';
        print.title = 'Abrechnung der Belege für diese Person drucken';
        print.setAttribute('aria-label', `Abrechnung für ${row.name} drucken`);
        print.addEventListener('click', () => printPerson(row));
        mainActions.append(print);
        // Jede Person lässt sich für diesen Monat aus der Liste nehmen. Steht sie von selbst in der Liste (Konto, Beleg,
        // Sondertag oder Arbeitstag im Archiv), wird sie ausgeblendet und kann unter der Liste wieder eingeblendet werden.
        const existing = payroll.find(item => Abrechnung.key(item.person_name) === id);
        const comesBack = autoNames.has(id);
        const remove = el('button', 'button-secondary fleet-end-button payroll-icon-button payroll-remove');
        remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12M10 11v5M14 11v5"/></svg><span>Entfernen</span>';
        remove.type = 'button';
        remove.title = 'Diese Person für diesen Monat aus der Liste nehmen';
        remove.setAttribute('aria-label', `${row.name} aus der Endliste nehmen`);
        remove.addEventListener('click', async () => {
            const label = Abrechnung.monthRange(month).label;
            const has = [row.workdays ? `${row.workdays} ${row.workdays === 1 ? 'Arbeitstag' : 'Arbeitstage'}` : '', row.receiptCount ? `${row.receiptCount} ${row.receiptCount === 1 ? 'Beleg' : 'Belege'}` : '', row.specialCount ? `${row.specialCount} ${row.specialCount === 1 ? 'Sondertag' : 'Sondertage'}` : ''].filter(Boolean).join(', ');
            const released = row.statement ? `\n\nDie Abrechnung steht schon im Portal – sie wird dabei dort herausgenommen.` : '';
            const text = comesBack
                ? `${row.name} für ${label} aus der Endliste nehmen?${has ? `\n\nFür diesen Monat steht bei dieser Person: ${has}. Das zählt dann nicht mehr in der Endliste mit.` : ''}${released}\n\nNichts wird gelöscht: Unter der Liste kannst du die Person jederzeit wieder einblenden.`
                : `${row.name} für ${label} aus der Endliste löschen (eingetragene Arbeitstage, Bemerkung, Konto-Verknüpfung)?${released}`;
            if (!await confirmDialog(text, 'Entfernen')) return;
            if (row.statement) {
                const { error } = await client.from('tt_statements').delete().eq('month', month).eq('profile_id', row.statement.profile_id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
            }
            const { error } = comesBack
                ? await client.from('tt_payroll').upsert({ month, person_name: existing?.person_name || row.name, full_name: existing?.full_name || '', workdays: existing?.workdays ?? null, remark: existing?.remark || '', profile_id: existing?.profile_id ?? null, status: HIDDEN }, { onConflict: 'month,person_name' })
                : await client.from('tt_payroll').delete().eq('month', month).eq('person_name', existing.person_name);
            if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
            showToast(comesBack ? `${row.name} steht für ${label} nicht mehr in der Endliste.` : `${row.name}: Einträge für diesen Monat gelöscht.`, 'success', comesBack ? { actionLabel: 'Rückgängig', onAction: () => showAgain(existing?.person_name || row.name) } : undefined);
            await refresh();
            window.refreshCloudInbox?.();
        });
        if (existing || comesBack) mainActions.append(remove);
        if (why) moreActions.append(el('small', 'payroll-sub payroll-why', why));
        const dropStatement = async () => {
            const { error } = await client.from('tt_statements').delete().eq('month', month).eq('profile_id', row.statement.profile_id);
            if (error) { showToast(TerminCloud.germanError(error), 'error'); return false; }
            return true;
        };
        // Eine gesendete Abrechnung lässt sich zurückziehen (zu früh oder falsch gesendet).
        // Korrektur angefragt: korrigieren und „Neu senden“ – oder ablehnen (unverändert neu senden, mit kurzer Antwort).
        if (closed && row.statement.response === 'einwand') {
            const reject = el('button', 'button-quiet-danger pay-reject', 'Korrektur ablehnen');
            reject.type = 'button';
            reject.title = 'Die Abrechnung geht mit deiner Antwort noch einmal zum Bestätigen an die Person';
            reject.addEventListener('click', async () => {
                const reply = await askReply(row);
                if (reply === null) return;
                if (await releaseStatement(row, reply)) { showToast(`Antwort an ${row.name} gesendet – die Abrechnung wartet wieder auf Bestätigung.`, 'success'); await refresh(); window.refreshCloudInbox?.(); }
            });
            moreActions.append(reject);
        }
        if (closed) {
            const withdraw = el('button', 'button-quiet-danger', 'Abschluss zurückziehen');
            withdraw.type = 'button';
            withdraw.addEventListener('click', async () => {
                const answered = row.statement.response !== 'offen' ? ` ${row.name} hat sie bereits ${row.statement.response === 'bestätigt' ? 'bestätigt' : 'mit einem Einwand beantwortet'} – auch diese Antwort wird gelöscht.` : '';
                if (!await confirmDialog(`Den Abschluss ${Abrechnung.monthRange(month).label} für ${row.name} zurückziehen?${answered}\n\nDie Zahlen hier bleiben erhalten; du kannst jederzeit neu senden.`, 'Abschluss zurückziehen')) return;
                if (!await dropStatement()) return;
                showToast(`Abschluss für ${row.name} zurückgezogen.`, 'success');
                await refresh();
                window.refreshCloudInbox?.();
            });
            moreActions.append(withdraw);
        }
        actionCell.querySelector('.payroll-actions-main').append(more);
        detail.append(glance, actionCell, grid);
        return detail;
    }

    // ---------- Das ist jetzt zu tun: Schritt für Schritt ----------
    // Alles, was eine Entscheidung braucht, steht hier mit dem passenden Knopf – Belege prüfen, Einwände beantworten,
    // offene Punkte, Abrechnungen senden, wer noch bestätigen muss. Die Einzelheiten je Person bleiben darunter.
    let todoOpen = {};
    // Belege drucken (Update 41): Was der Dolmetscher selbst gedruckt und gemeldet hat, gilt als erledigt – sonst druckt das Büro.
    const printable = item => item.status !== 'abgelehnt';
    async function setPrinted(ids, done, button, sheetIds = []) {
        if (button) button.disabled = true;
        const { error } = await client.rpc('tt_receipts_printed', { p_ids: ids, p_done: done });
        // R110: die Belegblätter dazu – wenn die Tabelle noch fehlt, bleibt es still
        if (!error && sheetIds.length) { const sheetResult = await client.rpc('tt_receipt_sheets_printed', { p_ids: sheetIds, p_done: done }); if (!sheetResult.error) sheets.forEach(sheet => { if (sheetIds.includes(sheet.id)) { sheet.printed_at = done ? (sheet.printed_at || new Date().toISOString()) : null; } }); }
        if (button) button.disabled = false;
        if (error) { showToast(/could not find the function/i.test(error.message || '') ? 'Dafür fehlt noch das Datenbank-Update 41 (supabase/update-41.sql).' : TerminCloud.germanError(error), 'error'); return false; }
        receipts.forEach(item => { if (ids.includes(item.id)) { item.printed_at = done ? (item.printed_at || new Date().toISOString()) : null; item.printed_by = done ? (item.printed_by || profile.full_name || '') : ''; } });
        showToast(done ? `${ids.length} ${ids.length === 1 ? 'Beleg' : 'Belege'} als gedruckt markiert.` : 'Markierung „gedruckt“ zurückgenommen.', 'success');
        render();
        return true;
    }
    // Alle Belege einer Person als eine PDF-Datei (Deckblatt + jede Seite) – wie in der Dolmetscher-App.
    // R110: Belegblätter einer Person im Monat (nach Name, weil Belege ohne Konto denselben Namen tragen können)
    const sheetsOf = name => sheets.filter(sheet => Abrechnung.key(sheet.person_name) === Abrechnung.key(name)).sort((a, b) => (a.page || 0) - (b.page || 0));
    // Übersichtsblatt (alle Belege des Monats dieser Person) + die gescannten Blätter als Originalseiten – eine PDF zum Drucken.
    async function printSheets(name, own, button) {
        if (!window.DocPdf) { showToast('Das PDF kann gerade nicht erstellt werden.', 'error'); return; }
        button.disabled = true;
        const label = button.textContent;
        try {
            const list = receipts.filter(item => Abrechnung.key(item.person_name) === Abrechnung.key(name) && item.status !== 'abgelehnt').sort((a, b) => String(a.date).localeCompare(String(b.date)) || (a.sheet_pos || 0) - (b.sheet_pos || 0));
            const items = [];
            for (const [index, sheet] of own.entries()) {
                button.textContent = `Seite ${index + 1}/${own.length} …`;
                let bytes = null; let contentType = '';
                if (sheet.file_path) {
                    const url = await TerminCloud.photoUrl(sheet.file_path);
                    const response = url ? await fetch(url).catch(() => null) : null;
                    if (response?.ok) { bytes = await response.arrayBuffer(); contentType = response.headers.get('content-type') || (/\.pdf$/i.test(sheet.file_path) ? 'application/pdf' : 'image/jpeg'); }
                }
                const count = list.filter(item => item.sheet_id === sheet.id).length;
                items.push({ label: `Belegblatt ${sheet.page || index + 1} von ${own.length} · ${name} · ${count} ${count === 1 ? 'Beleg' : 'Belege'} · Original`, bytes: bytes || new ArrayBuffer(0), contentType: bytes ? contentType : 'fehlt' });
            }
            const sum = list.reduce((total, item) => total + Number(item.amount), 0);
            const range = Abrechnung.monthRange(month);
            const blob = await DocPdf.bundle({
                title: `Parkbelege ${range.label} · ${name}`,
                subtitle: `${list.length} ${list.length === 1 ? 'Beleg' : 'Belege'} auf ${own.length} ${own.length === 1 ? 'Belegblatt' : 'Belegblättern'} · Summe ${euro(sum)} · erstellt am ${new Date().toLocaleDateString('de-DE')} von ${profile.full_name || 'Einsatzleitung'}`,
                rows: list.map(item => [Abrechnung.longDate(item.date), item.place || '–', item.sheet_id ? `Seite ${own.find(sheet => sheet.id === item.sheet_id)?.page || '?'} Nr. ${item.sheet_pos || '?'}` : item.kind, euro(item.amount), item.status]),
                total: `Summe ${euro(sum)}`, items, pagesNote: `${own.length} ${own.length === 1 ? 'Belegblatt' : 'Belegblätter'} mit den Originalen auf den folgenden Seiten.`,
                author: profile.full_name || '', subject: `Parkbelege ${range.label} ${name}`, keywords: ['Belegblatt', month]
            });
            const url = URL.createObjectURL(blob);
            const link = el('a'); link.href = url; link.download = `Parkbelege_${month}_${name.replace(/[^A-Za-z0-9]+/g, '-')}.pdf`; link.rel = 'noopener';
            document.body.append(link); link.click(); link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 60000);
            showToast(`PDF für ${name} erstellt: Übersicht + ${own.length} ${own.length === 1 ? 'Blatt' : 'Blätter'} – nach dem Drucken „Gedruckt ✓“ tippen, dann die Endliste.`, 'success');
        } catch (error) { showToast(error.message || 'Das PDF konnte nicht erstellt werden.', 'error'); }
        finally { button.disabled = false; button.textContent = label; }
    }
    async function printBundle(name, list, button) {
        if (!window.DocPdf) { showToast('Das PDF kann gerade nicht erstellt werden.', 'error'); return; }
        button.disabled = true;
        const label = button.textContent;
        try {
            // Vorschau: Welche Belege sollen in die PDF? Was im Original abgegeben wurde, nimmt man heraus.
            const chosen = await DocPdf.pick({
                title: `Belege von ${name} – was soll in die PDF?`,
                hint: 'Hake ab, was in die PDF soll. Belege, die im Original vorliegen, nimm heraus – sie bleiben gespeichert und lassen sich trotzdem als „Gedruckt ✓“ abhaken.',
                rows: list.map(item => ({ id: item.id, label: `${Abrechnung.longDate(item.date)} · ${item.place || '–'} · ${item.kind}`, sub: item.status, note: item.printed_at ? 'schon gedruckt' : (item.photo_path ? '' : 'ohne Foto'), amount: euro(item.amount), checked: !item.printed_at })),
                confirm: 'PDF erstellen',
                sumOf: ids => euro(list.filter(item => ids.includes(String(item.id))).reduce((total, item) => total + Number(item.amount), 0))
            });
            if (!chosen) return;
            list = list.filter(item => chosen.includes(String(item.id)));
            if (!list.length) return;
            const items = [];
            for (const [index, item] of list.entries()) {
                button.textContent = `Beleg ${index + 1}/${list.length} …`;
                let bytes = null; let contentType = '';
                if (item.photo_path) {
                    const url = await TerminCloud.photoUrl(item.photo_path);
                    const response = url ? await fetch(url).catch(() => null) : null;
                    if (response?.ok) { bytes = await response.arrayBuffer(); contentType = response.headers.get('content-type') || (/\.pdf$/i.test(item.photo_path) ? 'application/pdf' : 'image/jpeg'); }
                }
                items.push({ label: `${Abrechnung.longDate(item.date)} · ${item.place || ''} · ${euro(item.amount)} · ${item.kind}`, bytes: bytes || new ArrayBuffer(0), contentType: bytes ? contentType : 'fehlt' });
            }
            const sum = list.reduce((total, item) => total + Number(item.amount), 0);
            const range = Abrechnung.monthRange(month);
            const blob = await DocPdf.bundle({ title: `Belege ${range.label} · ${name}`, subtitle: `${list.length} ${list.length === 1 ? 'Beleg' : 'Belege'} · erstellt am ${new Date().toLocaleDateString('de-DE')} von ${profile.full_name || 'Einsatzleitung'}`,
                rows: list.map(item => [Abrechnung.longDate(item.date), item.place || '–', item.kind, euro(item.amount), item.status]), total: `Summe ${euro(sum)}`, items, author: profile.full_name || '', subject: `Belege ${range.label} ${name}` });
            const url = URL.createObjectURL(blob);
            const link = el('a'); link.href = url; link.download = `Belege_${month}_${name.replace(/[^A-Za-z0-9]+/g, '-')}.pdf`; link.rel = 'noopener';
            document.body.append(link); link.click(); link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 60000);
            showToast(`PDF mit ${list.length} ${list.length === 1 ? 'Beleg' : 'Belegen'} von ${name} erstellt – nach dem Drucken „Gedruckt ✓“ tippen.`, 'success');
        } catch (error) { showToast(error.message || 'Das PDF konnte nicht erstellt werden.', 'error'); }
        finally { button.disabled = false; button.textContent = label; }
    }
    function renderTodo() {
        const range = Abrechnung.monthRange(month);
        const newReceipts = [...receipts].filter(item => item.status === 'eingereicht').sort((a, b) => a.person_name.localeCompare(b.person_name, 'de') || String(a.date).localeCompare(String(b.date)));
        const objections = result.rows.filter(row => row.statement?.response === 'einwand');
        const checks = result.checks.filter(text => !/^Einwand von/.test(text) && !/Beleg.*nicht geprüft/.test(text));   // Belege haben ihren eigenen Schritt
        const ready = result.rows.filter(row => row.profileId && row.salary != null && !(row.statement && !row.changedSince && row.statement.response !== 'einwand'));
        const noAccount = result.rows.filter(row => !row.profileId);
        const waiting = result.rows.filter(row => row.statement && row.statement.response === 'offen' && !row.changedSince);
        const confirmed = result.rows.filter(row => row.statement?.response === 'bestätigt' && !row.changedSince);
        const toPrintCount = receipts.filter(item => printable(item) && item.status === 'geprüft' && !item.printed_at).length;
        // R117: offene Rückmeldungen der Monatsprüfung und Personen ohne Bestätigung nach der Frist
        const feedbackCount = result.rows.reduce((sum, row) => sum + (Array.isArray(row.check?.feedback) ? row.check.feedback.filter(item => !item.done).length : 0), 0);
        const lateCount = deadlineOver() ? result.rows.filter(row => row.profileId && !Abrechnung.checkDone(row) && row.check?.status !== 'rückmeldung').length : 0;
        const todo = newReceipts.length + toPrintCount + objections.length + checks.length + ready.length + feedbackCount + lateCount;
        $('payTodoSummary').textContent = todo
            ? `${range.label}: ${[newReceipts.length ? `${newReceipts.length} ${newReceipts.length === 1 ? 'Beleg' : 'Belege'} prüfen` : '', toPrintCount ? `${toPrintCount} ${toPrintCount === 1 ? 'Beleg' : 'Belege'} drucken` : '', objections.length ? `${objections.length} ${objections.length === 1 ? 'Einwand' : 'Einwände'} beantworten` : '', feedbackCount ? `${feedbackCount} ${feedbackCount === 1 ? 'Rückmeldung' : 'Rückmeldungen'} klären` : '', lateCount ? `${lateCount} nach der Frist ohne Bestätigung` : '', checks.length ? `${checks.length} offene ${checks.length === 1 ? 'Punkt' : 'Punkte'}` : '', ready.length ? `${ready.length} ${ready.length === 1 ? 'Abrechnung' : 'Abrechnungen'} senden` : ''].filter(Boolean).join(' · ')}${waiting.length ? ` · ${waiting.length} ${waiting.length === 1 ? 'wartet' : 'warten'} auf Bestätigung` : ''}`
            : `${range.label}: Nichts wartet auf dich.${waiting.length ? ` ${waiting.length} ${waiting.length === 1 ? 'Abrechnung wartet' : 'Abrechnungen warten'} noch auf die Bestätigung der Dolmetscher.` : ''}${confirmed.length === result.rows.length && result.rows.length ? ' Alle Abrechnungen sind bestätigt ✓' : ''}`;
        $('payTodoSummary').dataset.state = todo ? 'offen' : 'fertig';
        const step = (key, number, title, count, hint, done) => {
            const item = el('li', 'pay-step');
            item.dataset.step = key;
            item.dataset.done = count ? '' : 'ja';
            const open = key in todoOpen ? todoOpen[key] : Boolean(count) && !done;
            item.dataset.open = open ? 'ja' : '';
            const head = el('button', 'pay-step-head');
            head.type = 'button';
            head.setAttribute('aria-expanded', String(open));
            head.append(el('span', 'pay-step-no', count ? String(number) : '✓'), el('span', 'pay-step-title', title), el('b', 'pay-step-count', String(count)), el('span', 'pay-step-hint', hint));
            head.addEventListener('click', () => { todoOpen[key] = !open; renderTodo(); });
            const body = el('div', 'pay-step-body');
            body.hidden = !open;
            item.append(head, body);
            return { item, body };
        };
        const line = (main, sub, ...buttons) => {
            const row = el('div', 'pay-step-row');
            const text = el('div', 'pay-step-text');
            text.append(el('strong', null, main));
            if (sub) text.append(el('small', null, sub));
            const actions = el('div', 'pay-step-actions');
            buttons.filter(Boolean).forEach(button => actions.append(button));
            row.append(text, actions);
            return row;
        };
        const button = (text, className, onClick, title = '') => { const node = el('button', className, text); node.type = 'button'; if (title) node.title = title; node.addEventListener('click', onClick); return node; };
        const steps = [];

        // 1. Belege prüfen
        const s1 = step('receipts', 1, 'Belege prüfen', newReceipts.length, newReceipts.length ? 'Neu eingereichte Belege – ansehen, dann „Geprüft“ oder „Ablehnen“' : 'Alle Belege sind geprüft');
        newReceipts.forEach(item => {
            const setStatus = async status => {
                const { error } = await client.from('tt_receipts').update({ status }).eq('id', item.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                item.status = status;
                showToast(status === 'geprüft' ? `Beleg von ${item.person_name} geprüft.` : `Beleg von ${item.person_name} abgelehnt.`, 'success');
                render();
                window.refreshCloudInbox?.();
            };
            s1.body.append(line(`${item.person_name} · ${euro(item.amount)}`, `${Abrechnung.longDate(item.date)} · ${item.place || item.kind}${item.note ? ` · „${item.note}“` : ''}`,
                item.photo_path ? button(/\.pdf$/i.test(item.photo_path) ? 'PDF ansehen' : 'Foto ansehen', 'button-secondary', () => showPhoto(item.photo_path)) : null,
                button('Geprüft ✓', 'button-primary', () => setStatus('geprüft')),
                button('Ablehnen', 'button-quiet-danger', async () => { if (await confirmDialog(`Den Beleg von ${item.person_name} (${euro(item.amount)}, ${Abrechnung.longDate(item.date)}) ablehnen? Er zählt dann nicht in der Abrechnung.`, 'Ablehnen')) setStatus('abgelehnt'); })));
        });
        steps.push(s1.item);

        // 1b. Belege drucken: was noch nicht ausgedruckt ist – je Person als eine PDF-Datei, danach „Gedruckt“
        const toPrint = receipts.filter(item => printable(item) && item.status === 'geprüft' && !item.printed_at);
        const printedCount = receipts.filter(item => printable(item) && item.printed_at).length;
        const sP = step('print', 2, 'Belege ausdrucken', toPrint.length, toPrint.length ? 'Geprüfte Belege, die noch niemand gedruckt hat – je Person als PDF, dann „Gedruckt ✓“' : (printedCount ? `Alle gedruckt (${printedCount})` : 'Nichts zu drucken'));
        const byPerson = new Map();
        toPrint.forEach(item => { const key = item.person_name; if (!byPerson.has(key)) byPerson.set(key, []); byPerson.get(key).push(item); });
        [...byPerson.entries()].sort((left, right) => left[0].localeCompare(right[0], 'de')).forEach(([name, list]) => {
            const sum = list.reduce((total, item) => total + Number(item.amount), 0);
            // R110: Hat die Person Belegblätter, kommen Übersicht + Originalseiten als eine PDF; die Endliste dazu.
            const own = sheetsOf(name);
            const row = result.rows.find(item => Abrechnung.key(item.name) === Abrechnung.key(name));
            if (own.length) {
                sP.body.append(line(`${name} · ${list.length} ${list.length === 1 ? 'Beleg' : 'Belege'} · ${euro(sum)} · ${own.length} ${own.length === 1 ? 'Belegblatt' : 'Belegblätter'}`, 'Übersichtsblatt + Originalseiten, dann die Endliste',
                    button(`Übersicht + Blätter (${own.length})`, 'button-secondary', event => printSheets(name, own, event.currentTarget), 'PDF: Übersichtsblatt mit allen Belegen des Monats, dahinter die gescannten Blätter mit den Originalen'),
                    row ? button('Endliste', 'button-secondary', () => printPerson(row), 'Abrechnung Parkgebühren dieser Person drucken') : null,
                    button('Gedruckt ✓', 'button-primary', event => setPrinted(list.map(item => item.id), true, event.currentTarget, own.map(sheet => sheet.id)))));
            } else {
                sP.body.append(line(`${name} · ${list.length} ${list.length === 1 ? 'Beleg' : 'Belege'} · ${euro(sum)}`, 'noch zu drucken',
                    button(`PDF (${list.length})`, 'button-secondary', event => printBundle(name, list, event.currentTarget), 'Alle Belege dieser Person als eine PDF-Datei'),
                    row ? button('Endliste', 'button-secondary', () => printPerson(row), 'Abrechnung Parkgebühren dieser Person drucken') : null,
                    button('Gedruckt ✓', 'button-primary', event => setPrinted(list.map(item => item.id), true, event.currentTarget))));
            }
        });
        const selfPrinted = receipts.filter(item => printable(item) && item.printed_at && item.printed_by && item.printed_by !== (profile.full_name || ''));
        if (selfPrinted.length) sP.body.append(line(`${selfPrinted.length} ${selfPrinted.length === 1 ? 'Beleg' : 'Belege'} haben die Dolmetscher selbst gedruckt und gemeldet`, [...new Set(selfPrinted.map(item => item.printed_by))].join(', ')));
        steps.push(sP.item);

        // 2. Einwände beantworten
        const s2 = step('objections', 1, 'Einwände beantworten', objections.length, objections.length ? 'Eine Person hat ihre Abrechnung nicht bestätigt – korrigieren und neu senden, oder ablehnen' : 'Keine Einwände');
        objections.forEach(row => {
            s2.body.append(line(row.name, `Einwand: „${row.statement.response_note || '–'}“ · aktuell ${euro(row.total)}`,
                button('Zur Person (korrigieren)', 'button-secondary', () => { openPerson = Abrechnung.key(row.name); tab = 'list'; render(); document.querySelector(`.pay-person[data-person="${CSS.escape(Abrechnung.key(row.name))}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }),
                button('Korrigiert – neu senden', 'button-primary', async () => { if (await releaseStatement(row)) { showToast(`Abrechnung für ${row.name} neu gesendet.`, 'success'); await refresh(); window.refreshCloudInbox?.(); } }, 'Die aktuellen Zahlen gehen noch einmal zum Bestätigen an die Person'),
                button('Ablehnen mit Antwort', 'button-quiet-danger', async () => { const reply = await askReply(row); if (reply === null) return; if (await releaseStatement(row, reply)) { showToast(`Antwort an ${row.name} gesendet.`, 'success'); await refresh(); window.refreshCloudInbox?.(); } })));
        });
        steps.push(s2.item);

        // 2b. Gemeldete Arbeitstage (Update 43): Dolmetscher melden einen fehlenden Tag – bestätigen oder ablehnen
        const reported = extraDays.filter(item => item.status === 'gemeldet').sort((a, b) => a.person_name.localeCompare(b.person_name, 'de') || String(a.date).localeCompare(String(b.date)));
        const sE = step('extra', 1, 'Gemeldete Arbeitstage prüfen', reported.length, reported.length ? 'Ein Dolmetscher sagt: An diesem Tag habe ich gearbeitet, aber er zählt nicht' : (extraDaysReady ? 'Nichts gemeldet' : 'Dafür fehlt Update 43 in der Datenbank'));
        reported.forEach(item => {
            sE.body.append(line(`${item.person_name} · ${Abrechnung.longDate(item.date)}`, item.note ? `„${item.note}“` : 'ohne Begründung',
                button('Bestätigen', 'button-primary', () => decideExtraDay(item, 'bestätigt'), 'Der Tag zählt dann wie ein Arbeitstag'),
                button('Ablehnen', 'button-quiet-danger', () => decideExtraDay(item, 'abgelehnt')),
                button('Zur Person', 'button-secondary', () => { openPerson = Abrechnung.key(item.person_name); tab = 'list'; render(); document.querySelector(`.pay-person[data-person="${CSS.escape(Abrechnung.key(item.person_name))}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); })));
        });
        steps.push(sE.item);

        // 2c. Monatsprüfung (R117): Rückmeldungen der Dolmetscher je Tag – ansehen, klären, „Erledigt“
        const over = deadlineOver();
        const feedbackItems = [];
        result.rows.forEach(row => (Array.isArray(row.check?.feedback) ? row.check.feedback : []).forEach((item, index) => { if (!item.done) feedbackItems.push({ row, item, index }); }));
        const toClose = result.rows.filter(row => row.check?.status === 'rückmeldung' && !(row.check.feedback || []).some(item => !item.done));
        const sF = step('feedback', 1, 'Rückmeldungen der Dolmetscher klären', feedbackItems.length + toClose.length, feedbackItems.length ? 'Ein Dolmetscher sagt: Dieser Tag stimmt nicht – prüfen, korrigieren, dann „Erledigt“' : (toClose.length ? 'Alle Rückmeldungen geklärt – Prüfung abschließen' : 'Keine offenen Rückmeldungen'));
        feedbackItems.forEach(({ row, item, index }) => {
            sF.body.append(line(`${row.name} · ${item.date ? Abrechnung.longDate(item.date) : 'ohne Datum'} · ${FEEDBACK_KIND[item.kind] || item.kind}`, item.note ? `„${item.note}“` : 'ohne Vermerk',
                item.photo_path ? button('Nachweis ansehen', 'button-secondary', () => showPhoto(item.photo_path)) : null,
                button('Zur Person', 'button-secondary', () => { openPerson = Abrechnung.key(row.name); tab = 'list'; render(); document.querySelector(`.pay-person[data-person="${CSS.escape(Abrechnung.key(row.name))}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }),
                button('Erledigt ✓', 'button-primary', () => markFeedback(row, index, true), 'Geklärt – korrigiert oder so gelassen')));
        });
        toClose.forEach(row => sF.body.append(line(`${row.name} · alle Rückmeldungen geklärt`, 'Die Prüfung dieser Person abschließen – dann zählt sie für die Endliste als bestätigt',
            button('Prüfung abschließen ✓', 'button-primary', async () => { if (await decideCheck(row, 'erledigt')) { showToast(`${row.name}: Prüfung abgeschlossen.`, 'success'); await refresh(); } }))));
        steps.push(sF.item);

        // 2d. Monatsprüfung: Wer hat noch nicht bestätigt? Nach der Frist entscheidet das Büro: trotzdem aufnehmen oder nächster Monat.
        const waitingCheck = result.rows.filter(row => row.profileId && !Abrechnung.checkDone(row) && row.check?.status !== 'rückmeldung');
        const late = over ? waitingCheck : [];
        const sC = step('pruefung', 1, 'Bestätigungen: wer fehlt, Entscheidung nach der Frist', waitingCheck.length + deferred.length, !checksReady ? 'Dafür fehlt Update 69 in der Datenbank' : !reminderSent() ? 'Noch nicht gestartet – oben „Arbeitstage prüfen senden“' : late.length ? `Frist abgelaufen (${Frist.shortLabel(deadlineOf())}) – ${late.length} ohne Bestätigung: aufnehmen oder nächster Monat?` : waitingCheck.length ? `Wartet auf ${waitingCheck.length} ${waitingCheck.length === 1 ? 'Person' : 'Personen'} · Frist ${Frist.label(deadlineOf())}` : 'Alle haben bestätigt ✓', !over);
        waitingCheck.forEach(row => {
            const state = Abrechnung.checkState(row, { reminderSent: true, over });
            sC.body.append(line(`${row.name} · ${row.total == null ? '–' : euro(row.total)}`, over ? `verspätet – Frist war ${Frist.label(deadlineOf())}` : `${state.text} · ${Frist.countdown(deadlineOf()).text}`,
                button('Erinnern', 'button-secondary', event => remindPeople([row.profileId], event.currentTarget)),
                button(over ? 'Trotzdem aufnehmen' : 'Ohne Bestätigung aufnehmen', over ? 'button-primary' : 'button-secondary', async () => { if (await decideCheck(row, 'erledigt', over ? 'Nach der Frist vom Büro aufgenommen' : 'Vom Büro ohne Bestätigung aufgenommen')) { showToast(`${row.name} zählt in ${Abrechnung.monthRange(month).label}.`, 'success'); await refresh(); } }, 'Die Person kommt ohne eigene Bestätigung in die Endliste'),
                button('Nächster Monat', 'button-quiet-danger', async () => { if (!await confirmDialog(`${row.name} aus ${Abrechnung.monthRange(month).label} herausnehmen und in den nächsten Monat verschieben? Die Person steht dann nicht in dieser Endliste.`, 'Verschieben')) return; if (await decideCheck(row, 'nächster_monat', 'Frist verpasst – nächster Monat')) { showToast(`${row.name} kommt in den nächsten Monat.`, 'success'); await refresh(); } })));
        });
        deferred.forEach(row => sC.body.append(line(`${row.name} · in den nächsten Monat verschoben`, row.check?.office_note || '', button('Zurückholen', 'button-secondary', async () => { if (await decideCheck(row, 'erledigt', 'Vom Büro doch aufgenommen')) { showToast(`${row.name} steht wieder in der Endliste.`, 'success'); await refresh(); } }))));
        steps.push(sC.item);

        // 3. Offene Punkte – Sondertage im Schritt „Sondertage“, alles andere bei den Arbeitstagen
        const specialChecks = checks.filter(text => /Sondertag/.test(text));
        const dayChecks = checks.filter(text => !/Sondertag/.test(text));
        const s3 = step('checks', 2, 'Offene Punkte klären', dayChecks.length, dayChecks.length ? 'Fehlende Arbeitstage, Belege ohne Person' : 'Alles geklärt');
        dayChecks.forEach(text => s3.body.append(line(text, '')));
        steps.push(s3.item);
        const s3b = step('specialChecks', 1, 'Sondertage klären', specialChecks.length, specialChecks.length ? 'Noch auf „prüfen“ oder mehr Sondertage als Arbeitstage' : 'Alle Sondertage sind geklärt');
        specialChecks.forEach(text => s3b.body.append(line(text, '')));
        steps.push(s3b.item);

        // 4. Abrechnungen senden
        const s4 = step('release', 2, 'Abrechnungen zum Bestätigen senden', ready.length, ready.length ? 'Noch nicht gesendet oder seit dem Senden geändert' : (noAccount.length ? `Alles gesendet · ${noAccount.length} ohne Portal-Konto` : 'Alles gesendet'));
        if (ready.length > 1) s4.body.append(line(`Alle ${ready.length} auf einmal`, 'Schon bestätigte, unveränderte Abrechnungen bleiben, wie sie sind.', button(`Alle ${ready.length} senden`, 'button-primary', () => $('releaseAll').click())));
        ready.forEach(row => {
            s4.body.append(line(`${row.name} · ${row.total == null ? '–' : euro(row.total)}`, [row.workdays != null ? `${row.workdays} Arbeitstage` : '', row.receiptCount ? `${row.receiptCount} Belege` : '', row.changedSince ? 'geändert seit dem Senden' : (row.statement ? 'Korrektur angefragt' : 'noch nicht gesendet')].filter(Boolean).join(' · '),
                button('Ansehen', 'button-secondary', () => { openPerson = Abrechnung.key(row.name); tab = 'list'; render(); document.querySelector(`.pay-person[data-person="${CSS.escape(Abrechnung.key(row.name))}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }),
                button(`An ${row.name.split(' ')[0]} senden`, 'button-primary', async () => { if (!monthOver() && !await confirmDialog(earlyText(), 'Trotzdem senden')) return; if (await releaseStatement(row)) { showToast(`Abrechnung für ${row.name} zum Bestätigen gesendet.`, 'success'); await refresh(); } })));
        });
        noAccount.forEach(row => s4.body.append(line(`${row.name} · ${row.total == null ? '–' : euro(row.total)}`, 'kein Portal-Konto – geht nicht in die App, steht aber in der Endliste')));
        steps.push(s4.item);

        // 5. Warten auf Bestätigung
        const s5 = step('waiting', 3, 'Warten auf Bestätigung der Dolmetscher', waiting.length, waiting.length ? 'Gesendet – die Person hat noch nicht bestätigt. „Erinnern“ schickt eine Mitteilung aufs Handy.' : 'Niemand muss mehr bestätigen', true);
        waiting.forEach(row => {
            s5.body.append(line(`${row.name} · ${euro(row.total)}`, `gesendet am ${row.statement.released_at ? new Date(row.statement.released_at).toLocaleDateString('de-DE') : '–'}`,
                button('Erinnern', 'button-secondary', async (event) => {
                    event.currentTarget.disabled = true;
                    const sent = await TerminCloud.callFunction({ action: 'notify', audience: 'einzeln', recipientIds: [row.profileId], title: 'Bitte Abrechnung bestätigen', body: `Deine Abrechnung ${range.label} wartet in der App auf deine Bestätigung.`, page: 'abrechnung' });
                    showToast(sent.ok ? (sent.data?.sent ? `Erinnerung an ${row.name} gesendet.` : `${row.name} hat Mitteilungen nicht eingeschaltet – bitte anrufen oder schreiben.`) : `Erinnerung nicht gesendet: ${sent.reason}`, sent.ok && sent.data?.sent ? 'success' : 'info');
                })));
        });
        steps.push(s5.item);

        // 6. Bestätigt
        const s6 = step('confirmed', 4, 'Bestätigt', confirmed.length, confirmed.length ? confirmed.map(row => row.name).join(', ') : 'Noch nichts bestätigt', true);
        confirmed.forEach(row => s6.body.append(line(`${row.name} · ${euro(row.total)}`, `bestätigt am ${row.statement.responded_at ? new Date(row.statement.responded_at).toLocaleDateString('de-DE') : '–'}`)));
        steps.push(s6.item);

        // Jeder Punkt steht in dem Schritt, zu dem er gehört.
        const home = { receipts: 'todoReceipts', print: 'todoReceipts', objections: 'todoSend', extra: 'todoDays', feedback: 'todoCheck', pruefung: 'todoCheck', checks: 'todoDays', specialChecks: 'todoSpecial', release: 'todoSend', waiting: 'todoSend', confirmed: 'todoSend' };
        const groups = { todoDays: [], todoSpecial: [], todoReceipts: [], todoCheck: [], todoSend: [] };
        steps.forEach(item => groups[home[item.dataset.step]].push(item));
        Object.entries(groups).forEach(([id, items]) => $(id)?.replaceChildren(...items));
        stepBadges.list = { open: reported.length + dayChecks.length, done: result.rows.length > 0 };
        stepBadges.special = { open: specialChecks.length, done: true };
        stepBadges.receipts = { open: newReceipts.length + toPrint.length, done: true };
        stepBadges.check = { open: feedbackItems.length + toClose.length + late.length, waiting: stageOpen('belege').length, done: stageSent('tage') && stageSent('belege') && !Abrechnung.checksOpen(result.rows).length };
        stepBadges.close = { open: objections.length + ready.length, waiting: waiting.length, done: result.rows.length > 0 && !ready.length && !objections.length };
    }

    function renderList() {
        const body = $('payrollBody');
        body.replaceChildren();
        const fold = text => String(text || '').toLocaleLowerCase('de');
        const rows = result.rows.filter(row => !personQuery || fold(`${row.name} ${row.fullName}`).includes(fold(personQuery)));
        $('personSummary').textContent = `${result.rows.length} ${result.rows.length === 1 ? 'Person' : 'Personen'}${personQuery ? ` · ${rows.length} gefunden` : ''}`;
        if (!rows.length) body.append(el('p', 'directory-empty', result.rows.length ? 'Kein Name passt zur Suche.' : 'Für diesen Monat steht noch niemand in der Liste.'));
        rows.forEach(row => {
            const id = Abrechnung.key(row.name);
            const open = openPerson === id;
            const card = el('article', `pay-person${open ? ' is-open' : ''}${row.specialText ? ' payroll-special' : ''}`);
            card.dataset.person = id;
            const head = el('button', 'pay-head');
            head.type = 'button';
            head.setAttribute('aria-expanded', String(open));
            head.title = open ? 'Einzelheiten schließen' : 'Alle Einzelheiten zu dieser Person zeigen';
            const who = el('span', 'pay-who');
            who.append(el('strong', 'pay-name', row.name));
            if (row.fullName) who.append(el('small', 'payroll-sub', row.fullName));
            const cell = (label, text, extra) => { const node = el('span', `pay-cell${extra ? ` ${extra}` : ''}`, text); node.dataset.label = label; return node; };
            const [stateText, stateKind] = portalState(row);
            const state = el('span', 'status-pill', stateText);
            state.dataset.status = stateKind;
            const stateCell = el('span', 'pay-cell pay-state');
            stateCell.append(state);
            if (row.changedSince) stateCell.append(el('small', 'payroll-sub payroll-changed', 'geändert seit dem Senden'));
            // R139: Stand der Arbeitstage-Bestätigung direkt in der Zeile
            const daysOpen = row.profileId && !stageDone(row, 'tage') && !['erledigt', 'nächster_monat'].includes(row.check?.status || '');
            if (row.profileId && stageDone(row, 'tage')) stateCell.append(el('small', 'payroll-sub pay-days-chip', `Tage ✓ ${stampShort(row.check?.days_confirmed_at || row.check?.confirmed_at)}${byOffice(row, 'tage') ? ' (Büro)' : ''}`));
            else if (daysOpen) stateCell.append(el('small', 'payroll-sub pay-days-chip is-open', 'Tage noch offen'));
            head.append(el('span', 'pay-chevron'), who,
                cell('Arbeitstage', row.workdays == null ? '–' : String(row.workdays), 'pay-days-count'),
                cell('Sondertage', row.specialText || '–', 'pay-special'),
                cell('Belege', row.receiptCount ? `${euro(row.receiptSum)} (${row.receiptCount})` : '–', 'payroll-number'),
                cell('Salary', row.salary == null ? '–' : euro(row.salary), 'payroll-number'),
                cell('Gesamt', row.total == null ? '–' : euro(row.total), 'payroll-number payroll-total'),
                stateCell);
            head.addEventListener('click', () => { openPerson = open ? '' : id; renderList(); if (!open) document.querySelector(`.pay-person[data-person="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); });
            card.append(head);
            if (daysOpen) {
                // Schnellweg ohne Aufklappen: Arbeitstage vom Büro bestätigen
                const quick = el('div', 'pay-quick');
                const office = el('button', 'button-quiet pay-office-confirm', 'Tage bestätigen (Büro)'); office.type = 'button';
                office.addEventListener('click', event => { event.stopPropagation(); officeStep([row], 'tage', event.currentTarget); });
                quick.append(el('span', null, 'Arbeitstage noch nicht bestätigt – ohne auf die Person zu warten:'), office);
                card.append(quick);
            }
            if (open) card.append(personDetail(row));
            body.append(card);
        });
        const hiddenBox = $('payrollHidden');
        hiddenBox.hidden = !hiddenPeople.length;
        hiddenBox.replaceChildren(el('span', null, `Für ${Abrechnung.monthRange(month).label} aus der Endliste genommen:`), ...hiddenPeople.map(item => {
            const button = el('button', 'button-secondary fleet-end-button payroll-show-again', `${item.person_name} wieder anzeigen`);
            button.type = 'button';
            button.addEventListener('click', () => showAgain(item.person_name));
            return button;
        }));
        const sumDays = result.rows.reduce((sum, row) => sum + (row.workdays || 0), 0);
        const sumSpecial = result.rows.reduce((sum, row) => sum + row.specialCount, 0);
        const foot = el('div', 'pay-head pay-foot-row');
        const footCell = (label, text, extra) => { const node = el('span', `pay-cell${extra ? ` ${extra}` : ''}`, text); node.dataset.label = label; return node; };
        const footWho = el('span', 'pay-who');
        footWho.append(el('strong', null, 'Summe'));
        foot.append(el('span', 'pay-chevron is-empty'), footWho, footCell('Arbeitstage', String(sumDays)), footCell('Sondertage', `${sumSpecial} Sondertage`), footCell('Belege', euro(result.totals.receipts), 'payroll-number'),
            footCell('Salary', euro(result.totals.salary), 'payroll-number'), footCell('Gesamt', euro(result.totals.total), 'payroll-number payroll-total'), el('span', 'pay-cell pay-state'));
        $('payrollFoot').replaceChildren(foot);
    }
    $('personSearch').addEventListener('input', () => { personQuery = $('personSearch').value.trim(); renderList(); });

    // Namen der Endliste in die Dolmetscherliste dieses Geräts übernehmen (Vorschläge beim Zuweisen).
    function copyNamesToDirectory(names, quiet) {
        if (typeof readInterpreterDirectory !== 'function' || typeof writeInterpreterDirectory !== 'function') return 0;
        const before = readInterpreterDirectory();
        const known = new Set(before.map(Abrechnung.key));
        const fresh = names.filter(name => name && !known.has(Abrechnung.key(name)));
        if (fresh.length) writeInterpreterDirectory([...before, ...fresh]);
        if (!quiet) showToast(fresh.length ? `${fresh.length} ${fresh.length === 1 ? 'Name' : 'Namen'} in die Dolmetscherliste übernommen` : 'Alle Namen stehen schon in der Dolmetscherliste.', 'success');
        return fresh.length;
    }
    $('copyNames').addEventListener('click', () => copyNamesToDirectory(result.rows.map(row => row.name), false));

    // Abschluss: fester Stand der Abrechnung, den die Person im Portal prüft und bestätigt.
    // Kurze Antwort des Büros auf eine angefragte Korrektur (null = abgebrochen).
    function askReply(row, custom = null) {
        return new Promise(resolve => {
            const dialog = el('dialog', 'confirm-dialog pay-reply-dialog');
            const text = el('textarea');
            text.rows = 3;
            text.maxLength = 300;
            text.placeholder = 'z. B. Der 6.10. war kein Arbeitstag – der Termin wurde abgesagt.';
            text.setAttribute('aria-label', 'Antwort an den Dolmetscher');
            const buttons = el('div', 'modal-buttons');
            const cancel = el('button', 'button-secondary', 'Abbrechen');
            cancel.type = 'button';
            const send = el('button', 'button-primary', custom ? 'Ablehnen' : 'Ablehnen und neu senden');
            send.type = 'button';
            const done = value => { dialog.close(); dialog.remove(); resolve(value); };
            cancel.addEventListener('click', () => done(null));
            dialog.addEventListener('cancel', event => { event.preventDefault(); done(null); });
            send.addEventListener('click', () => { if (!text.value.trim()) { showToast('Bitte schreib kurz, warum es so bleibt.', 'error'); text.focus(); return; } done(text.value.trim()); });
            buttons.append(cancel, send);
            if (custom) { text.placeholder = custom; dialog.append(el('h2', null, `Gemeldeten Tag von ${row.name} ablehnen`), el('p', 'statement-dialog-meta', row.statement.response_note ? `Begründung der Person: „${row.statement.response_note}“` : 'Ohne Begründung gemeldet.'), text, buttons); }
            else dialog.append(el('h2', null, `Korrektur von ${row.name} ablehnen`), el('p', 'statement-dialog-meta', `Angefragt: „${row.statement.response_note}“ – Die Zahlen bleiben, wie sie sind. Die Person bekommt deine Antwort und bestätigt noch einmal.`), text, buttons);
            document.body.append(dialog);
            dialog.showModal();
            text.focus();
        });
    }

    async function releaseStatement(row, reply = '') {
        if (!row.profileId || row.salary == null) return false;
        const data = Abrechnung.statementData(row, { month, rate, dayDates, running: false });
        if (reply) data.reply = reply;
        // R117: Hat die Person ihren Monat in der Monatsprüfung bestätigt (oder das Büro die Prüfung abgeschlossen), gilt die
        // Abrechnung als bestätigt – sie muss nicht ein zweites Mal bestätigen. Bei einer Antwort auf einen Einwand bleibt es offen.
        const checked = !reply && ['bestätigt', 'erledigt'].includes(row.check?.status || '');
        const { error } = await client.from('tt_statements').upsert({
            month, profile_id: row.profileId, person_name: row.name, data,
            released_at: new Date().toISOString(), released_by: profile.full_name || '',
            response: checked ? 'bestätigt' : 'offen',
            response_note: checked ? (row.check.status === 'bestätigt' ? `Monatsprüfung bestätigt am ${new Date(row.check.confirmed_at || Date.now()).toLocaleDateString('de-DE')}` : `Prüfung vom Büro abgeschlossen${row.check.decided_by ? ` (${row.check.decided_by})` : ''}`) : '',
            responded_at: checked ? (row.check.confirmed_at || row.check.decided_at || new Date().toISOString()) : null
        }, { onConflict: 'month,profile_id' });
        if (error) { showToast(`${TerminCloud.germanError(error)} Falls die Tabelle fehlt: supabase/update-6.sql ausführen.`, 'error'); return false; }
        return true;
    }

    $('releaseAll').addEventListener('click', async () => {
        const ready = result.rows.filter(row => row.profileId && row.salary != null && !(row.statement && !row.changedSince && row.statement.response !== 'einwand'));
        if (!monthOver() && !await confirmDialog(earlyText(), 'Trotzdem senden')) return;
        if (!ready.length) { showToast('Es gibt nichts zu senden: Entweder ist schon alles gesendet, oder es fehlen Portal-Konto und Arbeitstage.', 'info'); return; }
        const confirmed = await confirmDialog(`${Abrechnung.monthRange(month).label} abschließen und ${ready.length} ${ready.length === 1 ? 'Abrechnung' : 'Abrechnungen'} zum Bestätigen an die Dolmetscher senden?\n\nSchon bestätigte, unveränderte Abrechnungen bleiben, wie sie sind. Du kannst jeden Abschluss wieder zurückziehen.`, 'Abschließen und senden');
        if (!confirmed) return;
        let done = 0;
        for (const row of ready) { if (await releaseStatement(row)) done += 1; else break; }
        showToast(`${done} ${done === 1 ? 'Abrechnung' : 'Abrechnungen'} zum Bestätigen gesendet – zu finden im Archiv, je Dolmetscher unter seinem Namen`, 'success');
        await refresh();
    });

    $('addPersonForm').addEventListener('submit', async event => {
        event.preventDefault();
        const name = $('addPersonName').value.trim().replace(/\s+/g, ' ');
        if (!name) return;
        if (await savePayroll(name, { status: '' })) {
            $('addPersonName').value = ''; $('personSearch').value = ''; personQuery = '';
            openPerson = Abrechnung.key(name); renderList();
            document.querySelector(`.pay-person[data-person="${CSS.escape(openPerson)}"]`)?.scrollIntoView({ block: 'start', behavior: 'smooth' });
            showToast(`${name} steht jetzt in der Liste – Arbeitstage von Hand eintragen, bei Bedarf das Portal-Konto zuordnen.`, 'success');
        }
    });

    // ---------- Sondertage ----------
    function editButton(label, onEdit) {
        const button = el('button', 'button-quiet', 'Korrigieren');
        button.type = 'button';
        button.setAttribute('aria-label', label);
        button.addEventListener('click', onEdit);
        return button;
    }

    function deleteButton(label, onDelete) {
        const button = el('button', 'button-quiet-danger', 'Löschen');
        button.type = 'button';
        button.setAttribute('aria-label', label);
        button.addEventListener('click', onDelete);
        return button;
    }

    function renderSpecial() {
        const body = $('specialBody');
        body.replaceChildren();
        const all = [...specialDays, ...trackingSpecial];
        if (!all.length) { const tr = el('tr'); const td = el('td', null, 'Für diesen Monat sind keine Sondertage eingetragen.'); td.colSpan = 7; tr.append(td); body.append(tr); return; }
        all.sort((a, b) => a.person_name.localeCompare(b.person_name, 'de') || String(a.date).localeCompare(String(b.date))).forEach(item => {
            const tr = el('tr');
            if (item.source === 'tracking') {
                // Kommt aus dem Sonderbetrag eines Termins – dort ändern oder hier einen eigenen Sondertag für denselben Tag anlegen.
                tr.append(el('td', null, item.person_name), el('td', null, Abrechnung.longDate(item.date)), el('td', null, item.job || '–'), el('td', 'payroll-number', euro(item.amount)), el('td', null, 'Ja'), el('td', null, item.mark), el('td', null, 'im Live-Tracking ändern'));
                body.append(tr);
                return;
            }
            const countsCell = el('td');
            const select = el('select');
            ['Ja', 'Nein', 'prüfen'].forEach(value => { const option = el('option', null, value); option.selected = item.counts === value; select.append(option); });
            select.setAttribute('aria-label', 'Zählt als Sondertag');
            select.addEventListener('change', async () => {
                const { error } = await client.from('tt_special_days').update({ counts: select.value }).eq('id', item.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                item.counts = select.value;
                render();
            });
            countsCell.append(select);
            const actionCell = el('td');
            actionCell.append(editButton(`Sondertag von ${item.person_name} korrigieren`, () => editSpecial(item)), deleteButton(`Sondertag von ${item.person_name} löschen`, async () => {
                if (!await confirmDialog(`Den Sondertag von ${item.person_name} am ${Abrechnung.longDate(item.date)} (${euro(item.amount)}) löschen?`, 'Löschen')) return;
                const { error } = await client.from('tt_special_days').delete().eq('id', item.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                specialDays = specialDays.filter(other => other.id !== item.id);
                if (editingSpecial === item.id) cancelSpecialEdit();
                render();
            }));
            tr.append(el('td', null, item.person_name), el('td', null, Abrechnung.longDate(item.date)), el('td', null, item.job || '–'), el('td', 'payroll-number', euro(item.amount)), countsCell, el('td', null, [item.mark, item.hint].filter(Boolean).join(' · ') || '–'), actionCell);
            body.append(tr);
        });
    }

    // Korrigieren: Der Eintrag wird ins Formular darüber geladen und beim Speichern geändert statt neu angelegt.
    let editingSpecial = null;
    function editSpecial(item) {
        editingSpecial = item.id;
        $('specialName').value = item.person_name;
        $('specialDate').value = item.date;
        $('specialJob').value = item.job || '';
        $('specialAmount').value = String(Number(item.amount));
        $('specialCounts').value = item.counts;
        $('specialHint').value = item.hint || '';
        $('specialSubmit').textContent = 'Änderung speichern';
        $('specialEditCancel').hidden = false;
        $('specialForm').classList.add('is-editing');
        $('specialForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('specialAmount').focus({ preventScroll: true });
    }
    function cancelSpecialEdit() {
        editingSpecial = null;
        $('specialForm').reset();
        $('specialSubmit').textContent = 'Sondertag speichern';
        $('specialEditCancel').hidden = true;
        $('specialForm').classList.remove('is-editing');
    }
    $('specialEditCancel').addEventListener('click', cancelSpecialEdit);

    $('specialForm').addEventListener('submit', async event => {
        event.preventDefault();
        const row = { person_name: $('specialName').value.trim().replace(/\s+/g, ' '), date: $('specialDate').value, job: $('specialJob').value.trim(), amount: Number($('specialAmount').value), counts: $('specialCounts').value, hint: $('specialHint').value.trim() };
        const range = Abrechnung.monthRange(month);
        if (row.date < range.start || row.date > range.end) { showToast(`Das Datum liegt nicht im ${range.label}.`, 'error'); return; }
        const { error } = editingSpecial
            ? await client.from('tt_special_days').update(row).eq('id', editingSpecial)
            : await client.from('tt_special_days').insert({ ...row, source: 'manuell' });
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        const changed = Boolean(editingSpecial);
        cancelSpecialEdit();
        showToast(changed ? 'Sondertag geändert' : 'Sondertag gespeichert', 'success');
        await refresh();
    });

    // ---------- Belege ----------
    async function showPhoto(path) {
        // Belege aus dem Portal sind seit dem Scannen PDFs – die öffnen sich in einem neuen Tab.
        if (/\.pdf$/i.test(path || '')) { const link = await TerminCloud.photoUrl(path); if (link) window.open(link, '_blank', 'noopener'); else showToast('Der Beleg konnte nicht geöffnet werden.', 'error'); return; }
        const url = await TerminCloud.photoUrl(path);
        if (!url) { showToast('Das Foto konnte nicht geladen werden.', 'error'); return; }
        $('photoDialogImage').src = url;
        $('photoDialog').showModal();
    }
    $('photoDialogClose').addEventListener('click', () => $('photoDialog').close());

    function renderReceipts() {
        const body = $('receiptBody');
        body.replaceChildren();
        if (!receipts.length) { const tr = el('tr'); const td = el('td', null, 'Für diesen Monat sind keine Belege eingetragen.'); td.colSpan = 10; tr.append(td); body.append(tr); return; }
        [...receipts].sort((a, b) => a.person_name.localeCompare(b.person_name, 'de') || String(a.date).localeCompare(String(b.date))).forEach(item => {
            const tr = el('tr', item.status === 'abgelehnt' ? 'payroll-rejected' : '');
            const photoCell = el('td');
            if (item.photo_path) {
                const open = el('button', 'button-secondary fleet-end-button', /\.pdf$/i.test(item.photo_path) ? 'PDF' : 'Foto');
                open.type = 'button';
                open.addEventListener('click', () => showPhoto(item.photo_path));
                photoCell.append(open);
            } else photoCell.textContent = '–';
            // R110: Beleg vom Belegblatt – das Original steht auf dem gescannten Blatt
            if (item.sheet_id) {
                const sheet = sheets.find(entry => entry.id === item.sheet_id);
                const blatt = el('button', 'button-quiet payroll-sheet-link', `Seite ${sheet?.page || '?'} · Nr. ${item.sheet_pos || '?'}`);
                blatt.type = 'button'; blatt.title = 'Das gescannte Belegblatt (Original) ansehen';
                if (sheet?.file_path) blatt.addEventListener('click', () => showPhoto(sheet.file_path)); else blatt.disabled = true;
                photoCell.append(' ', blatt);
            }
            // Beleg aus dem Portal: Ist das Foto unleserlich (oder fehlt es), die Person um ein neues bitten.
            if (window.PhotoRequest && item.profile_id && item.source === 'portal') {
                photoCell.classList.add('photo-cell');
                photoCell.append(PhotoRequest.button({ kind: 'beleg', refId: item.id, profileId: item.profile_id, profileName: item.person_name,
                    title: ['Beleg', item.place, euro(item.amount), Abrechnung.longDate(item.date)].filter(Boolean).join(' · '), paths: [item.photo_path] }, render));
                const state = PhotoRequest.pill(item.id);
                if (state) photoCell.append(state);
            }
            const statusCell = el('td');
            const select = el('select');
            [['eingereicht', 'Eingereicht'], ['geprüft', 'Geprüft'], ['abgelehnt', 'Abgelehnt']].forEach(([value, text]) => { const option = el('option', null, text); option.value = value; option.selected = item.status === value; select.append(option); });
            select.setAttribute('aria-label', 'Status des Belegs');
            select.addEventListener('change', async () => {
                const { error } = await client.from('tt_receipts').update({ status: select.value }).eq('id', item.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                item.status = select.value;
                render();
            });
            statusCell.append(select);
            const actionCell = el('td');
            actionCell.append(editButton(`Beleg von ${item.person_name} korrigieren`, () => editReceipt(item)), deleteButton(`Beleg von ${item.person_name} löschen`, async () => {
                if (!await confirmDialog(`Den Beleg von ${item.person_name} vom ${Abrechnung.longDate(item.date)} (${euro(item.amount)}) löschen?${item.photo_path ? ' Auch das Foto wird gelöscht.' : ''}`, 'Löschen')) return;
                const { error } = await client.from('tt_receipts').delete().eq('id', item.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                if (item.photo_path) await client.storage.from('schaeden').remove([item.photo_path]).catch(() => null);
                receipts = receipts.filter(other => other.id !== item.id);
                if (editingReceipt === item.id) cancelReceiptEdit();
                render();
                window.refreshCloudInbox?.();
            }));
            const printCell = el('td', 'payroll-print');
            if (item.status !== 'abgelehnt') {
                const state = el('span', 'status-pill', item.printed_at ? 'gedruckt' : 'noch zu drucken');
                state.dataset.status = item.printed_at ? 'erledigt' : 'offen';
                if (item.printed_at) state.title = `${item.printed_by || ''} · ${Abrechnung.longDate(item.printed_at.slice(0, 10))}`;
                const toggle = el('button', 'button-quiet payroll-print-toggle', item.printed_at ? 'Doch nicht' : 'Gedruckt');
                toggle.type = 'button';
                toggle.addEventListener('click', () => setPrinted([item.id], !item.printed_at, toggle));
                printCell.append(state, item.printed_at ? el('small', 'payroll-sub', `${item.printed_by || ''} · ${Abrechnung.longDate(item.printed_at.slice(0, 10))}`) : '', ' ', toggle);
            } else printCell.textContent = '–';
            tr.append(el('td', null, item.person_name), el('td', null, Abrechnung.longDate(item.date)), el('td', null, item.place || '–'), el('td', 'payroll-number', euro(item.amount)), el('td', null, [item.kind, item.proof].filter(Boolean).join(' · ')), el('td', null, item.note || '–'), photoCell, statusCell, printCell, actionCell);
            body.append(tr);
        });
    }

    // Korrigieren: Der Beleg wird ins Formular darüber geladen und beim Speichern geändert statt neu angelegt.
    let editingReceipt = null;
    function editReceipt(item) {
        editingReceipt = item.id;
        $('receiptName').value = item.person_name;
        $('receiptDate').value = item.date;
        $('receiptPlace').value = item.place || '';
        $('receiptAmount').value = String(Number(item.amount));
        $('receiptKind').value = item.kind;
        if ([...$('receiptProof').options].some(option => option.value === item.proof)) $('receiptProof').value = item.proof;
        $('receiptNote').value = item.note || '';
        $('receiptSubmit').textContent = 'Änderung speichern';
        $('receiptEditCancel').hidden = false;
        $('receiptForm').classList.add('is-editing');
        $('receiptForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
        $('receiptAmount').focus({ preventScroll: true });
    }
    function cancelReceiptEdit() {
        editingReceipt = null;
        $('receiptForm').reset();
        $('receiptSubmit').textContent = 'Beleg speichern';
        $('receiptEditCancel').hidden = true;
        $('receiptForm').classList.remove('is-editing');
    }
    $('receiptEditCancel').addEventListener('click', cancelReceiptEdit);

    // R125: Belegblätter einer Person hochladen (Original abgegeben) – die KI liest Name und Belege, das Büro prüft.
    $('receiptSheetUpload')?.addEventListener('click', () => {
        if (typeof OfficeSheets === 'undefined') { showToast('Der Upload konnte nicht geladen werden. Seite neu laden.', 'error'); return; }
        const names = new Map();
        (result?.rows || []).forEach(row => names.set(Abrechnung.key(row.name), { name: row.fullName || row.name, profileId: row.profileId || profiles.find(item => Abrechnung.key(item.full_name) === Abrechnung.key(row.name))?.id || null }));
        profiles.filter(item => item.active && item.role === 'dolmetscher' && item.employment !== 'fest').forEach(item => { if (!names.has(Abrechnung.key(item.full_name))) names.set(Abrechnung.key(item.full_name), { name: item.full_name, profileId: item.id }); });
        const range = Abrechnung.monthRange(month);
        OfficeSheets.open({ station: 'Bonn', month, months: [{ value: month, label: range.label }], people: [...names.values()].sort((a, b) => a.name.localeCompare(b.name, 'de')), bearbeiter: profile?.full_name || '', onDone: refresh });
    });

    $('receiptForm').addEventListener('submit', async event => {
        event.preventDefault();
        const name = $('receiptName').value.trim().replace(/\s+/g, ' ');
        const row = { person_name: name, profile_id: profiles.find(item => Abrechnung.key(item.full_name) === Abrechnung.key(name))?.id || null, date: $('receiptDate').value, place: $('receiptPlace').value.trim(), amount: Number($('receiptAmount').value), kind: $('receiptKind').value, proof: $('receiptProof').value, note: $('receiptNote').value.trim(), status: 'geprüft', source: 'manuell' };
        const range = Abrechnung.monthRange(month);
        if (row.date < range.start || row.date > range.end) { showToast(`Das Datum liegt nicht im ${range.label}.`, 'error'); return; }
        // R107: Das Büro kann den Beleg (Foto oder PDF) für die Person hochladen – auch für Dolmetscher ohne App.
        const file = $('receiptFile')?.files?.[0] || null;
        if (file) {
            $('receiptSubmit').disabled = true;
            try {
                const folder = row.profile_id || 'buero';
                if (/pdf$/i.test(file.type) || /\.pdf$/i.test(file.name)) {
                    const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-beleg.pdf`;
                    const upload = await client.storage.from('schaeden').upload(path, file, { contentType: 'application/pdf' });
                    if (upload.error) throw upload.error;
                    row.photo_path = path;
                } else {
                    row.photo_path = await TerminCloud.uploadPhoto(file, folder);
                }
            } catch (uploadError) { $('receiptSubmit').disabled = false; showToast(`Der Beleg konnte nicht hochgeladen werden: ${TerminCloud.germanError(uploadError)}`, 'error'); return; }
            $('receiptSubmit').disabled = false;
        }
        // Beim Korrigieren bleiben Status und Herkunft des Belegs, wie sie sind; ein neues Foto ersetzt das alte.
        const changes = { person_name: row.person_name, profile_id: row.profile_id, date: row.date, place: row.place, amount: row.amount, kind: row.kind, proof: row.proof, note: row.note, ...(row.photo_path ? { photo_path: row.photo_path } : {}) };
        const { error } = editingReceipt
            ? await client.from('tt_receipts').update(changes).eq('id', editingReceipt)
            : await client.from('tt_receipts').insert(row);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        const changed = Boolean(editingReceipt);
        const keepName = name;
        cancelReceiptEdit();
        if ($('receiptFile')) $('receiptFile').value = '';
        if (!changed) $('receiptName').value = keepName;
        showToast(changed ? 'Beleg geändert' : 'Beleg gespeichert', 'success');
        await refresh();
    });

    // ---------- Einstellungen ----------
    async function saveMonthSettings() {
        rate = Math.max(0, Number($('payrollRate').value) || 0);
        checkDate = $('payrollCheckDate').value;
        const { error } = await client.from('tt_payroll_months').upsert({ month, daily_rate: rate, check_date: checkDate || null }, { onConflict: 'month' });
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        render();
    }
    $('payrollRate').addEventListener('change', saveMonthSettings);
    $('payrollCheckDate').addEventListener('change', saveMonthSettings);
    $('payrollMonth').addEventListener('change', () => {
        if (!/^\d{4}-\d{2}$/.test($('payrollMonth').value)) return;
        month = $('payrollMonth').value;
        try { sessionStorage.setItem(MONTH_KEY, month); } catch (error) { /* gilt dann nur bis zum Neuladen */ }
        refresh();
    });
    document.querySelectorAll('[data-payroll-tab]').forEach(button => button.addEventListener('click', () => { tab = button.dataset.payrollTab; render(); }));
    // Schritt 5 (R117): nur noch Endliste und Parkbelege-Vorlagen – frisch erzeugt, so viele Zeilen wie Personen.
    // Die Endliste gibt es erst, wenn alle Dolmetscher mit Konto ihren Monat bestätigt haben (oder das Büro ihre Prüfung abgeschlossen hat).
    const listsGateOpen = () => !Abrechnung.checksOpen(result.rows).length;
    function excelData() {
        const range = Abrechnung.monthRange(month);
        return { month, label: range.label, period: range.period, rate, checkDate, bearbeiter: profile?.full_name || '',
            rows: result.rows.map(row => ({ name: row.name, fullName: row.fullName || '', workdays: row.workdays, specialCount: row.specialCount, specialSum: row.specialSum, specialText: row.specialText || '', receiptSum: row.receiptSum, remark: row.remark || '',
                receipts: (row.receipts || []).map(item => ({ date: item.date, place: item.place || '', proof: item.proof || 'Parkbeleg', amount: Number(item.amount) })) })) };
    }
    // R139: Arbeitstage-Liste (ohne Parkgebühren) – Stand der Tage-Bestätigung, Sammel-Bestätigung, Drucken und Excel.
    const daysConfirmedText = row => !row.profileId ? 'ohne Konto' : stageDone(row, 'tage') ? `${stampShort(row.check?.days_confirmed_at || row.check?.confirmed_at)}${byOffice(row, 'tage') ? ' (Büro)' : ''}` : 'offen';
    function daysData() {
        const range = Abrechnung.monthRange(month);
        return { month, label: range.label, period: range.period, rate, checkDate, bearbeiter: profile?.full_name || '',
            rows: result.rows.map(row => ({ name: row.name, fullName: row.fullName || '', workdays: row.workdays, specialCount: row.specialCount, specialSum: row.specialSum, specialText: row.specialText || '', salary: row.salary, remark: row.remark || '', daysConfirmed: daysConfirmedText(row) })) };
    }
    function renderDaysList() {
        let box = $('payDaysBox');
        if (!box) {
            // Falls die Seite noch alt zwischengespeichert ist: den Kasten oben in Schritt 2 selbst anlegen.
            const todo = $('todoDays');
            if (!todo) return;
            box = el('section', 'pay-days-box'); box.id = 'payDaysBox';
            box.append(el('h3', 'pay-sub-title', 'Arbeitstage-Liste für die Buchhaltung (ohne Parkgebühren)'),
                el('p', 'field-hint', 'Die Arbeitstage kannst du hier schon bestätigen – je Person über „Tage bestätigen (Büro)“ oder alle offenen auf einmal. Die Liste enthält Arbeitstage, Sondertage und Salary; die Parkgebühren kommen später mit der kompletten Endliste in Schritt 6.'));
            const state = el('p', 'pay-download-info'); state.id = 'payDaysState';
            const actions = el('div', 'pay-check-actions'); actions.id = 'payDaysActions';
            box.append(state, actions);
            todo.after(box);
        }
        const rows = result.rows;
        const withAccount = rows.filter(row => row.profileId);
        const done = withAccount.filter(row => stageDone(row, 'tage'));
        const open = withAccount.filter(row => !stageDone(row, 'tage') && row.check?.status !== 'nächster_monat');
        const office = done.filter(row => byOffice(row, 'tage')).length;
        const state = $('payDaysState');
        state.textContent = !rows.length ? 'Für diesen Monat steht niemand in der Liste.'
            : `Arbeitstage bestätigt: ${done.length} von ${withAccount.length}${office ? ` (${office} vom Büro)` : ''}${open.length ? ` · noch offen: ${open.map(row => row.name).join(', ')}` : ' · alle bestätigt ✓'}${rows.length > withAccount.length ? ` · ${rows.length - withAccount.length} ohne Portal-Konto (gelten als geprüft)` : ''}`;
        state.dataset.state = !rows.length ? 'warn' : open.length ? 'warn' : 'ok';
        const actions = $('payDaysActions');
        actions.replaceChildren();
        if (open.length) {
            const bulk = el('button', 'button-secondary', `Alle offenen Tage vom Büro bestätigen (${open.length})`); bulk.type = 'button'; bulk.id = 'payDaysOfficeAll';
            bulk.addEventListener('click', event => officeStep(open, 'tage', event.currentTarget));
            actions.append(bulk);
        }
        const print = el('button', 'button-primary', 'Arbeitstage-Liste drucken'); print.type = 'button'; print.id = 'payDaysPrint'; print.disabled = !rows.length;
        print.addEventListener('click', () => {
            const range = Abrechnung.monthRange(month);
            printSheet([
                el('h1', null, 'Arbeitstage-Liste · Temporäre Dolmetscher/innen'),
                el('p', 'print-meta', `Arbeitstage und Sondertage ohne Parkgebühren (Zwischenstand für die Buchhaltung) · ${range.label} · Zeitraum ${range.period} · Tagessatz ${euro(rate)} · ${rows.length} ${rows.length === 1 ? 'Person' : 'Personen'}`),
                printTable(['Nr.', 'Name of Employee', 'Arbeitstage', 'Sondertage', 'Salary', 'Tage bestätigt', 'Bemerkung'],
                    rows.map((row, index) => [index + 1, row.fullName || row.name, row.workdays ?? '–', row.specialText || '', row.salary == null ? '–' : euro(row.salary), daysConfirmedText(row), row.remark || '']),
                    ['', 'Summe', rows.reduce((sum, row) => sum + (row.workdays || 0), 0), '', euro(result.totals.salary), '', '']),
                signatureBlock()
            ]);
        });
        const excel = el('button', 'button-secondary', 'Excel (nur Arbeitstage)'); excel.type = 'button'; excel.id = 'payDaysExcel'; excel.disabled = !rows.length;
        excel.addEventListener('click', async () => {
            if (typeof XlsxEndliste === 'undefined' || !XlsxEndliste.buildDays) { showToast('Die Excel-Datei kann gerade nicht erstellt werden.', 'error'); return; }
            excel.disabled = true;
            try {
                const data = daysData();
                const blob = await XlsxEndliste.buildDays(data);
                const url = URL.createObjectURL(blob);
                const link = el('a'); link.href = url; link.download = XlsxEndliste.daysFileName(data.label); link.rel = 'noopener';
                document.body.append(link); link.click(); link.remove();
                setTimeout(() => URL.revokeObjectURL(url), 60000);
                showToast(`${XlsxEndliste.daysFileName(data.label)} heruntergeladen – Arbeitstage ohne Parkgebühren.`, 'success');
            } catch (error) { showToast(`Excel konnte nicht erstellt werden: ${error.message}`, 'error'); }
            excel.disabled = false;
        });
        actions.append(print, excel);
    }
    function renderLists() {
        const gate = $('payrollListsGate');
        if (!gate) return;
        const open = Abrechnung.checksOpen(result.rows);
        const withReceipts = result.rows.filter(row => row.receiptCount > 0);
        const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
        $('payrollTemplateInfo').textContent = `${Abrechnung.monthRange(month).label}: ${count(result.rows.length, 'Person', 'Personen')} in der Endliste · ${count(withReceipts.length, 'Parkbelege-Vorlage', 'Parkbelege-Vorlagen')} · Tagessatz ${euro(rate)} · Bearbeiter/in: ${profile?.full_name || '–'}${checkDate ? ` · Prüfdatum ${Abrechnung.longDate(checkDate)}` : ''}`;
        if (!result.rows.length) { gate.textContent = 'Für diesen Monat steht niemand in der Endliste.'; gate.dataset.state = 'warn'; }
        else if (open.length) { gate.textContent = `Die Endliste gibt es erst, wenn alle bestätigt haben. Noch offen (${open.length}): ${open.map(row => row.name).join(', ')} – oben „Erinnern“ oder Schritt 5 „Überprüfung“.`; gate.dataset.state = 'warn'; }
        else { gate.textContent = 'Alle Dolmetscher haben ihren Monat bestätigt ✓ – die Endliste kann erstellt werden.'; gate.dataset.state = 'ok'; }
        const locked = Boolean(open.length) || !result.rows.length;
        ['payrollExcel', 'payrollPrint'].forEach(id => { const node = $(id); if (node) { node.disabled = locked; node.title = locked ? 'Erst, wenn alle Dolmetscher bestätigt haben' : ''; } });
        const receiptsButton = $('payrollPrintReceipts');
        if (receiptsButton) { receiptsButton.disabled = !withReceipts.length; receiptsButton.textContent = withReceipts.length ? `Alle Parkbelege-Vorlagen drucken (${withReceipts.length})` : 'Keine Parkbelege in diesem Monat'; }
    }
    $('payrollExcel')?.addEventListener('click', async event => {
        const button = event.currentTarget;
        if (typeof XlsxEndliste === 'undefined') { showToast('Die Excel-Funktion konnte nicht geladen werden. Seite neu laden.', 'error'); return; }
        if (!listsGateOpen()) { showToast('Erst, wenn alle Dolmetscher bestätigt haben.', 'error'); return; }
        button.disabled = true;
        const label = button.textContent;
        button.textContent = 'Excel wird erstellt …';
        try {
            const data = excelData();
            const blob = await XlsxEndliste.build(data);
            const url = URL.createObjectURL(blob);
            const link = el('a'); link.href = url; link.download = XlsxEndliste.fileName(data.label); link.rel = 'noopener';
            document.body.append(link); link.click(); link.remove();
            window.setTimeout(() => URL.revokeObjectURL(url), 60000);
            showToast(`${XlsxEndliste.fileName(data.label)} heruntergeladen – Endliste und ${data.rows.filter(row => row.receipts.length).length} Parkbelege-Vorlagen.`, 'success');
        } catch (error) { showToast(error.message || 'Die Excel-Datei konnte nicht erstellt werden.', 'error'); }
        finally { button.disabled = false; button.textContent = label; }
    });
    // Alle Parkbelege-Vorlagen auf einmal: je Person eine Seite.
    $('payrollPrintReceipts')?.addEventListener('click', () => {
        const withReceipts = result.rows.filter(row => row.receiptCount > 0);
        if (!withReceipts.length) { showToast('In diesem Monat gibt es keine Parkbelege.', 'info'); return; }
        printSheet(withReceipts.flatMap((row, index) => personSheet(row, index > 0)));
    });

    // ---------- Archiv: Freigegebenes je Dolmetscher ----------
    // Jede Freigabe ist ein fester Stand (genau das, was die Person im Portal sieht). Hier stehen alle Freigaben aller
    // Monate, geordnet nach Person: so bleibt die Endliste des laufenden Monats übersichtlich und nichts geht verloren.
    const STATEMENT_STATE = { offen: 'freigegeben', 'bestätigt': 'bestätigt', einwand: 'Einwand' };
    const STATEMENT_PILL = { offen: 'in Arbeit', 'bestätigt': 'erledigt', einwand: 'offen' };
    const stamp = value => value ? new Date(value).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
    const statementLabel = item => item.data?.label || Abrechnung.monthRange(item.month).label;
    const statementName = item => profiles.find(person => person.id === item.profile_id)?.full_name || item.person_name || 'Ohne Namen';
    const own = data => Array.isArray(data?.receipts) ? data.receipts.length : 0;

    const releasedText = item => item.data?.running ? `Im Portal seit ${stamp(item.released_at)} · wird von selbst aktualisiert` : `Im Portal freigegeben am ${stamp(item.released_at)}${item.released_by ? ` von ${item.released_by}` : ''}`;

    async function loadArchive() {
        const { data, error } = await client.from('tt_statements').select('*').order('month', { ascending: false });
        archive = error ? [] : data.filter(item => !item.data?.paused && !item.data?.running);
        renderArchive();
        if (error) $('archiveSummary').textContent = TerminCloud.germanError(error);
    }

    function statementState(item) {
        if (item.data?.running && item.response !== 'einwand') return 'laufender Stand – wird von selbst aktualisiert';
        if (item.response === 'bestätigt') return `bestätigt am ${stamp(item.responded_at)}`;
        if (item.response === 'einwand') return `Einwand${item.response_note ? `: „${item.response_note}“` : ''}`;
        return 'freigegeben – wartet auf die Bestätigung';
    }

    // Zeilen einer Abrechnung, wie sie die Person im Portal sieht: [Bezeichnung, Angabe]
    function statementLines(item) {
        const data = item.data || {};
        const short = iso => Abrechnung.longDate(iso).slice(0, 6);
        const special = Array.isArray(data.specialDays) ? data.specialDays : [];
        const own = Array.isArray(data.receipts) ? data.receipts : [];
        return [
            ['Zeitraum', data.period || Abrechnung.monthRange(item.month).period],
            ['Arbeitstage', `${data.workdays ?? '–'}${data.dates?.length ? ` (${data.dates.map(short).join(', ')})` : ''}`],
            [`davon normale Tage × ${euro(data.rate || 0)}`, `${(data.workdays ?? 0) - (data.specialCount ?? 0)} Tage`],
            ...special.map(day => [`Sondertag ${short(day.date)}${day.job ? ` · ${day.job}` : ''}`, `${euro(day.amount)}${day.counts === 'prüfen' ? ' (wird geprüft)' : ''}`]),
            ['Salary', euro(data.salary || 0)],
            ...own.map(receipt => [`Beleg ${short(receipt.date)} · ${receipt.place || receipt.kind || ''}`, euro(receipt.amount)]),
            [`Belege gesamt (${own.length})`, euro(data.receiptSum || 0)],
            ...(data.remark ? [['Bemerkung', data.remark]] : [])
        ];
    }

    function printStatement(item) {
        const data = item.data || {};
        printSheet([
            el('h1', null, `Abrechnung ${statementLabel(item)}`),
            el('p', null, 'Temporäre Dolmetscher/innen · Arbeitstage, Sondertage und Belege'),
            el('p', 'print-meta', `Dolmetscher/in: ${statementName(item)}   ·   ${releasedText(item)}   ·   Stand: ${statementState(item)}`),
            printTable(['Position', 'Angabe / Betrag'], statementLines(item), ['Gesamtbetrag', euro(data.total || 0)])
        ]);
    }

    let shownStatement = null;
    function showStatement(item) {
        shownStatement = item;
        $('statementDialogTitle').textContent = `${statementName(item)} · ${statementLabel(item)}`;
        $('statementDialogMeta').textContent = `${releasedText(item)} · ${statementState(item)}`;
        const body = $('statementDialogBody');
        body.replaceChildren(...statementLines(item).map(([term, value]) => { const row = el('div', 'statement-line'); row.append(el('span', null, term), el('span', null, value)); return row; }));
        const total = el('div', 'statement-line is-total');
        total.append(el('span', null, 'Gesamtbetrag'), el('span', null, euro(item.data?.total || 0)));
        body.append(total);
        const dialog = $('statementDialog');
        if (!dialog.open) dialog.showModal();
    }
    $('statementDialogClose').addEventListener('click', () => $('statementDialog').close());
    $('statementDialogPrint').addEventListener('click', () => { if (shownStatement) { $('statementDialog').close(); printStatement(shownStatement); } });

    function renderArchive() {
        const list = $('archiveList');
        if (!list) return;
        if (archive == null) { $('archiveSummary').textContent = ''; list.replaceChildren(el('p', 'directory-empty', 'Das Archiv wird geladen …')); return; }
        // Je Person (Konto): Der Name kommt aus dem Konto – so stehen alle Monate unter einem Namen, auch nach einer Umbenennung.
        const groups = new Map();
        archive.forEach(item => {
            const key = item.profile_id || `name:${Abrechnung.key(item.person_name)}`;
            if (!groups.has(key)) groups.set(key, { key, name: statementName(item), items: [] });
            groups.get(key).items.push(item);
        });
        const persons = [...groups.values()].sort((left, right) => left.name.localeCompare(right.name, 'de'));
        const fold = text => String(text || '').toLocaleLowerCase('de');
        const shown = persons.filter(person => !archiveQuery || fold(person.name).includes(fold(archiveQuery)));
        $('archiveSummary').textContent = archive.length
            ? `${archive.length} ${archive.length === 1 ? 'Abrechnung' : 'Abrechnungen'} · ${persons.length} ${persons.length === 1 ? 'Person' : 'Personen'}${archiveQuery ? ` · ${shown.length} gefunden` : ''}`
            : '';
        list.replaceChildren();
        if (!archive.length) { list.append(el('p', 'directory-empty', 'Noch nichts freigegeben. Sobald du eine Abrechnung im Portal freigibst, steht sie hier – unter dem Namen der Person.')); return; }
        if (!shown.length) { list.append(el('p', 'directory-empty', 'Kein Name passt zur Suche.')); return; }
        shown.forEach(person => {
            const items = [...person.items].sort((left, right) => String(right.month).localeCompare(String(left.month)));
            const box = el('details', 'archive-person');
            box.dataset.person = person.key;
            box.open = archiveOpen.has(person.key) || Boolean(archiveQuery) || shown.length === 1;
            box.addEventListener('toggle', () => { if (box.open) archiveOpen.add(person.key); else archiveOpen.delete(person.key); });
            const summary = el('summary');
            const waiting = items.filter(item => item.response === 'offen' && !item.data?.running).length;
            const objections = items.filter(item => item.response === 'einwand').length;
            const sum = items.reduce((total, item) => total + Number(item.data?.total || 0), 0);
            const info = el('span', 'archive-person-info', `${items.length} ${items.length === 1 ? 'Abrechnung' : 'Abrechnungen'} · zuletzt ${statementLabel(items[0])} · zusammen ${euro(sum)}`);
            summary.append(el('strong', 'archive-person-name', person.name), info);
            if (objections) { const pill = el('span', 'status-pill', objections === 1 ? 'Einwand' : `${objections} Einwände`); pill.dataset.status = 'offen'; summary.append(pill); }
            else if (waiting) { const pill = el('span', 'status-pill', waiting === 1 ? 'wartet auf Bestätigung' : `${waiting} warten auf Bestätigung`); pill.dataset.status = 'in Arbeit'; summary.append(pill); }
            const wrap = el('div', 'fleet-table-wrap');
            const table = el('table', 'fleet-table archive-table');
            const head = el('tr');
            ['Monat', 'Arbeitstage', 'Salary', 'Belege', 'Gesamt', 'Freigegeben', 'Stand im Portal', 'Aktion'].forEach(text => head.append(el('th', null, text)));
            const thead = el('thead');
            thead.append(head);
            const tbody = el('tbody');
            items.forEach(item => {
                const data = item.data || {};
                const tr = el('tr');
                tr.dataset.month = item.month;
                const live = item.data?.running && item.response !== 'einwand';
                const state = el('span', 'status-pill', live ? 'laufend' : STATEMENT_STATE[item.response] || item.response);
                state.dataset.status = live ? 'bekannt' : STATEMENT_PILL[item.response] || 'bekannt';
                const stateCell = el('td');
                stateCell.append(state);
                if (item.response === 'bestätigt') stateCell.append(el('small', 'payroll-sub', `am ${stamp(item.responded_at)}`));
                if (item.response === 'einwand' && item.response_note) stateCell.append(el('small', 'payroll-sub payroll-objection', `„${item.response_note}“`));
                const actions = el('td', 'archive-actions');
                const view = el('button', 'button-secondary fleet-end-button', 'Ansehen');
                view.type = 'button';
                view.setAttribute('aria-label', `Abrechnung ${statementLabel(item)} von ${person.name} ansehen`);
                view.addEventListener('click', () => showStatement(item));
                const print = el('button', 'button-secondary fleet-end-button', 'Drucken');
                print.type = 'button';
                print.setAttribute('aria-label', `Abrechnung ${statementLabel(item)} von ${person.name} drucken`);
                print.addEventListener('click', () => printStatement(item));
                const open = el('button', 'button-quiet', 'Zum Monat');
                open.type = 'button';
                open.title = 'Diesen Monat in der Endliste öffnen (zum Ändern oder neu Freigeben)';
                open.addEventListener('click', () => {
                    month = item.month;
                    try { sessionStorage.setItem(MONTH_KEY, month); } catch (error) { /* gilt dann nur bis zum Neuladen */ }
                    tab = 'list';
                    refresh();
                });
                actions.append(view, print, open);
                tr.append(el('td', null, statementLabel(item)), el('td', null, String(data.workdays ?? '–')), el('td', 'payroll-number', euro(data.salary || 0)),
                    el('td', 'payroll-number', own(data) ? `${euro(data.receiptSum || 0)} (${own(data)})` : '–'), el('td', 'payroll-number payroll-total', euro(data.total || 0)),
                    el('td', null, `${stamp(item.released_at)}${item.released_by ? ` · ${item.released_by}` : ''}`), stateCell, actions);
                tbody.append(tr);
            });
            table.append(thead, tbody);
            wrap.append(table);
            box.append(summary, wrap);
            list.append(box);
        });
    }
    $('archiveSearch').addEventListener('input', () => { archiveQuery = $('archiveSearch').value.trim(); renderArchive(); });

    // ---------- Druck ----------
    function printSheet(nodes) {
        $('printArea').replaceChildren(...nodes);
        document.body.classList.add('is-printing-sheet');
        const done = () => { document.body.classList.remove('is-printing-sheet'); window.removeEventListener('afterprint', done); };
        window.addEventListener('afterprint', done);
        window.print();
    }

    function printTable(headers, rows, footer) {
        const table = el('table', 'print-table');
        const head = el('tr');
        headers.forEach(text => head.append(el('th', null, text)));
        const thead = el('thead');
        thead.append(head);
        const tbody = el('tbody');
        rows.forEach(cells => { const tr = el('tr'); cells.forEach(text => tr.append(el('td', null, String(text)))); tbody.append(tr); });
        table.append(thead, tbody);
        if (footer) { const tfoot = el('tfoot'); const tr = el('tr'); footer.forEach(text => tr.append(el('td', null, String(text)))); tfoot.append(tr); table.append(tfoot); }
        return table;
    }

    // Parkbelege-Vorlage einer Person („Abrechnung Parkgebühren“) – als Druckseite; `pageBreak` beginnt eine neue Seite.
    function personSheet(row, pageBreak = false) {
        const range = Abrechnung.monthRange(month);
        const own = receipts.filter(item => Abrechnung.key(item.person_name) === Abrechnung.key(row.name) && item.status !== 'abgelehnt').sort((a, b) => String(a.date).localeCompare(String(b.date)));
        const title = el('h1', null, 'Abrechnung Parkgebühren');
        if (pageBreak) title.classList.add('print-page-break');
        return [
            title,
            el('p', null, 'Temporäre Dolmetscher/innen · Erstattung von Parkgebühren'),
            el('p', 'print-meta', `Dolmetscher/in: ${row.fullName || row.name}   ·   Monat: ${range.label}   ·   Zeitraum: ${range.period}   ·   Belege: ${own.length}`),
            printTable(['Nr.', 'Datum', 'Ort / Parkplatz', 'Nachweis', 'Betrag'], own.map((item, index) => [index + 1, Abrechnung.longDate(item.date), item.place, item.proof, euro(item.amount)]), ['', '', '', 'Gesamtbetrag', euro(row.receiptSum)])
            // R131: Unterschrift nur auf der Endliste – nicht auf jeder Parkbelege-Vorlage.
        ];
    }
    function printPerson(row) { printSheet(personSheet(row)); }
    // Unterschrift mit dem Namen der Bearbeiterin / des Bearbeiters (R117).
    function signatureBlock() {
        const signature = el('div', 'print-signature');
        signature.append(el('p', null, 'Sachlich und rechnerisch richtig.'),
            el('p', 'print-sign-meta', `Bearbeitet von: ${profile?.full_name || '____________________'}`),
            el('p', 'print-sign-line', `${checkDate ? Abrechnung.longDate(checkDate) : '____________'}        ______________________________`),
            el('p', 'print-sign-caption', 'Datum                       Unterschrift Bearbeiter/in'));
        return signature;
    }

    $('payrollPrint').addEventListener('click', () => {
        if (!listsGateOpen()) { showToast('Erst, wenn alle Dolmetscher bestätigt haben.', 'error'); return; }
        const range = Abrechnung.monthRange(month);
        printSheet([
            el('h1', null, 'Endliste · Temporäre Dolmetscher/innen'),
            el('p', 'print-meta', `Arbeitstage und Parkgebühren · ${range.label} · Zeitraum ${range.period} · Tagessatz ${euro(rate)} · ${result.rows.length} ${result.rows.length === 1 ? 'Person' : 'Personen'}`),
            printTable(['Nr.', 'Name of Employee', 'Arbeitstage', 'Sondertage', 'Parkgebühr', 'Salary', 'Total Amount', 'Bemerkung'],
                result.rows.map((row, index) => [index + 1, row.fullName || row.name, row.workdays ?? '–', row.specialText || '', euro(row.receiptSum), row.salary == null ? '–' : euro(row.salary), row.total == null ? '–' : euro(row.total), row.remark]),
                ['', 'Summe', result.rows.reduce((sum, row) => sum + (row.workdays || 0), 0), '', euro(result.totals.receipts), euro(result.totals.salary), euro(result.totals.total), '']),
            signatureBlock()
        ]);
    });

    refresh();
})();
