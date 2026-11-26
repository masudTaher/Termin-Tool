// Seite „Technik · Problemmeldungen“ (Büro, R103): Meldungen aus der Dolmetscher-App („Problem melden“) – welche Funktion,
// was passiert ist, was erwartet wurde, dazu Seite, Version, Browser. Stand setzen (offen → in Arbeit → erledigt), antworten
// (die Person sieht die Antwort im Konto und bekommt sie als Nachricht), für den Entwickler kopieren.
(function () {
    const $ = id => document.getElementById(id);
    const client = TerminCloud.client;
    const AREAS = { Start: 'Startseite / Heute', 'Aufträge': 'Aufträge', Unterlagen: 'Unterlagen scannen und senden', Bericht: 'Bericht schreiben', Arbeitstage: 'Arbeitstage / Zeiten', Abrechnung: 'Abrechnung', Belege: 'Belege', Nachrichten: 'Nachrichten', Fahrzeug: 'Fahrzeug', Anmeldung: 'Anmeldung / Passwort', Mitteilungen: 'Mitteilungen aufs Handy', Sonstiges: 'Sonstiges' };
    const STATUS_PILL = { offen: 'offen', 'in Arbeit': 'in Arbeit', erledigt: 'erledigt' };
    let profile = null;
    let rows = [];
    let filter = 'offen';
    let query = '';

    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
    const clean = value => String(value ?? '').trim();
    const fold = text => clean(text).toLocaleLowerCase('de-DE').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
    const stampText = iso => iso ? new Date(iso).toLocaleString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
    const button = (className, text, onClick) => { const node = el('button', className, text); node.type = 'button'; node.addEventListener('click', () => onClick(node)); return node; };

    function setStatus(message, kind = 'info') {
        const status = $('techStatus');
        status.hidden = !message;
        status.textContent = message || '';
        status.dataset.kind = kind;
    }

    const contextText = item => {
        const ctx = item.context && typeof item.context === 'object' ? item.context : {};
        return [ctx.view ? `Seite „${ctx.view}“` : '', ctx.version ? `Version ${ctx.version}` : '', ctx.browser || '', ctx.standalone ? 'als App installiert' : ctx.standalone === false ? 'im Browser' : '', ctx.lang && ctx.lang !== 'de' ? `Sprache ${String(ctx.lang).toUpperCase()}` : '', ctx.online === false ? 'war offline' : '', ctx.screen ? `Bildschirm ${ctx.screen}` : ''].filter(Boolean).join(' · ');
    };
    const developerText = item => {
        const ctx = item.context && typeof item.context === 'object' ? item.context : {};
        return [
            `Problemmeldung ${stampText(item.created_at)} · ${item.profile_name || 'Dolmetscher'}`,
            `Funktion: ${AREAS[item.area] || item.area}`,
            `Was ist passiert: ${item.text}`,
            item.expected ? `Erwartet: ${item.expected}` : '',
            `Technik: ${contextText(item)}`,
            ctx.ua ? `Browser-Kennung: ${ctx.ua}` : '',
            ctx.lastError ? `Letzte Fehlermeldung der App: ${ctx.lastError}` : '',
            `Stand: ${item.status}${item.office_note ? ` · Antwort: ${item.office_note}` : ''}`
        ].filter(Boolean).join('\n');
    };

    function render() {
        const counts = { offen: 0, 'in Arbeit': 0, erledigt: 0 };
        rows.forEach(item => { counts[item.status] = (counts[item.status] || 0) + 1; });
        $('techCountOpen').textContent = String(counts.offen); $('techCountWork').textContent = String(counts['in Arbeit']); $('techCountDone').textContent = String(counts.erledigt);
        document.querySelectorAll('[data-tech-filter]').forEach(node => node.setAttribute('aria-pressed', String(node.dataset.techFilter === filter)));
        const words = fold(query).split(/\s+/).filter(Boolean);
        const shown = rows.filter(item => (filter === 'alle' || item.status === filter) && words.every(word => fold(`${item.profile_name} ${AREAS[item.area] || ''} ${item.area} ${item.text} ${item.expected} ${item.office_note} ${contextText(item)}`).includes(word)));
        $('techSummary').textContent = !rows.length ? 'Noch keine Meldung – die Dolmetscher finden „Problem melden“ in der App unter „Mein Konto“.'
            : `${shown.length} ${shown.length === 1 ? 'Meldung' : 'Meldungen'}${filter !== 'alle' ? ` (${filter})` : ''}${counts.offen ? ` · ${counts.offen} offen` : ''}`;
        const list = $('techList');
        list.replaceChildren(...shown.map(item => {
            const row = el('li', 'tech-item');
            row.dataset.status = item.status;
            row.dataset.id = item.id;
            const head = el('div', 'tech-item-head');
            const who = el('strong', '', item.profile_name || 'Dolmetscher');
            const area = el('span', 'chip', AREAS[item.area] || item.area);
            const pill = el('span', 'status-pill', STATUS_PILL[item.status] || item.status); pill.dataset.status = item.status;
            const when = el('small', 'tech-item-when', `${stampText(item.created_at)} Uhr`);
            head.append(who, area, pill, when);
            const text = el('p', 'tech-item-text', item.text);
            row.append(head, text);
            if (item.expected) row.append(el('p', 'tech-item-expected', `Erwartet: ${item.expected}`));
            row.append(el('p', 'tech-item-context', contextText(item) || 'ohne technische Angaben'));
            const ctx = item.context && typeof item.context === 'object' ? item.context : {};
            if (ctx.lastError) row.append(el('p', 'tech-item-error', `Letzte Fehlermeldung der App: ${ctx.lastError}`));
            if (item.office_note) row.append(el('p', 'tech-item-reply', `Antwort (${item.handled_by || 'Büro'}, ${stampText(item.handled_at)}): ${item.office_note}`));
            const actions = el('div', 'tech-item-actions');
            if (item.status === 'offen') actions.append(button('button-secondary fleet-end-button', 'In Arbeit', node => setState(item, 'in Arbeit', node)));
            if (item.status !== 'erledigt') actions.append(button('button-primary fleet-end-button', 'Erledigt ✓', node => setState(item, 'erledigt', node)));
            if (item.status === 'erledigt') actions.append(button('button-quiet', 'Wieder öffnen', node => setState(item, 'offen', node)));
            actions.append(button('button-secondary fleet-end-button', item.office_note ? 'Antwort ändern' : `Antwort an ${(item.profile_name || 'die Person').split(' ')[0]}`, node => reply(item, node)));
            actions.append(button('button-secondary fleet-end-button', 'Für den Entwickler kopieren', node => copyForDeveloper(item, node)));
            row.append(actions);
            return row;
        }));
        if (!shown.length) list.append(el('li', 'directory-empty', rows.length ? 'Keine Meldung passt zu Filter und Suche.' : 'Alles ruhig.'));
    }

    async function setState(item, status, node) {
        node.disabled = true;
        const fields = { status, handled_by: profile.full_name || 'Einsatzleitung', handled_at: new Date().toISOString(), seen_at: item.seen_at || new Date().toISOString() };
        const { error } = await client.from('tt_feedback').update(fields).eq('id', item.id);
        node.disabled = false;
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        Object.assign(item, fields);
        if (status === 'erledigt' && !item.office_note) {
            // Kurz Bescheid geben – auch ohne eigene Antwort weiß die Person, dass es erledigt ist.
            TerminCloud.callFunction?.({ action: 'notify', audience: 'einzeln', recipientIds: [item.profile_id], title: 'Deine Problemmeldung ist erledigt', body: `${AREAS[item.area] || item.area}: „${item.text.slice(0, 80)}“ – danke für den Hinweis.` })?.catch?.(() => null);
        }
        showToast(status === 'erledigt' ? 'Als erledigt markiert.' : status === 'in Arbeit' ? 'Als „in Arbeit“ markiert.' : 'Wieder geöffnet.', 'success');
        render();
        window.refreshCloudInbox?.();
    }

    async function reply(item, node) {
        const text = await askText('Antwort an die Person', `Was soll ${item.profile_name || 'die Person'} lesen? Steht danach in ihrem Konto und kommt als Nachricht aufs Handy.`, item.office_note || '');
        if (text === null) return;
        node.disabled = true;
        const fields = { office_note: text.slice(0, 1000), handled_by: profile.full_name || 'Einsatzleitung', handled_at: new Date().toISOString(), seen_at: item.seen_at || new Date().toISOString() };
        const { error } = await client.from('tt_feedback').update(fields).eq('id', item.id);
        node.disabled = false;
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        Object.assign(item, fields);
        if (text) {
            const sent = await TerminCloud.sendChat(item.profile_id, `Zu deiner Problemmeldung (${AREAS[item.area] || item.area}): ${text}`).catch(() => ({ ok: false }));
            showToast(sent?.ok === false ? 'Antwort gespeichert – die Nachricht aufs Handy ging nicht raus.' : 'Antwort gespeichert und als Nachricht gesendet.', sent?.ok === false ? 'info' : 'success');
        } else showToast('Antwort entfernt.', 'info');
        render();
    }

    async function copyForDeveloper(item, node) {
        const text = developerText(item);
        try { await navigator.clipboard.writeText(text); showToast('Kopiert – jetzt in die Nachricht an den Entwickler einfügen.', 'success'); }
        catch (error) { window.prompt('Zum Kopieren markieren:', text); }
    }

    // Kleiner Dialog mit Textfeld (wie confirmDialog, aber mit Eingabe).
    function askText(title, hint, value = '') {
        return new Promise(resolve => {
            const dialog = el('dialog', 'confirm-dialog');
            const head = el('h2', '', title);
            const help = el('p', 'field-hint', hint);
            const box = el('textarea'); box.rows = 4; box.maxLength = 1000; box.value = value; box.style.width = '100%';
            const bar = el('div', 'modal-buttons');
            const cancel = el('button', 'button-secondary', 'Abbrechen'); cancel.type = 'button';
            const ok = el('button', 'button-primary', 'Speichern und senden'); ok.type = 'button';
            bar.append(cancel, ok);
            dialog.append(head, help, box, bar);
            document.body.append(dialog);
            const finish = result => { dialog.close(); dialog.remove(); resolve(result); };
            cancel.addEventListener('click', () => finish(null));
            ok.addEventListener('click', () => finish(box.value.trim()));
            dialog.addEventListener('cancel', event => { event.preventDefault(); finish(null); });
            dialog.showModal();
            box.focus();
        });
    }

    let loading = false;
    async function refresh(quiet = false) {
        if (loading) return;
        loading = true;
        try {
            if (!quiet) setStatus('');
            if (!client) { setStatus('Die Verbindung zur Datenbank konnte nicht geladen werden. Prüfe das Internet und lade die Seite neu.', 'error'); return; }
            try { profile = await TerminCloud.getProfile(!quiet); } catch (error) { if (!quiet) setStatus(error.message, 'error'); return; }
            if (!TerminCloud.isStaff(profile)) { $('techApp').hidden = true; setStatus('Bitte melde dich zuerst auf der Seite „Team“ an.', 'error'); return; }
            const { data, error } = await client.from('tt_feedback').select('*').order('created_at', { ascending: false }).limit(500);
            if (error) {
                if (quiet) return;
                $('techApp').hidden = true;
                setStatus(/does not exist|schema cache|could not find/i.test(error.message || '') ? 'Problemmeldungen sind in der Datenbank noch nicht eingerichtet. Bitte supabase/update-63.sql im SQL Editor ausführen.' : TerminCloud.germanError(error), 'error');
                return;
            }
            rows = data || [];
            $('techApp').hidden = false;
            setStatus('');
            render();
            // Gesehen: neue Meldungen zählen in der Glocke nicht mehr als ungesehen.
            const unseen = rows.filter(item => !item.seen_at).map(item => item.id);
            if (unseen.length) client.from('tt_feedback').update({ seen_at: new Date().toISOString() }).in('id', unseen).then(() => { rows.forEach(item => { if (unseen.includes(item.id)) item.seen_at = item.seen_at || new Date().toISOString(); }); window.refreshCloudInbox?.(); }, () => null);
        } finally {
            loading = false;
        }
    }

    document.querySelectorAll('[data-tech-filter]').forEach(node => node.addEventListener('click', () => { filter = node.dataset.techFilter; render(); }));
    $('techSearch').addEventListener('input', () => { query = $('techSearch').value; render(); });
    $('techReload').addEventListener('click', () => refresh());
    const idle = () => !document.hidden && !document.querySelector('dialog[open]');
    document.addEventListener('visibilitychange', () => { if (idle()) refresh(true); });
    window.setInterval(() => { if (idle()) refresh(true); }, 45000);
    try { if (typeof client?.channel === 'function') client.channel('office-feedback').on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tt_feedback' }, () => { if (idle()) refresh(true); }).subscribe(); } catch (error) { /* nur der Takt */ }
    refresh();
})();
