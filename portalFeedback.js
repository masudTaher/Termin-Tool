// R103: „Problem melden“ in der Dolmetscher-App – nicht eilig, aber wichtig: Welche Funktion klappt nicht, was ist passiert,
// was hätte passieren sollen. Technische Angaben (Seite, Version, Browser, Sprache, letzte Fehlermeldung) hängt die App von
// selbst an – ohne Patientendaten. Das Büro sieht die Meldungen unter Verwaltung › Technik; der Stand steht hier im Konto.
(function () {
    const core = () => window.PortalCore;
    const AREAS = [
        ['Start', 'Startseite / Heute'], ['Aufträge', 'Aufträge (zusagen, losfahren, fertig)'], ['Unterlagen', 'Unterlagen scannen und senden'],
        ['Bericht', 'Bericht schreiben'], ['Arbeitstage', 'Arbeitstage / Zeiten'], ['Abrechnung', 'Abrechnung'], ['Belege', 'Belege einreichen'],
        ['Nachrichten', 'Nachrichten'], ['Fahrzeug', 'Fahrzeug übernehmen / zurückgeben / Schaden'], ['Anmeldung', 'Anmeldung / Passwort'],
        ['Mitteilungen', 'Mitteilungen aufs Handy'], ['Sonstiges', 'Etwas anderes']
    ];
    const VIEW_AREA = { vehicle: 'Start', jobs: 'Aufträge', docs: 'Unterlagen', docNew: 'Unterlagen', docReport: 'Bericht', workdays: 'Arbeitstage', overtime: 'Arbeitstage', statement: 'Abrechnung', receipts: 'Belege', receiptsHome: 'Belege', messages: 'Nachrichten', take: 'Fahrzeug', return: 'Fahrzeug', damage: 'Fahrzeug', alert: 'Fahrzeug', account: 'Sonstiges' };
    const STATUS_TEXT = { offen: 'offen', 'in Arbeit': 'in Arbeit', erledigt: 'erledigt' };
    let mine = [];
    let version = '';

    async function appVersion() {
        if (version) return version;
        try { const text = await fetch('sw.js', { cache: 'no-store' }).then(r => r.text()); version = (text.match(/botschaft-portal-v(\d+)/) || [])[1] ? `v${text.match(/botschaft-portal-v(\d+)/)[1]}` : ''; } catch (error) { version = ''; }
        return version;
    }
    function browserName() {
        const ua = navigator.userAgent;
        const os = /iphone|ipad/i.test(ua) ? 'iPhone' : /android/i.test(ua) ? 'Android' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : '';
        const browser = /edg\//i.test(ua) ? 'Edge' : /samsungbrowser/i.test(ua) ? 'Samsung' : /chrome|crios/i.test(ua) ? 'Chrome' : /firefox|fxios/i.test(ua) ? 'Firefox' : /safari/i.test(ua) ? 'Safari' : 'Browser';
        return [browser, os].filter(Boolean).join(' · ');
    }
    async function context() {
        const c = core();
        const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
        return {
            view: c?.view?.() || '', version: await appVersion(), browser: browserName(), ua: navigator.userAgent.slice(0, 160),
            lang: document.documentElement.lang || 'de', online: navigator.onLine !== false, standalone, screen: `${window.innerWidth}×${window.innerHeight}`,
            lastError: c?.lastError?.() || '', at: new Date().toISOString()
        };
    }
    const contextLine = ctx => [ctx.view ? `Seite: ${ctx.view}` : '', ctx.version ? `Version ${ctx.version}` : '', ctx.browser, ctx.standalone ? 'als App' : 'im Browser', ctx.online ? 'online' : 'offline'].filter(Boolean).join(' · ');

    function openDialog(preset = {}) {
        const { el, toast, client, profile } = core();
        const dialog = el('dialog', 'confirm-dialog gate-sheet help-sheet feedback-sheet');
        dialog.setAttribute('aria-labelledby', 'feedbackTitle');
        const title = el('h2', '', 'Problem melden'); title.id = 'feedbackTitle';
        const hint = el('p', 'field-hint', 'Etwas in der App funktioniert nicht richtig? Sag uns, welche Funktion und was passiert ist – wir kümmern uns darum. Für Eiliges (Auto, Termin, falsch eingetragen) nimm „Hilfe oder Korrektur anfragen“.');
        const areaLabel = el('label', 'field-label', 'Welche Funktion?'); areaLabel.htmlFor = 'feedbackArea';
        const area = el('select'); area.id = 'feedbackArea';
        AREAS.forEach(([value, text]) => { const option = el('option', '', text); option.value = value; area.append(option); });
        area.value = preset.area || VIEW_AREA[core().view?.()] || 'Sonstiges';
        const textLabel = el('label', 'field-label', 'Was ist passiert?'); textLabel.htmlFor = 'feedbackText';
        const text = el('textarea'); text.id = 'feedbackText'; text.rows = 4; text.maxLength = 2000; text.required = true;
        text.placeholder = 'zum Beispiel: Beim Senden der Unterlage dreht sich der Kreis und es passiert nichts mehr.';
        text.value = preset.text || '';
        const expectedLabel = el('label', 'field-label', 'Was hättest du erwartet? (freiwillig)'); expectedLabel.htmlFor = 'feedbackExpected';
        const expected = el('textarea'); expected.id = 'feedbackExpected'; expected.rows = 2; expected.maxLength = 1000;
        expected.placeholder = 'zum Beispiel: Die Unterlage erscheint unter „Meine Berichte und Unterlagen“.';
        const ctxLine = el('p', 'help-context', 'Technische Angaben werden geladen …');
        context().then(ctx => { ctxLine.textContent = `Wir schicken dazu mit: ${contextLine(ctx)}${ctx.lastError ? ` · letzte Fehlermeldung: ${ctx.lastError}` : ''}. Keine Patientendaten.`; ctxLine.dataset.ready = '1'; });
        const status = el('p', 'gate-sheet-status'); status.setAttribute('role', 'alert');
        const bar = el('div', 'modal-buttons');
        const cancel = el('button', 'button-secondary', 'Abbrechen'); cancel.type = 'button';
        const ok = el('button', 'button-primary', 'Meldung senden'); ok.type = 'button'; ok.id = 'feedbackSend';
        bar.append(cancel, ok);
        dialog.append(title, hint, areaLabel, area, textLabel, text, expectedLabel, expected, ctxLine, status, bar);
        document.body.append(dialog);
        cancel.addEventListener('click', () => dialog.close());
        dialog.addEventListener('close', () => dialog.remove());
        ok.addEventListener('click', async () => {
            const body = text.value.trim();
            if (body.length < 5) { status.textContent = 'Bitte beschreib kurz, was passiert ist.'; text.focus(); return; }
            ok.disabled = true;
            const ctx = await context();
            const { error } = await client.from('tt_feedback').insert({ profile_id: profile().id, profile_name: profile().full_name || '', area: area.value, text: body, expected: expected.value.trim(), context: ctx });
            ok.disabled = false;
            if (error) {
                status.textContent = /tt_feedback|schema cache|does not exist|could not find/i.test(error.message || '') ? 'Das Melden ist in der Datenbank noch nicht eingerichtet (Update 63). Bitte sag es dem Büro direkt.' : `Nicht gesendet: ${TerminCloud.germanError(error)}`;
                return;
            }
            dialog.close();
            toast('Danke – deine Meldung ist im Büro. Den Stand siehst du unter „Mein Konto“.', 'success');
            load();
        });
        dialog.showModal();
        text.focus();
    }

    async function load() {
        const c = core();
        if (!c?.profile?.()) return;
        const result = await c.client.from('tt_feedback').select('*').eq('profile_id', c.profile().id).order('created_at', { ascending: false }).limit(50);
        mine = result.error ? [] : (result.data || []);
        render();
    }
    function render() {
        const list = document.getElementById('feedbackMine');
        const summary = document.getElementById('feedbackSummary');
        if (!list || !summary) return;
        const { el } = core();
        const open = mine.filter(item => item.status !== 'erledigt').length;
        summary.textContent = !mine.length ? 'Du hast noch nichts gemeldet.' : open ? `${open} ${open === 1 ? 'Meldung ist' : 'Meldungen sind'} noch offen.` : 'Alle deine Meldungen sind erledigt.';
        list.hidden = !mine.length;
        list.replaceChildren(...mine.slice(0, 10).map(item => {
            const row = el('li', 'feedback-item');
            row.dataset.status = item.status;
            const head = el('div', 'feedback-item-head');
            head.append(el('strong', '', AREAS.find(([value]) => value === item.area)?.[1] || item.area), (() => { const pill = el('span', 'status-pill', STATUS_TEXT[item.status] || item.status); pill.dataset.status = item.status === 'erledigt' ? 'erledigt' : item.status === 'in Arbeit' ? 'in Arbeit' : 'offen'; return pill; })());
            row.append(head, el('p', 'feedback-item-text', item.text));
            row.append(el('small', 'feedback-item-meta', `gemeldet ${new Date(item.created_at).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} Uhr`));
            if (item.office_note) row.append(el('p', 'feedback-item-reply', `Antwort vom Büro: ${item.office_note}`));
            return row;
        }));
    }

    function mount() {
        const c = core();
        if (!c) return;
        const { el } = c;
        const account = document.querySelector('[data-panel="account"]');
        const guide = account?.querySelector('[aria-labelledby="guideTitle"]');
        if (!account || document.getElementById('feedbackCard')) return;
        const card = el('section', 'directory-card feedback-card');
        card.id = 'feedbackCard';
        card.setAttribute('aria-labelledby', 'feedbackCardTitle');
        const title = el('h2', 'card-title', 'Problem melden'); title.id = 'feedbackCardTitle';
        const text = el('p', 'portal-text', 'Eine Funktion klappt nicht richtig? Sag uns welche und was passiert ist – wir lösen es. Den Stand deiner Meldungen siehst du hier.');
        const button = el('button', 'button-primary big-button', 'Problem melden'); button.type = 'button'; button.id = 'feedbackOpen';
        button.addEventListener('click', () => openDialog());
        const summary = el('p', 'portal-text feedback-summary', ''); summary.id = 'feedbackSummary';
        const list = el('ul', 'directory-list portal-list feedback-list'); list.id = 'feedbackMine'; list.hidden = true;
        card.append(title, text, button, summary, list);
        if (guide) guide.before(card); else account.append(card);
        render();
    }

    window.PortalFeedback = { open: openDialog, load, mount, AREAS };
    const start = () => { mount(); load(); };
    if (window.PortalCore) start(); else window.addEventListener('portalcore-ready', start, { once: true });
})();
