// R110: Belegblatt – alle Parkbelege eines Monats auf weißes Papier kleben, einmal scannen, fertig.
// Die App liest jedes Blatt (Texterkennung auf dem Handy), findet die einzelnen Belege darauf, zeigt sie als Liste
// (Datum, Ort, Betrag – zum Prüfen und Ändern) und speichert beides: jeden Beleg einzeln für die Abrechnung und das
// gescannte Blatt als Original für die Buchhaltung (tt_receipt_sheets). Das Büro druckt die Blätter mit dem Übersichtsblatt.
(function () {
    const core = () => window.PortalCore;
    const money = value => `${Number(value || 0).toFixed(2).replace('.', ',')} €`;
    const isoToday = () => new Date().toLocaleDateString('sv-SE');
    const months = () => { const now = new Date(); return [0, 1].map(back => { const date = new Date(now.getFullYear(), now.getMonth() - back, 1); return { value: date.toLocaleDateString('sv-SE').slice(0, 7), label: date.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }) }; }); };
    const dateShort = iso => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '');
    const missing = error => /tt_receipt_sheets|sheet_id|schema cache|does not exist|could not find|violates check constraint/i.test(error?.message || '');

    let pages = [];          // { id, blob, width, height, file, url, receipts: [...], status: 'läuft'|'fertig'|'fehler', progress }
    let busy = false;
    let dialog = null;
    let monthValue = '';
    const uid = () => `s${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

    // Ausschnitt eines Belegs aus dem Blatt (für die Vorschau und als Foto zum Beleg)
    async function crop(page, box) {
        const image = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = page.url; });
        const sx = Math.max(0, Math.floor(box.x0)), sy = Math.max(0, Math.floor(box.y0));
        const sw = Math.max(8, Math.min(image.naturalWidth - sx, Math.ceil(box.x1 - box.x0))), sh = Math.max(8, Math.min(image.naturalHeight - sy, Math.ceil(box.y1 - box.y0)));
        const scale = Math.min(1, 1200 / Math.max(sw, sh));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(sw * scale); canvas.height = Math.round(sh * scale);
        canvas.getContext('2d').drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.86));
        return blob;
    }

    // Das Blatt verkleinert (längste Seite 1800 px, JPEG) an die Server-Funktion schicken; Antwort: { configured, receipts, total } oder { error }.
    async function readWithAi(page) {
        if (typeof TerminCloud === 'undefined' || !TerminCloud.callFunction) return null;
        const image = await new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = reject; img.src = page.url; });
        const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.naturalWidth * scale); canvas.height = Math.round(image.naturalHeight * scale);
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
        const answer = await TerminCloud.callFunction({ action: 'receiptSheet', image: dataUrl });
        if (!answer.ok) return { configured: true, error: answer.reason || 'keine Antwort' };
        return answer.data;
    }

    async function addPage(file, ready = null) {
        const { toast } = core();
        const page = { id: uid(), blob: null, width: 0, height: 0, file, url: '', receipts: [], status: 'läuft', progress: 0 };
        pages.push(page);
        render();
        try {
            let scanned = ready;
            if (!scanned && window.DocScan) { try { scanned = await DocScan.process(file); } catch (error) { scanned = null; } }
            if (scanned?.blob) { page.blob = scanned.blob; page.width = scanned.width; page.height = scanned.height; window.DocScan?.release?.(scanned); }
            else {
                const size = await new Promise(resolve => { const image = new Image(); image.onload = () => resolve([image.naturalWidth, image.naturalHeight]); image.onerror = () => resolve(null); image.src = URL.createObjectURL(file); });
                if (!size) throw new Error('Das Foto konnte nicht geöffnet werden.');
                page.blob = file; page.width = size[0]; page.height = size[1];
            }
            page.url = URL.createObjectURL(page.blob);
            render();
            // R122: Zuerst liest die KI das ganze Blatt (jeder Beleg mit Datum, Bruttobetrag, Ort, Art und Lage).
            // Ohne KI (kein Schlüssel, kein Netz) liest die App selbst mit Tesseract.
            let result = null;
            page.progress = 0.1; page.mode = 'ki'; renderPageStatus(page);
            // R127: ganzes Blatt + Kacheln in voller Schärfe (receiptAi.js) – kleine Parkscheine werden so sicher gelesen.
            const ai = typeof ReceiptAi !== 'undefined' ? await ReceiptAi.read(page).catch(() => null) : await readWithAi(page).catch(() => null);
            if (ai && ai.configured && !ai.error) {
                page.mode = 'ki';
                page.calls = ai.calls || 1;
                result = { width: page.width, height: page.height, receipts: ai.receipts.map(item => ({
                    date: item.date || '', amount: item.amount || 0, place: item.place || '', kind: item.kind || 'Parken', note: '',
                    box: item.box && !Array.isArray(item.box) ? { x0: Math.round(item.box.x0), y0: Math.round(item.box.y0), x1: Math.round(item.box.x1), y1: Math.round(item.box.y1) }
                        : item.box ? { x0: Math.round(item.box[0] * page.width), y0: Math.round(item.box[1] * page.height), x1: Math.round(item.box[2] * page.width), y1: Math.round(item.box[3] * page.height) } : null
                })) };
            } else {
                page.mode = 'text';
                if (ai?.error) toast(`KI nicht erreichbar (${ai.error}) – die App liest das Blatt selbst.`, 'info');
                if (typeof ReceiptReader === 'undefined' || !ReceiptReader.readSheet) throw new Error('Die Texterkennung ist nicht verfügbar.');
                result = await ReceiptReader.readSheet(page.blob, progress => { page.progress = progress; renderPageStatus(page); });
                // Das Blatt kann beim Zuschneiden kleiner geworden sein als das Foto der Texterkennung – Kästen passen zum gelesenen Bild.
                page.width = result.width || page.width; page.height = result.height || page.height;
            }
            page.receipts = [];
            for (const [index, found] of result.receipts.entries()) {
                const thumb = found.box ? await crop(page, found.box).catch(() => null) : null;
                page.receipts.push({ id: uid(), pos: index + 1, date: found.date || '', amount: found.amount ? Number(found.amount).toFixed(2) : '', place: found.place || '', note: found.note || '', kind: found.kind === 'Tanken' ? 'Tanken' : found.kind === 'Sonstiges' ? 'Sonstiges' : 'Parken', box: found.box, thumb, thumbUrl: thumb ? URL.createObjectURL(thumb) : '' });
            }
            page.status = 'fertig';
            if (!page.receipts.length) toast('Auf dieser Seite wurde kein Beleg erkannt. Du kannst Belege von Hand ergänzen – oder die Seite heller und gerade neu scannen.', 'info');
        } catch (error) {
            page.status = 'fehler';
            page.error = error?.message || 'Das Blatt konnte nicht gelesen werden.';
        }
        render();
    }

    function removePage(page) {
        pages = pages.filter(item => item !== page);
        if (page.url) URL.revokeObjectURL(page.url);
        page.receipts.forEach(item => { if (item.thumbUrl) URL.revokeObjectURL(item.thumbUrl); });
        render();
    }

    const allReceipts = () => pages.flatMap(page => page.receipts.map(item => ({ ...item, page })));
    const sumOf = list => list.reduce((total, item) => total + (Number(String(item.amount).replace(',', '.')) || 0), 0);

    function renderPageStatus(page) {
        const node = dialog?.querySelector(`[data-page="${page.id}"] .sheet-page-state`);
        if (node) node.textContent = page.status === 'läuft' ? (page.mode === 'ki' ? 'Die KI liest das Blatt in Kacheln: alle Belege, Datum und Bruttobetrag …' : `Seite wird gelesen … ${Math.round((page.progress || 0) * 100)} %`) : page.status === 'fehler' ? page.error : `${page.receipts.length} ${page.receipts.length === 1 ? 'Beleg' : 'Belege'} erkannt · zusammen ${money(sumOf(page.receipts))}${page.mode === 'ki' ? (page.calls > 1 ? ` · mit KI gelesen (${page.calls} Kacheln)` : ' · mit KI gelesen') : ''}`;
    }

    function render() {
        if (!dialog) return;
        const { el } = core();
        const list = dialog.querySelector('#sheetPages');
        list.replaceChildren();
        pages.forEach((page, index) => {
            const row = el('li', 'sheet-page');
            row.dataset.page = page.id;
            row.dataset.state = page.status;
            const thumb = el('span', 'sheet-page-thumb');
            if (page.url) { const img = el('img'); img.alt = `Seite ${index + 1}`; img.src = page.url; thumb.append(img); }
            const text = el('span', 'sheet-page-text');
            text.append(el('strong', '', `Seite ${index + 1}`), el('small', 'sheet-page-state', ''));
            const remove = el('button', 'button-quiet-danger sheet-page-remove', 'Entfernen');
            remove.type = 'button';
            remove.addEventListener('click', () => removePage(page));
            row.append(thumb, text, remove);
            list.append(row);
            renderPageStatus(page);
        });
        dialog.querySelector('#sheetPagesEmpty').hidden = pages.length > 0;
        // Belege: je Blatt die erkannten Belege, zum Prüfen und Ändern
        const box = dialog.querySelector('#sheetReceipts');
        box.replaceChildren();
        pages.forEach((page, pageIndex) => {
            if (page.status === 'läuft') return;
            const group = el('section', 'sheet-group');
            group.append(el('h3', 'sheet-group-title', `Seite ${pageIndex + 1} · ${page.receipts.length} ${page.receipts.length === 1 ? 'Beleg' : 'Belege'}`));
            page.receipts.forEach((item, index) => {
                const card = el('div', 'sheet-receipt');
                card.dataset.receipt = item.id;
                if (!item.amount || !item.date) card.dataset.check = 'ja';
                const head = el('div', 'sheet-receipt-head');
                const thumb = el('span', 'sheet-receipt-thumb');
                if (item.thumbUrl) { const img = el('img'); img.alt = `Beleg ${index + 1}`; img.src = item.thumbUrl; thumb.append(img); } else thumb.textContent = String(index + 1);
                const title = el('strong', '', `Beleg ${index + 1}${!item.amount || !item.date ? ' – bitte ergänzen' : ''}`);
                const remove = el('button', 'button-quiet-danger', 'Weg');
                remove.type = 'button';
                remove.title = 'Diesen Eintrag entfernen (zum Beispiel, wenn es kein Beleg ist)';
                remove.addEventListener('click', () => { page.receipts = page.receipts.filter(other => other !== item); render(); });
                head.append(thumb, title, remove);
                const fields = el('div', 'sheet-receipt-fields');
                const field = (label, key, type, attrs = {}) => {
                    const wrap = el('label', 'sheet-field');
                    wrap.append(el('span', '', label));
                    const input = el('input');
                    input.type = type;
                    Object.entries(attrs).forEach(([name, value]) => input.setAttribute(name, value));
                    input.value = item[key] || '';
                    input.dataset.field = key;
                    input.addEventListener('input', () => { item[key] = input.value; updateFooter(); });
                    input.addEventListener('change', () => { if (key === 'amount' && input.value) { const value = Number(String(input.value).replace(',', '.')); if (value > 0) { item.amount = value.toFixed(2); input.value = item.amount; } } card.dataset.check = (!item.amount || !item.date) ? 'ja' : ''; updateFooter(); });
                    wrap.append(input);
                    return wrap;
                };
                fields.append(field('Datum', 'date', 'date', { max: isoToday() }), field('Betrag €', 'amount', 'number', { inputmode: 'decimal', step: '0.01', min: '0.01', placeholder: '0,00' }), field('Ort', 'place', 'text', { maxlength: '120', placeholder: 'Parkhaus, Klinik' }));
                // Art: Parken oder Tanken (R118/R122 – beides auf einem Blatt)
                const kindWrap = el('label', 'sheet-field sheet-field-kind');
                kindWrap.append(el('span', '', 'Art'));
                const kindSelect = el('select');
                ['Parken', 'Tanken', 'Sonstiges'].forEach(value => { const option = el('option', '', value); option.value = value; kindSelect.append(option); });
                kindSelect.value = ['Parken', 'Tanken', 'Sonstiges'].includes(item.kind) ? item.kind : 'Parken';
                kindSelect.dataset.field = 'kind';
                kindSelect.addEventListener('change', () => { item.kind = kindSelect.value; });
                kindWrap.append(kindSelect);
                fields.append(kindWrap);
                card.append(head, fields);
                group.append(card);
            });
            const add = el('button', 'button-secondary sheet-add', 'Beleg auf dieser Seite von Hand ergänzen');
            add.type = 'button';
            add.addEventListener('click', () => { page.receipts.push({ id: uid(), pos: page.receipts.length + 1, date: '', amount: '', place: '', note: '', kind: 'Parken', box: null, thumb: null, thumbUrl: '' }); render(); dialog.querySelector(`[data-receipt="${page.receipts.at(-1).id}"] input[data-field="date"]`)?.focus(); });
            group.append(add);
            box.append(group);
        });
        updateFooter();
    }

    function updateFooter() {
        if (!dialog) return;
        const list = allReceipts();
        // Liegen alle erkannten Belege in einem anderen wählbaren Monat, wird der Monat passend gesetzt.
        const dated = list.map(item => String(item.date || '').slice(0, 7)).filter(Boolean);
        const select = dialog.querySelector('#sheetMonth');
        if (select && dated.length && dated.every(value => value === dated[0]) && dated[0] !== select.value && [...select.options].some(option => option.value === dated[0])) { select.value = dated[0]; monthValue = dated[0]; }
        const ready = list.filter(item => item.amount && item.date);
        dialog.querySelector('#sheetSum').textContent = list.length ? `${list.length} ${list.length === 1 ? 'Beleg' : 'Belege'} · zusammen ${money(sumOf(list))}${ready.length < list.length ? ` · ${list.length - ready.length} noch ohne Datum oder Betrag` : ''}` : 'Noch kein Beleg.';
        dialog.querySelector('#sheetSubmit').disabled = busy || !pages.length || pages.some(page => page.status === 'läuft') || !list.length || ready.length < list.length;
    }

    async function submit() {
        const { client, profile, toast, el } = core();
        const me = profile();
        const status = dialog.querySelector('#sheetStatus');
        const button = dialog.querySelector('#sheetSubmit');
        const list = allReceipts();
        if (!list.length) return;
        busy = true; button.disabled = true;
        try {
            const folder = me.id;
            const usable = pages.filter(page => page.status !== 'läuft' && page.blob);
            let pos = 0;
            for (const [index, page] of usable.entries()) {
                status.textContent = `Seite ${index + 1} von ${usable.length} wird gespeichert …`;
                // Das Blatt als PDF (eine Seite) – das Original für die Buchhaltung
                let path = '';
                try {
                    const pdf = await DocPdf.build({ pages: [{ blob: page.blob, width: page.width, height: page.height, words: [] }], title: `Belegblatt ${monthValue} · Seite ${index + 1}`, subject: `Parkbelege ${monthValue}`, author: me.full_name || '', keywords: ['Belegblatt', monthValue] });
                    path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}-belegblatt-${index + 1}.pdf`;
                    const upload = await client.storage.from('schaeden').upload(path, pdf, { contentType: 'application/pdf' });
                    if (upload.error) throw upload.error;
                } catch (pdfError) {
                    path = await TerminCloud.uploadPhoto(new File([page.blob], 'belegblatt.jpg', { type: 'image/jpeg' }), folder);
                }
                const sheet = await client.from('tt_receipt_sheets').insert({ profile_id: me.id, person_name: me.full_name || me.email || '', month: monthValue, page: index + 1, file_path: path, receipts_count: page.receipts.length }).select('id').single();
                if (sheet.error) throw sheet.error;
                for (const [receiptIndex, item] of page.receipts.entries()) {
                    status.textContent = `Seite ${index + 1}: Beleg ${receiptIndex + 1} von ${page.receipts.length} wird gespeichert …`;
                    pos += 1;
                    let photoPath = path;
                    if (item.thumb) { try { photoPath = await TerminCloud.uploadPhoto(new File([item.thumb], 'beleg.jpg', { type: 'image/jpeg' }), folder); } catch (error) { photoPath = path; } }
                    const amount = Number(String(item.amount).replace(',', '.'));
                    const { error } = await client.from('tt_receipts').insert({
                        person_name: me.full_name || me.email, profile_id: me.id, date: item.date, place: String(item.place || '').trim() || 'Parkbeleg', amount,
                        kind: item.kind || 'Parken', proof: item.kind === 'Tanken' ? 'Quittung' : 'Parkbeleg', note: [item.note, `Belegblatt ${index + 1}, Nr. ${receiptIndex + 1}`].filter(Boolean).join(' · '),
                        photo_path: photoPath, status: 'eingereicht', source: 'belegblatt', sheet_id: sheet.data.id, sheet_pos: receiptIndex + 1
                    });
                    if (error) throw error;
                }
            }
            status.textContent = '';
            toast(`${list.length} ${list.length === 1 ? 'Beleg' : 'Belege'} auf ${usable.length} ${usable.length === 1 ? 'Blatt' : 'Blättern'} eingereicht. Danke! Die Blätter bitte aufheben, bis die Abrechnung durch ist.`, 'success');
            pages.forEach(page => { if (page.url) URL.revokeObjectURL(page.url); });
            pages = [];
            dialog.close();
            core().refreshReceipts?.();
        } catch (error) {
            status.textContent = missing(error) ? 'Das Belegblatt ist in der Datenbank noch nicht eingerichtet (Update 66). Bitte sag der Einsatzleitung Bescheid – oder reiche die Belege einzeln ein.' : (TerminCloud.germanError?.(error) || error.message || 'Das Speichern hat nicht geklappt.');
        } finally { busy = false; updateFooter(); }
    }

    function open() {
        const { el, toast } = core();
        if (dialog) { dialog.close(); }
        dialog = el('dialog', 'confirm-dialog sheet-dialog');
        dialog.id = 'sheetDialog';
        dialog.setAttribute('aria-labelledby', 'sheetTitle');
        const head = el('div', 'sheet-head');
        const title = el('h2', '', 'Belegblatt scannen'); title.id = 'sheetTitle';
        const close = el('button', 'button-secondary', 'Schließen'); close.type = 'button';
        head.append(title, close);
        const hint = el('p', 'field-hint sheet-hint', 'So geht es: Alle Park- und Tankbelege des Monats im Original auf weiße DIN-A4-Blätter kleben – nebeneinander und untereinander, nicht überlappend, Schrift nach oben, Seite 1, 2, 3 … Dann jede Seite einmal scannen – bei gutem Licht, gerade von oben, scharf. Die App findet die Belege darauf und listet sie auf; die Seiten bleiben als Original gespeichert, damit die Buchhaltung sie ausdrucken kann. Die Blätter bitte aufheben.');
        const monthLabel = el('label', 'field-label', 'Für welchen Monat?'); monthLabel.htmlFor = 'sheetMonth';
        const month = el('select'); month.id = 'sheetMonth';
        months().forEach(item => { const option = el('option', '', item.label); option.value = item.value; month.append(option); });
        // In den ersten Tagen eines Monats geht es fast immer um den Vormonat (Monatsprüfung, Frist) – der ist dann vorgewählt.
        if (new Date().getDate() <= 10 && month.options.length > 1) month.value = month.options[1].value;
        monthValue = month.value;
        month.addEventListener('change', () => { monthValue = month.value; });
        const capture = el('div', 'doc-capture sheet-capture');
        const scan = el('button', 'button-primary big-button doc-capture-button'); scan.type = 'button'; scan.id = 'sheetScan';
        scan.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M4 9h16M4 15h16"/></svg><span>Seite scannen</span>';
        const gallery = el('label', 'button-secondary doc-gallery-button', 'Fotos aus der Galerie wählen'); gallery.htmlFor = 'sheetPhotos';
        const input = el('input'); input.type = 'file'; input.accept = 'image/*'; input.multiple = true; input.id = 'sheetPhotos'; input.className = 'visually-hidden';
        capture.append(scan, gallery, input);
        const pagesTitle = el('span', 'field-label', 'Gescannte Seiten');
        const pageList = el('ul', 'sheet-pages'); pageList.id = 'sheetPages';
        const empty = el('p', 'field-hint', 'Noch keine Seite gescannt.'); empty.id = 'sheetPagesEmpty';
        const receiptsTitle = el('span', 'field-label', 'Erkannte Belege – bitte prüfen');
        const receipts = el('div', 'sheet-receipts'); receipts.id = 'sheetReceipts';
        const foot = el('div', 'sheet-foot');
        const sum = el('p', 'sheet-sum', 'Noch kein Beleg.'); sum.id = 'sheetSum';
        const status = el('p', 'gate-sheet-status'); status.id = 'sheetStatus'; status.setAttribute('role', 'alert');
        const bar = el('div', 'modal-buttons');
        const submitButton = el('button', 'button-primary', 'Alle Belege einreichen'); submitButton.type = 'button'; submitButton.id = 'sheetSubmit'; submitButton.disabled = true;
        bar.append(submitButton);
        foot.append(sum, status, bar);
        dialog.append(head, hint, monthLabel, month, capture, pagesTitle, pageList, empty, receiptsTitle, receipts, foot);
        document.body.append(dialog);
        close.addEventListener('click', () => dialog.close());
        dialog.addEventListener('close', () => { dialog.remove(); dialog = null; });
        dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
        scan.addEventListener('click', async () => {
            if (!window.ScanCam?.supported()) { input.click(); return; }
            const result = await ScanCam.open({ title: 'Belegblatt scannen', shape: 'blatt', count: pages.length, onCapture: (file, info) => addPage(file, info?.result) });
            if (result.reason === 'galerie') input.click();
            else if (result.reason === 'fehler') { toast(`${result.error || 'Die Kamera konnte nicht gestartet werden.'}${ScanCam.denied?.(result.error) ? '' : ' Wähle die Fotos aus der Galerie.'}`, 'info'); if (ScanCam.denied?.(result.error)) ScanCam.nativeCapture(input); else input.click(); }
        });
        input.addEventListener('change', async () => { const files = [...(input.files || [])]; input.value = ''; for (const file of files) await addPage(file); });
        submitButton.addEventListener('click', submit);
        dialog.showModal();
        render();
    }

    function mount() {
        const { el } = core();
        const summary = document.getElementById('receiptsSummary');
        const single = document.querySelector('[data-panel~="receiptsHome"] [data-go="receipts"]');
        if (!summary || !single || document.getElementById('sheetOpen')) return;
        const box = el('div', 'sheet-open-box');
        const button = el('button', 'button-primary big-button sheet-open-button'); button.type = 'button'; button.id = 'sheetOpen';
        button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="M8 8h8M8 12h8M8 16h5"/></svg><span>Belegblatt scannen (Park- und Tankbelege)</span>';
        button.addEventListener('click', open);
        // R118: Belege nur noch über das Belegblatt – kein einzelner Upload mehr (für alle, Park- und Tankbelege).
        const note = el('p', 'field-hint', 'Alle Park- und Tankbelege des Monats auf weißes Papier kleben (Seite 1, 2, 3 …) und hier einmal scannen – nicht jeden Beleg einzeln. Die Seiten bleiben als Original gespeichert.');
        box.append(button, note);
        single.hidden = true;
        single.before(box);
    }
    const start = () => { if (core()) mount(); };
    if (window.PortalCore) start(); else window.addEventListener('portalcore-ready', start, { once: true });
    window.PortalSheets = { open, pages: () => pages, addPage, split: (...args) => (typeof ReceiptReader !== 'undefined' ? ReceiptReader.splitSheet(...args) : []) };
})();
