// Berichte & Akten (R111): die Anzeige für die Ärztinnen, Ärzte und Praxisteams im Haus – und für die PR.
// Oben die Patientensuche (Nummer oder Name → die ganze Akte, nach Tagen, mit Rezepten und Überweisungen), links der
// Zeitstrahl der Tage und das Archiv, rechts die Unterlagen des Tages nach Patient. Nichts muss abgehakt werden:
// Wer einen Bericht oder ein PDF öffnet, hinterlässt still ein „geöffnet“ (tt_doctor_marks) – ohne Zähler, ohne Mahnung.
// Zugang: Ärztin, Arzt oder Praxisteam beantragen ihn selbst („Zugang beantragen“), die Einsatzleitung schaltet unter „Team“ frei.
// PR (Update 51): dazu „Wer ist wo“ – die Termine des Tages mit Stand und Bericht; fehlt der Bericht, fordert sie ihn an.
(function () {
    const $ = id => document.getElementById(id);
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
    const client = typeof TerminCloud === 'undefined' ? null : TerminCloud.client;
    const REPORT = 'Dolmetscherbericht';
    const WINDOW_DAYS = 60;                 // so weit zurück reicht die Übersicht links (ältere Tage über das Datumsfeld)
    const clock = iso => new Date(iso).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
    const german = iso => (iso ? new Date(`${String(iso).slice(0, 10)}T12:00:00`).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
    const short = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' });
    const dayLong = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
    const clean = value => String(value || '').replace(/\s+/g, ' ').trim();
    const fold = value => clean(value).toLocaleLowerCase('de-DE').normalize('NFD').replace(/[̀-ͯ]/g, '');
    const isoOf = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const dayOf = doc => isoOf(new Date(doc.created_at));
    const FRESH = 120000;
    let profile = null;
    let day = '';                 // gewählter Tag
    let mode = 'day';             // 'day' = ein Tag, 'all' = alle Tage (Archiv), 'ask' = meine Fragen, 'patient' = eine Akte
    let all = [];                 // Unterlagen der letzten WINDOW_DAYS Tage
    let extra = [];               // Unterlagen eines älteren, eigens gewählten Tages
    let marks = [];
    let questions = [];
    let filter = 'alle';
    let search = '';              // Suche innerhalb der Liste
    let archive = [];             // ältere Unterlagen (vor dem Fenster), nachgeladen über „Ältere Tage laden“
    let archiveFrom = null;       // bis zu welchem Datum zurück das Archiv geladen ist
    let archiveDone = false;      // nichts Älteres mehr
    let patient = null;           // { key, nr, name, birth, docs, filter } – die Akte aus der Suche
    let emergencies = [];         // R113: alle Notfall-Berichte (vom Server, alle Jahre)
    let emergenciesLoaded = false;
    let view = 'docs';            // 'docs' = Unterlagen, 'live' = Wer ist wo (PR und Büro)
    let live = [];                // Termine des gewählten Tages (tt_pr_live)
    let liveToday = [];           // Termine von heute (für die Zähler oben)
    let liveDay = '';             // für welchen Tag „live“ geladen ist
    let liveReady = true;
    let liveFilter = 'alle';
    let liveSearch = '';
    let known = null;
    let busy = false;
    const opened = new Set();
    let phones = [];              // Telefonliste (R108): Dolmetscher, Einsatzleitung, Sekretariat – aus tt_phonebook
    let phonesError = null;
    let phonesLoaded = false;
    let phonesFilter = 'alle';
    let phonesSearch = '';
    let phonesOpenId = '';        // welche Karte ist aufgeklappt

    const today = () => TerminCloud.todayIso();
    const canSee = account => Boolean(account?.active && ['arzt', 'pr', 'admin', 'sekretariat'].includes(account.role));
    const isStaff = () => TerminCloud.isStaff(profile);
    const canLive = () => Boolean(profile && (profile.role === 'pr' || isStaff()));
    const group = doc => (doc.kind === REPORT ? 'dolmetscher' : /^(Arztbericht|Befund|Bildgebung|Entlass)/.test(doc.kind) ? 'arzt' : /^(Rezept|Überweisung)/.test(doc.kind) ? 'rezept' : 'rest');
    const GROUP_WORD = { dolmetscher: 'Dolmetscherbericht', arzt: 'Arztbericht', rezept: 'Rezept / Überweisung', rest: 'Sonstiges' };
    const readMarks = doc => marks.filter(mark => mark.action === 'gelesen' && mark.document_id === doc.id);
    const isRead = doc => readMarks(doc).length > 0;
    const patientKey = doc => clean(doc.patient_nr) || `name:${fold(doc.patient_name)}`;
    const questionsOf = doc => questions.filter(item => item.document_id === doc.id);
    const jobQuestionsOf = row => questions.filter(item => !item.document_id && item.assignment_id === row.id);
    const windowStart = () => { const from = new Date(); from.setDate(from.getDate() - WINDOW_DAYS); from.setHours(0, 0, 0, 0); return from; };
    const inWindow = iso => new Date(`${iso}T12:00:00`) >= windowStart();

    function show(view) { $('docAuth').hidden = view !== 'auth'; $('docApp').hidden = view !== 'app'; }
    function banner(text, kind = 'info', node = $('docStatus')) { node.hidden = !text; node.textContent = text || ''; node.dataset.kind = kind; }
    function ask(text, yesLabel = 'Ja') {
        const dialog = $('docConfirm');
        $('docConfirmText').textContent = text;
        $('docConfirmYes').textContent = yesLabel;
        return new Promise(resolve => {
            let answer = false;
            const yes = () => { answer = true; dialog.close(); };
            const no = () => dialog.close();
            $('docConfirmYes').addEventListener('click', yes, { once: true });
            $('docConfirmNo').addEventListener('click', no, { once: true });
            dialog.addEventListener('close', () => { $('docConfirmYes').removeEventListener('click', yes); $('docConfirmNo').removeEventListener('click', no); resolve(answer); }, { once: true });
            dialog.showModal();
        });
    }
    let audio = null;
    function chime() {
        try {
            audio = audio || new (window.AudioContext || window.webkitAudioContext)();
            [784, 1047].forEach((pitch, index) => {
                const tone = audio.createOscillator(), level = audio.createGain();
                tone.frequency.value = pitch;
                level.gain.setValueAtTime(0.0001, audio.currentTime + index * 0.18);
                level.gain.exponentialRampToValueAtTime(0.2, audio.currentTime + index * 0.18 + 0.02);
                level.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + index * 0.18 + 0.3);
                tone.connect(level).connect(audio.destination);
                tone.start(audio.currentTime + index * 0.18);
                tone.stop(audio.currentTime + index * 0.18 + 0.32);
            });
        } catch (error) { /* ohne Ton */ }
    }
    function tick() {
        const now = new Date();
        $('docClock').textContent = now.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
        $('docDate').textContent = now.toLocaleDateString('de-DE', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
        document.querySelectorAll('.doc-entry[data-fresh]').forEach(node => { if (Date.now() - Number(node.dataset.fresh) > FRESH) delete node.dataset.fresh; });
    }

    // PDF im neuen Tab öffnen (der Tab entsteht sofort beim Tippen – sonst blockiert ihn der Browser).
    async function openFile(path, button, doc = null) {
        const tab = window.open('', '_blank');
        button.disabled = true;
        const { data, error } = await client.storage.from('dokumente').createSignedUrl(path, 600);
        button.disabled = false;
        if (error || !data?.signedUrl) { tab?.close(); banner(`Die Datei ließ sich nicht öffnen: ${TerminCloud.germanError(error || {})}`, 'error'); return; }
        if (tab && !tab.closed) { tab.opener = null; tab.location.replace(data.signedUrl); } else window.location.href = data.signedUrl;
        if (doc) markOpened(doc);
    }
    // Still festhalten, dass diese Person die Unterlage geöffnet hat (einmal pro Person und Unterlage). Kein Zähler, keine Pflicht.
    async function markOpened(doc) {
        if (!doc?.id || readMarks(doc).some(mark => mark.doctor_id === profile.id)) return;
        const { data, error } = await client.from('tt_doctor_marks').insert({ action: 'gelesen', document_id: doc.id, patient_nr: clean(doc.patient_nr) }).select().maybeSingle();
        if (error) return;
        marks.push(data || { action: 'gelesen', document_id: doc.id, doctor_id: profile.id, doctor_name: profile.full_name || '', at: new Date().toISOString() });
        document.querySelectorAll(`.doc-entry[data-id="${CSS.escape(doc.id)}"] .doc-opened`).forEach(node => { node.textContent = openedText(doc); node.hidden = false; });
    }
    const openedText = doc => { const mine = readMarks(doc).filter(mark => mark.doctor_id === profile.id); const others = readMarks(doc).filter(mark => mark.doctor_id !== profile.id); return [mine.length ? `von dir geöffnet · ${german(mine[0].at)} ${clock(mine[0].at)} Uhr` : '', others.length ? `geöffnet von ${[...new Set(others.map(mark => mark.doctor_name || 'Arzt'))].join(', ')}` : ''].filter(Boolean).join(' · '); };

    const kindLabel = doc => (doc.kind === REPORT ? 'Dolmetscherbericht' : doc.kind || 'Unterlage');
    const fromLine = doc => [doc.uploader_name ? `von ${doc.uploader_name}` : '', clean(doc.doctor) ? (doc.kind === REPORT ? `Arzt/Praxis: ${clean(doc.doctor)}` : clean(doc.doctor)) : '', doc.date ? `Termin ${german(doc.date)}` : '']
        .filter(Boolean).join(' · ');

    // ---------- Fragen an den Dolmetscher ----------
    // Drei Arten (Update 40): Frage (Antwort), Info (zur Kenntnis), Anweisung (muss mit „Verstanden“ bestätigt werden).
    const KIND_WORD = { frage: 'Frage', info: 'Info', anweisung: 'Anweisung', bericht: 'Berichtsanfrage' };
    const kindOf = item => KIND_WORD[item.kind] ? item.kind : 'frage';
    const questionDone = item => (kindOf(item) === 'frage' ? Boolean(item.answered_at) : Boolean(item.acknowledged_at));
    // Schnellantwort des Dolmetschers (R81): „Wird erledigt“, „In Bearbeitung“, „Kommt am …“ – als farbige Pille
    const replyStatus = answer => { const text = String(answer || ''); return text.startsWith('Wird erledigt') ? 'erledigt' : text.startsWith('In Bearbeitung') ? 'arbeit' : /^Kommt am /.test(text) ? 'kommt' : ''; };
    function answerNode(answer, className = 'doc-question-answer') {
        const node = el('p', className);
        const status = replyStatus(answer);
        if (!status) { node.textContent = answer; return node; }
        const head = String(answer).match(/^(Wird erledigt|In Bearbeitung|Kommt am [^–]*?)\s*(?:–\s*(.*))?$/s);
        const pill = el('span', 'doc-reply-pill', head ? head[1].trim() : answer);
        pill.dataset.status = status;
        node.append(pill);
        if (head && head[2]) node.append(el('span', '', ` ${head[2]}`));
        return node;
    }
    function questionBlock(doc) { return questionCards(questionsOf(doc)); }
    function questionCards(items, { withAbout = false } = {}) {
        const box = el('div', 'doc-questions');
        items.forEach(item => {
            const kind = kindOf(item);
            const card = el('div', 'doc-question');
            card.dataset.kind = kind;
            const done = questionDone(item);
            card.dataset.state = done ? 'beantwortet' : 'offen';
            const mine = item.doctor_id === profile.id;
            card.append(el('span', 'doc-question-head', `${mine ? `Deine ${KIND_WORD[kind]}` : `${KIND_WORD[kind]} von ${item.doctor_name || 'Arzt'}`} · ${german(item.created_at)} ${clock(item.created_at)} Uhr`));
            if (withAbout) card.append(el('span', 'doc-question-about', [item.document_title, clean(item.patient_name), clean(item.patient_nr) ? `Akte ${clean(item.patient_nr)}` : '', item.interpreter_name ? `Dolmetscher/in: ${item.interpreter_name}` : '', item.document_date ? german(item.document_date) : ''].filter(Boolean).join(' · ')));
            card.append(el('p', 'doc-question-text', item.question));
            if (kind !== 'frage' && item.acknowledged_at) card.append(el('span', 'doc-question-head is-ok', `${kind === 'anweisung' ? 'Verstanden' : kind === 'bericht' ? 'Bericht hochgeladen' : 'Gelesen'}${kind === 'bericht' ? '' : ` von ${item.interpreter_name || 'Dolmetscher'}`} · ${german(item.acknowledged_at)} ${clock(item.acknowledged_at)} Uhr`));
            if (item.answered_at) card.append(el('span', 'doc-question-head', `${kind === 'frage' ? 'Antwort' : 'Rückmeldung'} von ${item.interpreter_name || 'Dolmetscher'} · ${german(item.answered_at)} ${clock(item.answered_at)} Uhr`), answerNode(item.answer));
            if (!done) {
                const wait = el('span', 'doc-question-wait', kind === 'frage' ? (item.seen_at ? 'Der Dolmetscher hat die Frage gesehen – noch keine Antwort.' : 'Noch nicht beantwortet.') : kind === 'anweisung' ? (item.seen_at ? 'Der Dolmetscher hat die Anweisung gesehen – noch nicht bestätigt.' : 'Noch nicht bestätigt.') : kind === 'bericht' ? (item.seen_at ? 'Der Dolmetscher hat die Anfrage gesehen – Bericht noch nicht hochgeladen.' : 'Bericht noch nicht hochgeladen.') : (item.seen_at ? 'Gesehen – noch nicht als gelesen bestätigt.' : 'Noch nicht gelesen.'));
                card.append(wait);
                if (mine || isStaff()) {
                    const undo = el('button', 'gate-button gate-button-quiet doc-question-undo', `${KIND_WORD[kind]} zurückziehen`);
                    undo.type = 'button';
                    undo.addEventListener('click', async () => {
                        if (!(await ask(`Die ${KIND_WORD[kind]} zurückziehen? Der Dolmetscher sieht sie dann nicht mehr.`, 'Zurückziehen'))) return;
                        const { error } = await client.from('tt_doctor_questions').delete().eq('id', item.id);
                        if (error) { banner(TerminCloud.germanError(error), 'error'); return; }
                        await load();
                    });
                    card.append(undo);
                }
            }
            box.append(card);
        });
        return box;
    }
    const ASK_TEXT = {
        frage: { kicker: 'FRAGE AN DEN DOLMETSCHER', placeholder: 'Was möchtest du wissen? Der Dolmetscher sieht Patient, Bericht und Datum dazu.', send: 'Frage senden' },
        info: { kicker: 'INFO AN DEN DOLMETSCHER', placeholder: 'Was soll der Dolmetscher wissen? Er bestätigt, dass er es gelesen hat.', send: 'Info senden' },
        anweisung: { kicker: 'ANWEISUNG AN DEN DOLMETSCHER', placeholder: 'Was soll der Dolmetscher tun? Die Anweisung erscheint bei ihm groß und rot, er bestätigt mit „Verstanden“.', send: 'Anweisung senden' },
        bericht: { kicker: 'BERICHT ANFORDERN', placeholder: 'Wofür wird der Bericht gebraucht, bis wann? Der Dolmetscher sieht Patient und Termin dazu.', send: 'Bericht anfordern' }
    };
    const REPORT_REQUEST_TEXT = 'Bitte lade den Bericht zu diesem Termin hoch – er wird für das Visum gebraucht. Danke!';
    const askKind = () => document.querySelector('input[name=docAskKind]:checked')?.value || 'frage';
    function applyAskKind() {
        const kind = askKind();
        $('docAsk').dataset.kind = kind;
        $('docAskKicker').textContent = ASK_TEXT[kind].kicker;
        $('docAskText').placeholder = ASK_TEXT[kind].placeholder;
        $('docAskSend').textContent = ASK_TEXT[kind].send;
        if (kind === 'bericht' && !$('docAskText').value.trim()) $('docAskText').value = REPORT_REQUEST_TEXT;
        if (kind !== 'bericht' && $('docAskText').value === REPORT_REQUEST_TEXT) $('docAskText').value = '';
    }
    document.querySelectorAll('input[name=docAskKind]').forEach(input => input.addEventListener('change', applyAskKind));
    function openAsk(doc, kind = 'frage') {
        const dialog = $('docAsk');
        $('docAskKindReport').hidden = true;
        document.querySelector(`input[name=docAskKind][value="${kind}"]`).checked = true;
        $('docAskText').value = '';
        applyAskKind();
        $('docAskTitle').textContent = clean(doc.title) || kindLabel(doc);
        $('docAskAbout').textContent = [clean(doc.patient_name), clean(doc.patient_nr) ? `Akte ${clean(doc.patient_nr)}` : '', doc.uploader_name ? `Dolmetscher/in: ${doc.uploader_name}` : '', doc.date ? `Termin ${german(doc.date)}` : ''].filter(Boolean).join(' · ');
        $('docAskStatus').textContent = '';
        dialog.dataset.doc = doc.id;
        dialog.dataset.job = '';
        dialog.showModal();
        $('docAskText').focus();
    }
    // Zu einem Termin (Update 51): Bericht anfordern oder Frage, Info, Anweisung – ohne Unterlage.
    function openAskJob(row, kind = 'bericht') {
        const dialog = $('docAsk');
        $('docAskKindReport').hidden = false;
        document.querySelector(`input[name=docAskKind][value="${kind}"]`).checked = true;
        $('docAskText').value = '';
        applyAskKind();
        $('docAskTitle').textContent = jobTitle(row);
        $('docAskAbout').textContent = [clean(row.patient_name) || 'Patient ohne Namen', clean(row.patient_nr) ? `Akte ${clean(row.patient_nr)}` : '', row.interpreter_name ? `Dolmetscher/in: ${row.interpreter_name}` : '', row.date ? `Termin ${german(row.date)}` : ''].filter(Boolean).join(' · ');
        $('docAskStatus').textContent = '';
        dialog.dataset.doc = '';
        dialog.dataset.job = row.id;
        dialog.showModal();
        $('docAskText').focus();
        $('docAskText').select();
    }
    $('docAskCancel').addEventListener('click', () => $('docAsk').close());
    $('docAskForm').addEventListener('submit', async event => {
        event.preventDefault();
        const text = $('docAskText').value.trim();
        const kind = askKind();
        if (!text) { $('docAskStatus').textContent = kind === 'frage' ? 'Bitte schreib deine Frage.' : kind === 'info' ? 'Bitte schreib die Info.' : 'Bitte schreib die Anweisung.'; $('docAskText').focus(); return; }
        const send = $('docAskSend');
        send.disabled = true;
        const jobId = $('docAsk').dataset.job || '';
        const target = jobId ? { assignment_id: jobId } : { document_id: $('docAsk').dataset.doc };
        // Ohne Update 40 kennt die Datenbank die Spalte „kind“ noch nicht – dann geht der Text als Frage hinaus.
        let { data, error } = await client.from('tt_doctor_questions').insert({ ...target, question: text, kind }).select().maybeSingle();
        if (error && /kind|column/i.test(error.message || '') && kind !== 'frage' && !jobId) ({ data, error } = await client.from('tt_doctor_questions').insert({ ...target, question: text }).select().maybeSingle());
        send.disabled = false;
        if (error) { $('docAskStatus').textContent = /keinen Dolmetscher/.test(error.message || '') ? (jobId ? 'Zu diesem Termin gibt es keinen Dolmetscher, den man anschreiben könnte.' : 'Zu dieser Unterlage gibt es keinen Dolmetscher, den man fragen könnte.') : jobId && /assignment_id|column|check constraint|kind_check|Keine Unterlage/i.test(error.message || '') ? 'Dafür fehlt noch ein Datenbank-Update (Update 51). Bitte der Einsatzleitung Bescheid sagen.' : /does not exist|schema cache|relation/i.test(error.message || '') ? 'Dafür fehlt noch ein Datenbank-Update (Update 36). Bitte der Einsatzleitung Bescheid sagen.' : TerminCloud.germanError(error); return; }
        $('docAsk').close();
        // Mitteilung aufs Handy des Dolmetschers (falls eingerichtet) – die Frage selbst steht sicher in seiner App.
        TerminCloud.callFunction?.({ action: 'question', questionId: data?.id })?.catch?.(() => null);
        banner(kind === 'bericht' ? `Bericht bei ${data?.interpreter_name || 'dem Dolmetscher'} angefordert – sobald er ihn hochlädt, steht er hier.` : `${KIND_WORD[kind]} an ${data?.interpreter_name || 'den Dolmetscher'} gesendet – ${kind === 'frage' ? 'die Antwort' : 'die Bestätigung'} erscheint hier ${jobId ? 'beim Termin' : 'beim Bericht'}.`, 'info');
        window.setTimeout(() => { if (!$('docStatus').hidden && / an .* gesendet|angefordert –/.test($('docStatus').textContent)) banner(''); }, 6000);
        await load();
    });

    // ---------- Meldung an die Einsatzleitung (Update 42) ----------
    const TOPIC_WORD = { bericht: 'Bericht', termin: 'Termin', patient: 'Patient', sonstiges: 'Sonstiges' };
    let feedback = [];
    let feedbackReady = true;
    const newAnswers = () => feedback.filter(item => item.answered_at && !item.doctor_seen_at);
    const feedbackTopic = () => document.querySelector('input[name=docFeedbackTopic]:checked')?.value || 'sonstiges';
    function openFeedback(doc = null, topic = null) {
        const dialog = $('docFeedback');
        document.querySelector(`input[name=docFeedbackTopic][value="${topic || (doc ? 'bericht' : 'sonstiges')}"]`).checked = true;
        $('docFeedbackAbout').textContent = doc ? ['Zu: ' + (clean(doc.title) || kindLabel(doc)), clean(doc.patient_name), clean(doc.patient_nr) ? `Akte ${clean(doc.patient_nr)}` : '', doc.uploader_name ? `Dolmetscher/in: ${doc.uploader_name}` : '', doc.date ? `Termin ${german(doc.date)}` : ''].filter(Boolean).join(' · ') : 'Die Einsatzleitung sieht deine Meldung sofort auf ihrer Startseite und kann dir hier antworten.';
        $('docFeedbackRefRow').hidden = Boolean(doc);
        $('docFeedbackRef').value = '';
        $('docFeedbackText').value = '';
        $('docFeedbackStatus').textContent = !feedbackReady ? 'Dafür fehlt noch ein Datenbank-Update (Update 42). Bitte der Einsatzleitung Bescheid sagen.' : '';
        $('docFeedbackSend').disabled = !feedbackReady;
        dialog.dataset.doc = doc?.id || '';
        renderFeedbackList();
        dialog.showModal();
        $('docFeedbackText').focus();
    }
    function renderFeedbackList() {
        const list = $('docFeedbackList');
        $('docFeedbackHistory').hidden = !feedback.length;
        $('docFeedbackBadge').hidden = !newAnswers().length;
        $('docFeedbackBadge').textContent = String(newAnswers().length);
        list.replaceChildren(...feedback.slice(0, 20).map(item => {
            const entry = el('li', 'doc-feedback-item');
            entry.dataset.answered = item.answered_at ? 'ja' : '';
            entry.append(el('small', '', [`${TOPIC_WORD[item.topic] || 'Sonstiges'}`, item.document_title ? `zu „${item.document_title}“` : '', item.patient_name || item.patient_nr ? [item.patient_name, item.patient_nr ? `Akte ${item.patient_nr}` : ''].filter(Boolean).join(', ') : '', `${german(item.created_at)} ${clock(item.created_at)} Uhr`, item.seen_at ? 'von der Einsatzleitung gesehen' : 'noch nicht gesehen'].filter(Boolean).join(' · ')),
                el('p', '', item.text));
            if (item.answered_at) {
                const answer = el('div', 'doc-feedback-answer');
                answer.append(el('b', '', `Antwort von ${item.answered_by || 'der Einsatzleitung'} · ${german(item.answered_at)} ${clock(item.answered_at)} Uhr`), el('span', '', item.answer));
                entry.append(answer);
                if (!item.doctor_seen_at) {
                    const seen = el('button', 'gate-button gate-button-main doc-feedback-seen', 'Antwort gelesen');
                    seen.type = 'button';
                    seen.addEventListener('click', async () => {
                        seen.disabled = true;
                        const { error } = await client.from('tt_doctor_feedback').update({ doctor_seen_at: new Date().toISOString() }).eq('id', item.id);
                        if (error) { seen.disabled = false; banner(TerminCloud.germanError(error), 'error', $('docFeedbackStatus')); return; }
                        item.doctor_seen_at = new Date().toISOString();
                        renderFeedbackList();
                    });
                    entry.append(seen);
                }
            }
            if (!item.answered_at) {
                const undo = el('button', 'gate-button gate-button-quiet doc-feedback-undo', 'Zurückziehen');
                undo.type = 'button';
                undo.addEventListener('click', async () => {
                    if (!(await ask('Die Meldung zurückziehen? Die Einsatzleitung sieht sie dann nicht mehr.', 'Zurückziehen'))) return;
                    const { error } = await client.from('tt_doctor_feedback').delete().eq('id', item.id);
                    if (error) { banner(TerminCloud.germanError(error), 'error', $('docFeedbackStatus')); return; }
                    feedback = feedback.filter(other => other.id !== item.id);
                    renderFeedbackList();
                });
                entry.append(undo);
            }
            return entry;
        }));
    }
    $('docFeedbackOpen').addEventListener('click', () => openFeedback());
    $('docFeedbackCancel').addEventListener('click', () => $('docFeedback').close());
    $('docFeedbackForm').addEventListener('submit', async event => {
        event.preventDefault();
        const text = $('docFeedbackText').value.trim();
        if (!text) { $('docFeedbackStatus').textContent = 'Bitte schreib, was du melden möchtest.'; $('docFeedbackText').focus(); return; }
        const send = $('docFeedbackSend');
        send.disabled = true;
        const ref = $('docFeedbackRef').value.trim();
        const row = { topic: feedbackTopic(), text, document_id: $('docFeedback').dataset.doc || null, patient_nr: /^\d{2,}$/.test(ref) ? ref : '', patient_name: /^\d{2,}$/.test(ref) ? '' : ref };
        const { data, error } = await client.from('tt_doctor_feedback').insert(row).select().maybeSingle();
        send.disabled = false;
        if (error) { $('docFeedbackStatus').textContent = missing(error) ? 'Dafür fehlt noch ein Datenbank-Update (Update 42). Bitte der Einsatzleitung Bescheid sagen.' : TerminCloud.germanError(error); return; }
        if (data) feedback.unshift(data);
        $('docFeedbackText').value = '';
        $('docFeedbackStatus').textContent = '';
        renderFeedbackList();
        TerminCloud.callFunction?.({ action: 'doctorFeedback', feedbackId: data?.id })?.catch?.(() => null);
        $('docFeedback').close();
        banner('Meldung an die Einsatzleitung gesendet – die Antwort erscheint unter „An die Einsatzleitung“.', 'info');
        window.setTimeout(() => { if (!$('docStatus').hidden && /Meldung an die Einsatzleitung gesendet/.test($('docStatus').textContent)) banner(''); }, 6000);
    });

    function docEntry(doc, { inRecord = false, withDay = false } = {}) {
        const item = el('li', 'doc-entry');
        item.dataset.id = doc.id;
        item.dataset.group = group(doc);
        if (!inRecord && dayOf(doc) === today() && Date.now() - new Date(doc.created_at) < FRESH) item.dataset.fresh = String(new Date(doc.created_at).getTime());
        const head = el('div', 'doc-entry-head');
        head.append(el('span', 'doc-kind', kindLabel(doc)), el('strong', 'doc-time', inRecord ? (doc.date ? german(doc.date) : `hochgeladen ${german(doc.created_at)}`) : withDay ? `${short(dayOf(doc))} · ${clock(doc.created_at)} Uhr` : `${clock(doc.created_at)} Uhr`));
        const title = el('div', 'doc-entry-title');
        const from = el('span', 'doc-from', fromLine(doc));
        const call = doc.kind === REPORT ? callButton(doc.uploader_id) : null;       // R108: den Verfasser anrufen
        if (call) { call.classList.add('is-inline'); from.append(' ', call); }
        title.append(el('strong', '', clean(doc.title) || kindLabel(doc)), from);
        const body = el('div', 'doc-entry-body');
        // R88: Bericht für eine Begleitperson des Patienten (läuft unter dessen Aktennummer mit)
        if (clean(doc.companion_name)) body.append(el('p', 'doc-note doc-companion', `Für Begleitperson: ${clean(doc.companion_name)} – nicht für ${clean(doc.patient_name) || 'den Patienten'} selbst`));
        if (doc.emergency) body.append(el('p', 'doc-note doc-emergency', `Notfall · ${doc.emergency_from || '?'}–${doc.emergency_to || '?'} Uhr${doc.assignment_id ? '' : ' · Termin ohne Auftrag'}`));   // R112
        const text = clean(doc.body) ? String(doc.body).trim() : '';
        if (text) {
            // R114: Berichte sind eingeklappt – eine Zeile Vorschau, ein Klick öffnet den ganzen Text (und hinterlässt still „geöffnet“).
            const isOpen = opened.has(doc.id);
            item.dataset.open = isOpen ? 'ja' : 'nein';
            const paragraph = el('p', `doc-text${isOpen ? '' : ' is-preview'}`, isOpen ? text : (text.length > 160 ? `${text.slice(0, 150).trim()} …` : text));
            const toggle = el('button', 'gate-button doc-more', isOpen ? 'Bericht einklappen' : 'Bericht lesen');
            toggle.type = 'button';
            toggle.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
            toggle.addEventListener('click', () => {
                if (opened.has(doc.id)) { opened.delete(doc.id); paragraph.textContent = text.length > 160 ? `${text.slice(0, 150).trim()} …` : text; paragraph.classList.add('is-preview'); toggle.textContent = 'Bericht lesen'; toggle.setAttribute('aria-expanded', 'false'); item.dataset.open = 'nein'; return; }
                opened.add(doc.id); paragraph.textContent = text; paragraph.classList.remove('is-preview'); toggle.textContent = 'Bericht einklappen'; toggle.setAttribute('aria-expanded', 'true'); item.dataset.open = 'ja'; markOpened(doc);
            });
            if (!isOpen) paragraph.addEventListener('click', () => toggle.click());
            body.append(paragraph, toggle);
        }
        if (clean(doc.note)) body.append(el('p', 'doc-note', `Bemerkung: ${clean(doc.note)}`));
        if ((doc.warnings || []).length) body.append(el('p', 'doc-note', `Hinweis: ${doc.warnings.join(' · ')}`));
        if (questionsOf(doc).length) body.append(questionBlock(doc));
        const actions = el('div', 'doc-entry-actions');
        if (doc.file_path) {
            const open = el('button', 'gate-button gate-button-main doc-open', doc.pages ? `PDF öffnen (${doc.pages} ${doc.pages === 1 ? 'Seite' : 'Seiten'})` : 'PDF öffnen');
            open.type = 'button';
            open.addEventListener('click', () => openFile(doc.file_path, open, doc));
            actions.append(open);
        } else if (!text) actions.append(el('span', 'doc-from', 'Keine Datei hinterlegt.'));
        // Still: wer die Unterlage schon geöffnet hat – kein Zähler, keine Pflicht.
        const openedNote = el('span', 'doc-opened', openedText(doc));
        openedNote.hidden = !readMarks(doc).length;
        actions.append(openedNote);
        if (doc.uploader_id && !inRecord) {
            const askButton = el('button', 'gate-button doc-ask-open', 'Dolmetscher fragen');
            askButton.type = 'button';
            askButton.addEventListener('click', () => openAsk(doc, 'frage'));
            const orderButton = el('button', 'gate-button doc-order-open', 'Anweisung');
            orderButton.type = 'button';
            orderButton.title = 'Eine Anweisung an den Dolmetscher – erscheint bei ihm groß und rot, er bestätigt mit „Verstanden“';
            orderButton.addEventListener('click', () => openAsk(doc, 'anweisung'));
            actions.append(askButton, orderButton);
        }
        if (!inRecord) {
            const officeButton = el('button', 'gate-button gate-button-quiet doc-feedback-open-doc', 'Einsatzleitung');
            officeButton.type = 'button';
            officeButton.title = 'Der Einsatzleitung etwas zu dieser Unterlage melden';
            officeButton.addEventListener('click', () => openFeedback(doc, 'bericht'));
            actions.append(officeButton);
        }
        item.append(head, title, body, actions);
        return item;
    }

    // ---------- Telefonliste (R108) ----------
    // Alle Dolmetscherinnen und Dolmetscher mit Handynummer (dazu Einsatzleitung und Sekretariat), alphabetisch, mit Suche.
    // Ein Tipp auf den Namen klappt die Nummer groß auf – „Anrufen“ wählt (tel:), „Nummer kopieren“ für den PC.
    // Beim Termin („Wer ist wo“) und beim Bericht steht ein kleiner Hörer neben dem Namen: derselbe Weg, direkt zur Person.
    const PHONE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 3.5h3l1.6 4-2 1.4a12.5 12.5 0 0 0 5.9 5.9l1.4-2 4 1.6v3a2 2 0 0 1-2.2 2A16.5 16.5 0 0 1 4.6 5.7 2 2 0 0 1 6.6 3.5z"/></svg>';
    const initialsOf = name => clean(name).split(/[\s,]+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase('de-DE') || '?';
    // Wählbar auf Handy und Tablet: 0170 … → +49170…, 0049 … → +49 …
    const telHref = phone => { let digits = String(phone || '').replace(/[^\d+]/g, ''); if (/^00/.test(digits)) digits = `+${digits.slice(2)}`; else if (/^0[1-9]/.test(digits)) digits = `+49${digits.slice(1)}`; return `tel:${digits}`; };
    // Lesbar: eine Nummer ohne Trennzeichen bekommt Lücken (0170 123 456 7) – sonst bleibt sie, wie sie eingetragen wurde.
    const groupDigits = digits => { if (digits.length <= 4) return digits; if (digits.length === 7) return `${digits.slice(0, 3)} ${digits.slice(3)}`; if (digits.length === 8) return `${digits.slice(0, 4)} ${digits.slice(4)}`; const parts = digits.match(/\d{1,3}/g) || [digits]; if (parts.length > 1 && parts[parts.length - 1].length < 2) parts[parts.length - 2] += parts.pop(); return parts.join(' '); };
    const prettyPhone = phone => { const raw = clean(phone); if (/[\s/\-()]/.test(raw)) return raw; const match = raw.match(/^(\+49|0049|0)(1\d{2})(\d{4,})$/); return match ? `${match[1] === '0' ? '0' : '+49 '}${match[2]} ${groupDigits(match[3])}` : raw; };
    const phoneOf = id => (id ? phones.find(person => person.id === id) || null : null);
    const roleWord = person => (person.role === 'admin' ? 'Einsatzleitung' : person.role === 'sekretariat' ? 'Sekretariat' : person.employment === 'fest' ? 'fest angestellt' : 'temporär');
    const TODAY_WORD = { unterwegs: 'jetzt unterwegs', geplant: 'heute im Einsatz', fertig: 'heute fertig', aus: '' };
    // Was macht die Person heute? (nur PR und Büro sehen die Termine)
    function todayStateOf(id) {
        const rows = liveToday.filter(row => row.interpreter_id === id);
        if (!rows.length) return null;
        const keys = rows.map(row => jobState(row).key);
        const key = keys.includes('unterwegs') ? 'unterwegs' : keys.includes('geplant') ? 'geplant' : keys.includes('fertig') ? 'fertig' : 'aus';
        return { key, count: keys.filter(item => item !== 'aus').length };
    }
    async function loadPhones() {
        if (!client || !profile) return;
        const result = await client.rpc('tt_phonebook');
        phonesLoaded = true;
        phonesError = result.error || null;
        phones = result.error ? [] : (result.data || []);
    }
    function phoneCard(person) {
        const item = el('li', 'doc-phone');
        item.dataset.id = person.id;
        item.dataset.role = person.role;
        item.dataset.phone = person.phone ? 'ja' : 'nein';
        const open = phonesOpenId === person.id;
        item.dataset.open = open ? 'ja' : 'nein';
        const state = person.role === 'dolmetscher' ? todayStateOf(person.id) : null;
        if (state) item.dataset.today = state.key;
        const head = el('button', 'doc-phone-head');
        head.type = 'button';
        head.setAttribute('aria-expanded', open ? 'true' : 'false');
        const avatar = el('span', 'doc-avatar', initialsOf(person.full_name));
        avatar.setAttribute('aria-hidden', 'true');
        const text = el('span', 'doc-phone-text');
        text.append(el('strong', '', person.full_name || 'Ohne Namen'));
        const tags = el('span', 'doc-phone-tags');
        tags.append(el('span', 'doc-phone-tag', roleWord(person)));
        if (state && TODAY_WORD[state.key]) tags.append(el('span', `doc-phone-tag is-today is-${state.key}`, state.count > 1 ? `${TODAY_WORD[state.key]} · ${state.count} Termine` : TODAY_WORD[state.key]));
        if (!person.phone) tags.append(el('span', 'doc-phone-tag is-none', 'keine Nummer'));
        text.append(tags);
        const mark = el('span', 'doc-phone-mark');
        mark.setAttribute('aria-hidden', 'true');
        mark.innerHTML = PHONE_ICON;
        head.append(avatar, text, mark);
        head.addEventListener('click', () => {
            phonesOpenId = open ? '' : person.id;
            renderPhones();
            if (!open) window.setTimeout(() => $('docPhonesBody').querySelector(`.doc-phone[data-id="${CSS.escape(person.id)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }), 0);
        });
        item.append(head);
        if (!open) return item;
        const more = el('div', 'doc-phone-more');
        if (person.phone) {
            const number = el('a', 'doc-phone-number', prettyPhone(person.phone));
            number.href = telHref(person.phone);
            number.setAttribute('data-no-i18n', '');
            const call = el('a', 'gate-button gate-button-main doc-phone-call');
            call.href = telHref(person.phone);
            call.innerHTML = `${PHONE_ICON}<span>Anrufen</span>`;
            const copy = el('button', 'gate-button doc-phone-copy', 'Nummer kopieren');
            copy.type = 'button';
            copy.addEventListener('click', async () => {
                try { await navigator.clipboard.writeText(clean(person.phone)); copy.textContent = 'Kopiert ✓'; } catch (error) { copy.textContent = 'Bitte die Nummer markieren und kopieren'; }
                window.setTimeout(() => { copy.textContent = 'Nummer kopieren'; }, 2500);
            });
            const actions = el('div', 'doc-phone-actions');
            actions.append(call, copy);
            more.append(number, actions);
        } else more.append(el('p', 'doc-phone-none', 'Für diese Person ist keine Handynummer hinterlegt. Die Einsatzleitung kann sie unter „Team“ eintragen.'));
        item.append(more);
        return item;
    }
    function renderPhones() {
        const body = $('docPhonesBody');
        const needle = fold(phonesSearch);
        const digits = needle.replace(/\D/g, '');
        const matches = person => !needle || fold(person.full_name).includes(needle) || (digits.length >= 3 && String(person.phone || '').replace(/\D/g, '').includes(digits));
        const passes = person => phonesFilter === 'alle' || (phonesFilter === 'heute' ? Boolean(todayStateOf(person.id) && todayStateOf(person.id).key !== 'aus') : (person.employment || 'temporär') === phonesFilter);
        const interpreters = phones.filter(person => person.role === 'dolmetscher' && matches(person) && passes(person));
        const office = phones.filter(person => person.role !== 'dolmetscher' && person.phone && matches(person) && phonesFilter === 'alle');
        $('docPhonesChipToday').hidden = !(canLive() && liveToday.some(row => jobState(row).key !== 'aus'));
        const withNumber = phones.filter(person => person.role === 'dolmetscher' && person.phone).length;
        $('docPhonesSub').textContent = phonesError || !phonesLoaded ? 'Auf einen Namen tippen – dann auf „Anrufen“.' : `${withNumber} ${withNumber === 1 ? 'Nummer' : 'Nummern'} · auf einen Namen tippen, dann auf „Anrufen“.`;
        body.replaceChildren();
        if (phonesError) {
            banner(missing(phonesError) ? 'Die Telefonliste ist in der Datenbank noch nicht eingerichtet (Update 65 fehlt). Bitte der Einsatzleitung Bescheid sagen.' : `Die Telefonliste ließ sich nicht laden: ${TerminCloud.germanError(phonesError)}`, 'error', $('docPhonesStatus'));
            return;
        }
        banner('', 'info', $('docPhonesStatus'));
        if (!phonesLoaded) { body.append(el('p', 'doc-from doc-phones-wait', 'Die Liste wird geladen …')); return; }
        if (office.length) {
            const section = el('section', 'doc-phones-group is-office');
            section.append(el('h3', 'doc-phones-letter', 'Einsatzleitung & Sekretariat'));
            const list = el('ul', 'doc-phones-list');
            office.forEach(person => list.append(phoneCard(person)));
            section.append(list);
            body.append(section);
        }
        if (!interpreters.length) {
            body.append(el('p', 'gate-empty gate-empty-small', phones.some(person => person.role === 'dolmetscher') ? (phonesFilter === 'heute' ? 'Heute ist niemand im Einsatz.' : 'Niemand passt zu dieser Suche.') : 'Noch keine Dolmetscher mit Konto.'));
            return;
        }
        // Alphabetisch, mit Buchstaben als Zwischenüberschrift (wie im Telefonbuch)
        const groups = new Map();
        interpreters.sort((left, right) => String(left.full_name).localeCompare(String(right.full_name), 'de'))
            .forEach(person => { const first = (fold(person.full_name)[0] || '').toLocaleUpperCase('de-DE'); const key = /^[A-Z]$/.test(first) ? first : '…'; if (!groups.has(key)) groups.set(key, []); groups.get(key).push(person); });
        groups.forEach((people, letter) => {
            const section = el('section', 'doc-phones-group');
            section.append(el('h3', 'doc-phones-letter', letter));
            const list = el('ul', 'doc-phones-list');
            people.forEach(person => list.append(phoneCard(person)));
            section.append(list);
            body.append(section);
        });
    }
    const setPhonesFilter = key => { phonesFilter = key; document.querySelectorAll('#docPhones [data-phones]').forEach(chip => chip.classList.toggle('is-active', chip.dataset.phones === key)); };
    async function openPhones(focusId = '') {
        const dialog = $('docPhones');
        phonesSearch = ''; $('docPhonesSearch').value = '';
        setPhonesFilter('alle');
        phonesOpenId = focusId || '';
        if (!dialog.open) dialog.showModal();
        renderPhones();
        const fresh = loadPhones().then(() => { if (dialog.open) renderPhones(); });
        if (!phonesLoaded || (focusId && !phoneOf(focusId))) await fresh;
        if (focusId) window.setTimeout(() => $('docPhonesBody').querySelector(`.doc-phone[data-id="${CSS.escape(focusId)}"]`)?.scrollIntoView({ block: 'center' }), 60);
        else if (!window.matchMedia?.('(pointer: coarse)').matches) $('docPhonesSearch').focus();
    }
    // Kleiner Hörer neben einem Namen – öffnet die Telefonliste bei genau dieser Person
    function callButton(id) {
        const person = phoneOf(id);
        if (!person?.phone) return null;
        const button = el('button', 'gate-button doc-call');
        button.type = 'button';
        button.title = `Anrufen: ${person.full_name} · ${prettyPhone(person.phone)}`;
        button.setAttribute('aria-label', `${person.full_name} anrufen`);
        button.innerHTML = PHONE_ICON;
        button.addEventListener('click', event => { event.stopPropagation(); openPhones(person.id); });
        return button;
    }
    $('docPhonesOpen').addEventListener('click', () => openPhones());
    $('docPhonesClose').addEventListener('click', () => $('docPhones').close());
    $('docPhonesSearch').addEventListener('input', () => { phonesSearch = $('docPhonesSearch').value; renderPhones(); });
    document.querySelectorAll('#docPhones [data-phones]').forEach(chip => chip.addEventListener('click', () => { setPhonesFilter(chip.dataset.phones); renderPhones(); }));

    // ---------- Wer ist wo (Update 51): Termine des Tages, knapp ----------
    const jobTitle = row => ['Termin', row.time ? `${row.time} Uhr` : '', clean(row.doctor)].filter(Boolean).join(' · ');
    // Stand eines Termins: aus | fertig | unterwegs | geplant
    function jobState(row) {
        if (row.storno_at || ['storniert', 'alleine'].includes(row.work_status)) return { key: 'aus', label: row.work_status === 'alleine' ? 'Patient geht alleine' : 'Fällt aus', detail: clean(row.storno_note) };
        if (row.finished_at || row.work_status === 'beendet') return { key: 'fertig', label: row.finished_at ? `Fertig seit ${clock(row.finished_at)} Uhr` : 'Fertig', detail: '' };
        if (row.started_at || row.work_status === 'losgefahren') return { key: 'unterwegs', label: row.started_at ? `Unterwegs seit ${clock(row.started_at)} Uhr` : 'Unterwegs', detail: '' };
        return { key: 'geplant', label: row.response === 'zugesagt' ? 'Geplant' : row.response === 'vorbehalt' ? 'Unter Vorbehalt' : 'Noch nicht zugesagt', detail: '' };
    }
    const reportOwed = row => !row.report_id && jobState(row).key !== 'aus';          // Bericht steht noch aus (auch wenn der Termin noch läuft)
    const reportMissing = row => !row.report_id && jobState(row).key === 'fertig';    // Termin fertig, Bericht fehlt
    const STATE_ORDER = { unterwegs: 0, geplant: 1, fertig: 2, aus: 3 };
    const liveRunning = rows => rows.filter(row => jobState(row).key === 'unterwegs');
    const liveMissing = rows => rows.filter(reportMissing);

    // Der Bericht zu einem Termin: steht er schon in der Liste, sofort; sonst eigens holen.
    async function showReport(row, button) {
        let doc = [...all, ...extra].find(item => item.id === row.report_id) || null;
        if (!doc) {
            button.disabled = true;
            const result = await client.from('tt_documents').select('*').eq('id', row.report_id).maybeSingle();
            button.disabled = false;
            if (result.error || !result.data) { banner(result.error ? TerminCloud.germanError(result.error) : 'Der Bericht ließ sich nicht laden.', 'error'); return; }
            doc = result.data;
        }
        const dialog = $('docRecord');
        $('docRecordTitle').textContent = clean(doc.patient_name) || clean(row.patient_name) || 'Patient';
        $('docRecordSub').textContent = [jobTitle(row), row.interpreter_name ? `Dolmetscher/in: ${row.interpreter_name}` : '', row.date ? german(row.date) : ''].filter(Boolean).join(' · ');
        banner('', 'info', $('docRecordStatus'));
        const list = el('ul', 'doc-entries');
        list.append(docEntry(doc));
        $('docRecordBody').replaceChildren(el('h3', 'doc-record-group', 'Dolmetscherbericht'), list);
        dialog.showModal();
    }

    function liveRow(row) {
        const item = el('li', 'live-row');
        item.dataset.id = row.id;
        const state = jobState(row);
        item.dataset.state = state.key;
        item.dataset.report = row.report_id ? 'ja' : row.request_id && !row.request_done_at ? 'angefordert' : state.key === 'aus' ? '' : 'nein';
        const time = el('div', 'live-time');
        time.append(el('strong', '', row.time || '–'), el('span', '', 'Uhr'));
        const who = el('div', 'live-who');
        const avatar = el('span', 'doc-avatar', clean(row.interpreter_name).split(/[\s,]+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toLocaleUpperCase('de-DE') || '?');
        avatar.setAttribute('aria-hidden', 'true');
        const whoText = el('div', 'live-who-text');
        whoText.append(el('span', 'live-label', 'Dolmetscher/in'), el('strong', '', row.interpreter_name || 'Ohne Namen'));
        const pill = el('span', 'live-state', state.label);
        if (state.detail) pill.title = state.detail;
        whoText.append(pill);
        who.append(avatar, whoText);
        const call = callButton(row.interpreter_id);          // R108: direkt anrufen
        if (call) who.append(call);
        const where = el('div', 'live-where');
        where.append(el('span', 'live-label', 'Arzt / Praxis'), el('strong', '', clean(row.doctor) || 'Ohne Angabe'), el('span', 'live-sub', clean(row.city)));
        const patient = el('div', 'live-patient');
        patient.append(el('span', 'live-label', 'Patient/in'), el('strong', '', clean(row.patient_name) || 'Ohne Namen'), el('span', 'live-sub', clean(row.patient_nr) ? `Akte ${clean(row.patient_nr)}` : ''));
        const report = el('div', 'live-report');
        if (row.report_id) {
            report.append(el('span', 'live-report-state is-ok', `Bericht da · ${clock(row.report_at)} Uhr${row.report_status && row.report_status !== 'neu' ? ' · geprüft' : ''}`));
            const read = el('button', 'gate-button gate-button-main live-report-open', 'Bericht lesen');
            read.type = 'button';
            read.addEventListener('click', () => showReport(row, read));
            report.append(read);
        } else if (state.key === 'aus') {
            report.append(el('span', 'live-report-state', 'Kein Bericht nötig'));
        } else {
            if (row.request_id && !row.request_done_at) report.append(el('span', 'live-report-state is-asked', `Angefordert ${clock(row.request_at)} Uhr${row.request_by ? ` von ${row.request_by}` : ''}`), clean(row.request_answer) ? answerNode(clean(row.request_answer), 'live-sub live-reply') : el('span', 'live-sub', state.key === 'fertig' ? 'Bericht noch nicht hochgeladen.' : 'Der Termin läuft noch.'));
            else report.append(el('span', 'live-report-state is-missing', state.key === 'fertig' ? 'Bericht fehlt' : 'Noch kein Bericht'));
            const askReport = el('button', `gate-button live-report-ask${row.request_id && !row.request_done_at ? ' gate-button-quiet' : ' gate-button-main'}`, row.request_id && !row.request_done_at ? 'Noch einmal anfordern' : 'Bericht anfordern');
            askReport.type = 'button';
            askReport.addEventListener('click', () => openAskJob(row, 'bericht'));
            report.append(askReport);
        }
        const message = el('button', 'gate-button gate-button-quiet live-message', 'Nachricht');
        message.type = 'button';
        message.title = 'Frage, Info oder Anweisung an den Dolmetscher zu diesem Termin';
        message.addEventListener('click', () => openAskJob(row, 'frage'));
        report.append(message);
        item.append(time, who, where, patient, report);
        const asked = jobQuestionsOf(row).filter(question => kindOf(question) !== 'bericht' || question.id !== row.request_id);
        if (asked.length) { const more = el('div', 'live-questions'); more.append(questionCards(asked)); item.append(more); }
        return item;
    }

    function renderLive() {
        const rows = [...live].sort((left, right) => (STATE_ORDER[jobState(left).key] - STATE_ORDER[jobState(right).key]) || String(left.time).localeCompare(String(right.time)) || String(left.interpreter_name).localeCompare(String(right.interpreter_name), 'de'));
        const needle = fold(liveSearch);
        const visible = rows.filter(row => (liveFilter === 'alle' || (liveFilter === 'unterwegs' ? jobState(row).key === 'unterwegs' : liveFilter === 'fertig' ? jobState(row).key === 'fertig' : reportOwed(row)))
            && (!needle || fold(`${row.interpreter_name} ${row.doctor} ${row.city} ${row.patient_name} ${row.patient_nr}`).includes(needle)));
        const isToday = day === today();
        $('docListTitle').textContent = isToday ? 'Wer ist wo · Heute' : `Wer ist wo · ${dayLong(day)}`;
        const running = liveRunning(rows).length; const done = rows.filter(row => jobState(row).key === 'fertig').length; const missing = liveMissing(rows).length;
        $('docListSub').textContent = !liveReady ? 'Dafür fehlt noch ein Datenbank-Update (Update 51). Bitte der Einsatzleitung Bescheid sagen.'
            : rows.length ? `${rows.length} ${rows.length === 1 ? 'Termin' : 'Termine'} · ${running} unterwegs · ${done} fertig · ${missing ? `${missing} fertig ohne Bericht` : done ? 'alle Berichte da' : 'noch kein Bericht fällig'}` : '';
        $('liveEmpty').hidden = visible.length > 0;
        $('liveEmpty').textContent = rows.length ? 'Dazu gibt es an diesem Tag nichts.' : isToday ? 'Heute stehen keine Termine an.' : `Am ${dayLong(day)} standen keine Termine an.`;
        $('liveList').replaceChildren(...visible.map(liveRow));
    }

    // ---------- Links: Zeitstrahl der Tage ----------
    const allDocs = () => [...all, ...archive];
    function renderSide() {
        const days = new Map();
        allDocs().forEach(doc => { const key = dayOf(doc); if (!days.has(key)) days.set(key, { total: 0, dolmetscher: 0, arzt: 0, rezept: 0, rest: 0 }); const info = days.get(key); info.total += 1; info[group(doc)] += 1; });
        if (!days.has(today())) days.set(today(), { total: 0, dolmetscher: 0, arzt: 0, rezept: 0, rest: 0 });
        const total = allDocs().length;
        $('docOpenAllDays').textContent = total ? `${total} ${total === 1 ? 'Unterlage' : 'Unterlagen'} · ${days.size} ${days.size === 1 ? 'Tag' : 'Tage'}${archiveDone ? ' · alles geladen' : ''}` : 'alles durchblättern';
        $('docOpenAll').classList.toggle('is-active', mode === 'all');
        const list = $('docDays');
        const max = Math.max(1, ...[...days.values()].map(item => item.total));
        list.replaceChildren(...[...days.entries()].sort((left, right) => right[0].localeCompare(left[0])).map(([key, info]) => {
            const item = el('li');
            const button = el('button', 'doc-day');
            button.type = 'button';
            button.dataset.day = key;
            button.classList.toggle('is-active', mode === 'day' && day === key);
            const label = el('span', 'doc-day-label');
            label.append(el('strong', '', key === today() ? 'Heute' : short(key)), el('small', '', key === today() ? short(key) : [info.dolmetscher ? `${info.dolmetscher} Ber.` : '', info.arzt ? `${info.arzt} Arzt` : '', info.rezept ? `${info.rezept} Rez.` : '', info.rest ? `${info.rest} So.` : ''].filter(Boolean).join(' · ') || 'nichts'));
            // Kleiner Balken je Art – so sieht man auf einen Blick, was an dem Tag kam.
            const bar = el('span', 'doc-day-bar');
            ['dolmetscher', 'arzt', 'rezept', 'rest'].forEach(kind => { if (!info[kind]) return; const part = el('i', `is-${kind}`); part.style.width = `${Math.max(6, Math.round(info[kind] / max * 100))}%`; part.title = `${info[kind]} ${GROUP_WORD[kind]}`; bar.append(part); });
            const count = el('span', 'doc-day-count', String(info.total));
            button.append(label, bar, count);
            button.addEventListener('click', () => { mode = 'day'; day = key; patient = null; $('docDay').value = key; known = null; render(); });
            item.append(button);
            return item;
        }));
        const askOpen = questions.filter(item => item.doctor_id === profile.id && !questionDone(item)).length;
        const askAll = questions.filter(item => item.doctor_id === profile.id || isStaff()).length;
        $('docCountAsk').textContent = String(askOpen);
        $('docCountAsk').hidden = !askOpen;
        $('docCountAskText').textContent = askOpen ? `${askOpen} ${askOpen === 1 ? 'wartet' : 'warten'} auf Antwort` : askAll ? `${askAll} gestellt · alle beantwortet` : 'noch keine gestellt';
        $('docCountAskBox').classList.toggle('is-active', mode === 'ask');
        const emergencyCount = emergencyDocs().length;
        $('docEmergencyCount').textContent = String(emergencyCount);
        $('docEmergencyCount').hidden = !emergencyCount;
        $('docEmergencyText').textContent = emergencyCount ? `${emergencyCount} ${emergencyCount === 1 ? 'Einsatz' : 'Einsätze'} · von Dolmetschern oder Büro gemeldet` : 'gemeldete Notfall-Einsätze';
        $('docEmergencyBox').classList.toggle('is-active', mode === 'notfall');
        const todays = all.filter(doc => dayOf(doc) === today());
        $('docCountReports').textContent = String(todays.filter(doc => group(doc) === 'dolmetscher').length);
        $('docCountMedical').textContent = String(todays.filter(doc => group(doc) === 'arzt').length);
        $('docCountOther').textContent = String(todays.filter(doc => ['rezept', 'rest'].includes(group(doc))).length);
        document.querySelectorAll('[data-today-filter]').forEach(tile => tile.classList.toggle('is-active', mode === 'day' && day === today() && view !== 'live' && (filter === tile.dataset.todayFilter || (tile.dataset.todayFilter === 'rest' && filter === 'rezept'))));
        // PR und Büro: Zähler zu den Terminen von heute
        const liveOn = canLive();
        $('docLiveTiles').hidden = !liveOn;
        $('docTabs').hidden = !liveOn;
        if (liveOn) {
            const running = liveRunning(liveToday).length; const missing = liveMissing(liveToday).length;
            $('docCountLive').textContent = String(running);
            $('docCountLiveBox').dataset.open = running ? 'ja' : '';
            $('docCountLiveBox').classList.toggle('is-active', view === 'live' && mode === 'day' && day === today());
            $('docCountMissing').textContent = String(missing);
            $('docCountMissingBox').dataset.open = missing ? 'ja' : '';
            $('docCountMissingBox').classList.toggle('is-active', view === 'live' && mode === 'day' && day === today() && liveFilter === 'ohne');
            $('docTabLiveCount').hidden = !running;
            $('docTabLiveCount').textContent = String(running);
            $('docTabDocs').classList.toggle('is-active', view !== 'live' || mode !== 'day');
            $('docTabDocs').setAttribute('aria-selected', view !== 'live' || mode !== 'day' ? 'true' : 'false');
            $('docTabLive').classList.toggle('is-active', view === 'live' && mode === 'day');
            $('docTabLive').setAttribute('aria-selected', view === 'live' && mode === 'day' ? 'true' : 'false');
        }
        $('docWho').textContent = [profile.full_name || profile.email || '', profile.role === 'pr' ? 'PR' : profile.role === 'arzt' ? 'Arzt / Praxisteam' : isStaff() ? 'Einsatzleitung' : ''].filter(Boolean).join(' · ');
    }

    // R113: Notfälle – vom Server (alle Jahre) plus was im Fenster schon da ist
    const emergencyDocs = () => { const seen = new Set(); return [...emergencies, ...allDocs().filter(doc => doc.emergency)].filter(doc => { if (seen.has(doc.id)) return false; seen.add(doc.id); return true; }); };
    async function loadEmergencies() {
        if (!client) return;
        const { data, error } = await client.from('tt_documents').select('*').eq('emergency', true).is('replaced_by', null).order('date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(500);
        if (error) { if (!missing(error) && !/emergency/i.test(error.message || '')) banner(TerminCloud.germanError(error), 'error'); emergenciesLoaded = true; return; }
        emergencies = data || [];
        emergenciesLoaded = true;
        const ids = emergencies.map(doc => doc.id).filter(id => !marks.some(mark => mark.document_id === id));
        if (ids.length) { const markResult = await client.from('tt_doctor_marks').select('*').eq('action', 'gelesen').in('document_id', ids.slice(0, 300)); if (!markResult.error) marks = [...marks, ...(markResult.data || []).filter(mark => !marks.some(other => other.id === mark.id))]; }
        if (mode === 'notfall') render();
    }
    function currentDocs() {
        if (mode === 'notfall') return emergencyDocs();
        if (mode === 'all') return allDocs();
        if (mode === 'ask') { const ids = new Set(questions.filter(item => item.doctor_id === profile.id || isStaff()).map(item => item.document_id)); return [...all, ...archive, ...extra].filter(doc => ids.has(doc.id)); }
        return (inWindow(day) ? all : [...archive, ...extra]).filter(doc => dayOf(doc) === day);
    }
    const matchesFilter = (doc, key) => key === 'alle' || group(doc) === key;

    // Eine Patientenkarte: Kopf (Name, Akte, Geburtsdatum), darunter die Unterlagen
    function patientCard(items, { withDay = false, label = '' } = {}) {
        const first = items[0];
        const card = el('li', 'doc-patient');
        card.dataset.patient = patientKey(first);
        const head = el('div', 'doc-patient-head');
        const who = el('div', 'doc-patient-who');
        const avatar = el('span', 'doc-avatar', initialsOf(first.patient_name));
        avatar.setAttribute('aria-hidden', 'true');
        who.append(el('strong', '', clean(first.patient_name) || 'Patient ohne Namen'),
            el('span', '', [clean(first.patient_nr) ? `Akte ${clean(first.patient_nr)}` : 'ohne Aktennummer', clean(first.patient_birth) ? `geb. ${first.patient_birth}` : '', `${items.length} ${items.length === 1 ? 'Unterlage' : 'Unterlagen'}${label}`].filter(Boolean).join(' · ')));
        const lead = el('div', 'doc-patient-lead');
        lead.append(avatar, who);
        head.append(lead);
        const kinds = el('div', 'doc-patient-kinds');
        ['dolmetscher', 'arzt', 'rezept', 'rest'].forEach(kind => { const n = items.filter(doc => group(doc) === kind).length; if (n) kinds.append(el('span', `doc-kind is-${kind}`, `${n} ${GROUP_WORD[kind]}${n > 1 && kind === 'dolmetscher' ? 'e' : ''}`)); });
        head.append(kinds);
        const openRecord = el('button', 'gate-button doc-record-open', 'Ganze Akte ›');
        openRecord.type = 'button';
        openRecord.addEventListener('click', () => openPatient(first));
        head.append(openRecord);
        const inner = el('ul', 'doc-entries');
        items.forEach(doc => inner.append(docEntry(doc, { withDay })));
        card.append(head, inner);
        return card;
    }
    const byPatient = docs => { const map = new Map(); docs.forEach(doc => { const key = patientKey(doc); if (!map.has(key)) map.set(key, []); map.get(key).push(doc); }); return [...map.values()]; };

    function render() {
        renderSide();
        $('docPatientView').hidden = mode !== 'patient';
        $('docDayView').hidden = mode === 'patient';
        if (mode === 'patient') { renderPatient(); tick(); return; }
        const liveView = view === 'live' && mode === 'day' && canLive();
        $('liveFilters').hidden = !liveView;
        $('liveList').hidden = !liveView;
        $('docFilters').hidden = liveView;
        $('docList').hidden = liveView;
        $('docJobQuestions').hidden = true;
        $('docMoreRow').hidden = true;
        if (liveView) {
            $('docEmpty').hidden = true;
            // Ein anderer Tag gewählt: die Termine dieses Tages eigens holen.
            if (liveDay !== day) { live = []; renderLive(); $('docListSub').textContent = 'Wird geladen …'; $('liveEmpty').hidden = true; load(); tick(); return; }
            renderLive(); tick(); return;
        }
        $('liveEmpty').hidden = true;
        const docs = currentDocs();
        const isToday = mode === 'day' && day === today();
        const list = $('docList');
        const needle = fold(search);
        const visible = docs.filter(doc => matchesFilter(doc, filter) && (!needle || fold(`${doc.patient_name} ${doc.patient_nr} ${doc.title} ${doc.doctor} ${doc.uploader_name} ${doc.body || ''}`).includes(needle)));
        $('docListTitle').textContent = mode === 'notfall' ? 'Notfälle' : mode === 'all' ? 'Alle Tage · Archiv' : mode === 'ask' ? 'Meine Fragen an die Dolmetscher' : isToday ? 'Heute' : dayLong(day);
        const kindsText = list_ => ['dolmetscher', 'arzt', 'rezept', 'rest'].map(kind => { const n = list_.filter(doc => group(doc) === kind).length; return n ? `${n} ${GROUP_WORD[kind]}${n > 1 && kind === 'dolmetscher' ? 'e' : ''}` : ''; }).filter(Boolean).join(' · ');
        $('docListSub').textContent = mode === 'notfall' ? (emergenciesLoaded ? `${docs.length} ${docs.length === 1 ? 'Notfall-Einsatz' : 'Notfall-Einsätze'} – gemeldet von den Dolmetschern oder vom Büro, mit Bericht und Uhrzeiten` : 'Notfälle werden geladen …') : mode === 'all' ? `${docs.length} ${docs.length === 1 ? 'Unterlage' : 'Unterlagen'} · ${kindsText(docs)}${archiveDone ? '' : ' · unten lassen sich ältere Tage nachladen'}` : mode === 'ask'
            ? `${questions.filter(item => !item.answered_at).length} offen · ${questions.filter(item => item.answered_at).length} beantwortet`
            : docs.length ? `${docs.length} ${docs.length === 1 ? 'Unterlage' : 'Unterlagen'} · ${kindsText(docs)}` : '';
        $('docEmpty').hidden = visible.length > 0;
        $('docEmpty').textContent = mode === 'notfall' ? (emergenciesLoaded ? 'Es ist kein Notfall gemeldet.' : 'Wird geladen …') : mode === 'all' ? 'Dazu gibt es im Archiv nichts.' : mode === 'ask' ? 'Du hast noch keine Frage gestellt.' : docs.length ? 'Dazu gibt es an diesem Tag nichts.' : isToday ? 'Heute ist noch nichts hereingekommen.' : `Am ${dayLong(day)} ist nichts hereingekommen.`;
        if (mode === 'ask') {
            const jobQuestions = questions.filter(item => !item.document_id && item.assignment_id && (item.doctor_id === profile.id || isStaff()));
            $('docJobQuestions').hidden = !jobQuestions.length;
            $('docJobQuestionList').replaceChildren(...jobQuestions.map(item => { const entry = el('li'); entry.append(questionCards([item], { withAbout: true })); return entry; }));
            if (jobQuestions.length && !visible.length) { $('docEmpty').hidden = true; }
        }
        if (mode === 'all' || mode === 'notfall') {
            // Archiv und Notfälle: nach Tagen, darin nach Patient – das Neueste oben, Tagesüberschriften bleiben beim Scrollen stehen.
            const days = new Map();
            visible.forEach(doc => { const key = mode === 'notfall' ? (clean(doc.date) || dayOf(doc)) : dayOf(doc); if (!days.has(key)) days.set(key, []); days.get(key).push(doc); });
            list.replaceChildren(...[...days.entries()].sort((left, right) => right[0].localeCompare(left[0])).flatMap(([key, items]) => {
                const headRow = el('li', 'doc-day-head');
                headRow.append(el('strong', '', key === today() ? 'Heute' : dayLong(key)), el('span', '', `${items.length} ${items.length === 1 ? 'Unterlage' : 'Unterlagen'} · ${kindsText(items)}`));
                return [headRow, ...byPatient(items).map(group_ => patientCard(group_))];
            }));
            $('docMoreRow').hidden = mode !== 'all';
            $('docMore').hidden = archiveDone;
            $('docMoreInfo').textContent = archiveDone ? 'Das ganze Archiv ist geladen.' : `Geladen bis ${german(archiveFrom || windowStart().toISOString().slice(0, 10))}.`;
        } else {
            list.replaceChildren(...byPatient(visible).map(items => patientCard(items, { withDay: mode !== 'day', label: isToday ? ' heute' : '' })));
        }
        tick();
    }

    // ---------- Patient: die ganze Akte (aus der Suche oder „Ganze Akte“) ----------
    const PATIENT_FILTER_TEST = { alle: () => true, dolmetscher: doc => group(doc) === 'dolmetscher', arzt: doc => group(doc) === 'arzt', rezept: doc => group(doc) === 'rezept', rest: doc => group(doc) === 'rest' };
    async function openPatient(doc) {
        const nr = clean(doc.patient_nr);
        const name = clean(doc.patient_name);
        patient = { key: patientKey(doc), nr, name, birth: clean(doc.patient_birth), docs: allDocs().filter(item => patientKey(item) === patientKey(doc)), filter: 'alle', loading: true };
        mode = 'patient';
        render();
        window.scrollTo({ top: 0 });
        // Die ganze Akte vom Server – alle Jahre, nicht nur das Fenster. Jeder Blick in eine Akte wird festgehalten (tt_doctor_marks).
        let query = client.from('tt_documents').select('*').is('replaced_by', null).order('date', { ascending: false, nullsFirst: false }).order('created_at', { ascending: false }).limit(600);
        query = nr ? query.eq('patient_nr', nr) : query.ilike('patient_name', name);
        const [result] = await Promise.all([query, client.from('tt_doctor_marks').insert({ action: 'akte', patient_nr: nr })]);
        if (!patient || patient.key !== patientKey(doc)) return;
        patient.loading = false;
        if (result.error) { patient.error = TerminCloud.germanError(result.error); render(); return; }
        const rows = result.data || [];
        const known_ = new Set(patient.docs.map(item => item.id));
        rows.forEach(item => { if (!known_.has(item.id)) patient.docs.push(item); });
        const ids = patient.docs.map(item => item.id);
        const markResult = ids.length ? await client.from('tt_doctor_marks').select('*').eq('action', 'gelesen').in('document_id', ids.slice(0, 300)) : { data: [] };
        if (!markResult.error) marks = [...marks.filter(mark => !ids.includes(mark.document_id)), ...(markResult.data || [])];
        if (!patient.birth) patient.birth = clean(rows.find(item => clean(item.patient_birth))?.patient_birth);
        if (!patient.name) patient.name = clean(rows.find(item => clean(item.patient_name))?.patient_name);
        render();
    }
    function renderPatient() {
        if (!patient) return;
        $('docPatientAvatar').textContent = initialsOf(patient.name);
        $('docPatientTitle').textContent = patient.name || 'Patient ohne Namen';
        const docs = patient.docs.slice().sort((left, right) => String(right.date || dayOf(right)).localeCompare(String(left.date || dayOf(left))) || String(right.created_at).localeCompare(String(left.created_at)));
        const first = docs.find(doc => clean(doc.date))?.date; const last = docs.slice().reverse().find(doc => clean(doc.date))?.date;
        $('docPatientSub').textContent = [patient.nr ? `Akte ${patient.nr}` : 'ohne Aktennummer', patient.birth ? `geb. ${patient.birth}` : '', patient.loading ? 'Akte wird geladen …' : `${docs.length} ${docs.length === 1 ? 'Unterlage' : 'Unterlagen'}${docs.length && first && last && first !== last ? ` · ${german(last)} bis ${german(first)}` : ''}`].filter(Boolean).join(' · ');
        banner(patient.error || '', 'error', $('docPatientStatus'));
        const tiles = $('docPatientTiles');
        tiles.replaceChildren(...['dolmetscher', 'arzt', 'rezept', 'rest'].map(kind => { const n = docs.filter(doc => group(doc) === kind).length; const tile = el('button', `doc-tile is-${kind}`); tile.type = 'button'; tile.append(el('b', '', String(n)), el('span', '', kind === 'dolmetscher' ? 'Dolmetscher­berichte' : kind === 'arzt' ? 'Arztberichte' : kind === 'rezept' ? 'Rezepte & Überweisungen' : 'Sonstiges')); tile.classList.toggle('is-active', patient.filter === kind); tile.disabled = !n; tile.addEventListener('click', () => { patient.filter = patient.filter === kind ? 'alle' : kind; renderPatient(); }); return tile; }));
        document.querySelectorAll('#docPatientFilters .doc-chip').forEach(chip => chip.classList.toggle('is-active', chip.dataset.pfilter === patient.filter));
        const visible = docs.filter(PATIENT_FILTER_TEST[patient.filter] || PATIENT_FILTER_TEST.alle);
        $('docPatientEmpty').hidden = visible.length > 0 || patient.loading;
        $('docPatientEmpty').textContent = docs.length ? 'Dazu gibt es in dieser Akte nichts.' : 'Zu diesem Patienten gibt es noch keine Unterlagen.';
        // Zeitstrahl: nach Termin-Datum (sonst Upload-Tag), das Neueste oben
        const days = new Map();
        visible.forEach(doc => { const key = clean(doc.date) || dayOf(doc); if (!days.has(key)) days.set(key, []); days.get(key).push(doc); });
        $('docPatientTimeline').replaceChildren(...[...days.entries()].sort((left, right) => right[0].localeCompare(left[0])).map(([key, items]) => {
            const row = el('li', 'doc-timeline-day');
            const when = el('div', 'doc-timeline-when');
            when.append(el('strong', '', new Date(`${key}T12:00:00`).toLocaleDateString('de-DE', { day: '2-digit', month: 'short' })), el('span', '', new Date(`${key}T12:00:00`).toLocaleDateString('de-DE', { year: 'numeric' })), el('small', '', new Date(`${key}T12:00:00`).toLocaleDateString('de-DE', { weekday: 'long' })));
            const list = el('ul', 'doc-entries doc-timeline-entries');
            items.forEach(doc => list.append(docEntry(doc, { inRecord: true })));
            row.append(when, list);
            return row;
        }));
    }
    $('docPatientBack').addEventListener('click', () => { mode = 'day'; patient = null; render(); });
    document.querySelectorAll('#docPatientFilters .doc-chip').forEach(chip => chip.addEventListener('click', () => { if (!patient) return; patient.filter = chip.dataset.pfilter; renderPatient(); }));

    // ---------- Patientensuche oben: Nummer oder Name, Ergebnisse sofort ----------
    let searchTimer = 0;
    let searchServer = [];        // Treffer vom Server (außerhalb des Fensters)
    function searchResults(text) {
        const needle = fold(text);
        const digits = needle.replace(/\D/g, '');
        if (!needle) return [];
        const found = new Map();
        const seen = new Set();
        [...allDocs(), ...searchServer].forEach(doc => {
            if (seen.has(doc.id)) return;
            seen.add(doc.id);
            const nr = clean(doc.patient_nr); const name = clean(doc.patient_name);
            const hit = (digits.length >= 2 && nr.startsWith(digits)) || (needle.length >= 2 && fold(name).includes(needle));
            if (!hit) return;
            const key = patientKey(doc);
            if (!found.has(key)) found.set(key, { key, nr, name, birth: clean(doc.patient_birth), count: 0, last: '', doc });
            const entry = found.get(key);
            entry.count += 1;
            const when = clean(doc.date) || dayOf(doc);
            if (when > entry.last) entry.last = when;
            if (!entry.birth && clean(doc.patient_birth)) entry.birth = clean(doc.patient_birth);
        });
        return [...found.values()].sort((left, right) => (digits && left.nr === digits ? -1 : 0) - (digits && right.nr === digits ? -1 : 0) || right.last.localeCompare(left.last)).slice(0, 12);
    }
    function renderSearch() {
        const box = $('docSearchResults');
        const text = $('docSearch').value.trim();
        const results = searchResults(text);
        $('docSearch').setAttribute('aria-expanded', text.length >= 2 ? 'true' : 'false');
        box.hidden = text.length < 2;
        if (text.length < 2) { box.replaceChildren(); return; }
        box.replaceChildren(...(results.length ? results.map((entry, index) => {
            const item = el('li', 'doc-search-hit');
            item.setAttribute('role', 'option');
            if (index === 0) item.classList.add('is-first');
            const avatar = el('span', 'doc-avatar', initialsOf(entry.name)); avatar.setAttribute('aria-hidden', 'true');
            const text_ = el('span', 'doc-search-hit-text');
            text_.append(el('strong', '', entry.name || 'Patient ohne Namen'), el('small', '', [entry.nr ? `Akte ${entry.nr}` : 'ohne Aktennummer', entry.birth ? `geb. ${entry.birth}` : '', `${entry.count} ${entry.count === 1 ? 'Unterlage' : 'Unterlagen'}`, entry.last ? `zuletzt ${german(entry.last)}` : ''].filter(Boolean).join(' · ')));
            item.append(avatar, text_, el('span', 'car-card-arrow', '›'));
            item.addEventListener('mousedown', event => event.preventDefault());
            item.addEventListener('click', () => { closeSearch(); openPatient(entry.doc); });
            return item;
        }) : [el('li', 'doc-search-none', searching ? 'Wird gesucht …' : 'Kein Patient gefunden – Nummer oder Name prüfen.')]));
    }
    let searching = false;
    async function searchOnServer(text) {
        const needle = text.trim();
        if (needle.length < 2 || !client) return;
        searching = true;
        const digits = needle.replace(/\D/g, '');
        let query = client.from('tt_documents').select('id, patient_nr, patient_name, patient_birth, date, created_at, kind').is('replaced_by', null).order('created_at', { ascending: false }).limit(200);
        query = digits.length >= 2 && digits === needle.replace(/\s/g, '') ? query.like('patient_nr', `${digits}%`) : query.ilike('patient_name', `%${needle}%`);
        const { data, error } = await query;
        searching = false;
        if (error || $('docSearch').value.trim() !== needle) return;
        searchServer = data || [];
        renderSearch();
    }
    function closeSearch() { $('docSearchResults').hidden = true; $('docSearch').setAttribute('aria-expanded', 'false'); }
    $('docSearch').addEventListener('input', () => {
        searchServer = [];
        renderSearch();
        window.clearTimeout(searchTimer);
        searchTimer = window.setTimeout(() => searchOnServer($('docSearch').value), 350);
    });
    $('docSearch').addEventListener('focus', () => { if ($('docSearch').value.trim().length >= 2) renderSearch(); });
    $('docSearch').addEventListener('blur', () => window.setTimeout(closeSearch, 150));
    $('docSearch').addEventListener('keydown', event => {
        if (event.key === 'Escape') { $('docSearch').value = ''; closeSearch(); $('docSearch').blur(); }
        if (event.key === 'Enter') { const first = searchResults($('docSearch').value.trim())[0]; if (first) { closeSearch(); openPatient(first.doc); $('docSearch').blur(); } }
    });
    document.addEventListener('keydown', event => {
        if (event.key === '/' && !event.ctrlKey && !event.metaKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || '') && !document.querySelector('dialog[open]')) { event.preventDefault(); $('docSearch').focus(); $('docSearch').select(); }
    });

    // Archiv: ältere Unterlagen in Schritten von 90 Tagen nachladen
    async function loadOlder(button) {
        if (archiveDone || !client) return;
        button.disabled = true;
        const until = new Date(archiveFrom ? `${archiveFrom}T00:00:00` : windowStart());
        const from = new Date(until); from.setDate(from.getDate() - 90);
        const { data, error } = await client.from('tt_documents').select('*').is('replaced_by', null).neq('status', 'archiv').gte('created_at', from.toISOString()).lt('created_at', until.toISOString()).order('created_at', { ascending: false }).limit(1500);
        button.disabled = false;
        if (error) { banner(TerminCloud.germanError(error), 'error'); return; }
        const have = new Set(allDocs().map(doc => doc.id));
        (data || []).forEach(doc => { if (!have.has(doc.id)) archive.push(doc); });
        archiveFrom = from.toISOString().slice(0, 10);
        if (!(data || []).length) {
            // Nichts in diesen 90 Tagen – gibt es überhaupt noch Älteres?
            const older = await client.from('tt_documents').select('id').is('replaced_by', null).neq('status', 'archiv').lt('created_at', from.toISOString()).limit(1);
            if (!older.error && !(older.data || []).length) archiveDone = true;
        }
        const ids = (data || []).map(doc => doc.id);
        if (ids.length) { const markResult = await client.from('tt_doctor_marks').select('*').eq('action', 'gelesen').in('document_id', ids.slice(0, 300)); if (!markResult.error) marks = [...marks, ...(markResult.data || []).filter(mark => !marks.some(other => other.id === mark.id))]; }
        render();
    }
    $('docMore').addEventListener('click', () => loadOlder($('docMore')));

    const missing = error => /does not exist|schema cache|relation|PGRST205|42P01/i.test(`${error?.code || ''} ${error?.message || ''}`);
    async function load() {
        if (busy || !profile) return;
        busy = true;
        try {
            const from = windowStart();
            const base = () => client.from('tt_documents').select('*').is('replaced_by', null).neq('status', 'archiv').order('created_at', { ascending: false });
            const [docsResult, marksResult, questionResult, feedbackResult, phonesResult] = await Promise.all([
                base().gte('created_at', from.toISOString()).limit(800),
                client.from('tt_doctor_marks').select('*').eq('action', 'gelesen').gte('at', from.toISOString()).limit(2000),
                client.from('tt_doctor_questions').select('*').order('created_at', { ascending: false }).limit(400),
                client.from('tt_doctor_feedback').select('*').order('created_at', { ascending: false }).limit(60),
                client.rpc('tt_phonebook')                                               // R108: Telefonliste
            ]);
            phonesLoaded = true;
            phonesError = phonesResult.error || null;
            phones = phonesResult.error ? [] : (phonesResult.data || []);
            if ($('docPhones').open) renderPhones();
            if (!emergenciesLoaded) loadEmergencies();           // R113: Zähler „Notfälle“ – alle Jahre
            feedbackReady = !feedbackResult.error;
            feedback = feedbackReady ? (feedbackResult.data || []) : [];
            if (!$('docFeedback').open) renderFeedbackList();
            if (docsResult.error) {
                banner(/row-level security|permission denied/i.test(docsResult.error.message || '') || missing(docsResult.error) ? 'Die Anzeige ist in der Datenbank noch nicht eingerichtet (Update 34 fehlt). Bitte der Einsatzleitung Bescheid sagen.' : `Keine Verbindung: ${TerminCloud.germanError(docsResult.error)}`, 'error');
                return;
            }
            if (!$('docStatus').hidden && /Keine Verbindung|nicht eingerichtet/.test($('docStatus').textContent)) banner('');
            all = docsResult.data || [];
            marks = marksResult.error ? [] : (marksResult.data || []);
            questions = questionResult.error ? [] : (questionResult.data || []);
            // Ein älterer Tag (außerhalb der Übersicht) wird eigens geholt.
            if (mode === 'day' && !inWindow(day)) {
                const start = new Date(`${day}T00:00:00`); const end = new Date(start); end.setDate(end.getDate() + 1);
                const older = await base().gte('created_at', start.toISOString()).lt('created_at', end.toISOString()).limit(300);
                extra = older.error ? [] : (older.data || []);
            } else extra = [];
            if (canLive()) {
                const [todayResult, dayResult] = await Promise.all([client.rpc('tt_pr_live', { p_date: today() }), day === today() ? null : client.rpc('tt_pr_live', { p_date: day })]);
                liveReady = !todayResult.error;
                liveToday = liveReady ? (todayResult.data || []) : [];
                live = day === today() ? liveToday : (dayResult && !dayResult.error ? (dayResult.data || []) : []);
                liveDay = day;
            } else { live = []; liveToday = []; liveDay = day; }
            const ids = new Set(all.map(doc => doc.id));
            if (known && all.some(doc => !known.has(doc.id) && dayOf(doc) === today())) chime();
            known = ids;
            render();
        } finally { busy = false; }
    }

    $('docRecordClose').addEventListener('click', () => $('docRecord').close());

    async function start() {
        if (!client) { show('auth'); $('docAuthStatus').textContent = 'Die Verbindung zur Datenbank konnte nicht geladen werden. Bitte das Internet prüfen und die Seite neu laden.'; return; }
        try { profile = await TerminCloud.getProfile(true); } catch (error) { profile = null; }
        if (!profile) { show('auth'); return; }
        if (!canSee(profile)) {
            show('auth');
            showAuthTab('signin');
            $('docAuthStatus').textContent = profile.active ? 'Dieses Konto ist nicht für die Berichte-Anzeige freigegeben. Bitte die Einsatzleitung fragen.' : 'Dein Zugang ist beantragt und wird von der Einsatzleitung freigeschaltet – danach kannst du dich hier anmelden.';
            return;
        }
        archive = []; archiveFrom = null; archiveDone = false; patient = null; searchServer = [];
        day = today();
        mode = 'day';
        view = profile.role === 'pr' ? 'live' : 'docs';
        $('docDay').value = day;
        $('docDay').max = day;
        $('docOffice').hidden = !isStaff();
        known = null;
        show('app');
        await load();
    }

    $('docSignIn').addEventListener('submit', async event => {
        event.preventDefault();
        const status = $('docAuthStatus');
        status.textContent = 'Anmeldung läuft …';
        try {
            const result = await TerminCloud.signIn($('docEmail').value.trim(), $('docPassword').value);
            if (result?.error) throw new Error(TerminCloud.germanError(result.error));
            $('docPassword').value = '';
            status.textContent = '';
            await start();
        } catch (error) { status.textContent = error.message || 'Die Anmeldung hat nicht geklappt.'; }
    });
    // R111: Zugang beantragen – Ärztin, Arzt oder Praxisteam. Das Konto entsteht als „Arzt“ (ohne Freischaltung); die Einsatzleitung
    // schaltet unter „Team“ frei. Metadaten: requested_role 'arzt', Funktion und Praxis landen im Profil (Update 68).
    const showAuthTab = tab => {
        $('docSignIn').hidden = tab !== 'signin';
        $('docSignUp').hidden = tab !== 'signup';
        $('docTabSignIn').classList.toggle('is-active', tab === 'signin'); $('docTabSignIn').setAttribute('aria-selected', tab === 'signin' ? 'true' : 'false');
        $('docTabSignUp').classList.toggle('is-active', tab === 'signup'); $('docTabSignUp').setAttribute('aria-selected', tab === 'signup' ? 'true' : 'false');
    };
    $('docTabSignIn').addEventListener('click', () => showAuthTab('signin'));
    $('docTabSignUp').addEventListener('click', () => { showAuthTab('signup'); $('docSignUpName').focus(); });
    $('docSignUp').addEventListener('submit', async event => {
        event.preventDefault();
        const status = $('docSignUpStatus');
        const name = $('docSignUpName').value.replace(/\s+/g, ' ').trim();
        const email = $('docSignUpEmail').value.trim();
        const password = $('docSignUpPassword').value;
        if (name.length < 3) { status.textContent = 'Bitte den Namen eintragen.'; $('docSignUpName').focus(); return; }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { status.textContent = 'Bitte eine gültige E-Mail-Adresse eintragen.'; $('docSignUpEmail').focus(); return; }
        if (password.length < 8) { status.textContent = 'Das Passwort braucht mindestens 8 Zeichen.'; $('docSignUpPassword').focus(); return; }
        status.textContent = 'Antrag wird gesendet …';
        const button = $('docSignUp').querySelector('button[type=submit]');
        button.disabled = true;
        try {
            const { error } = await client.auth.signUp({ email, password, options: { data: { full_name: name, phone: $('docSignUpPhone').value.trim(), requested_role: 'arzt', job_title: $('docSignUpFunction').value, practice: $('docSignUpPractice').value.trim(), employment: 'temporär', gender: '' } } });
            if (error) throw error;
            $('docSignUpPassword').value = '';
            status.textContent = '';
            // Ist die Sitzung gleich da (ohne E-Mail-Bestätigung), zeigt start() den Hinweis „beantragt“; sonst hier.
            await start();
            if (!$('docAuth').hidden) { showAuthTab('signin'); $('docAuthStatus').textContent = 'Dein Zugang ist beantragt. Die Einsatzleitung schaltet ihn frei – danach meldest du dich hier mit E-Mail und Passwort an.'; }
        } catch (error) {
            status.textContent = /already registered|already exists|User already/i.test(error.message || '') ? 'Mit dieser E-Mail gibt es schon ein Konto – bitte unter „Anmelden“ einloggen.' : (TerminCloud.germanError(error) || error.message || 'Der Antrag hat nicht geklappt.');
        } finally { button.disabled = false; }
    });
    $('docSignOut').addEventListener('click', async () => {
        if (!(await ask('Abmelden?', 'Abmelden'))) return;
        await TerminCloud.signOut();
        profile = null; all = []; extra = []; marks = []; questions = []; live = []; liveToday = [];
        show('auth');
    });
    $('docDay').addEventListener('change', () => { day = $('docDay').value || today(); mode = 'day'; patient = null; known = null; load(); });
    $('docOpenAll').addEventListener('click', () => { mode = mode === 'all' ? 'day' : 'all'; patient = null; render(); if (mode === 'all' && !archive.length && !archiveDone) loadOlder($('docMore')); });
    $('docCountAskBox').addEventListener('click', () => { mode = mode === 'ask' ? 'day' : 'ask'; patient = null; render(); });
    $('docEmergencyBox').addEventListener('click', () => { mode = mode === 'notfall' ? 'day' : 'notfall'; patient = null; render(); if (mode === 'notfall') loadEmergencies(); });
    document.querySelectorAll('[data-today-filter]').forEach(tile => tile.addEventListener('click', () => { const key = tile.dataset.todayFilter; view = 'docs'; mode = 'day'; patient = null; if (day !== today()) { day = today(); $('docDay').value = day; known = null; } setFilter(filter === key && day === today() ? 'alle' : key); render(); }));
    // Wer ist wo (PR und Büro)
    const setLiveFilter = key => { liveFilter = key; document.querySelectorAll('#liveFilters .doc-chip').forEach(chip => chip.classList.toggle('is-active', chip.dataset.live === key)); };
    const goLive = (filterKey = null) => { view = 'live'; mode = 'day'; patient = null; if (filterKey) setLiveFilter(filterKey); if (day !== today() && filterKey) { day = today(); $('docDay').value = day; known = null; load(); } render(); };
    $('docTabLive').addEventListener('click', () => goLive());
    $('docTabDocs').addEventListener('click', () => { view = 'docs'; mode = 'day'; patient = null; render(); });
    $('docCountLiveBox').addEventListener('click', () => goLive('unterwegs'));
    $('docCountMissingBox').addEventListener('click', () => goLive('ohne'));
    document.querySelectorAll('#liveFilters .doc-chip').forEach(chip => chip.addEventListener('click', () => { setLiveFilter(chip.dataset.live); render(); }));
    $('liveSearch').addEventListener('input', () => { liveSearch = $('liveSearch').value; render(); });
    $('docFull').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen?.(); else document.documentElement.requestFullscreen?.().catch(() => null); });
    document.addEventListener('fullscreenchange', () => { $('docFull').textContent = document.fullscreenElement ? 'Vollbild beenden' : 'Vollbild'; });
    const setFilter = key => { filter = key; document.querySelectorAll('#docFilters .doc-chip').forEach(other => other.classList.toggle('is-active', other.dataset.filter === key)); };
    document.querySelectorAll('#docFilters .doc-chip').forEach(chip => chip.addEventListener('click', () => { setFilter(chip.dataset.filter); render(); }));
    $('docListSearch').addEventListener('input', () => { search = $('docListSearch').value; render(); });

    window.setInterval(tick, 1000);
    let shownToday = '';
    window.setInterval(() => {
        if (!profile || $('docApp').hidden) return;
        const now = today();
        if (shownToday && shownToday !== now && day === shownToday) { day = now; $('docDay').value = now; known = null; }
        shownToday = now;
        $('docDay').max = now;
        if (!$('docRecord').open && !$('docAsk').open && mode !== 'patient') load();
    }, 30000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
    window.ArztApp = { state: () => ({ day, mode, view, docs: currentDocs(), all, archive, marks, questions, live, liveToday, phones, profile, patient }), load, openPhones, openPatient };
    start();
})();
