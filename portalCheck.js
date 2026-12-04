// Monatsprüfung im Portal (R117): Am Monatsende prüft jede temporäre Dolmetscherin / jeder Dolmetscher den eigenen Monat –
// Belegblatt gescannt? Stimmen die Tage? – und bestätigt bis zur Frist (Ende des 3. Werktags nach dem 1.). Stimmt ein Tag
// nicht (Tag fehlt, Sondertag, falsch gerechnet), gibt es je Tag eine Rückmeldung mit Vermerk und Nachweis. Das Büro
// prüft danach; die Endliste gibt es erst, wenn alle bestätigt haben. Wer die Frist verpasst, kommt nach Entscheidung des
// Büros in den nächsten Monat.
(function () {
    'use strict';
    const Frist = typeof MonatsFrist !== 'undefined' ? MonatsFrist : null;
    const states = new Map();                 // Monat → Stand (tt_month_check_state)
    const KIND = { fehlt: 'Tag fehlt', sondertag: 'Sondertag', falsch: 'Falsch gerechnet / anderes' };
    const core = () => window.PortalCore;
    const client = () => core()?.client;
    const monthLabel = month => { const [year, number] = month.split('-').map(Number); return `${['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'][number - 1]} ${year}`; };
    const dateShort = iso => iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' }) : '';
    const missing = error => /does not exist|schema cache|PGRST202|PGRST205|function .* not found/i.test(`${error?.code || ''} ${error?.message || ''}`);

    // Welche Monate kommen für die Prüfung in Frage? Der Vormonat – und der laufende, sobald er vorbei ist.
    // R133: Am letzten Tag des Monats darf schon vorab bestätigt werden – dann zählt der laufende Monat mit.
    const lastDayOf = month => { const [y, m] = month.split('-').map(Number); return `${month}-${String(new Date(y, m, 0).getDate()).padStart(2, '0')}`; };
    const todayIso = () => new Date().toLocaleDateString('sv-SE');
    const fromLastDay = (month, now = new Date()) => todayIso() >= lastDayOf(month);
    const candidates = () => { const now = new Date(); const list = [Frist.previousMonth(now)]; if (Frist.monthOver(Frist.currentMonth(now), now) || fromLastDay(Frist.currentMonth(now), now)) list.push(Frist.currentMonth(now)); return list; };
    async function loadMonth(month) {
        if (!client() || !Frist) return null;
        const { data, error } = await client().rpc('tt_month_check_state', { p_month: month });
        if (error) { if (!missing(error)) console.warn('Monatsprüfung:', error.message); states.set(month, null); return null; }
        states.set(month, data || null);
        return data;
    }
    async function load() {
        if (!core()?.profile?.()?.active || core().isFest()) return;
        await Promise.all(candidates().map(loadMonth));
        core()?.refreshHome?.();
    }
    const show = (month, state) => Boolean(state && (state.reminder_sent_at || state.days_sent_at || state.check || ((Frist.monthOver(month) || fromLastDay(month)) && month >= Frist.previousMonth())));
    const daysDone = state => Boolean(state?.check?.days_confirmed_at) || ['bestätigt', 'rückmeldung', 'erledigt'].includes(state?.check?.status || '');
    const receiptsDone = state => Boolean(state?.check?.receipts_done_at) || ['bestätigt', 'rückmeldung', 'erledigt'].includes(state?.check?.status || '');
    async function doStep(month, which) {
        const { data, error } = await client().rpc('tt_month_step', { p_month: month, p_step: which });
        if (error) { core().toast(missing(error) ? 'Dafür fehlt noch ein Datenbank-Update (Update 75). Bitte der Einsatzleitung Bescheid sagen.' : TerminCloud.germanError(error), 'error'); return false; }
        const state = states.get(month) || { month };
        state.check = data;
        states.set(month, state);
        return true;
    }
    const deadlineOf = (month, state) => state?.deadline || Frist.deadline(month);
    const feedbackOf = state => Array.isArray(state?.check?.feedback) ? state.check.feedback : [];

    // Hinweis für die Startseite: offene Prüfung mit Frist.
    function notice() {
        for (const month of candidates()) {
            const state = states.get(month);
            if (!show(month, state)) continue;
            const status = state.check?.status || 'offen';
            if (status !== 'offen') continue;
            const count = Frist.countdown(deadlineOf(month, state));
            // R136: Die Parkbelege sind ein eigener Schritt – erst wenn das Büro ihn schickt, gibt es dazu einen Hinweis.
            if (daysDone(state) && !state.receipts_sent_at) continue;
            const what = !daysDone(state) ? 'Arbeitstage bestätigen' : 'Parkbelege: Belegblatt scannen oder „Keine Parkbelege“';
            return { month, text: count.over ? `Abrechnung ${monthLabel(month)}: ${what} – Frist abgelaufen, bitte jetzt` : `Abrechnung ${monthLabel(month)}: ${what} – ${count.text}` };
        }
        return null;
    }

    async function respond(month, status, feedback) {
        const { data, error } = await client().rpc('tt_month_check_respond', { p_month: month, p_status: status, p_feedback: feedback });
        if (error) { core().toast(missing(error) ? 'Dafür fehlt noch ein Datenbank-Update (Update 69). Bitte der Einsatzleitung Bescheid sagen.' : TerminCloud.germanError(error), 'error'); return false; }
        const state = states.get(month) || { month };
        state.check = data;
        states.set(month, state);
        return true;
    }

    // Rückmeldung zu einem Tag: Art, Vermerk, Nachweis (Foto). Ein fehlender Tag wird zusätzlich als Zusatztag gemeldet.
    function openFeedback(month, date = '', kind = 'falsch') {
        const { el, toast, profile } = core();
        const dialog = el('dialog', 'confirm-dialog feedback-dialog');
        const form = el('form'); form.noValidate = true;
        form.append(el('h2', null, 'Was stimmt nicht?'));
        const dateField = el('label', 'fleet-field'); dateField.append(el('span', null, 'Tag'));
        const dateInput = el('input'); dateInput.type = 'date'; dateInput.value = date; dateInput.min = `${month}-01`; dateInput.max = Frist ? `${month}-${String(new Date(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0).getDate()).padStart(2, '0')}` : '';
        dateField.append(dateInput);
        const choices = el('div', 'choice-grid');
        Object.entries(KIND).forEach(([value, label]) => {
            const row = el('label'); const radio = el('input'); radio.type = 'radio'; radio.name = 'kind'; radio.value = value; radio.checked = value === kind;
            row.append(radio, el('span', null, label)); choices.append(row);
        });
        const note = el('textarea'); note.rows = 3; note.maxLength = 500; note.placeholder = 'Kurz beschreiben – z. B. „Begleitung im Krankenhaus, Termin stand nicht im Plan“ oder „Flughafen-Einsatz, Sondertag 100 €“'; note.setAttribute('aria-label', 'Vermerk');
        const photoField = el('label', 'fleet-field'); photoField.append(el('span', null, 'Nachweis (Foto, optional)'));
        const photo = el('input'); photo.type = 'file'; photo.accept = 'image/*,application/pdf'; photoField.append(photo);
        const buttons = el('div', 'modal-buttons');
        const cancel = el('button', 'button-secondary', 'Abbrechen'); cancel.type = 'button';
        const send = el('button', 'button-primary', 'Rückmeldung speichern'); send.type = 'submit';
        buttons.append(cancel, send);
        form.append(dateField, choices, note, photoField, el('p', 'field-hint', 'Das Büro prüft jede Rückmeldung. Du kannst den Monat trotzdem bestätigen – die Rückmeldung bleibt dabei offen.'), buttons);
        dialog.append(form);
        const close = () => { dialog.close(); dialog.remove(); };
        cancel.addEventListener('click', close);
        dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
        form.addEventListener('submit', async event => {
            event.preventDefault();
            const chosen = form.querySelector('input[name=kind]:checked')?.value || 'falsch';
            if (!dateInput.value) { toast('Bitte den Tag wählen.', 'error'); dateInput.focus(); return; }
            if (!note.value.trim()) { toast('Bitte schreib kurz, was nicht stimmt.', 'error'); note.focus(); return; }
            send.disabled = true;
            let photoPath = '';
            const file = photo.files?.[0];
            if (file) {
                const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 5) || 'jpg';
                photoPath = `${profile().id}/pruefung/${month}/${Date.now()}.${ext}`;
                const upload = await client().storage.from('schaeden').upload(photoPath, file, { contentType: file.type || 'application/octet-stream' });
                if (upload.error) { toast(`Der Nachweis konnte nicht hochgeladen werden: ${TerminCloud.germanError(upload.error)}`, 'error'); send.disabled = false; return; }
            }
            if (chosen === 'fehlt') {
                // Ein fehlender Tag wird wie bisher als Zusatztag gemeldet – das Büro bestätigt ihn dann, und er zählt.
                const extra = await client().from('tt_extra_days').insert({ date: dateInput.value, note: note.value.trim() });
                if (extra.error && !/schon einen Eintrag/.test(extra.error.message || '')) console.warn('Zusatztag:', extra.error.message);
            }
            const state = states.get(month);
            const current = state?.check?.status || 'offen';
            const feedback = [...feedbackOf(state), { date: dateInput.value, kind: chosen, note: note.value.trim(), photo_path: photoPath, at: new Date().toISOString(), done: false }];
            const ok = await respond(month, current === 'offen' ? 'offen' : 'rückmeldung', feedback);
            send.disabled = false;
            if (!ok) return;
            close();
            toast('Rückmeldung gespeichert – das Büro prüft sie.', 'success');
            TerminCloud.callFunction?.({ action: 'extraDay', date: dateInput.value, count: 1 })?.catch?.(() => null);
            core().refreshStatement?.();
        });
        document.body.append(dialog);
        dialog.showModal();
        (date ? note : dateInput).focus();
    }

    // Die Karte „Monatsprüfung“ oben in „Meine Abrechnung“.
    async function render(month, body) {
        if (!core() || core().isFest() || !Frist) return;
        if (!states.has(month)) await loadMonth(month);
        const state = states.get(month);
        if (!show(month, state)) return;
        const { el } = core();
        const check = state.check;
        const status = check?.status || 'offen';
        const deadline = deadlineOf(month, state);
        const count = Frist.countdown(deadline);
        const feedback = feedbackOf(state);
        const card = el('section', 'month-check');
        card.dataset.state = status;
        card.id = 'monthCheck';
        const head = el('div', 'month-check-head');
        head.append(el('h3', null, `Monatsprüfung ${monthLabel(month)}`));
        // R136: Zwei getrennte Runden – Parkbelege erst, wenn das Büro diesen Schritt geschickt hat (oder er schon erledigt ist).
        const receiptsRound = Boolean(state.receipts_sent_at) || receiptsDone(state);
        const waiting = status === 'offen' && daysDone(state) && !receiptsRound;
        if (status === 'offen' && !waiting) { const counter = el('span', 'month-check-counter', count.over ? `Frist abgelaufen · ${count.text}` : count.text); counter.dataset.state = count.over ? 'over' : (count.ms < 86400000 ? 'soon' : 'ok'); counter.id = 'monthCheckCounter'; head.append(counter); }
        card.append(head);
        if (status === 'offen' && !waiting) card.append(el('p', 'month-check-deadline', `Bitte bis ${Frist.label(deadline)} prüfen und bestätigen. ${Frist.RULE}`));

        if (status === 'offen') {
            const steps = el('ol', 'month-check-steps');
            const step = (number, done, title, hint, ...buttons) => {
                const item = el('li', 'month-check-step'); item.dataset.done = done ? 'ja' : ''; item.dataset.step = ['', 'tage', 'belege', 'fertig'][number] || '';
                const text = el('div'); text.append(el('strong', null, title));
                if (hint) text.append(el('small', null, hint));
                buttons.filter(Boolean).forEach(button => text.append(button));
                item.append(el('span', 'month-check-no', done ? '✓' : String(number)), text);
                return item;
            };
            // 1 · Arbeitstage bestätigen (geht schon am letzten Tag des Monats)
            const d1 = daysDone(state);
            const wrong = el('button', 'button-secondary', 'Ein Tag stimmt nicht'); wrong.type = 'button'; wrong.id = 'monthCheckWrong';
            wrong.addEventListener('click', () => openFeedback(month));
            const confirmDays = el('button', 'button-primary big-button', feedback.length ? `Rest stimmt – Tage bestätigen (${feedback.length} ${feedback.length === 1 ? 'Rückmeldung' : 'Rückmeldungen'})` : 'Meine Tage stimmen – bestätigen'); confirmDays.type = 'button'; confirmDays.id = 'monthCheckDays';
            confirmDays.addEventListener('click', async () => {
                confirmDays.disabled = true;
                if (await doStep(month, 'tage')) { core().toast(receiptsRound ? 'Danke – deine Arbeitstage sind bestätigt. Jetzt noch die Parkbelege.' : 'Danke – deine Arbeitstage sind bestätigt. Die Parkbelege-Prüfung schickt dir das Büro separat.', 'success'); core().refreshStatement?.(); core().refreshHome?.(); }
                confirmDays.disabled = false;
            });
            steps.append(step(1, d1, 'Arbeitstage bestätigen', d1 ? `Bestätigt am ${new Date(check.days_confirmed_at || check.confirmed_at).toLocaleDateString('de-DE')}${check?.days_confirmed_by ? ' vom Büro' : ''} ✓` : 'Unten stehen deine Tage des Monats. Fehlt einer, war einer ein Sondertag oder stimmt etwas nicht? Dann beim Tag auf „Stimmt nicht“ tippen – sonst hier bestätigen.', d1 ? null : wrong, d1 ? null : confirmDays));
            // 2 · Parkbelege: Belegblatt scannen oder „Keine Parkbelege“
            const d2 = receiptsDone(state);
            const hasReceipts = state.sheets > 0 || state.receipts > 0;
            const scan = el('button', hasReceipts ? 'button-secondary' : 'button-primary big-button', hasReceipts ? 'Weitere Seite scannen' : 'Belegblatt scannen'); scan.type = 'button'; scan.id = 'monthCheckScan';
            scan.addEventListener('click', () => { if (window.PortalSheets) PortalSheets.open(); else core().goTo('receipts'); });
            const allIn = el('button', 'button-primary big-button', `Alle Belege sind drin – fertig (${state.receipts} ${state.receipts === 1 ? 'Beleg' : 'Belege'})`); allIn.type = 'button'; allIn.id = 'monthCheckReceipts';
            allIn.addEventListener('click', async () => { allIn.disabled = true; if (await doStep(month, 'belege')) { core().toast('Danke – Parkbelege erledigt.', 'success'); core().refreshStatement?.(); core().refreshHome?.(); } allIn.disabled = false; });
            const none = el('button', hasReceipts ? 'button-quiet' : 'button-secondary', 'Keine Parkbelege in diesem Monat'); none.type = 'button'; none.id = 'monthCheckNone';
            none.addEventListener('click', async () => {
                const ok = core().askYesNo ? await core().askYesNo({ title: 'Keine Parkbelege?', text: `Für ${monthLabel(month)} werden dann 0 € Parkgebühren abgerechnet.`, okLabel: 'Ja, keine Parkbelege' }) : true;
                if (!ok) return;
                none.disabled = true;
                if (await doStep(month, 'keine_belege')) { core().toast('Notiert: keine Parkbelege (0 €).', 'success'); core().refreshStatement?.(); core().refreshHome?.(); }
                none.disabled = false;
            });
            const undo = el('button', 'button-quiet', check?.no_receipts ? 'Doch Belege – zurück' : 'Noch einen Beleg nachreichen'); undo.type = 'button'; undo.id = 'monthCheckUndo';
            undo.addEventListener('click', async () => { if (await doStep(month, 'belege_zurueck')) { core().refreshStatement?.(); if (!check?.no_receipts && window.PortalSheets) PortalSheets.open(); } });
            const handed = state.sheets > 0 ? `${state.receipts} ${state.receipts === 1 ? 'Beleg' : 'Belege'} auf ${state.sheets} ${state.sheets === 1 ? 'Seite' : 'Seiten'}` : `${state.receipts} ${state.receipts === 1 ? 'Beleg' : 'Belege'}`;
            if (receiptsRound) {
                steps.append(step(2, d2, 'Parkbelege', d2 ? (check?.no_receipts ? `Keine Parkbelege in diesem Monat (0 €)${check?.receipts_done_by ? ' – vom Büro eingetragen' : ''} ✓` : `${handed} eingereicht${check?.receipts_done_by ? ' – vom Büro bestätigt' : ''} ✓`) : hasReceipts ? `${handed} eingereicht. Alles drin? Dann „fertig“.` : 'Alle Park- und Tankbelege des Monats auf weißes Papier kleben und einmal scannen – oder „Keine Parkbelege“, wenn du keine hast.', d2 ? undo : scan, d2 ? null : (hasReceipts ? allIn : none), d2 || !hasReceipts ? null : none));
            } else {
                // Noch nicht dran: Das Büro schickt die Parkbelege-Prüfung als eigene Anfrage.
                const locked = step(2, false, 'Parkbelege', `Kommt als eigener Schritt: Das Büro schickt dir die Parkbelege-Prüfung separat – dann scannst du dein Belegblatt oder tippst „Keine Parkbelege“.${hasReceipts ? ` (${handed} hast du schon eingereicht.)` : ''}`);
                locked.dataset.locked = 'ja';
                steps.append(locked);
            }
            // 3 · Fertig
            steps.append(step(3, false, 'Fertig', d1 && d2 ? 'Beides erledigt – dein Monat ist bestätigt.' : waiting ? 'Tage bestätigt ✓ – du musst gerade nichts tun. Es geht weiter, sobald das Büro die Parkbelege-Prüfung schickt.' : count.over ? `Die Frist ist abgelaufen – bitte ${receiptsRound ? 'beide Schritte' : 'die Tage'} trotzdem jetzt bestätigen. Das Büro entscheidet, ob der Monat noch aufgenommen wird.` : receiptsRound ? 'Sobald Tage und Parkbelege erledigt sind, ist dein Monat bestätigt – du musst nichts mehr tun.' : 'Jetzt nur die Arbeitstage bestätigen. Die Parkbelege kommen als eigener Schritt später.'));
            card.append(steps);
            if (count.over && !waiting) card.append(el('p', 'month-check-late', `Frist verpasst (${Frist.label(deadline)}). Ohne Bestätigung kann das Büro den Monat in den nächsten Monat verschieben.`));
        } else {
            const when = check?.confirmed_at ? new Date(check.confirmed_at).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
            const text = {
                'bestätigt': check?.days_confirmed_by || check?.receipts_done_by
                    ? `Das Büro hat deinen Monat am ${when} bestätigt ✓ (${[check?.days_confirmed_by ? 'Arbeitstage' : '', check?.receipts_done_by ? 'Parkbelege' : ''].filter(Boolean).join(' und ')} vom Büro eingetragen). Du musst nichts mehr tun.${check?.no_receipts ? ' (Keine Parkbelege: 0 €.)' : ''}`
                    : `Tage und Parkbelege erledigt – von dir bestätigt am ${when} ✓. Danke, das Büro erstellt jetzt die Abrechnung.${check?.no_receipts ? ' (Keine Parkbelege: 0 €.)' : ''}`,
                'rückmeldung': `Bestätigt am ${when} – mit ${feedback.length} ${feedback.length === 1 ? 'Rückmeldung' : 'Rückmeldungen'}. Das Büro prüft sie.`,
                erledigt: 'Vom Büro geprüft und abgeschlossen ✓',
                'nächster_monat': `Die Frist war abgelaufen – das Büro hat ${monthLabel(month)} in den nächsten Monat verschoben.${check?.office_note ? ` „${check.office_note}“` : ''}`
            }[status] || status;
            const stateLine = el('p', 'month-check-state', text); stateLine.id = 'monthCheckState';
            card.append(stateLine);
        }
        if (feedback.length) {
            const list = el('ul', 'month-check-feedback');
            feedback.forEach((item, index) => {
                const row = el('li', item.done ? 'is-done' : '');
                row.append(el('b', null, dateShort(item.date)), el('span', null, `${KIND[item.kind] || item.kind}${item.note ? ` · „${item.note}“` : ''}${item.photo_path ? ' · mit Nachweis' : ''}${item.done ? ' · vom Büro geklärt ✓' : ''}`));
                if (!item.done && ['offen', 'bestätigt', 'rückmeldung'].includes(status)) {
                    const remove = el('button', 'button-quiet', 'Zurückziehen'); remove.type = 'button';
                    remove.addEventListener('click', async () => {
                        const rest = feedback.filter((entry, position) => position !== index);
                        const next = status === 'offen' ? 'offen' : (rest.length ? 'rückmeldung' : 'bestätigt');
                        if (await respond(month, next, rest)) { core().toast('Rückmeldung zurückgezogen.', 'success'); core().refreshStatement?.(); }
                    });
                    row.append(remove);
                }
                list.append(row);
            });
            card.append(list);
        }
        body.append(card);
        if (status === 'offen' && !count.over) {
            const timer = setInterval(() => { const counter = document.getElementById('monthCheckCounter'); if (!counter || !document.body.contains(counter)) { clearInterval(timer); return; } const now = Frist.countdown(deadline); counter.textContent = now.over ? `Frist abgelaufen · ${now.text}` : now.text; counter.dataset.state = now.over ? 'over' : (now.ms < 86400000 ? 'soon' : 'ok'); }, 60000);
        }
    }

    // Knopf „Stimmt nicht“ an einem Tag in „Meine Tage“ (nur solange die Prüfung offen ist).
    function dayButton(month, date) {
        if (!core() || core().isFest()) return null;
        const state = states.get(month);
        if (!show(month, state)) return null;
        const status = state.check?.status || 'offen';
        if (!['offen', 'bestätigt', 'rückmeldung'].includes(status)) return null;
        const marked = feedbackOf(state).some(item => item.date === date && !item.done);
        const button = core().el('button', 'my-day-wrong', marked ? 'Gemeldet' : 'Stimmt nicht');
        button.type = 'button'; button.dataset.marked = marked ? 'ja' : '';
        button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); openFeedback(month, date, 'falsch'); });
        return button;
    }

    // R133: Direkter Sprung aus einer Erinnerung (portal.html?seite=abrechnung&schritt=tage|belege): den Schritt hervorheben.
    function focusStep(which) {
        let tries = 0;
        const attempt = () => {
            tries += 1;
            // Den Monat mit offener Prüfung wählen (meist der Vormonat), dann den Schritt hervorheben.
            const month = candidates().find(m => { const st = states.get(m); return show(m, st) && (st.check?.status || 'offen') === 'offen'; }) || candidates().find(m => show(m, states.get(m)));
            const select = document.getElementById('statementMonth');
            if (month && select && select.value !== month && [...select.options].some(option => option.value === month)) { select.value = month; select.dispatchEvent(new Event('change')); }
            const node = document.querySelector(`.month-check-step[data-step="${which}"]`) || document.getElementById('monthCheck');
            if (!node) { if (tries < 12) window.setTimeout(attempt, 500); return; }
            node.scrollIntoView({ block: 'center', behavior: 'smooth' });
            node.classList.add('is-focus');
            window.setTimeout(() => node.classList.remove('is-focus'), 6000);
        };
        window.setTimeout(attempt, 400);
    }
    // R137: Läuft für den Monat eine Prüfrunde des Büros? Dann steht die Karte auch, wenn schon eine Abrechnung gesendet wurde.
    const active = month => { const st = states.get(month); return Boolean(st && (st.days_sent_at || st.reminder_sent_at || st.receipts_sent_at) && !['erledigt', 'nächster_monat'].includes(st.check?.status || '')); };
    const pending = month => active(month) && (states.get(month)?.check?.status || 'offen') === 'offen';
    const ensure = async month => { if (!core() || core().isFest() || !Frist || !core().profile?.()?.active) return; if (!states.has(month)) await loadMonth(month); };
    window.PortalCheck = { load, render, notice, dayButton, openFeedback, focusStep, step: doStep, state: month => states.get(month) || null, candidates, active, pending, ensure };
    // Mit dem Test-Nachbau ist die App schon fertig geladen, bevor dieses Skript läuft – dann jetzt laden; sonst, sobald die App bereit ist.
    const start = () => { if (core()?.profile?.()) load(); };
    if (window.PortalCore) start(); else window.addEventListener('portalcore-ready', start, { once: true });
})();
