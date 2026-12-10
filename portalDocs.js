// Dolmetscher-Portal · Unterlagen: Arztbericht, Rezept oder Überweisung fotografieren → ein PDF für das Büro.
// Außerdem: der Bericht über Termin. Gehört zu portalApp.js (Schnittstelle window.PortalCore).
// Ablauf: 1 Termin wählen · 2 Art wählen · 3 Seiten fotografieren (Rand wird erkannt, Qualität geprüft) · 4 prüfen und senden.
// Alles läuft auf dem Handy: Zuschnitt, Prüfung, Texterkennung und PDF. Gesendet wird nur das fertige PDF.
window.PortalDocs = (function () {
    const core = window.PortalCore;
    const $ = id => document.getElementById(id);
    const { client, toast, el, svgSpan } = core;
    const KINDS = core.config.documentKinds || ['Arztbericht', 'Rezept Medikamente', 'Rezept Physiotherapie', 'Rezept Logopädie', 'Rezept Hilfsmittel', 'Überweisung Facharzt', 'Überweisung Radiologie', 'Sonstiges'];
    const REPORT_KIND = 'Dolmetscherbericht';
    const MAX_PAGES = 20;
    const MAX_PDF_BYTES = 19 * 1024 * 1024;      // der Speicher nimmt höchstens 20 MB je Datei an
    const OCR_LIBRARY = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    const OCR_TIMEOUT = 60000;
    const COLUMNS = 'id, created_at, patient_nr, patient_name, patient_birth, date, doctor, appointment_id, assignment_id, kind, note, body, pages, file_path, warnings, status, companion_name, edit_requested_at, edit_request_note, edit_decision, edit_decided_at, edit_allowed_until, edit_allowed_by, edited_at';
    const COLUMNS_BASE = 'id, created_at, patient_nr, patient_name, patient_birth, date, doctor, appointment_id, assignment_id, kind, note, body, pages, file_path, warnings, status';
    const EDIT_DAYS = 14;         // R101: so lange darf der Dolmetscher frei korrigieren – danach nur mit Freigabe
    const PAGE_SIZE = 100;

    let documents = [];        // eigene Unterlagen und Berichte der letzten 30 Tage
    let draft = null;          // Unterlage, die gerade entsteht: { source, kind, pages: [], note }
    let pending = null;        // Auftrag, zu dem der Ablauf direkt starten soll (Knopf auf der Auftragskarte)
    let wizard = null;
    let pageCounter = 0;
    let busy = 0;              // Fotos, die gerade zugeschnitten und geprüft werden
    let replaceId = null;      // Seite, die das nächste Foto ersetzt („Neu aufnehmen“)
    let sending = false;

    const today = () => TerminCloud.todayIso();
    const dayText = iso => iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '';
    const shortDay = iso => new Date(`${iso}T00:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
    const icon = paths => `<svg viewBox="0 0 24 24" aria-hidden="true">${paths}</svg>`;
    const KIND_ICONS = {
        'Arztbericht': icon('<path d="M7.500 3.500H14l4.500 4.500V19a1.500 1.500 0 0 1-1.500 1.500H7.500A1.500 1.500 0 0 1 6 19V5a1.500 1.500 0 0 1 1.500-1.500z"/><path d="M14 3.500V8h4.500"/><path d="M9 12.500h6M9 16h4"/>'),
        'Rezept Medikamente': icon('<rect x="3.500" y="8.500" width="17" height="7" rx="3.500" transform="rotate(-45 12 12)"/><path d="M9.500 9.500l5 5"/>'),
        'Rezept Physiotherapie': icon('<circle cx="12" cy="5.500" r="2"/><path d="M5 10.500l7-1.500 7 1.500M12 9v6l-3.500 5M12 15l3.500 5"/>'),
        'Rezept Logopädie': icon('<path d="M20 11.500a7.500 7.500 0 0 1-11.200 6.500L4 19.500l1.500-4.300A7.500 7.500 0 1 1 20 11.500z"/><path d="M9 11.500h.01M12.500 11.500h.01M16 11.500h.01"/>'),
        'Überweisung Facharzt': icon('<path d="M4 12h13M12.500 7.500 17 12l-4.500 4.500"/><path d="M20 5v14"/>'),
        'Rezept Hilfsmittel': icon('<circle cx="9" cy="16.500" r="4"/><path d="M9 12.500V5.500H6.500M9 9.500h5.500l2 6H19"/><circle cx="18.500" cy="18.500" r="1.500"/>'),
        'Überweisung Radiologie': icon('<rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="12" cy="12" r="3.500"/><path d="M12 5v2M12 17v2M4 12h2M18 12h2"/>'),
        'Sonstiges': icon('<path d="M3.500 7.500a2 2 0 0 1 2-2h4l2 2.200h7a2 2 0 0 1 2 2v7.800a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>')
    };
    // Kurze Erklärung unter der Art – damit die Unterlage in der richtigen Kategorie landet.
    const KIND_HINTS = {
        'Arztbericht': 'Befund, Arztbrief, Entlassbericht',
        'Rezept Medikamente': 'für die Apotheke',
        'Rezept Physiotherapie': 'Krankengymnastik, Massage, Lymphdrainage',
        'Rezept Logopädie': 'Sprach-, Sprech- und Schlucktherapie',
        'Rezept Hilfsmittel': 'z. B. Rollstuhl, Bandage, Einlagen',
        'Überweisung Facharzt': 'an einen anderen Arzt',
        'Überweisung Radiologie': 'MRT, CT, Röntgen'
    };
    const STATUS = { neu: ['in Arbeit', 'gesendet'], 'geprüft': ['erledigt', 'geprüft'], weitergeleitet: ['erledigt', 'weitergeleitet'] };
    const ISSUE_SHORT = { dunkel: 'ist zu dunkel', hell: 'ist überbelichtet', unscharf: 'ist unscharf – bitte neu aufnehmen', weich: 'ist etwas weich (Schrift nicht knackig)', klein: 'ist sehr klein', kontrast: 'hat kaum erkennbare Schrift', rand: 'ist nicht zugeschnitten (Rand nicht erkannt)' };

    // ---------- Liste „Meine Berichte und Unterlagen“ (R101: alles, seitenweise; Suche und Filter) ----------
    let docsColumns = COLUMNS;
    let docsEnd = false;          // ältere Einträge geladen?
    let docFilter = 'alle';
    let docQuery = '';
    async function fetchPage(from) {
        const profile = core.profile();
        const run = columns => client.from('tt_documents').select(columns).eq('uploader_id', profile.id).order('created_at', { ascending: false }).range(from, from + PAGE_SIZE - 1);
        let { data, error } = await run(docsColumns);
        // Ohne Update 61 (oder 55) fehlen Spalten – dann ohne sie laden.
        if (error && /edit_|companion_name|edited_at/i.test(error.message || '')) {
            docsColumns = /companion_name/i.test(error.message || '') ? COLUMNS_BASE : COLUMNS_BASE + ', companion_name';
            ({ data, error } = await run(docsColumns));
        }
        return { data: data || [], error };
    }
    async function load() {
        const profile = core.profile();
        if (!profile?.active) return;
        const { data, error } = await fetchPage(0);
        const list = $('docList');
        if (error) {
            documents = [];
            list.replaceChildren(core.emptyItem(/does not exist|schema cache|could not find/i.test(error.message || '')
                ? 'Die Unterlagen sind in der Datenbank noch nicht eingerichtet (Update 10 fehlt).'
                : 'Die Unterlagen konnten nicht geladen werden.'));
            return;
        }
        documents = data;
        docsEnd = data.length < PAGE_SIZE;
        renderList();
    }
    async function loadMore() {
        const button = $('docMore');
        button.disabled = true;
        const { data, error } = await fetchPage(documents.length);
        button.disabled = false;
        if (error) { toast('Ältere Einträge konnten nicht geladen werden.', 'error'); return; }
        const known = new Set(documents.map(item => item.id));
        documents = documents.concat(data.filter(item => !known.has(item.id)));
        docsEnd = data.length < PAGE_SIZE;
        renderList();
    }
    $('docMore')?.addEventListener('click', loadMore);
    $('docSearch')?.addEventListener('input', () => { docQuery = $('docSearch').value.trim().toLocaleLowerCase('de-DE'); renderList(); });
    document.querySelectorAll('input[name="docFilter"]').forEach(radio => radio.addEventListener('change', () => { docFilter = radio.value; renderList(); }));

    // R101: Darf der Dolmetscher diese Unterlage gerade bearbeiten? 14 Tage ab dem Hochladen – oder solange eine Freigabe gilt.
    const editDeadline = item => new Date(new Date(item.created_at).getTime() + EDIT_DAYS * 86400000);
    const allowedUntil = item => item.edit_allowed_until && new Date(item.edit_allowed_until) > new Date() ? new Date(item.edit_allowed_until) : null;
    const editable = item => editDeadline(item) > new Date() || Boolean(allowedUntil(item));
    const editPending = item => Boolean(item.edit_requested_at) && !item.edit_decision;
    const stamp = date => `${dayText(core.isoDate(date))}, ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')} Uhr`;
    function editStateText(item) {
        const open = allowedUntil(item);
        if (open) return `Freigegeben bis ${stamp(open)}${item.edit_allowed_by ? ` (${item.edit_allowed_by})` : ''}`;
        if (editDeadline(item) > new Date()) return `Bearbeiten möglich bis ${dayText(core.isoDate(editDeadline(item)))}`;
        if (editPending(item)) return 'Korrektur angefragt – wartet auf Freigabe durch die Einsatzleitung';
        if (item.edit_decision === 'abgelehnt') return `Korrektur abgelehnt${item.edit_decided_by ? ` (${item.edit_decided_by})` : ''}`;
        if (item.edit_decision === 'erlaubt' && item.edit_allowed_until) return `Freigabe abgelaufen (${stamp(new Date(item.edit_allowed_until))})`;
        return `Älter als ${EDIT_DAYS} Tage – Bearbeiten nur nach Freigabe`;
    }
    // „Korrektur anfragen“: kurzer Grund, Anfrage an der Unterlage – Büro sieht sie beim Start im Pop-up.
    async function requestEdit(item, button) {
        const reason = await askReason(item);
        if (reason === null) return;
        if (button) button.disabled = true;
        const { data, error } = await client.from('tt_documents').update({ edit_requested_at: new Date().toISOString(), edit_request_note: reason.slice(0, 500) }).eq('id', item.id).select('id, edit_requested_at, edit_decision');
        if (button) button.disabled = false;
        if (error || !(data || []).length) { toast(error && /edit_requested_at/i.test(error.message || '') ? 'Dafür fehlt in der Datenbank noch Update 61 – bitte sag der Einsatzleitung Bescheid.' : `Nicht gesendet: ${TerminCloud.germanError(error)}`, 'error'); return; }
        Object.assign(item, { edit_requested_at: data[0].edit_requested_at || new Date().toISOString(), edit_request_note: reason, edit_decision: '', edit_decided_at: null });
        toast('Anfrage gesendet – die Einsatzleitung gibt die Unterlage frei, dann kannst du sie bearbeiten.', 'success');
        renderList();
    }
    function askReason(item) {
        return new Promise(resolve => {
            const dialog = el('dialog', 'confirm-dialog');
            dialog.append(el('h2', '', 'Korrektur anfragen'), el('p', 'field-hint', `${item.kind === REPORT_KIND ? 'Dieser Bericht' : 'Diese Unterlage'} ist älter als ${EDIT_DAYS} Tage. Schreib kurz, was du ändern möchtest – die Einsatzleitung oder das Sekretariat gibt sie dann frei.`));
            const input = el('textarea', '');
            input.rows = 3; input.maxLength = 500; input.placeholder = 'z. B. Nächster Termin fehlt · Seite 2 war unscharf · falsches Datum';
            const buttons = el('div', 'modal-buttons');
            const cancel = el('button', 'button-secondary', 'Abbrechen'); cancel.type = 'button'; cancel.addEventListener('click', () => { dialog.close(); resolve(null); });
            const send = el('button', 'button-primary', 'Anfrage senden'); send.type = 'button';
            send.addEventListener('click', () => { const text = input.value.trim(); if (!text) { input.focus(); return; } dialog.close(); resolve(text); });
            buttons.append(cancel, send);
            dialog.append(input, buttons);
            dialog.addEventListener('close', () => { dialog.remove(); resolve(null); });
            document.body.append(dialog);
            dialog.showModal();
            input.focus();
        });
    }
    const monthTitle = value => { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }); };
    function matchesQuery(item) {
        if (!docQuery) return true;
        const hay = [item.kind, item.patient_name, item.patient_nr, item.doctor, item.companion_name, item.date ? dayText(item.date) : '', item.date, monthTitle(item.created_at)].filter(Boolean).join(' ').toLocaleLowerCase('de-DE');
        return docQuery.split(/\s+/).every(word => hay.includes(word));
    }

    function renderList() {
        const list = $('docList');
        // „Heute“ nach der Uhr des Handys – nicht nach Weltzeit (die springt in Deutschland erst um 1 oder 2 Uhr nachts auf den neuen Tag).
        const localDay = value => { const date = new Date(value); return Number.isNaN(date.getTime()) ? '' : `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`; };
        const todayCount = documents.filter(item => localDay(item.created_at) === localDay(Date.now())).length;
        $('docsSummary').textContent = todayCount
            ? `Heute hast du ${todayCount} ${todayCount === 1 ? 'Unterlage' : 'Unterlagen'} gesendet.`
            : 'Arztbericht, Rezept oder Überweisung scannen – daraus wird automatisch ein PDF für das Büro.';
        if ($('docMore')) $('docMore').hidden = docsEnd || !documents.length;
        if (!documents.length) { list.replaceChildren(core.emptyItem('Du hast noch nichts gesendet.')); return; }
        const shown = documents.filter(item => (docFilter === 'alle' || (docFilter === 'berichte') === (item.kind === REPORT_KIND)) && matchesQuery(item));
        if (!shown.length) { list.replaceChildren(core.emptyItem(docQuery ? 'Nichts passt zur Suche.' : docFilter === 'berichte' ? 'Noch kein Bericht geschrieben.' : 'Noch keine Unterlage hochgeladen.')); return; }
        const rows = [];
        let month = '';
        shown.forEach(item => {
            const title = monthTitle(item.created_at);
            if (title !== month) { month = title; const head = el('li', 'doc-month'); head.append(el('strong', '', title)); rows.push(head); }
            const entry = el('li', 'directory-entry damage-entry sent-doc');
            entry.dataset.id = item.id;
            entry.dataset.id = item.id;
            const text = el('span', 'directory-entry-name');
            const isReport = item.kind === REPORT_KIND;
            const who = isReport ? [item.companion_name ? `für Begleitperson ${item.companion_name}` : '', item.patient_name ? (item.companion_name ? `Hauptpatient/in ${item.patient_name}` : item.patient_name) : '', item.patient_nr ? `Patient ${item.patient_nr}` : '', `Termin ${dayText(item.date)}`].filter(Boolean).join(' · ') : [item.patient_nr ? `Patient ${item.patient_nr}` : '', item.patient_name].filter(Boolean).join(' · ');
            text.append(el('strong', '', isReport ? (item.assignment_id ? 'Bericht über Termin' : 'Bericht über den Tag') : item.kind), el('small', '', [who, !isReport && item.date ? `Termin ${dayText(item.date)}` : '', item.pages ? `${item.pages} ${item.pages === 1 ? 'Seite' : 'Seiten'}` : '', item.edited_at ? `geändert ${dayText(String(item.edited_at).slice(0, 10))}` : ''].filter(Boolean).join(' · ')));
            if (item.warnings?.length) text.append(el('small', 'sent-doc-warning', item.warnings.join(' ')));
            const state = el('small', `sent-doc-edit${editable(item) ? ' is-open' : editPending(item) ? ' is-pending' : ''}`, editStateText(item));
            text.append(state);
            const side = el('span', 'vehicle-entry-actions');
            // R103: Berichte werden nicht geprüft – „in der Akte“ statt „geprüft“.
            const [status, label] = item.checked_by === 'automatisch' ? ['erledigt', 'in der Akte'] : STATUS[item.status] || STATUS.neu;
            const pill = el('span', 'status-pill', label);
            pill.dataset.status = status;
            side.append(pill);
            if (item.file_path) {
                const view = el('button', 'button-quiet', 'Ansehen');
                view.type = 'button';
                view.addEventListener('click', () => viewFile(item, view));
                side.append(view);
            }
            if (isReport && item.body) {
                // Eigener Bericht: als PDF öffnen (drucken oder speichern), als Word – und bearbeiten (R101: jeder eigene Bericht, nicht nur mit Auftrag).
                const pdf = el('button', 'button-quiet doc-report-pdf', 'Ansehen · Drucken');
                pdf.title = 'Als PDF öffnen – ansehen, drucken oder speichern';
                pdf.type = 'button';
                pdf.addEventListener('click', () => openReportPdf(item, pdf));
                side.append(pdf);
                const word = el('button', 'button-quiet doc-report-word', 'Word');
                word.title = 'Als Word-Datei speichern – zum Ausdrucken (zeigt Arabisch richtig)';
                word.type = 'button';
                word.addEventListener('click', () => saveReportWord(item, word));
                side.append(word);
            }
            if (editable(item)) {
                const edit = el('button', 'button-secondary doc-edit', isReport ? 'Bearbeiten' : 'Neu scannen');
                edit.type = 'button';
                edit.title = isReport ? 'Bericht korrigieren oder ergänzen' : 'Die Seiten neu fotografieren – die neue Datei ersetzt die alte in der Akte';
                edit.addEventListener('click', () => { if (isReport) openReportDocument(item); else { pending = { replace: item }; core.goTo('docNew'); } });
                side.append(edit);
                if (!isReport) {
                    const note = el('button', 'button-quiet doc-note-edit', item.note ? 'Hinweis ändern' : 'Hinweis');
                    note.type = 'button';
                    note.addEventListener('click', () => editNote(item, note));
                    side.append(note);
                }
            } else if (!editPending(item)) {
                const ask = el('button', 'button-secondary doc-ask-edit', item.edit_decision === 'abgelehnt' ? 'Erneut anfragen' : 'Korrektur anfragen');
                ask.type = 'button';
                ask.addEventListener('click', () => requestEdit(item, ask));
                side.append(ask);
            }
            // R146: fotografierte Unterlagen liegen sofort im Archiv („geprüft“) – löschen geht trotzdem im Zeitfenster.
            if ((item.status === 'neu' || (!isReport && item.status === 'geprüft')) && editable(item)) {
                const remove = el('button', 'button-quiet-danger', 'Löschen');
                remove.type = 'button';
                remove.addEventListener('click', () => removeDocument(item, remove));
                side.append(remove);
            }
            entry.append(text, side);
            rows.push(entry);
        });
        list.replaceChildren(...rows);
    }

    // R101: Hinweis an das Büro zu einer gesendeten Unterlage ändern.
    async function editNote(item, button) {
        const text = await askNote(item);
        if (text === null) return;
        button.disabled = true;
        const { data, error } = await client.from('tt_documents').update({ note: text.slice(0, 500) }).eq('id', item.id).select('id, status, note');
        button.disabled = false;
        if (error || !(data || []).length) { toast(`Nicht gespeichert: ${error ? TerminCloud.germanError(error) : 'Bearbeiten ist nicht (mehr) freigegeben.'}`, 'error'); return; }
        Object.assign(item, data[0]);
        toast('Hinweis gespeichert – das Büro sieht die Unterlage wieder als „neu“.', 'success');
        renderList();
    }
    function askNote(item) {
        return new Promise(resolve => {
            const dialog = el('dialog', 'confirm-dialog');
            dialog.append(el('h2', '', 'Hinweis an das Büro'));
            const input = el('textarea', ''); input.rows = 3; input.maxLength = 500; input.value = item.note || ''; input.placeholder = 'Zum Beispiel: Original liegt im Auto';
            const buttons = el('div', 'modal-buttons');
            const cancel = el('button', 'button-secondary', 'Abbrechen'); cancel.type = 'button'; cancel.addEventListener('click', () => { dialog.close(); resolve(null); });
            const save = el('button', 'button-primary', 'Speichern'); save.type = 'button'; save.addEventListener('click', () => { dialog.close(); resolve(input.value.trim()); });
            buttons.append(cancel, save);
            dialog.append(input, buttons);
            dialog.addEventListener('close', () => { dialog.remove(); resolve(null); });
            document.body.append(dialog);
            dialog.showModal();
            input.focus();
        });
    }

    // Bericht als PDF (gleiches Blatt wie im Büro): öffnet in einem neuen Fenster – dort drucken oder speichern.
    // Kann der Browser das Fenster nicht öffnen, wird die Datei gespeichert.
    // Das Blatt (Kopf, Tabelle, Bericht, Unterschrift) – gleich für PDF und Word.
    function reportSheet(item) {
        const next = String(item.note || '').startsWith('Nächster Termin: ') ? String(item.note).slice('Nächster Termin: '.length) : '';
        const written = String(item.created_at || '').slice(0, 10);
        return {
            organisation: 'Botschaft Katar · Medical Office Bonn · Abteilung Transport und Dolmetscher',
            title: 'Bericht über Termin',
            meta: [...(item.companion_name ? [['Bericht für', `Begleitperson: ${item.companion_name}`]] : []), [item.companion_name ? 'Hauptpatient/in' : 'Patient/in', item.patient_name || ''], ['Patientennummer', item.patient_nr || ''], ['Geburtsdatum', item.patient_birth || ''], ['Arzt / Praxis', item.doctor || ''],
                ['Termin am', dayText(item.date)], ['Bericht vom', dayText(written)], ['Dolmetscher/in', core.profile()?.full_name || ''], ['Nächster Termin', next || 'keiner angegeben']],
            sections: [{ heading: 'Bericht', text: [String(item.body || '').trim(), next ? `Nächster Termin: ${next}` : ''].filter(Boolean).join('\n\n') }, { heading: 'Hinweis', text: next ? '' : (item.note || '') },
                { heading: 'Unterschrift', text: `${core.profile()?.full_name || ''}\n${dayText(written)}` }],
            footer: 'Medical Office Bonn · Transport und Dolmetscher', author: core.profile()?.full_name || '', subject: 'Bericht über Termin',
            name: DocPdf.fileName({ patientNr: item.patient_nr || '', patientName: item.patient_name || '', kind: REPORT_KIND, date: item.date || written })
        };
    }

    // Bericht als Word-Datei (.docx): Word zeigt Arabisch und jede andere Schrift richtig – zum Ausdrucken oder Weitergeben (R75).
    function saveReportWord(item, button) {
        if (button) button.disabled = true;
        try {
            const sheet = reportSheet(item);
            const blob = DocWord.report(sheet);
            const link = document.createElement('a');
            link.href = URL.createObjectURL(blob);
            link.download = sheet.name.replace(/\.pdf$/i, '') + '.docx';
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
            toast('Der Bericht wurde als Word-Datei gespeichert.', 'success');
        } catch (error) {
            toast(`Die Word-Datei konnte nicht erstellt werden: ${error?.message || error}`, 'error');
        } finally {
            if (button) button.disabled = false;
        }
    }

    async function openReportPdf(item, button) {
        const tab = window.open('', '_blank');
        if (button) button.disabled = true;
        try {
            const sheet = reportSheet(item);
            const { blob } = await DocPdf.report(sheet);
            const url = URL.createObjectURL(blob);
            const name = sheet.name;
            if (tab && !tab.closed) { tab.location.replace(url); toast('Der Bericht ist als PDF geöffnet – dort kannst du drucken oder speichern.', 'success'); }
            else { const link = document.createElement('a'); link.href = url; link.download = name; link.click(); toast('Der Bericht wurde als PDF gespeichert.', 'success'); }
            window.setTimeout(() => URL.revokeObjectURL(url), 300000);
            return true;
        } catch (error) {
            tab?.close();
            toast(`Das PDF konnte nicht erstellt werden: ${error?.message || error}`, 'error');
            return false;
        } finally {
            if (button) button.disabled = false;
        }
    }

    // R100: Der neue Tab entsteht sofort beim Tippen – nach dem Warten auf den Link blockiert das Handy (iPhone, installierte App)
    // window.open still und leise. Geht kein Fenster auf, öffnet ein Tipp auf die Meldung die Datei im selben Fenster.
    async function viewFile(item, button) {
        const tab = window.open('', '_blank');
        if (button) button.disabled = true;
        try {
            const { data, error } = await client.storage.from('dokumente').createSignedUrl(item.file_path, 600);
            if (error || !data?.signedUrl) { tab?.close(); toast(/not found|does not exist/i.test(error?.message || '') ? 'Die Datei wurde im Speicher nicht gefunden. Bitte sag der Einsatzleitung Bescheid.' : 'Das PDF konnte nicht geöffnet werden.', 'error'); return; }
            if (tab && !tab.closed) { tab.opener = null; tab.location.replace(data.signedUrl); }
            else toast('Der Browser hat das neue Fenster blockiert.', 'info', null, { label: 'Öffnen', run: () => { window.location.href = data.signedUrl; } });
        } finally { if (button) button.disabled = false; }
    }

    // Löschen geht, solange das Büro die Unterlage noch nicht geprüft hat. Zweiter Tipp bestätigt.
    async function removeDocument(item, button) {
        if (button.dataset.armed !== 'yes') {
            button.dataset.armed = 'yes';
            button.textContent = 'Wirklich löschen?';
            window.setTimeout(() => { button.dataset.armed = ''; button.textContent = 'Löschen'; }, 4000);
            return;
        }
        button.disabled = true;
        const { error } = await client.from('tt_documents').delete().eq('id', item.id);
        if (error) { toast(TerminCloud.germanError(error), 'error'); button.disabled = false; return; }
        if (item.file_path) await client.storage.from('dokumente').remove([item.file_path]);
        toast('Gelöscht.', 'success');
        await load();
    }

    function open() { load(); }

    // ---------- Schritt 1: Termin wählen ----------
    // Aus dem gesendeten Auftrag kommen Patient, Aktennummer und Arzt – so muss niemand etwas abtippen.
    function sourceOf(job) {
        const parsed = core.parseJobMessage(job.message);
        const facts = parsed?.facts || {};
        const doctor = parsed?.sections.find(section => /ARZT/.test(section.title))?.fields.find(([label]) => label === 'Name')?.[1] || '';
        return {
            assignmentId: job.id, appointmentId: job.appointment_id || null, date: job.date, time: String(job.time || '').slice(0, 5),
            patientNr: String(facts['Aktennummer'] || '').trim(), patientName: String(facts['Hauptpatient/in'] || facts['Patient/in'] || '').trim(),
            patientBirth: String(facts['Geburtsdatum'] || '').trim(),
            doctor: String(doctor || '').trim(), title: job.title || '',
            place: String(facts['Ort'] || '').trim()
        };
    }

    function recentJobs() {
        const from = core.isoDate(new Date(Date.now() - 7 * 86400000));
        return core.jobs().filter(job => !job.cancelled && job.response !== 'abgesagt' && job.date <= today() && job.date >= from)
            .sort((left, right) => right.date.localeCompare(left.date) || String(left.time).localeCompare(String(right.time)));
    }

    // R143: Alle eigenen Termine bis heute (neueste zuerst) – zum Nachreichen einer Unterlage, egal wie lange der Termin her ist.
    function allJobs() {
        return core.jobs().filter(job => !job.cancelled && job.response !== 'abgesagt' && job.date <= today())
            .sort((left, right) => right.date.localeCompare(left.date) || String(right.time).localeCompare(String(left.time)));
    }
    // Suche + Sortierung über alle Termine; mehrere Suchwörter gleichzeitig (z. B. Name und Monat).
    function jobFinder(jobs, jobCard) {
        const wrap = el('div', 'doc-finder');
        const search = el('input', 'doc-finder-search');
        search.type = 'search'; search.placeholder = 'Suchen: Patient, Nummer, Arzt, Datum (z. B. 03.11.)'; search.autocomplete = 'off';
        search.setAttribute('aria-label', 'Termine durchsuchen');
        const order = el('select', 'doc-finder-order');
        [['datum', 'Datum (neueste zuerst)'], ['datumalt', 'Datum (älteste zuerst)'], ['patient', 'Patient (A–Z)'], ['nummer', 'Patientennummer'], ['arzt', 'Arzt / Praxis (A–Z)']].forEach(([value, label]) => { const option = el('option', '', label); option.value = value; order.append(option); });
        order.setAttribute('aria-label', 'Sortieren nach');
        const months = el('select', 'doc-finder-month');
        const allMonths = [...new Set(jobs.map(job => String(job.date).slice(0, 7)))].sort().reverse();
        const monthOption = (value, label) => { const option = el('option', '', label); option.value = value; months.append(option); };
        monthOption('', 'Alle Monate');
        allMonths.forEach(month => monthOption(month, new Date(`${month}-01T00:00:00`).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })));
        months.setAttribute('aria-label', 'Monat');
        const count = el('p', 'doc-finder-count');
        const list = el('div', 'doc-finder-list');
        const fold = value => String(value || '').toLocaleLowerCase('de-DE').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const rows = jobs.map(job => { const source = sourceOf(job); return { job, source, text: fold([source.patientName, source.patientNr, source.doctor, source.title, dayText(job.date), job.date, source.time].join(' ')) }; });
        const render = () => {
            const words = fold(search.value).split(/\s+/).filter(Boolean);
            let shown = rows.filter(row => (!months.value || String(row.job.date).startsWith(months.value)) && words.every(word => row.text.includes(word)));
            const by = { datum: (a, b) => b.job.date.localeCompare(a.job.date) || String(b.job.time).localeCompare(String(a.job.time)), datumalt: (a, b) => a.job.date.localeCompare(b.job.date) || String(a.job.time).localeCompare(String(b.job.time)),
                patient: (a, b) => a.source.patientName.localeCompare(b.source.patientName, 'de') || b.job.date.localeCompare(a.job.date), nummer: (a, b) => a.source.patientNr.localeCompare(b.source.patientNr, 'de', { numeric: true }) || b.job.date.localeCompare(a.job.date),
                arzt: (a, b) => a.source.doctor.localeCompare(b.source.doctor, 'de') || b.job.date.localeCompare(a.job.date) }[order.value] || (() => 0);
            shown = [...shown].sort(by);
            count.textContent = shown.length === rows.length ? `${rows.length} ${rows.length === 1 ? 'Termin' : 'Termine'}` : `${shown.length} von ${rows.length} Terminen`;
            list.replaceChildren(...shown.slice(0, 150).map(row => jobCard(row.job)));
            if (!shown.length) list.append(el('p', 'directory-empty', 'Kein Termin passt zur Suche.'));
            if (shown.length > 150) list.append(el('p', 'directory-empty', `Nur die ersten 150 – bitte die Suche eingrenzen (${shown.length} Treffer).`));
        };
        search.addEventListener('input', render); order.addEventListener('change', render); months.addEventListener('change', render);
        const tools = el('div', 'doc-finder-tools'); tools.append(search, months, order);
        wrap.append(tools, count, list);
        render();
        window.setTimeout(() => search.focus({ preventScroll: true }), 50);
        return wrap;
    }

    function startWizard() {
        if (!wizard) wizard = core.makeWizard('doc', 4, leaveWizard);
        stopOcr();
        draft = { source: null, kind: '', pages: [], note: '' };
        busy = 0;
        replaceId = null;
        sending = false;
        $('docNote').value = '';
        $('docManualForm').hidden = true;
        $('docManualForm').reset();
        wizard.show(1);
        renderPages();
        // Zuerst die Termine von heute (ob abgeschlossen oder nicht). Frühere Termine und „selbst eintippen“ stehen darunter.
        const list = $('docJobs');
        const all = recentJobs();
        const jobCard = job => {
            const source = sourceOf(job);
            const card = el('button', 'car-card doc-job');
            card.type = 'button';
            const main = el('span', 'car-card-main');
            main.append(el('strong', '', source.patientName || source.title || 'Termin'),
                el('span', '', [job.date === today() ? 'Heute' : shortDay(job.date), source.time ? `${source.time} Uhr` : '', source.doctor].filter(Boolean).join(' · ')));
            const chips = el('span', 'car-card-chips');
            if (source.patientNr) chips.append(el('em', 'chip chip-brand', `Nr. ${source.patientNr}`));
            const sent = documents.filter(item => item.assignment_id === job.id).length;
            if (sent) chips.append(el('em', 'chip', `${sent} schon gesendet`));
            card.append(main, chips, el('span', 'car-card-arrow', '›'));
            card.addEventListener('click', () => chooseSource(source));
            return card;
        };
        const todays = all.filter(job => job.date === today());
        const earlier = all.filter(job => job.date !== today());
        list.replaceChildren(...todays.map(jobCard));
        if (!todays.length) list.append(el('p', 'directory-empty doc-no-today', 'Für heute steht kein Termin in der App.'));
        // R143: Alle bisherigen Termine (nicht nur die letzten Tage) – mit Suche und Sortierung nach Datum, Patient, Nummer oder Arzt.
        const everything = allJobs();
        if (everything.length) {
            const more = el('button', 'link-button doc-earlier', `Alle Termine anzeigen und suchen (${everything.length})`);
            more.type = 'button';
            more.addEventListener('click', () => { more.replaceWith(jobFinder(everything, jobCard)); });
            list.append(more);
        }
        const other = el('button', 'car-card doc-job doc-job-other');
        other.type = 'button';
        const otherMain = el('span', 'car-card-main');
        otherMain.append(el('strong', '', 'Termin nicht dabei'), el('span', '', 'Patient selbst eintippen'));
        other.append(otherMain, el('span', 'car-card-arrow', '›'));
        other.addEventListener('click', () => showManual({ date: today() }));
        list.append(other);
        const direct = pending;
        pending = null;
        if (direct?.replace) {
            // R101: Eine gesendete Unterlage neu scannen – Patient, Art und Termin bleiben, die neue Datei ersetzt die alte.
            const item = direct.replace;
            draft.replaceDoc = item;
            draft.source = sourceOfDocument(item);
            draft.kind = KINDS.includes(item.kind) ? item.kind : KINDS[KINDS.length - 1];
            $('docNote').value = item.note || '';
            $('docPatientLine').textContent = patientLine();
            $('docCameraLabel').textContent = 'Seite fotografieren';
            wizard.show(3);
            toast(`Du scannst „${item.kind}“ für ${item.patient_name || `Patient ${item.patient_nr}`} neu – die neue Datei ersetzt die bisherige.`, 'info');
        } else if (direct?.source) {
            // R143: Aus der Akte: Patient und Termin stehen fest – gleich die Art wählen.
            chooseSource(direct.source);
            toast(`Neue Unterlage für ${direct.source.patientName || `Patient ${direct.source.patientNr}`}${direct.source.date ? ` zum ${dayText(direct.source.date)}` : ''} – Art wählen und scannen.`, 'info');
        } else if (direct?.retake) {
            // Die Einsatzleitung bittet um eine neue Aufnahme: Patient, Arzt, Datum und Art sind schon bekannt.
            const known = direct.retake.context || {};
            draft.requestId = direct.retake.id;
            draft.source = {
                assignmentId: known.assignment_id || null, appointmentId: known.appointment_id || null, date: known.date || today(), time: '',
                patientNr: String(known.patient_nr || '').trim(), patientName: String(known.patient_name || '').trim(), doctor: String(known.doctor || '').trim(), title: direct.retake.title || ''
            };
            if (KINDS.includes(known.kind)) {
                draft.kind = known.kind;
                $('docPatientLine').textContent = patientLine();
                $('docCameraLabel').textContent = 'Seite fotografieren';
                wizard.show(3);
            } else showKinds();
        } else if (direct) chooseSource(sourceOf(direct));
    }

    function leaveWizard() {
        stopOcr();
        draft = null;
        core.goTo('docs');
    }

    // Ohne Patientennummer und ohne Namen lässt sich die Unterlage im Büro nicht zuordnen.
    function chooseSource(source) {
        if (!source.patientNr) { showManual(source); return; }
        draft.source = source;
        showKinds();
    }

    function showManual(source) {
        draft.source = null;
        const form = $('docManualForm');
        form.hidden = false;
        form.dataset.assignment = source.assignmentId || '';
        form.dataset.appointment = source.appointmentId || '';
        $('docPatientNr').value = source.patientNr || '';
        $('docPatientName').value = source.patientName || '';
        $('docDoctor').value = source.doctor || '';
        form.dataset.birth = source.patientBirth || '';      // kommt nur aus einem Auftrag – von Hand wird kein Geburtsdatum abgefragt
        $('docDate').value = source.date || today();
        $('docDate').max = today();
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        $('docPatientNr').focus({ preventScroll: true });
    }

    $('docManualForm').addEventListener('submit', event => {
        event.preventDefault();
        const form = event.target;
        const patientNr = $('docPatientNr').value.trim();
        const patientName = $('docPatientName').value.trim();
        if (!patientNr && !patientName) { toast('Bitte trag die Patientennummer oder den Namen ein.', 'error', '#docPatientNr'); return; }
        if (!$('docDate').value || $('docDate').value > today()) { toast('Bitte prüfe das Datum des Termins.', 'error', '#docDate'); return; }
        draft.source = { assignmentId: form.dataset.assignment || null, appointmentId: form.dataset.appointment || null, date: $('docDate').value, time: '',
            patientNr, patientName, patientBirth: form.dataset.birth || '', doctor: $('docDoctor').value.trim(), title: '' };
        showKinds();
    });

    // ---------- Schritt 2: Art der Unterlage ----------
    function patientLine() {
        const source = draft.source;
        return [source.patientNr ? `Patient ${source.patientNr}` : '', source.patientName, `Termin ${dayText(source.date)}`, source.doctor].filter(Boolean).join(' · ');
    }

    function showKinds() {
        $('docPatientLine').textContent = patientLine();
        $('docKinds').replaceChildren(...KINDS.map(kind => {
            const button = el('button', 'choice-button doc-kind');
            button.type = 'button';
            const label = el('span', 'doc-kind-text');
            label.append(el('strong', '', kind));
            if (KIND_HINTS[kind]) label.append(el('small', '', KIND_HINTS[kind]));
            button.append(svgSpan('doc-kind-icon', KIND_ICONS[kind] || KIND_ICONS.Sonstiges), label);
            button.addEventListener('click', () => {
                draft.kind = kind;
                $('docCameraLabel').textContent = 'Seite fotografieren';
                wizard.show(3);
            });
            return button;
        }));
        wizard.show(2);
    }

    // ---------- Schritt 3: Seiten fotografieren ----------
    // Je Seite bleiben nur das fertige Bild (JPEG) und eine kleine Vorschau im Speicher – große Zwischenbilder werden sofort verworfen.
    function thumbnail(canvas) {
        const scale = Math.min(1, 150 / Math.max(canvas.width, canvas.height));
        const small = document.createElement('canvas');
        small.width = Math.max(1, Math.round(canvas.width * scale));
        small.height = Math.max(1, Math.round(canvas.height * scale));
        small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
        return small;
    }

    // settings = was für diese Seite gilt (Ecken von Hand, ganzes Foto, Art der Aufbereitung, Drehung) – damit „Ansehen“ sie später
    // genauso wieder aufbauen kann.
    function applyResult(page, result, settings = null) {
        Object.assign(page, { blob: result.blob, width: result.width, height: result.height, cropped: Boolean(result.cropped), manual: Boolean(result.manual),
            settings: settings ? Object.assign({}, settings) : (page.settings || null),
            issues: result.issues || [], thumb: thumbnail(result.canvas), text: '', words: [], counter: null });
    }

    function setBusy(text) {
        $('docBusy').hidden = !text;
        $('docBusy').textContent = text || '';
        $('docPagesNext').disabled = busy > 0 || !draft?.pages.length;
    }

    // Eine fertige Seite in die Liste: neu angehängt – oder an die Stelle der Seite, die neu aufgenommen wird.
    function placePage(file, result, settings) {
        const replacing = replaceId ? draft.pages.find(page => page.id === replaceId) : null;
        replaceId = null;
        if (!replacing && draft.pages.length >= MAX_PAGES) { toast(`Mehr als ${MAX_PAGES} Seiten passen nicht in ein PDF. Bitte sende den Rest als zweite Unterlage.`, 'error'); return null; }
        const page = replacing || { id: ++pageCounter };
        if (replacing) page.retakes = (page.retakes || 0) + 1;      // R100: zählt die neuen Aufnahmen dieser Seite
        page.file = file;
        page.settings = null;
        applyResult(page, result, settings);
        DocScan.release?.(result);      // die großen Zwischenbilder werden nicht mehr gebraucht
        if (!replacing) draft.pages.push(page);
        queueOcr(page);
        return page;
    }

    // Aus der Kamera in der App: Die Seite ist dort schon aufbereitet und in der Vorschau bestätigt.
    async function addScanned(file, info = {}) {
        if (!draft) return;
        if (!info.result) { await addFiles([file], { review: false }); return; }
        placePage(file, info.result, info.settings);
        renderPages();
    }

    // Fotos aus der Galerie oder der Foto-App des Handys: zuschneiden und aufbereiten. Ein einzelnes Foto zeigt danach die Vorschau
    // (ansehen, vergrößern, Ecken anpassen) – mehrere landen gleich in der Liste, dort hat jede Seite „Ansehen“.
    async function addFiles(fileList, { review = true } = {}) {
        const files = [...(fileList || [])].filter(file => /^image\//.test(file.type) || /\.(jpe?g|png|heic|heif|webp)$/i.test(file.name || ''));
        if (!files.length || !draft) return;
        const session = draft;
        for (const [index, file] of files.entries()) {
            if (draft !== session) return;      // der Ablauf wurde inzwischen verlassen
            if (index > 0) replaceId = null;
            if (!replaceId && draft.pages.length >= MAX_PAGES) { toast(`Mehr als ${MAX_PAGES} Seiten passen nicht in ein PDF. Bitte sende den Rest als zweite Unterlage.`, 'error'); break; }
            busy += 1;
            setBusy(files.length > 1 ? `Foto ${index + 1} von ${files.length} wird aufbereitet …` : 'Foto wird aufbereitet …');
            try {
                let result = await DocScan.process(file), settings = null;
                if (draft !== session) return;
                if (review && files.length === 1 && window.ScanCam?.review) {
                    const answer = await ScanCam.review({ file, result, title: 'Vorschau', canRetake: false });
                    if (draft !== session) return;
                    if (answer.action !== 'ok') { replaceId = null; continue; }      // (die Vorschau hat den Speicher schon freigegeben)
                    result = answer.result;
                    settings = answer.settings;
                }
                placePage(file, result, settings);
            } catch (error) {
                toast(error?.message || 'Das Foto konnte nicht geöffnet werden.', 'error', '#docCamera');
            } finally {
                busy -= 1;
            }
            renderPages();
        }
        setBusy('');
        renderPages();
        const bad = draft.pages.find(page => page.issues.length);
        if (bad && files.length === 1) toast(bad.issues[0].text, 'error', `#docPage${bad.id}`);
    }

    // Scannen mit der Kamera in der App (das Blatt wird gelb markiert und von selbst aufgenommen, danach die Vorschau). Geht das
    // auf dem Gerät nicht (keine Erlaubnis, sehr alter Browser), öffnet sich wie früher die Foto-App des Handys.
    let cameraOpen = false;
    async function openCamera() {
        if (cameraOpen) return;
        if (!window.ScanCam?.supported()) { $('docCamera').click(); return; }
        cameraOpen = true;
        const replacing = Boolean(replaceId);
        try {
            const result = await ScanCam.open({
                title: replacing ? 'Seite neu scannen' : 'Unterlage scannen', single: replacing,
                count: replacing ? 0 : (draft?.pages.length || 0),
                onCapture: (file, info) => addScanned(file, info)
            });
            if (result.reason === 'galerie') { $('docGallery').click(); return; }
            if (result.reason === 'fehler') {
                toast(`${result.error || 'Die Kamera konnte nicht gestartet werden.'}${ScanCam.denied?.(result.error) ? '' : ' Es öffnet sich die Foto-App.'}`, 'info');
                if (ScanCam.denied?.(result.error)) ScanCam.nativeCapture($('docCamera')); else $('docCamera').click();
                return;
            }
            if (!result.captured) replaceId = null;      // „Neu aufnehmen“ abgebrochen: Die alte Seite bleibt.
        } finally { cameraOpen = false; }
    }
    // R95: Der große Knopf öffnet die Foto-App des Handys (schärfstes Bild – volle Auflösung, Autofokus). Die Kamera in der App
    // (Videobild, auf vielen Handys deutlich gröber) bleibt als „Schnell-Scan“ für viele Seiten hintereinander.
    $('docLiveScan')?.addEventListener('click', () => openCamera());

    $('docCamera').addEventListener('change', event => { const files = [...event.target.files]; event.target.value = ''; addFiles(files); });
    $('docGallery').addEventListener('change', event => { const files = [...event.target.files]; event.target.value = ''; addFiles(files); });

    // „Ansehen“: die Seite groß, zum Vergrößern – dort lassen sich auch die Ecken anpassen, die Art wählen und die Seite drehen.
    let reviewing = false;
    async function openReview(page) {
        if (reviewing || busy > 0 || !window.ScanCam?.review) return;
        reviewing = true;
        try {
            const index = draft.pages.indexOf(page);
            const answer = await ScanCam.review({ file: page.file, settings: page.settings, title: `Seite ${index + 1}`, okLabel: 'Übernehmen' });
            if (!draft?.pages.includes(page)) return;
            if (answer.action === 'retake') { replaceId = page.id; openCamera(); return; }
            if (answer.action !== 'ok') return;
            applyResult(page, answer.result, answer.settings);
            DocScan.release?.(answer.result);
            queueOcr(page);
            renderPages();
        } finally { reviewing = false; }
    }

    // Eine Vierteldrehung nach rechts (wenn das Blatt quer oder auf dem Kopf fotografiert wurde).
    async function rotatePage(page) {
        busy += 1;
        setBusy('Seite wird gedreht …');
        try {
            const bitmap = await createImageBitmap(page.blob);
            const canvas = document.createElement('canvas');
            canvas.width = bitmap.height;
            canvas.height = bitmap.width;
            const context = canvas.getContext('2d');
            context.translate(canvas.width, 0);
            context.rotate(Math.PI / 2);
            context.drawImage(bitmap, 0, 0);
            bitmap.close?.();
            const blob = await DocScan.toBlob(canvas);
            Object.assign(page, { blob, width: canvas.width, height: canvas.height, thumb: thumbnail(canvas), text: '', words: [], counter: null });
            page.settings = Object.assign({}, page.settings, { turns: ((page.settings?.turns || 0) + 1) % 4 });      // „Ansehen“ baut die Seite genauso gedreht wieder auf
            canvas.width = 0;
            queueOcr(page);
        } catch (error) {
            toast('Die Seite konnte nicht gedreht werden.', 'error');
        } finally {
            busy -= 1;
            setBusy('');
            renderPages();
        }
    }

    function movePage(page, step) {
        const from = draft.pages.indexOf(page);
        const to = from + step;
        if (to < 0 || to >= draft.pages.length) return;
        draft.pages.splice(to, 0, draft.pages.splice(from, 1)[0]);
        renderPages();
    }

    function pageAction(text, handler, className = 'button-quiet', label = '') {
        const button = el('button', className, text);
        button.type = 'button';
        if (label) button.setAttribute('aria-label', label);
        button.addEventListener('click', handler);
        return button;
    }

    function renderPages() {
        const list = $('docPages');
        const pages = draft?.pages || [];
        list.replaceChildren(...pages.map((page, index) => {
            const item = el('li', `doc-page${page.issues.length ? ' has-issue' : ''}`);
            item.id = `docPage${page.id}`;
            const picture = el('button', 'doc-page-thumb');
            picture.type = 'button';
            picture.setAttribute('aria-label', `Seite ${index + 1} ansehen und vergrößern`);
            picture.addEventListener('click', () => openReview(page));
            picture.append(page.thumb);
            const body = el('div', 'doc-page-body');
            const head = el('div', 'doc-page-head');
            head.append(el('strong', '', `Seite ${index + 1}`));
            const good = el('span', 'status-pill', page.issues.length ? 'bitte prüfen' : 'gut lesbar');
            good.dataset.status = page.issues.length ? 'offen' : 'erledigt';
            head.append(good);
            body.append(head);
            page.issues.forEach(issue => body.append(el('p', 'doc-page-issue', issue.text)));
            const facts = [page.cropped ? (page.manual ? 'Ecken von Hand gesetzt' : 'Rand erkannt und begradigt') : 'ganzes Foto',
                page.ocr === 'läuft' ? 'Text wird erkannt …' : page.ocr === 'wartet' ? 'Texterkennung wartet' : page.ocr === 'fertig' ? (page.counter?.total ? `Seite ${page.counter.page} von ${page.counter.total} erkannt` : 'Text erkannt') : ''];
            body.append(el('small', 'doc-page-facts', facts.filter(Boolean).join(' · ')));
            const actions = el('div', 'doc-page-actions');
            actions.append(pageAction('Ansehen', () => openReview(page), page.issues.length ? 'button-secondary' : 'button-quiet', `Seite ${index + 1} ansehen, vergrößern, Ecken anpassen`),
                pageAction('Neu aufnehmen', () => { replaceId = page.id; openCamera(); }),
                pageAction('Drehen', () => rotatePage(page)));
            if (pages.length > 1) {
                if (index > 0) actions.append(pageAction('↑', () => movePage(page, -1), 'button-quiet', `Seite ${index + 1} nach oben`));
                if (index < pages.length - 1) actions.append(pageAction('↓', () => movePage(page, 1), 'button-quiet', `Seite ${index + 1} nach unten`));
            }
            actions.append(pageAction('Entfernen', () => { draft.pages.splice(draft.pages.indexOf(page), 1); renderPages(); }, 'button-quiet-danger'));
            body.append(actions);
            item.append(picture, body);
            return item;
        }));
        $('docCameraLabel').textContent = pages.length ? 'Nächste Seite fotografieren' : 'Seite fotografieren';
        $('docPagesNext').disabled = busy > 0 || !pages.length;
        $('docPagesNext').textContent = pages.length ? `Weiter mit ${pages.length} ${pages.length === 1 ? 'Seite' : 'Seiten'}` : 'Weiter';
        if (wizard?.step === 4) renderCheck();
    }

    // ---------- Texterkennung (läuft im Hintergrund, eine Seite nach der anderen) ----------
    // Der erkannte Text macht das PDF durchsuchbar und verrät, ob eine Seite fehlt („Seite 2 von 3“).
    // Ohne Internet für die Erkennung geht alles genauso – nur ohne Text im PDF.
    let ocrLibrary = null;
    let ocrWorker = null;
    let ocrChain = Promise.resolve();
    let ocrOff = false;
    let ocrRun = 0;

    function loadOcr() {
        if (window.Tesseract) return Promise.resolve(window.Tesseract);
        if (!ocrLibrary) {
            ocrLibrary = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = OCR_LIBRARY;
                script.onload = () => window.Tesseract ? resolve(window.Tesseract) : reject(new Error('Texterkennung nicht verfügbar'));
                script.onerror = () => { ocrLibrary = null; reject(new Error('Texterkennung konnte nicht geladen werden')); };
                document.head.append(script);
            });
        }
        return ocrLibrary;
    }

    const within = (promise, ms) => Promise.race([promise, new Promise((_, reject) => window.setTimeout(() => reject(new Error('Zeit abgelaufen')), ms))]);

    function queueOcr(page) {
        page.ocr = ocrOff ? 'aus' : 'wartet';
        if (ocrOff) return;
        const run = ocrRun;
        ocrChain = ocrChain.then(() => recognise(page, run)).catch(() => null);
    }

    async function recognise(page, run) {
        if (run !== ocrRun || ocrOff || !draft?.pages.includes(page) || page.ocr !== 'wartet') return;
        const blob = page.blob;
        page.ocr = 'läuft';
        renderPages();
        try {
            if (!ocrWorker) ocrWorker = await within(loadOcr().then(Tesseract => Tesseract.createWorker('deu', 1)), OCR_TIMEOUT);
            const { data } = await within(ocrWorker.recognize(blob), OCR_TIMEOUT);
            if (run !== ocrRun || page.blob !== blob) return;      // inzwischen gedreht, ersetzt oder abgebrochen
            page.text = String(data?.text || '');
            page.words = (data?.words || []).filter(word => word?.text && word.bbox).map(word => ({ text: word.text, x0: word.bbox.x0, y0: word.bbox.y0, x1: word.bbox.x1, y1: word.bbox.y1 }));
            page.counter = DocScan.pageInfo(page.text);
            page.ocr = 'fertig';
        } catch (error) {
            if (run !== ocrRun) return;
            // Die Erkennung ist nicht erreichbar oder zu langsam: ohne sie weitermachen, niemanden aufhalten.
            ocrOff = true;
            draft?.pages.forEach(other => { if (other.ocr !== 'fertig') other.ocr = 'aus'; });
            try { await ocrWorker?.terminate(); } catch (ignored) { /* schon beendet */ }
            ocrWorker = null;
        }
        if (run === ocrRun) renderPages();
    }

    function stopOcr() {
        ocrRun += 1;
        ocrOff = false;
        ocrChain = Promise.resolve();
        const worker = ocrWorker;
        ocrWorker = null;
        if (worker) Promise.resolve().then(() => worker.terminate()).catch(() => null);
    }

    const ocrOpen = () => (draft?.pages || []).filter(page => page.ocr === 'wartet' || page.ocr === 'läuft').length;

    // ---------- Schritt 4: prüfen und senden ----------
    function warnings() {
        const list = [];
        draft.pages.forEach((page, index) => page.issues.forEach(issue => list.push({ kind: 'quality', text: `Seite ${index + 1} ${ISSUE_SHORT[issue.code] || 'bitte prüfen'}.` })));
        const texts = draft.pages.map(page => page.text || '');
        if (texts.some(Boolean)) DocScan.missingPages(texts).forEach(text => list.push({ kind: 'missing', text }));
        return list;
    }

    function renderCheck() {
        if (!draft?.source) return;
        const source = draft.source;
        const rows = [
            ['Patient/in', [source.patientNr ? `Nr. ${source.patientNr}` : '', source.patientName].filter(Boolean).join(' · ') || '–'],
            ['Termin', [dayText(source.date), source.doctor].filter(Boolean).join(' · ')],
            ['Unterlage', draft.kind],
            ['Seiten', String(draft.pages.length)]
        ];
        $('docSummary').replaceChildren(...rows.flatMap(([term, value]) => [el('dt', '', term), el('dd', '', value)]));
        const found = warnings();
        const box = $('docWarnings');
        box.hidden = !found.length;
        box.replaceChildren(...found.map(item => { const line = el('li', '', item.text); line.dataset.kind = item.kind; return line; }));
        if (found.length) {
            const back = el('li', 'doc-alerts-action');
            back.append(pageAction('Seiten noch einmal ansehen', () => wizard.show(3), 'button-secondary'));
            box.append(back);
        }
        const open = ocrOpen();
        $('docOcrState').hidden = !open && !sending;
        if (open) $('docOcrState').textContent = `Der Text wird noch erkannt (${draft.pages.length - open} von ${draft.pages.length} Seiten fertig). Du kannst schon senden.`;
        $('docSend').disabled = sending || !draft.pages.length;
    }

    $('docPagesNext').addEventListener('click', () => {
        if (!draft?.pages.length || busy > 0) return;
        wizard.show(4);
        renderCheck();
    });

    // R100: Vor dem Senden muss jede Seite in Ordnung sein – zugeschnitten und lesbar. Sonst zeigt ein Fenster, welche Seite
    // was hat, und führt direkt zum Ansehen (Ecken anpassen) oder Neu aufnehmen. „Weich“ (lesbar, nicht knackig) und ein
    // zweites Mal „unscharf“ nach einer neuen Aufnahme dürfen mit „Trotzdem senden“ durch – das Büro sieht den Hinweis.
    const HARD_ISSUES = ['rand', 'unscharf', 'dunkel', 'hell', 'kontrast', 'klein'];
    function sendBlockers() {
        const hard = [], soft = [];
        (draft?.pages || []).forEach((page, index) => page.issues.forEach(issue => {
            const text = `Seite ${index + 1} ${ISSUE_SHORT[issue.code] || 'bitte prüfen'}.`;
            const blocks = HARD_ISSUES.includes(issue.code) && !(issue.code === 'unscharf' && page.retakes >= 1);
            (blocks ? hard : soft).push({ page, index, code: issue.code, text });
        }));
        return { hard, soft };
    }
    function explainBlockers({ hard, soft }) {
        return new Promise(resolve => {
            const dialog = el('dialog', 'confirm-dialog doc-gate');
            const all = hard.concat(soft);
            dialog.append(el('h2', '', hard.length ? 'Noch nicht senden – bitte zuerst korrigieren' : 'Bitte kurz prüfen'));
            dialog.append(el('p', 'field-hint', hard.length ? 'Das Büro braucht jede Seite zugeschnitten und gut lesbar. So geht es weiter:' : 'Die Seiten sind lesbar, aber nicht ganz knackig. Du kannst neu aufnehmen oder trotzdem senden.'));
            const list = el('ul', 'doc-gate-list');
            all.forEach(entry => {
                const row = el('li', '');
                row.append(el('strong', '', entry.text));
                const how = entry.code === 'rand' ? 'Tippe auf „Ansehen“ und ziehe die vier Ecken auf das Blatt – oder fotografiere die Seite neu, so dass der Tisch ringsum zu sehen ist.'
                    : entry.code === 'unscharf' || entry.code === 'weich' ? 'Handy ruhig halten, auf das Blatt tippen (Fokus) und neu aufnehmen – bei Tageslicht am besten.'
                    : entry.code === 'dunkel' ? 'Mehr Licht: Lampe an oder ans Fenster – dann neu aufnehmen.'
                    : entry.code === 'hell' ? 'Blitz aus, nicht gegen das Licht – dann neu aufnehmen.'
                    : entry.code === 'klein' ? 'Näher herangehen, das Blatt soll das Bild füllen.' : 'Bei besserem Licht neu aufnehmen.';
                row.append(el('span', 'doc-gate-how', how));
                const actions = el('div', 'doc-gate-actions');
                const view = el('button', 'button-secondary', entry.code === 'rand' ? 'Ansehen · Ecken anpassen' : 'Ansehen'); view.type = 'button';
                view.addEventListener('click', () => { dialog.close(); resolve({ action: 'review', page: entry.page }); });
                const retake = el('button', 'button-primary', 'Neu aufnehmen'); retake.type = 'button';
                retake.addEventListener('click', () => { dialog.close(); resolve({ action: 'retake', page: entry.page }); });
                actions.append(view, retake);
                row.append(actions);
                list.append(row);
            });
            dialog.append(list);
            const buttons = el('div', 'modal-buttons');
            if (!hard.length) { const go = el('button', 'button-secondary', 'Trotzdem senden'); go.type = 'button'; go.addEventListener('click', () => { dialog.close(); resolve({ action: 'send' }); }); buttons.append(go); }
            const back = el('button', hard.length ? 'button-secondary' : 'button-quiet', 'Zu den Seiten'); back.type = 'button'; back.addEventListener('click', () => { dialog.close(); resolve({ action: 'pages' }); });
            buttons.append(back);
            dialog.append(buttons);
            dialog.addEventListener('close', () => { dialog.remove(); resolve({ action: 'pages' }); });
            document.body.append(dialog);
            dialog.showModal();
        });
    }

    async function send() {
        if (sending || !draft?.pages.length) return;
        const session = draft;
        // Erst prüfen: Ist jede Seite in Ordnung?
        const blockers = sendBlockers();
        if (blockers.hard.length || blockers.soft.length) {
            const answer = await explainBlockers(blockers);
            if (draft !== session) return;
            if (answer.action === 'review') { wizard.show(3); openReview(answer.page); return; }
            if (answer.action === 'retake') { wizard.show(3); replaceId = answer.page.id; openCamera(); return; }
            if (answer.action !== 'send') { wizard.show(3); return; }
        }
        const profile = core.profile();
        const source = draft.source;
        sending = true;
        $('docSend').disabled = true;
        const state = $('docOcrState');
        state.hidden = false;
        try {
            // Auf die Texterkennung warten – außer die Person will sofort senden.
            if (ocrOpen()) {
                $('docSendNow').hidden = false;
                state.textContent = 'Der Text wird noch erkannt – einen Moment …';
                const skip = new Promise(resolve => { $('docSendNow').onclick = () => resolve('skip'); });
                const finished = (async () => { while (ocrOpen() && draft === session) await new Promise(resolve => window.setTimeout(resolve, 300)); })();
                await Promise.race([finished, skip]);
                $('docSendNow').hidden = true;
                if (draft !== session) return;
            }
            state.textContent = 'Das PDF wird erstellt …';
            const found = warnings().map(item => item.text);
            const name = DocPdf.fileName({ patientNr: source.patientNr, patientName: source.patientName, kind: draft.kind, date: source.date });
            const pdf = await DocPdf.build({
                pages: draft.pages.map(page => ({ blob: page.blob, width: page.width, height: page.height, words: page.words })),
                title: `${draft.kind} · ${[source.patientNr, source.patientName].filter(Boolean).join(' ')}`,
                subject: `Termin ${dayText(source.date)}${source.doctor ? ` · ${source.doctor}` : ''}`,
                author: profile.full_name || '', keywords: [source.patientNr, source.patientName, draft.kind].filter(Boolean)
            });
            if (pdf.size > MAX_PDF_BYTES) throw new Error('Das PDF ist zu groß. Bitte sende die Seiten als zwei Unterlagen.');
            state.textContent = 'Das PDF wird gesendet …';
            const path = `${profile.id}/${Date.now()}-${name}`;
            const upload = await client.storage.from('dokumente').upload(path, pdf, { contentType: 'application/pdf' });
            if (upload.error) throw upload.error;
            const text = draft.pages.map((page, index) => page.text ? `--- Seite ${index + 1} ---\n${page.text.trim()}` : '').filter(Boolean).join('\n\n').slice(0, 60000);
            if (draft.replaceDoc) {
                // R101: bestehende Unterlage ersetzen – die alte Datei bleibt als Original (original_path setzt die Datenbank).
                const { data: rows, error: replaceError } = await client.from('tt_documents').update({ file_path: path, file_bytes: pdf.size, pages: draft.pages.length, text_content: text, warnings: found, note: $('docNote').value.trim(), status: 'neu' })
                    .eq('id', draft.replaceDoc.id).select('id');
                if (replaceError || !(rows || []).length) { await client.storage.from('dokumente').remove([path]); throw replaceError || new Error('Diese Unterlage ist nicht (mehr) zum Bearbeiten freigegeben – bitte „Korrektur anfragen“ in der Liste.'); }
                stopOcr();
                draft = null;
                await load();
                await core.showSuccess('Neu gesendet', `${session.kind}${source.patientName ? ` für ${source.patientName}` : ''}`);
                toast('Unterlage neu gesendet – die neue Datei liegt jetzt in der Akte.', 'success');
                core.goTo('docs');
                return;
            }
            const documentId = crypto.randomUUID();
            const { error } = await client.from('tt_documents').insert({
                id: documentId, patient_nr: source.patientNr, patient_name: source.patientName, patient_birth: source.patientBirth || '', date: source.date, doctor: source.doctor,
                appointment_id: source.appointmentId || null, assignment_id: source.assignmentId || null,
                kind: draft.kind, note: $('docNote').value.trim(), pages: draft.pages.length, file_path: path, file_bytes: pdf.size,
                text_content: text, warnings: found, uploader_id: profile.id, uploader_name: profile.full_name || profile.email || '', status: 'neu'
            });
            if (error) { await client.storage.from('dokumente').remove([path]); throw error; }
            const label = `${draft.kind}${source.patientName ? ` für ${source.patientName}` : ''}`;
            // War es eine erbetene neue Aufnahme? Dann ist die Bitte damit erledigt.
            const answered = session.requestId ? await window.PortalRequests?.answerDocument(session.requestId, documentId, $('docNote').value.trim()) : null;
            stopOcr();
            draft = null;
            await load();
            await core.showSuccess(session.requestId ? 'Danke!' : 'Gesendet', session.requestId ? 'Die neue Aufnahme ist angekommen.' : label);
            toast(answered ? 'Unterlage gesendet. Die Bitte der Einsatzleitung konnte aber nicht als erledigt gemeldet werden – bitte gib kurz Bescheid.' : 'Unterlage gesendet – sie liegt jetzt in der Akte des Patienten. Danke!', answered ? 'info' : 'success');
            core.goTo(session.requestId ? 'vehicle' : 'docs');
        } catch (error) {
            const message = /does not exist|schema cache|bucket not found/i.test(error?.message || '')
                ? 'Die Unterlagen sind in der Datenbank noch nicht eingerichtet (Update 10 fehlt). Bitte sag der Einsatzleitung Bescheid.'
                : TerminCloud.germanError(error);
            toast(`Nicht gesendet: ${message}`, 'error', '#docSend');
            state.textContent = 'Nicht gesendet. Bitte noch einmal versuchen.';
        } finally {
            sending = false;
            $('docSendNow').hidden = true;
            if (draft === session) $('docSend').disabled = false;
        }
    }
    $('docSend').addEventListener('click', send);

    // ---------- Bericht über Termin ----------
    // Ein Bericht gehört zu einem Auftrag: Patient, Patientennummer, Arzt und Datum kommen aus dem Auftrag,
    // unten stehen der Name des Dolmetschers als Unterschrift und das heutige Datum. Dazu – falls vereinbart –
    // Datum und Uhrzeit des nächsten Termins. Solange das Büro den Bericht nicht geprüft hat, lässt er sich ändern.
    // Der Entwurf bleibt auf dem Handy gespeichert, falls die App zwischendurch geschlossen wird.
    let reportJobId = '';         // Auftrag, zu dem direkt geöffnet werden soll („Ändern“ in der Liste)
    let reportSource = null;      // gewählter Auftrag (sourceOf)
    let reportExisting = null;
    const NEXT_PREFIX = 'Nächster Termin: ';
    const draftKey = () => `portal.reportDraft.${core.profile()?.id || ''}.${reportSource?.assignmentId || ''}`;
    const readDraft = () => { try { return JSON.parse(localStorage.getItem(draftKey()) || 'null'); } catch (error) { return null; } };
    const writeDraft = () => {
        const value = { body: $('reportBody').value, nextDate: $('reportNextDate').value, nextTime: $('reportNextTime').value, forValue: reportFor, companionName: $('reportCompanionName').value, emergency: $('reportEmergency').checked, emergencyFrom: $('reportEmergencyFrom').value, emergencyTo: $('reportEmergencyTo').value };
        try { if (value.body || value.nextDate || value.nextTime) localStorage.setItem(draftKey(), JSON.stringify(value)); else localStorage.removeItem(draftKey()); } catch (error) { /* Entwurf gilt dann nur bis zum Schließen. */ }
    };

    // ---------- R88: Für wen ist der Bericht – Patient selbst oder eine Begleitperson? ----------
    // Begleitpersonen (Ehefrau, Mutter, Kind …) laufen unter der Aktennummer des Hauptpatienten mit. Ihr Name steht in der
    // Bemerkung des Termins – im Auftrag als „Termin für Begleitperson“ oder als Zeile unter „Weitere Hinweise“.
    // Steht dort ein weiterer Name, fragt die App beim Berichtschreiben nach, statt den Bericht stillschweigend dem Patienten zuzuordnen.
    let reportFor = '';           // '' = noch nicht gewählt · 'patient' · 'c:<Name>' · 'other'
    let reportCandidates = [];    // Namen aus dem Auftrag, die eine Begleitperson sein können
    const RELATION_WORD = /\b(Ehefrau|Ehemann|Frau|Mutter|Vater|Tochter|Sohn|Schwester|Bruder|Kind|Baby|Oma|Opa|Großmutter|Großvater|Tante|Onkel|Begleitperson|Begleitung|Begleiter(?:in)?|Angehörige[rn]?)\b/iu;
    const NOT_A_NAME = /\b(Uhr|Termin|Büro|Praxis|Station|Haus|Klinik|Zimmer|Etage|Stock|bitte|mitbringen|mitnehmen|abholen|Abholung|Fahrer|Taxi|Auto|Dr\.?|Prof\.?|MRT|CT|Röntgen|Labor|Rezept|Überweisung|Bericht|KG|SZ|Selbstzahler|Kostengarantie|nüchtern|Ausweis|Pass|Karte|Nummer|Tel\.?|Telefon|Handy|WhatsApp|Dolmetscher(?:in)?|Übersetzer(?:in)?)\b/iu;
    const foldName = value => String(value || '').toLocaleLowerCase('de-DE').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    // Zwei bis vier Wörter, jedes beginnt groß, keine Ziffern, kein Begriff aus dem Praxisalltag – dann ist es sehr wahrscheinlich ein Name.
    const looksLikeName = line => {
        const words = String(line || '').trim().split(/\s+/);
        return words.length >= 2 && words.length <= 4 && !/\d/.test(line) && !NOT_A_NAME.test(line)
            && words.every(word => /^(?:\p{Lu}[\p{L}\p{M}'’.-]*|(?:al|el|bin|bint|abu|ibn|von|de)-?[\p{L}'’.-]*)$/u.test(word));
    };
    function companionCandidates(job, source) {
        const parsed = job?.message ? core.parseJobMessage(job.message) : null;
        if (!parsed) return [];
        const facts = parsed.facts || {};
        const skip = new Set([foldName(source.patientName), foldName(core.profile()?.full_name)].filter(Boolean));
        const found = [];
        const add = name => { const clean = String(name || '').replace(/\s+/g, ' ').trim(); if (clean && !skip.has(foldName(clean)) && !found.some(item => foldName(item) === foldName(clean))) found.push(clean); };
        // 1. Ausdrücklich im Auftrag: „Termin für Begleitperson: Name, Name“
        String(facts['Termin für Begleitperson'] || '').split(/\s*[,;]\s*|\s+und\s+/).forEach(add);
        // 2. Zeilen unter „Weitere Hinweise“ (so kommt die Bemerkung des Termins im Auftrag an)
        parsed.sections.filter(section => /HINWEIS/i.test(section.title)).flatMap(section => section.fields.map(([label, value]) => [label, value].filter(Boolean).join(': ')))
            .concat(parsed.notices || []).forEach(line => {
                const text = String(line || '').trim();
                if (!text) return;
                const tagged = text.match(/^(?:Begleitperson|Begleitung|Begleiter(?:in)?|für|mit)\s*[:–-]?\s*(.+)$/iu);
                if (tagged && (looksLikeName(tagged[1]) || RELATION_WORD.test(tagged[1]))) { add(tagged[1]); return; }
                if (looksLikeName(text)) { add(text); return; }
                // „Mutter Fatima“, „Ehefrau: Amna Al-…“, „für die Tochter“ – Verwandtschaftswort plus (meist) Name
                if (RELATION_WORD.test(text) && text.split(/\s+/).length <= 6 && !/\d/.test(text)) add(text);
            });
        return found.slice(0, 4);
    }
    const reportCompanionName = () => reportFor === 'other' ? $('reportCompanionName').value.replace(/\s+/g, ' ').trim() : reportFor.startsWith('c:') ? reportFor.slice(2) : '';
    function renderReportFacts() {
        const source = reportSource;
        if (!source) return;
        const companion = reportCompanionName();
        const facts = [...(companion ? [['Bericht für', `Begleitperson: ${companion}`]] : []),
            [companion ? 'Hauptpatient/in' : 'Patient/in', source.patientName], ['Patientennummer', source.patientNr], ['Arzt / Praxis', source.doctor],
            ['Termin', [dayText(source.date), source.time ? `${source.time} Uhr` : ''].filter(Boolean).join(' · ')],
            ...($('reportEmergency')?.checked ? [['Notfall', `${$('reportEmergencyFrom').value || '?'}–${$('reportEmergencyTo').value || '?'} Uhr – zählt komplett als Einsatz`]] : []),
            ...(source.manual ? [['Hinweis', 'Termin ohne Auftrag in der App – selbst eingetragen']] : []),
            ['Bericht vom', dayText(today())]];
        $('reportFacts').replaceChildren(...facts.filter(row => row[1]).flatMap(([term, value]) => [el('dt', '', term), el('dd', '', value)]));
    }
    function pickReportFor(value) {
        reportFor = value;
        $('reportForChoices').querySelectorAll('.choice-button').forEach(button => button.classList.toggle('is-picked', button.dataset.value === value));
        $('reportCompanionLabel').hidden = value !== 'other';
        if (value === 'other' && !$('reportCompanionName').value) $('reportCompanionName').focus({ preventScroll: true });
        renderReportFacts();
        writeDraft();
    }
    function renderReportFor(job, preset) {
        reportCandidates = companionCandidates(job, reportSource);
        const entries = [['patient', `Patient/in selbst${reportSource.patientName ? `: ${reportSource.patientName}` : ''}`],
            ...reportCandidates.map(name => [`c:${name}`, `Begleitperson: ${name}`]),
            ['other', reportCandidates.length ? 'Andere Begleitperson (Name eintippen)' : 'Eine Begleitperson (Name eintippen)']];
        core.choiceButtons($('reportForChoices'), entries, pickReportFor);
        const hint = $('reportForHint');
        hint.hidden = !reportCandidates.length;
        hint.textContent = reportCandidates.length
            ? `In der Bemerkung zu diesem Termin steht ein weiterer Name (${reportCandidates.join(', ')}). Meist ist der Termin dann für diese Begleitperson und nicht für ${reportSource.patientName || 'den Patienten'} selbst. Bitte wähle aus.`
            : '';
        // Vorbelegung: gespeicherter Bericht oder Entwurf. Ohne weiteren Namen gilt „Patient selbst“; mit Namen muss gewählt werden.
        let value = preset?.forValue || '';
        let typed = preset?.companionName || '';
        if (!value && preset?.saved !== undefined) {
            const saved = String(preset.saved || '').trim();
            value = !saved ? 'patient' : reportCandidates.some(name => foldName(name) === foldName(saved)) ? `c:${reportCandidates.find(name => foldName(name) === foldName(saved))}` : 'other';
            if (value === 'other') typed = saved;
        }
        if (!value && !reportCandidates.length) value = 'patient';
        $('reportCompanionName').value = typed;
        reportFor = '';
        if (value) pickReportFor(value); else { $('reportCompanionLabel').hidden = true; renderReportFacts(); }
    }
    $('reportCompanionName').addEventListener('input', () => { renderReportFacts(); writeDraft(); });
    const jobDone = job => Boolean(job.finished_at) || ['beendet', 'alleine'].includes(job.work_status);
    // R116: Bericht zum Auftrag – auch wenn er am Vorgänger desselben Termins hängt (gleicher Tag, gleiche Aktennummer).
    const reportOf = assignmentId => {
        const direct = documents.find(item => item.kind === REPORT_KIND && item.assignment_id === assignmentId);
        if (direct) return direct;
        const job = core.jobs().find(item => item.id === assignmentId);
        if (!job) return null;
        const source = sourceOf(job);
        return documents.find(item => item.kind === REPORT_KIND && ((job.appointment_id && item.appointment_id === job.appointment_id)
            || (item.date === job.date && source.patientNr && String(item.patient_nr || '').trim() === source.patientNr))) || null;
    };
    const nextText = () => {
        const date = $('reportNextDate').value;
        const time = $('reportNextTime').value;
        return date ? `${NEXT_PREFIX}${dayText(date)}${time ? `, ${time} Uhr` : ''}` : '';
    };

    // Bericht fällig: abgeschlossener Auftrag der letzten 14 Tage ohne Bericht, zu dem ein Bericht erwartet wird (berichtRegeln.js).
    const noReportNeeded = job => Boolean(window.BerichtRegeln?.noReportExpected(job));
    function reportJobs() {
        const from = core.isoDate(new Date(Date.now() - 14 * 86400000));
        return core.jobs().filter(job => !job.cancelled && job.response !== 'abgesagt' && job.date <= today() && job.date >= from && (jobDone(job) || job.date === today()) && !reportOf(job.id) && !noReportNeeded(job))
            .sort((left, right) => (Number(jobDone(right)) - Number(jobDone(left))) || `${right.date} ${right.time}`.localeCompare(`${left.date} ${left.time}`));
    }
    // R135: Zur Wahl stehen – wie beim Eintragen eines Termins – alle eigenen Termine der letzten Wochen, neueste zuerst.
    // Der Stand steht am Termin: „Bericht fehlt“, „läuft noch“, „Bericht gesendet – ändern“ oder „kein Bericht nötig“ (geht trotzdem).
    const PICK_DAYS = 60;
    const PICK_MAX = 60;
    function pickJobs() {
        const from = core.isoDate(new Date(Date.now() - PICK_DAYS * 86400000));
        return core.jobs().filter(job => !job.cancelled && job.response !== 'abgesagt' && job.date <= today() && job.date >= from && !job.storno_at && !['storniert'].includes(job.work_status))
            .sort((left, right) => `${right.date} ${right.time}`.localeCompare(`${left.date} ${left.time}`)).slice(0, PICK_MAX);
    }

    function renderReportPick() {
        reportSource = null;
        reportExisting = null;
        $('reportPick').hidden = false;
        $('reportForm').hidden = true;
        $('reportManualForm').hidden = true;
        const jobs = pickJobs();
        const due = new Set(reportJobs().map(job => job.id));
        $('reportNoJobs').hidden = jobs.length > 0;
        const count = $('reportPickCount');
        if (count) count.textContent = jobs.length ? (due.size ? `${due.size} ${due.size === 1 ? 'Bericht fehlt' : 'Berichte fehlen'} · ${jobs.length} Termine der letzten ${PICK_DAYS} Tage` : `Kein Bericht offen · ${jobs.length} Termine der letzten ${PICK_DAYS} Tage`) : '';
        $('reportJobList').replaceChildren(...jobs.map(job => {
            const source = sourceOf(job);
            const existing = reportOf(job.id);
            const card = el('button', `car-card report-job${due.has(job.id) ? ' is-due' : ''}`);
            card.type = 'button';
            card.dataset.id = job.id;
            const main = el('span', 'car-card-main');
            main.append(el('strong', '', source.patientName || source.title || 'Termin'),
                el('span', '', [job.date === today() ? 'Heute' : shortDay(job.date), source.time ? `${source.time} Uhr` : '', source.doctor].filter(Boolean).join(' · ')));
            const chips = el('span', 'car-card-chips');
            if (source.patientNr) chips.append(el('em', 'chip chip-brand', `Nr. ${source.patientNr}`));
            const state = existing ? ['is-sent', 'Bericht gesendet – ändern'] : due.has(job.id) ? ['is-due', 'Bericht fehlt'] : !jobDone(job) && job.date === today() ? ['', 'läuft noch'] : noReportNeeded(job) ? ['is-free', 'kein Bericht nötig'] : ['', jobDone(job) ? 'abgeschlossen' : 'nicht beendet'];
            chips.append(el('em', `chip report-chip ${state[0]}`.trim(), state[1]));
            card.append(main, chips, el('span', 'car-card-arrow', '›'));
            card.addEventListener('click', () => openReportFor(job));
            return card;
        }));
    }

    // R101: Einen gesendeten Bericht aus der Liste heraus bearbeiten – auch wenn der Auftrag nicht mehr in der App ist.
    let reportDocument = null;
    function openReportDocument(item) {
        reportDocument = item;
        core.goTo('docReport');
    }
    function sourceOfDocument(item) {
        return { assignmentId: item.assignment_id || null, appointmentId: item.appointment_id || null, date: item.date || String(item.created_at || '').slice(0, 10), time: '',
            patientNr: String(item.patient_nr || '').trim(), patientName: String(item.patient_name || '').trim(), patientBirth: String(item.patient_birth || '').trim(), doctor: String(item.doctor || '').trim(), title: '' };
    }
    function openReportFor(job, existingDocument = null, manualSource = null) {
        const profile = core.profile();
        reportSource = manualSource || (job ? sourceOf(job) : sourceOfDocument(existingDocument));
        reportExisting = existingDocument || (job ? reportOf(job.id) : null);
        $('reportManualForm').hidden = true;
        // Bearbeiten geht immer. War der Bericht schon geprüft, bekommt ihn das Büro danach noch einmal als „neu“.
        const checked = Boolean(reportExisting && reportExisting.status !== 'neu');
        const locked = false;
        $('reportPick').hidden = true;
        $('reportForm').hidden = false;
        const saved = reportExisting ? { body: reportExisting.body || '', next: String(reportExisting.note || '').startsWith(NEXT_PREFIX) ? String(reportExisting.note).slice(NEXT_PREFIX.length) : '' } : null;
        const savedNext = saved?.next.match(/^(\d{2})\.(\d{2})\.(\d{4})(?:, (\d{2}:\d{2}) Uhr)?/);
        const draftValue = locked ? null : readDraft();
        $('reportBody').value = draftValue?.body ?? saved?.body ?? '';
        $('reportNextDate').value = draftValue?.nextDate ?? (savedNext ? `${savedNext[3]}-${savedNext[2]}-${savedNext[1]}` : '');
        $('reportNextTime').value = draftValue?.nextTime ?? (savedNext?.[4] || '');
        $('reportEmergency').checked = Boolean(draftValue?.emergency ?? reportExisting?.emergency);
        $('reportEmergencyFrom').value = draftValue?.emergencyFrom ?? (reportExisting?.emergency_from || '');
        $('reportEmergencyTo').value = draftValue?.emergencyTo ?? (reportExisting?.emergency_to || '');
        $('reportEmergencyTimes').hidden = $('reportEmergencyHint').hidden = !$('reportEmergency').checked;
        // R88: Für wen? – aus dem Entwurf, sonst aus dem gespeicherten Bericht, sonst nach den Namen im Auftrag.
        renderReportFor(job, draftValue?.forValue ? { forValue: draftValue.forValue, companionName: draftValue.companionName || '' } : reportExisting ? { saved: reportExisting.companion_name || '' } : null);
        $('reportNextDate').min = today();
        ['reportBody', 'reportNextDate', 'reportNextTime'].forEach(id => { $(id).disabled = locked; });
        $('reportSubmit').hidden = locked;
        $('reportSubmit').textContent = reportExisting ? 'Bericht aktualisieren' : 'Bericht senden';
        $('reportSign').replaceChildren(el('span', '', 'Unterschrift'), el('strong', '', profile.full_name || profile.email || ''), el('small', '', dayText(today())));
        if ($('reportPrint')) $('reportPrint').hidden = !reportExisting;
        if ($('reportWord')) $('reportWord').hidden = !reportExisting;
        $('reportState').textContent = checked ? 'Das Büro hat diesen Bericht schon geprüft. Du kannst ihn trotzdem ändern – das Büro bekommt ihn dann noch einmal als „neu“.'
            : reportExisting ? 'Zu diesem Termin hast du schon einen Bericht gesendet – du kannst ihn hier ändern.'
            : !job || jobDone(job) ? '' : 'Dieser Termin läuft noch. Du kannst den Bericht schon schreiben und nach dem Termin senden.';
        if (!locked) $('reportBody').focus({ preventScroll: true });
        window.scrollTo({ top: 0 });
    }

    function openReport() {
        const item = reportDocument;
        reportDocument = null;
        if (item) { openReportFor(item.assignment_id ? core.jobs().find(job => job.id === item.assignment_id) || null : null, item); return; }
        const direct = reportJobId && core.jobs().find(job => job.id === reportJobId);
        reportJobId = '';
        if (direct) { openReportFor(direct); return; }
        // R135: Immer die Liste zeigen (wie beim Eintragen eines Termins) – auch wenn nur ein Bericht fehlt.
        renderReportPick();
    }
    $('reportOther').addEventListener('click', renderReportPick);
    // R112: Termin nicht in der App – Patient selbst eintippen; war es ein Notfall, mit Uhrzeiten (zählt komplett als Einsatz).
    $('reportManualOpen').addEventListener('click', () => {
        const form = $('reportManualForm');
        form.hidden = false;
        $('reportManualDate').value = $('reportManualDate').value || today();
        $('reportManualDate').max = today();
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
        $('reportManualName').focus({ preventScroll: true });
    });
    // R113: Notfall bei jedem Bericht (geplanter Termin oder „Termin nicht dabei“) – die Ärzte sehen ihn unter „Notfälle“.
    const emergencyOn = () => $('reportEmergency').checked;
    const setEmergencyBox = () => { $('reportEmergencyTimes').hidden = !emergencyOn(); $('reportEmergencyHint').hidden = !emergencyOn(); renderReportFacts(); };
    $('reportEmergency').addEventListener('change', () => { setEmergencyBox(); if (emergencyOn()) $('reportEmergencyFrom').focus({ preventScroll: true }); writeDraft(); });
    ['reportEmergencyFrom', 'reportEmergencyTo'].forEach(id => $(id).addEventListener('input', () => { renderReportFacts(); writeDraft(); }));
    const emergencyNow = () => ({ emergency: emergencyOn(), from: emergencyOn() ? $('reportEmergencyFrom').value : '', to: emergencyOn() ? $('reportEmergencyTo').value : '' });
    $('reportManualForm').addEventListener('submit', event => {
        event.preventDefault();
        const name = $('reportManualName').value.replace(/\s+/g, ' ').trim();
        const date = $('reportManualDate').value;
        if (!name) { toast('Bitte trag den Namen des Patienten ein.', 'error', '#reportManualName'); return; }
        if (!date || date > today()) { toast('Bitte das Datum des Termins eintragen (heute oder früher).', 'error', '#reportManualDate'); return; }
        const source = { assignmentId: null, appointmentId: null, date, time: '', patientNr: $('reportManualNr').value.trim(), patientName: name, patientBirth: '',
            doctor: $('reportManualDoctor').value.replace(/\s+/g, ' ').trim(), title: 'Termin ohne Auftrag', manual: true };
        openReportFor(null, null, source);
        // Termin ohne Auftrag ist oft ein Notfall – die Frage steht gleich offen
        $('reportEmergency').checked = false; setEmergencyBox();
    });
    $('reportPrint')?.addEventListener('click', () => { if (reportExisting) openReportPdf({ ...reportExisting, body: $('reportBody').value.trim() || reportExisting.body }, $('reportPrint')); });
    $('reportWord')?.addEventListener('click', () => { if (reportExisting) saveReportWord({ ...reportExisting, body: $('reportBody').value.trim() || reportExisting.body }, $('reportWord')); });
    ['reportBody', 'reportNextDate', 'reportNextTime'].forEach(id => $(id).addEventListener('input', writeDraft));

    $('reportForm').addEventListener('submit', async event => {
        event.preventDefault();
        const profile = core.profile();
        const source = reportSource;
        if (!source) { renderReportPick(); return; }
        const body = $('reportBody').value.trim();
        if (body.length < 20) { toast('Der Bericht ist noch sehr kurz. Bitte schreib ein paar Sätze.', 'error', '#reportBody'); return; }
        if ($('reportNextTime').value && !$('reportNextDate').value) { toast('Bitte gib zum nächsten Termin auch das Datum an.', 'error', '#reportNextDate'); return; }
        if ($('reportNextDate').value && $('reportNextDate').value < today()) { toast('Der nächste Termin liegt in der Vergangenheit. Bitte prüfe das Datum.', 'error', '#reportNextDate'); return; }
        // R88: Steht ein weiterer Name im Auftrag, muss gewählt sein, für wen der Bericht ist.
        if (!reportFor) { toast(`Bitte wähle oben, ob der Bericht für ${source.patientName || 'den Patienten'} selbst oder für die Begleitperson ist.`, 'error', '#reportFor'); return; }
        if (reportFor === 'other' && !reportCompanionName()) { toast('Bitte trag den Namen der Begleitperson ein.', 'error', '#reportCompanionName'); return; }
        const companion = reportCompanionName();
        const em = emergencyNow();
        if (em.emergency && (!em.from || !em.to)) { toast('Bitte trag beim Notfall ein, von wann bis wann du im Einsatz warst.', 'error', '#reportEmergencyFrom'); return; }
        if (em.emergency && em.to <= em.from) { toast('Das Ende muss nach dem Beginn liegen.', 'error', '#reportEmergencyTo'); return; }
        source.emergency = em.emergency; source.emergencyFrom = em.from; source.emergencyTo = em.to;
        const button = $('reportSubmit');
        button.disabled = true;
        const nextDateValue = $('reportNextDate').value;
        const nextTimeValue = $('reportNextTime').value;
        try {
            const fields = { body, note: nextText(), patient_nr: source.patientNr, patient_name: source.patientName, patient_birth: source.patientBirth || '', doctor: source.doctor, date: source.date, companion_name: companion };
            // Ohne Update 55 kennt die Datenbank die Spalte noch nicht: dann steht die Begleitperson als erste Zeile im Bericht.
            const withoutColumn = row => { const { companion_name, ...rest } = row; return companion ? { ...rest, body: `Bericht für Begleitperson: ${companion}\n\n${rest.body}` } : rest; };
            const missingColumn = error => /companion_name/i.test(String(error?.message || ''));
            // R103: Dolmetscherberichte werden nicht mehr geprüft – sie stehen sofort als „geprüft“ in der Patientenakte (auch nach einer
            // Änderung; die Datenbank macht dasselbe, Update 63). Das Büro sieht nur noch „geändert am“.
            // R112: Notfall (Termin ohne Auftrag) – steht am Bericht mit Uhrzeiten; ohne Update 67 als erste Zeile im Text.
            const emergencyFields = { emergency: Boolean(source.emergency), emergency_from: source.emergency ? source.emergencyFrom : '', emergency_to: source.emergency ? source.emergencyTo : '' };
            const withoutEmergency = row => { const { emergency, emergency_from, emergency_to, ...rest } = row; return source.emergency ? { ...rest, body: `NOTFALL ${source.emergencyFrom}–${source.emergencyTo} Uhr\n\n${rest.body}` } : rest; };
            const missingEmergency = error => /emergency/i.test(String(error?.message || ''));
            const ARCHIVED = { status: 'geprüft', checked_at: new Date().toISOString(), checked_by: 'automatisch' };
            const again = { ...fields, ...emergencyFields, ...(reportExisting?.checked_at ? { status: 'geprüft', checked_at: reportExisting.checked_at, checked_by: reportExisting.checked_by || 'automatisch' } : ARCHIVED) };
            let changed = null;
            if (reportExisting) {
                changed = await client.from('tt_documents').update({ ...again, edited_at: new Date().toISOString() }).eq('id', reportExisting.id).select('id');
                if (changed.error && missingEmergency(changed.error)) changed = await client.from('tt_documents').update(withoutEmergency({ ...again, edited_at: new Date().toISOString() })).eq('id', reportExisting.id).select('id');
                if (changed.error && missingColumn(changed.error)) changed = await client.from('tt_documents').update(withoutColumn({ ...again, edited_at: new Date().toISOString() })).eq('id', reportExisting.id).select('id');
                if (changed.error && /edited_at/i.test(changed.error.message || '')) changed = await client.from('tt_documents').update(reportExisting.status === 'neu' ? fields : again).eq('id', reportExisting.id).select('id');
                if (!changed.error && !(changed.data || []).length) throw new Error('Dieser Bericht ist nicht (mehr) zum Bearbeiten freigegeben – bitte „Korrektur anfragen“ in der Liste.');
            }
            const insertRow = { ...fields, ...emergencyFields, kind: REPORT_KIND, pages: 0, assignment_id: source.assignmentId || null, appointment_id: source.appointmentId || null,
                uploader_id: profile.id, uploader_name: profile.full_name || profile.email || '', ...ARCHIVED };
            let result = reportExisting ? changed : await client.from('tt_documents').insert(insertRow).select('id');
            if (!reportExisting && result.error && missingEmergency(result.error)) result = await client.from('tt_documents').insert(withoutEmergency(insertRow)).select('id');
            if (!reportExisting && result.error && missingColumn(result.error)) result = await client.from('tt_documents').insert(withoutColumn(withoutEmergency(insertRow))).select('id');
            if (result.error) throw result.error;
            // Notfall: der Einsatz zählt komplett – Festangestellte als Überstunden, Temporäre als gemeldeter Arbeitstag. Das Büro bestätigt wie gewohnt.
            if (source.emergency && (!reportExisting || !reportExisting.emergency)) {
                const label = `Notfall · ${source.patientName}${source.doctor ? ` · ${source.doctor}` : ''}`;
                const minutes = (a, b) => { const [h1, m1] = a.split(':').map(Number); const [h2, m2] = b.split(':').map(Number); return Math.max(0, (h2 * 60 + m2) - (h1 * 60 + m1)); };
                try {
                    if (core.isFest()) {
                        await client.from('tt_overtime').insert({ profile_id: profile.id, person_name: profile.full_name || profile.email, date: source.date, start_time: source.emergencyFrom, end_time: source.emergencyTo,
                            minutes_before: 0, minutes_after: minutes(source.emergencyFrom, source.emergencyTo), assignment_id: null, appointment: label, note: `Notfall ${source.emergencyFrom}–${source.emergencyTo} Uhr – ganze Zeit zählt (aus dem Bericht)`, status: 'eingereicht' });
                    } else {
                        await client.from('tt_extra_days').insert({ date: source.date, note: `${label} · ${source.emergencyFrom}–${source.emergencyTo} Uhr (aus dem Bericht)` });
                    }
                } catch (error) { /* schon eingetragen oder ohne Update – der Notfall steht trotzdem am Bericht */ }
            }
            try { localStorage.removeItem(draftKey()); } catch (error) { /* kein Entwurf gespeichert */ }
            const updated = Boolean(reportExisting);
            await load();
            // R129: Folgetermin aus dem Bericht → automatisch als „Neuer Termin“ gemeldet (das Büro trägt ihn ein); der Dolmetscher
            // sieht die Bestätigung sofort und den Termin unter „Neue Termine“ → „Meine gemeldeten Termine“.
            let followup = null;
            if (window.PortalAppointments?.fromReport && (nextDateValue || updated)) {
                const reportId = reportExisting?.id || (Array.isArray(result.data) ? result.data[0]?.id : result.data?.id) || documents.find(item => item.kind === REPORT_KIND && item.date === source.date && String(item.patient_nr || '').trim() === source.patientNr && item.uploader_id === profile.id)?.id || null;
                followup = await window.PortalAppointments.fromReport({ reportId, patientNr: source.patientNr, patientName: companion || source.patientName, date: nextDateValue, time: nextTimeValue, doctor: source.doctor, place: source.place || '', city: '' }).catch(error => ({ state: 'fehler', message: error?.message || 'Fehler' }));
            }
            const followupText = followup && followup.state !== 'nichts' ? (followup.state === 'fehler' ? `Folgetermin konnte nicht eingetragen werden: ${followup.message}` : followup.message) : '';
            await core.showSuccess(updated ? 'Bericht aktualisiert' : 'Bericht gesendet', [[companion ? `Begleitperson ${companion}` : source.patientName, dayText(source.date)].filter(Boolean).join(' · '), followupText].filter(Boolean).join('\n'));
            toast(followupText ? `Bericht gesendet. ${followupText}` : 'Bericht gesendet und in der Patientenakte abgelegt. Danke!', followup?.state === 'fehler' ? 'error' : 'success');
            // R129b: Gibt es zum Folgetermin einen Terminzettel? Dann gleich scannen – der Termin ist schon angelegt, nichts doppelt eingeben.
            if (followup?.id && ['neu', 'geändert', 'korrektur'].includes(followup.state) && core.askChoice && window.PortalAppointments?.slipFor) {
                const choice = await core.askChoice(`Folgetermin ${dayText(nextDateValue)}${nextTimeValue ? `, ${nextTimeValue} Uhr` : ''} ist eingetragen. Hast du dazu einen Terminzettel?`, [['scan', 'Ja – Terminzettel jetzt scannen'], ['later', 'Später nachreichen'], ['none', 'Es gibt keinen Zettel']]);
                if (choice === 'scan') { await window.PortalAppointments.slipFor(followup.id); return; }
            }
            core.goTo('docs');
        } catch (error) {
            toast(`Nicht gesendet: ${TerminCloud.germanError(error)}`, 'error', '#reportSubmit');
        } finally {
            button.disabled = false;
        }
    });

    // R143: Aus der Akte heraus – neue Unterlage zu Patient/Termin (Patient, Datum, Arzt schon bekannt; Art wählen, scannen).
    function addFor(source) {
        pending = { source: { assignmentId: null, appointmentId: null, date: source.date || today(), time: '', patientNr: String(source.patientNr || '').trim(), patientName: String(source.patientName || '').trim(), patientBirth: '', doctor: String(source.doctor || '').trim(), title: '' } };
        core.goTo('docNew');
    }
    // Eigene Unterlage aus der Akte heraus bearbeiten: Bericht → Formular; sonst zur Liste (dort „Neu scannen“ / „Hinweis ändern“).
    function editDocument(doc) {
        const item = documents.find(entry => entry.id === doc.id);
        if (!item) { toast('Diese Unterlage steht nicht in deiner Liste – vielleicht hat sie jemand anderes hochgeladen.', 'info'); return; }
        if (item.kind === REPORT_KIND) { openReportDocument(item); return; }
        core.goTo('docs');
        window.setTimeout(() => { const row = document.querySelector(`#docList [data-id="${CSS.escape(item.id)}"]`); row?.scrollIntoView({ block: 'center', behavior: 'smooth' }); row?.classList.add('is-focus'); window.setTimeout(() => row?.classList.remove('is-focus'), 6000); }, 300);
        toast('Hier kannst du die Unterlage neu scannen oder den Hinweis ändern.', 'info');
    }
    return { load, open, startWizard: () => startWizard(), startFor: item => { pending = item; core.goTo('docNew'); }, addFor, editDocument,
        // Bericht zu einem bestimmten Auftrag schreiben (z. B. nach einer Berichtsanfrage der PR, Update 51)
        reportFor: assignmentId => { reportJobId = assignmentId; core.goTo('docReport'); }, startRetake: request => { pending = { retake: request }; core.goTo('docNew'); }, openReport: () => openReport(), state: () => ({ documents, draft }),
        // Erledigte Termine eines Tages, zu denen noch kein Bericht geschrieben ist (ausgefallene zählen nicht).
        missingReports: date => core.jobs().filter(job => job.date === date && !job.cancelled && job.response !== 'abgesagt' && jobDone(job) && !job.storno_at && !['storniert', 'alleine'].includes(job.work_status) && !reportOf(job.id) && !noReportNeeded(job)).length };
})();
