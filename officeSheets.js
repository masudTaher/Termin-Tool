// R125: Belegblätter, die das Büro hochlädt – für eine bestimmte Person (Original abgegeben, Foto gemacht) oder gleich
// ein ganzer Stapel: Die KI (Server-Funktion tt-push, Aufgabe receiptSheet) liest je Blatt den Namen aus der Kopfzeile der
// Belegblatt-Vorlage und alle Belege (Datum, Bruttobetrag, Ort, Art). Das Büro prüft, ordnet um, wo nötig, und speichert:
// jedes Blatt als Original (tt_receipt_sheets), jeden Beleg einzeln (tt_receipts, Quelle „büro“, schon geprüft).
// Genutzt von der Monatsabrechnung (Bonn, Schritt 4) und von „Abrechnung Heidelberg“ (nur Parkbelege, Personen ohne Konto).
(function () {
    const client = () => (typeof TerminCloud !== 'undefined' ? TerminCloud.client : null);
    const toast = (message, kind) => { if (typeof showToast === 'function') showToast(message, kind); };
    const el = (tag, className, text) => { const node = document.createElement(tag); if (className) node.className = className; if (text != null) node.textContent = text; return node; };
    const money = value => `${Number(value || 0).toFixed(2).replace('.', ',')} €`;
    const isoToday = () => new Date().toLocaleDateString('sv-SE');
    const uid = () => `o${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
    const monthLabel = value => (/^\d{4}-\d{2}$/.test(value) ? new Date(`${value}-15T12:00:00`).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }) : value);
    const recentMonths = () => { const now = new Date(); return [0, 1, 2].map(back => { const date = new Date(now.getFullYear(), now.getMonth() - back, 1); const value = date.toLocaleDateString('sv-SE').slice(0, 7); return { value, label: monthLabel(value) }; }); };

    // Namen vergleichen: Groß/Klein, Akzente und Reihenfolge der Wörter spielen keine Rolle.
    const fold = text => String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    function matchPerson(read, people) {
        const wanted = fold(read);
        if (!wanted || !people.length) return null;
        const exact = people.find(item => fold(item.name) === wanted);
        if (exact) return exact;
        const tokens = wanted.split(' ').filter(token => token.length >= 2);
        let best = null; let bestScore = 0; let tie = false;
        people.forEach(item => {
            const own = fold(item.name).split(' ');
            let score = 0;
            tokens.forEach(token => { if (own.includes(token)) score += 2; else if (own.some(word => word.startsWith(token) || token.startsWith(word)) && token.length >= 3) score += 1; });
            if (score > bestScore) { best = item; bestScore = score; tie = false; } else if (score === bestScore && score > 0) tie = true;
        });
        return bestScore >= 2 && !tie ? best : null;
    }

    let options = null;
    let pages = [];
    let dialog = null;
    let busy = false;

    async function loadImage(url) { return new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('Das Foto konnte nicht geöffnet werden. HEIC-Fotos vom iPhone bitte als JPEG senden (Einstellungen → Kamera → Formate → „Maximale Kompatibilität“) oder das Blatt als PDF hochladen.')); img.src = url; }); }
    async function crop(page, box) {
        const image = await loadImage(page.url);
        const sx = Math.max(0, Math.floor(box.x0)), sy = Math.max(0, Math.floor(box.y0));
        const sw = Math.max(8, Math.min(image.naturalWidth - sx, Math.ceil(box.x1 - box.x0))), sh = Math.max(8, Math.min(image.naturalHeight - sy, Math.ceil(box.y1 - box.y0)));
        const scale = Math.min(1, 1200 / Math.max(sw, sh));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(sw * scale); canvas.height = Math.round(sh * scale);
        canvas.getContext('2d').drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
    }
    async function readWithAi(page) {
        if (typeof TerminCloud === 'undefined' || !TerminCloud.callFunction) return { configured: false };
        const image = await loadImage(page.url);
        const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        const answer = await TerminCloud.callFunction({ action: 'receiptSheet', image: canvas.toDataURL('image/jpeg', 0.85) });
        if (!answer.ok) return { configured: true, error: answer.reason || 'keine Antwort' };
        return answer.data;
    }

    // Eine Datei kann ein Foto (JPEG/PNG/WebP) oder eine PDF-Datei mit mehreren Seiten sein (R127) – je Seite ein Blatt.
    async function addFile(file) {
        if (typeof ReceiptAi !== 'undefined' && ReceiptAi.isPdf(file)) {
            const probe = { id: uid(), file, status: 'läuft', person: options.person || '', receipts: [], readPerson: '', readMonth: '', matched: null, error: '', url: '', width: 0, height: 0, blob: null, pdf: true };
            pages.push(probe); render();
            try {
                const rendered = await ReceiptAi.pdfPages(file);
                pages = pages.filter(item => item !== probe);
                if (!rendered.length) throw new Error('Die PDF-Datei hat keine Seiten.');
                for (const [index, item] of rendered.entries()) await addPage(new File([item.blob], item.name, { type: 'image/jpeg' }), { label: `${file.name} · Seite ${index + 1}` });
            } catch (error) { probe.status = 'fertig-fehler'; probe.error = error.message || 'Die PDF-Datei konnte nicht gelesen werden.'; render(); }
            return;
        }
        await addPage(file);
    }
    async function addPage(file, extra = {}) {
        const page = { id: uid(), file, blob: null, url: '', width: 0, height: 0, receipts: [], status: 'läuft', person: options.person || '', readPerson: '', readMonth: '', matched: null, error: '', label: extra.label || '', calls: 0 };
        pages.push(page);
        render();
        try {
            page.blob = file;
            page.url = URL.createObjectURL(file);
            const image = await loadImage(page.url);
            page.width = image.naturalWidth; page.height = image.naturalHeight;
            renderPage(page);
            // R127: ganzes Blatt + Kacheln in voller Schärfe (receiptAi.js); ohne das Modul wie bisher nur das ganze Blatt.
            const ai = typeof ReceiptAi !== 'undefined'
                ? await ReceiptAi.read(page).catch(error => ({ configured: true, error: error.message }))
                : await readWithAi(page).catch(error => ({ configured: true, error: error.message }));
            page.calls = ai.calls || 1;
            if (!ai.configured) { page.status = 'fehler'; page.error = 'Die KI ist auf dem Server nicht eingerichtet (ANTHROPIC_API_KEY). Belege bitte von Hand ergänzen.'; }
            else if (ai.error) { page.status = 'fehler'; page.error = `KI nicht erreichbar (${ai.error}). Du kannst die Belege von Hand ergänzen.`; }
            else {
                page.readPerson = ai.person || '';
                page.readMonth = ai.month || '';
                if (!page.person) {
                    const found = matchPerson(ai.person, options.people);
                    if (found) { page.person = found.name; page.matched = found; }
                }
                page.receipts = [];
                for (const [index, item] of (ai.receipts || []).entries()) {
                    const box = item.box && typeof item.box === 'object' && !Array.isArray(item.box) ? item.box : (Array.isArray(item.box) ? { x0: item.box[0] * page.width, y0: item.box[1] * page.height, x1: item.box[2] * page.width, y1: item.box[3] * page.height } : null);
                    const thumb = box ? await crop(page, box).catch(() => null) : null;
                    page.receipts.push({ id: uid(), pos: index + 1, date: item.date || '', amount: item.amount ? Number(item.amount).toFixed(2) : '', place: item.place || '', kind: ['Parken', 'Tanken', 'Sonstiges'].includes(item.kind) ? item.kind : 'Parken', thumb, thumbUrl: thumb ? URL.createObjectURL(thumb) : '' });
                }
                page.status = 'fertig';
            }
        } catch (error) { page.status = 'fehler'; page.error = error.message || 'Das Blatt konnte nicht gelesen werden.'; }
        if (page.status === 'fehler' && !page.receipts.length) page.status = 'fertig-fehler';
        render();
    }
    function removePage(page) {
        pages = pages.filter(item => item !== page);
        if (page.url) URL.revokeObjectURL(page.url);
        page.receipts.forEach(item => { if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl); });
        render();
    }
    const sumOf = list => list.reduce((total, item) => total + (Number(String(item.amount).replace(',', '.')) || 0), 0);
    const pageReady = page => page.status !== 'läuft' && !page.pdf && page.person.trim() && page.receipts.length && page.receipts.every(item => item.amount && item.date);

    function renderPage(page) {
        const node = dialog?.querySelector(`[data-page="${page.id}"]`);
        if (!node) return;
        node.dataset.state = page.status;
        const state = node.querySelector('.sheet-page-state');
        if (page.status === 'läuft') state.textContent = page.pdf ? 'PDF wird in Seiten zerlegt …' : 'Die KI liest das Blatt – ganz und in Kacheln: Name, alle Belege, Datum und Bruttobetrag …';
        else if (page.status === 'fertig-fehler') state.textContent = page.error;
        else state.textContent = `${page.receipts.length} ${page.receipts.length === 1 ? 'Beleg' : 'Belege'} erkannt · zusammen ${money(sumOf(page.receipts))}${page.calls > 1 ? ` · ganzes Blatt + ${page.calls - 1} Kacheln gelesen` : ''}${page.readMonth && page.readMonth !== monthValue() ? ` · Achtung: auf dem Blatt steht ${monthLabel(page.readMonth)}` : ''}${!page.receipts.length ? ' – kein Beleg gefunden: Blatt heller/gerader fotografieren oder Belege von Hand ergänzen' : ''}`;
        const read = node.querySelector('.office-sheet-read');
        if (read) read.textContent = page.status === 'läuft' ? '' : page.readPerson ? (page.matched ? `Erkannt: „${page.readPerson}“ → ${page.matched.name}` : `Auf dem Blatt steht „${page.readPerson}“ – bitte unten die Person wählen.`) : (page.status.startsWith('fertig') ? 'Kein Name auf dem Blatt erkannt – bitte unten die Person wählen.' : '');
    }
    const monthValue = () => dialog?.querySelector('#officeSheetMonth')?.value || options.month;

    function render() {
        if (!dialog) return;
        const list = dialog.querySelector('#officeSheetPages');
        list.replaceChildren();
        pages.forEach((page, index) => {
            const row = el('li', 'sheet-page office-sheet');
            row.dataset.page = page.id;
            const thumb = el('span', 'sheet-page-thumb');
            if (page.url) { const img = el('img'); img.alt = `Blatt ${index + 1}`; img.src = page.url; thumb.append(img); }
            const text = el('span', 'sheet-page-text');
            text.append(el('strong', '', `Blatt ${index + 1}${page.label ? ` · ${page.label}` : ''}`), el('small', 'sheet-page-state', ''), el('small', 'office-sheet-read', ''));
            const personWrap = el('label', 'sheet-field office-sheet-person');
            personWrap.append(el('span', '', 'Person'));
            const input = el('input'); input.type = 'text'; input.setAttribute('list', 'officeSheetPeople'); input.placeholder = 'Name wählen oder eintippen'; input.maxLength = 80; input.autocomplete = 'off';
            input.value = page.person;
            input.dataset.field = 'person';
            input.addEventListener('input', () => { page.person = input.value; page.matched = options.people.find(item => fold(item.name) === fold(input.value)) || null; updateFooter(); });
            personWrap.append(input);
            text.append(personWrap);
            const remove = el('button', 'button-quiet-danger sheet-page-remove', 'Entfernen'); remove.type = 'button';
            remove.addEventListener('click', () => removePage(page));
            row.append(thumb, text, remove);
            list.append(row);
            renderPage(page);
        });
        dialog.querySelector('#officeSheetEmpty').hidden = pages.length > 0;
        const box = dialog.querySelector('#officeSheetReceipts');
        box.replaceChildren();
        pages.forEach((page, pageIndex) => {
            if (page.status === 'läuft') return;
            const group = el('section', 'sheet-group');
            group.append(el('h3', 'sheet-group-title', `Blatt ${pageIndex + 1}${page.person ? ` · ${page.person}` : ''} · ${page.receipts.length} ${page.receipts.length === 1 ? 'Beleg' : 'Belege'}`));
            page.receipts.forEach((item, index) => {
                const card = el('div', 'sheet-receipt');
                card.dataset.receipt = item.id;
                if (!item.amount || !item.date) card.dataset.check = 'ja';
                const head = el('div', 'sheet-receipt-head');
                const thumb = el('span', 'sheet-receipt-thumb');
                if (item.thumbUrl) { const img = el('img'); img.alt = `Beleg ${index + 1}`; img.src = item.thumbUrl; thumb.append(img); } else thumb.textContent = String(index + 1);
                const title = el('strong', '', `Beleg ${index + 1}${!item.amount || !item.date ? ' – bitte ergänzen' : ''}`);
                const remove = el('button', 'button-quiet-danger', 'Weg'); remove.type = 'button'; remove.title = 'Diesen Eintrag entfernen';
                remove.addEventListener('click', () => { page.receipts = page.receipts.filter(other => other !== item); render(); });
                head.append(thumb, title, remove);
                const fields = el('div', 'sheet-receipt-fields');
                const field = (label, key, type, attrs = {}) => {
                    const wrap = el('label', 'sheet-field');
                    wrap.append(el('span', '', label));
                    const input = el('input'); input.type = type;
                    Object.entries(attrs).forEach(([name, value]) => input.setAttribute(name, value));
                    input.value = item[key] || '';
                    input.dataset.field = key;
                    input.addEventListener('input', () => { item[key] = input.value; updateFooter(); });
                    input.addEventListener('change', () => { if (key === 'amount' && input.value) { const value = Number(String(input.value).replace(',', '.')); if (value > 0) { item.amount = value.toFixed(2); input.value = item.amount; } } card.dataset.check = (!item.amount || !item.date) ? 'ja' : ''; updateFooter(); });
                    wrap.append(input);
                    return wrap;
                };
                fields.append(field('Datum', 'date', 'date', { max: isoToday() }), field('Betrag €', 'amount', 'number', { inputmode: 'decimal', step: '0.01', min: '0.01', placeholder: '0,00' }), field('Ort', 'place', 'text', { maxlength: '120', placeholder: 'Parkhaus, Klinik' }));
                if (!options.parkingOnly) {
                    const kindWrap = el('label', 'sheet-field sheet-field-kind');
                    kindWrap.append(el('span', '', 'Art'));
                    const select = el('select');
                    ['Parken', 'Tanken', 'Sonstiges'].forEach(value => { const option = el('option', '', value); option.value = value; select.append(option); });
                    select.value = item.kind; select.dataset.field = 'kind';
                    select.addEventListener('change', () => { item.kind = select.value; });
                    kindWrap.append(select);
                    fields.append(kindWrap);
                }
                card.append(head, fields);
                group.append(card);
            });
            const add = el('button', 'button-secondary sheet-add', 'Beleg auf diesem Blatt von Hand ergänzen'); add.type = 'button';
            add.addEventListener('click', () => { page.receipts.push({ id: uid(), pos: page.receipts.length + 1, date: '', amount: '', place: '', kind: 'Parken', thumb: null, thumbUrl: '' }); render(); dialog.querySelector(`[data-receipt="${page.receipts.at(-1).id}"] input[data-field="date"]`)?.focus(); });
            group.append(add);
            box.append(group);
        });
        updateFooter();
    }
    function updateFooter() {
        if (!dialog) return;
        const all = pages.flatMap(page => page.receipts);
        const persons = new Set(pages.filter(page => page.person.trim()).map(page => fold(page.person)));
        const noPerson = pages.filter(page => page.status !== 'läuft' && !page.person.trim()).length;
        dialog.querySelector('#officeSheetSum').textContent = pages.length
            ? `${pages.length} ${pages.length === 1 ? 'Blatt' : 'Blätter'} · ${persons.size} ${persons.size === 1 ? 'Person' : 'Personen'} · ${all.length} ${all.length === 1 ? 'Beleg' : 'Belege'} · zusammen ${money(sumOf(all))}${noPerson ? ` · ${noPerson} ${noPerson === 1 ? 'Blatt ohne' : 'Blätter ohne'} Person` : ''}`
            : 'Noch kein Blatt.';
        dialog.querySelector('#officeSheetSubmit').disabled = busy || !pages.length || pages.some(page => page.status === 'läuft') || !pages.every(pageReady);
    }

    async function submit() {
        const db = client();
        const status = dialog.querySelector('#officeSheetStatus');
        const button = dialog.querySelector('#officeSheetSubmit');
        const month = monthValue();
        busy = true; button.disabled = true;
        let saved = 0;
        try {
            for (const [index, page] of pages.entries()) {
                const name = page.person.trim().replace(/\s+/g, ' ');
                const person = options.people.find(item => fold(item.name) === fold(name));
                const profileId = person?.profileId || null;
                const folder = profileId || (options.station === 'Heidelberg' ? 'heidelberg' : 'buero');
                status.textContent = `Blatt ${index + 1} von ${pages.length} wird gespeichert …`;
                let path = '';
                try {
                    if (typeof DocPdf === 'undefined') throw new Error('kein PDF');
                    const pdf = await DocPdf.build({ pages: [{ blob: page.blob, width: page.width, height: page.height, words: [] }], title: `Belegblatt ${name} ${month} · Blatt ${index + 1}`, subject: `Parkbelege ${month}`, author: options.bearbeiter || '', keywords: ['Belegblatt', month, options.station] });
                    path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-belegblatt-${index + 1}.pdf`;
                    const upload = await db.storage.from('schaeden').upload(path, pdf, { contentType: 'application/pdf' });
                    if (upload.error) throw upload.error;
                } catch (pdfError) {
                    path = await TerminCloud.uploadPhoto(new File([page.blob], 'belegblatt.jpg', { type: 'image/jpeg' }), folder);
                }
                const sheetRow = { profile_id: profileId, person_name: name, month, page: index + 1, file_path: path, receipts_count: page.receipts.length, note: page.readPerson && fold(page.readPerson) !== fold(name) ? `Auf dem Blatt gelesen: ${page.readPerson}` : '', station: options.station };
                let sheet = await db.from('tt_receipt_sheets').insert(sheetRow).select('id').single();
                if (sheet.error && /station/i.test(sheet.error.message || '')) { delete sheetRow.station; sheet = await db.from('tt_receipt_sheets').insert(sheetRow).select('id').single(); }
                if (sheet.error) throw sheet.error;
                for (const [receiptIndex, item] of page.receipts.entries()) {
                    let photoPath = path;
                    if (item.thumb) { try { photoPath = await TerminCloud.uploadPhoto(new File([item.thumb], 'beleg.jpg', { type: 'image/jpeg' }), folder); } catch (error) { photoPath = path; } }
                    const kind = options.parkingOnly ? 'Parken' : (item.kind || 'Parken');
                    const row = {
                        person_name: name, profile_id: profileId, date: item.date, place: String(item.place || '').trim() || 'Parkbeleg', amount: Number(String(item.amount).replace(',', '.')),
                        kind, proof: kind === 'Tanken' ? 'Quittung' : 'Parkbeleg', note: `Belegblatt ${index + 1}, Nr. ${receiptIndex + 1} · vom Büro hochgeladen`,
                        photo_path: photoPath, status: 'geprüft', source: 'büro', sheet_id: sheet.data.id, sheet_pos: receiptIndex + 1, station: options.station
                    };
                    let result = await db.from('tt_receipts').insert(row);
                    if (result.error && /station/i.test(result.error.message || '')) { delete row.station; result = await db.from('tt_receipts').insert(row); }
                    if (result.error) throw result.error;
                    saved += 1;
                }
            }
            status.textContent = '';
            toast(`${saved} ${saved === 1 ? 'Beleg' : 'Belege'} auf ${pages.length} ${pages.length === 1 ? 'Blatt' : 'Blättern'} gespeichert.`, 'success');
            pages.forEach(page => { if (page.url) URL.revokeObjectURL(page.url); });
            pages = [];
            dialog.close();
            options.onDone?.();
        } catch (error) {
            status.textContent = /tt_receipt_sheets|does not exist|schema cache/i.test(error?.message || '') ? 'Die Belegblätter sind in der Datenbank noch nicht eingerichtet (Update 66/73).' : (TerminCloud.germanError?.(error) || error.message || 'Das Speichern hat nicht geklappt.');
            if (saved) status.textContent += ` (${saved} Belege wurden schon gespeichert – die Seite neu laden und nur den Rest noch einmal hochladen.)`;
        } finally { busy = false; updateFooter(); }
    }

    // options: { station, month, months?, people: [{ name, profileId }], person?, parkingOnly?, bearbeiter?, title?, onDone }
    function open(given) {
        options = { station: 'Bonn', month: '', people: [], person: '', parkingOnly: false, ...given };
        if (!options.month) options.month = recentMonths()[0].value;
        if (dialog) dialog.close();
        pages = [];
        dialog = el('dialog', 'confirm-dialog sheet-dialog office-sheet-dialog');
        dialog.id = 'officeSheetDialog';
        dialog.setAttribute('aria-labelledby', 'officeSheetTitle');
        const head = el('div', 'sheet-head');
        const title = el('h2', '', options.title || (options.person ? `Belegblatt für ${options.person} hochladen` : 'Belegblätter hochladen')); title.id = 'officeSheetTitle';
        const close = el('button', 'button-secondary', 'Schließen'); close.type = 'button';
        head.append(title, close);
        const hint = el('p', 'field-hint sheet-hint', options.person
            ? `Foto, Scan oder PDF der Belegblätter von ${options.person} wählen (mehrere auf einmal möglich). Die KI liest alle Belege – du prüfst Datum und Betrag und speicherst.`
            : `Fotos, Scans oder eine PDF-Datei der Belegblätter wählen – gern alle auf einmal. Die KI liest auf jedem Blatt den Namen aus der Kopfzeile und alle Belege und ordnet das Blatt der Person zu. Du prüfst, änderst, wo nötig, und speicherst. ${options.parkingOnly ? 'Hier zählen nur Parkbelege.' : ''}`);
        const monthLabelNode = el('label', 'field-label', 'Für welchen Monat?'); monthLabelNode.htmlFor = 'officeSheetMonth';
        const month = el('select'); month.id = 'officeSheetMonth';
        const monthList = options.months || recentMonths();
        if (!monthList.some(item => item.value === options.month)) monthList.unshift({ value: options.month, label: monthLabel(options.month) });
        monthList.forEach(item => { const option = el('option', '', item.label); option.value = item.value; month.append(option); });
        month.value = options.month;
        month.addEventListener('change', () => { pages.forEach(renderPage); });
        const datalist = el('datalist'); datalist.id = 'officeSheetPeople';
        options.people.forEach(item => { const option = el('option'); option.value = item.name; datalist.append(option); });
        const capture = el('div', 'doc-capture sheet-capture office-sheet-capture');
        const pick = el('label', 'button-primary big-button doc-capture-button office-sheet-pick'); pick.htmlFor = 'officeSheetFiles';
        pick.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M4 9h16M4 15h16"/></svg><span>Fotos oder PDF der Belegblätter wählen</span>';
        const input = el('input'); input.type = 'file'; input.accept = 'image/*,application/pdf,.pdf'; input.multiple = true; input.id = 'officeSheetFiles'; input.className = 'visually-hidden';
        capture.append(pick, input);
        const pagesTitle = el('span', 'field-label', 'Blätter');
        const pageList = el('ul', 'sheet-pages'); pageList.id = 'officeSheetPages';
        const empty = el('p', 'field-hint', 'Noch kein Blatt gewählt.'); empty.id = 'officeSheetEmpty';
        const receiptsTitle = el('span', 'field-label', 'Erkannte Belege – bitte prüfen');
        const receipts = el('div', 'sheet-receipts'); receipts.id = 'officeSheetReceipts';
        const foot = el('div', 'sheet-foot');
        const sum = el('p', 'sheet-sum', 'Noch kein Blatt.'); sum.id = 'officeSheetSum';
        const status = el('p', 'gate-sheet-status'); status.id = 'officeSheetStatus'; status.setAttribute('role', 'alert');
        const bar = el('div', 'modal-buttons');
        const submitButton = el('button', 'button-primary', 'Belege speichern'); submitButton.type = 'button'; submitButton.id = 'officeSheetSubmit'; submitButton.disabled = true;
        bar.append(submitButton);
        foot.append(sum, status, bar);
        dialog.append(head, hint, monthLabelNode, month, datalist, capture, pagesTitle, pageList, empty, receiptsTitle, receipts, foot);
        document.body.append(dialog);
        close.addEventListener('click', () => dialog.close());
        dialog.addEventListener('close', () => { pages.forEach(page => { if (page.url) URL.revokeObjectURL(page.url); }); pages = []; dialog.remove(); dialog = null; });
        dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
        input.addEventListener('change', async () => { const files = [...(input.files || [])]; input.value = ''; for (const file of files) await addFile(file); });
        submitButton.addEventListener('click', submit);
        dialog.showModal();
        render();
        return dialog;
    }

    window.OfficeSheets = { open, matchPerson, fold, addPage: file => addFile(file), pages: () => pages };
})();
