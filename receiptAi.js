// R127: Belegblatt gründlich lesen – gemeinsam für Portal (portalSheets.js) und Büro (officeSheets.js).
// Ein ganzes DIN-A4-Blatt mit vielen kleinen Parkscheinen ist für die KI im Ganzen zu klein (die Bild-KI arbeitet mit etwa
// 1,2 Megapixel). Deshalb wird ein großes Foto in Kacheln (2 × 2, mit Überlappung) jeweils in voller Schärfe gelesen; die Kopfzeile
// (Name, Monat) steht in den oberen Kacheln. Die Ergebnisse werden zusammengeführt: Belege, die in zwei Kacheln gefunden wurden,
// zählen nur einmal (gleiche Lage oder gleicher Betrag + Datum). Kleine Fotos gehen als ein Bild (ein Aufruf).
// Dazu PDF-Dateien: jede Seite wird zu einem Blatt-Bild (pdf.js liegt beim Programm unter vendor/pdfjs).
(function () {
    const MAX_SIDE = 1568;            // mehr Pixel bringen der Bild-KI nichts
    // Sparmodus (R128): 2 × 2 Kacheln statt „ganz + 6 Kacheln“ – 4 Aufrufe je Blatt; die Kopfzeile (Name, Monat) liest die KI in
    // den oberen Kacheln. Kleine Fotos (unter 2200 px) gehen weiter als ein einziges Bild.
    const TILE_COLS = 2, TILE_ROWS = 2, OVERLAP = 0.12, TILE_FROM = 2200;
    const PARALLEL = 4;

    const loadImage = url => new Promise((resolve, reject) => { const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('Das Foto konnte nicht geöffnet werden. HEIC-Fotos vom iPhone bitte als JPEG senden (Einstellungen → Kamera → Formate → „Maximale Kompatibilität“) oder das Blatt als PDF hochladen.')); img.src = url; });
    const toDataUrl = (image, sx, sy, sw, sh) => {
        const scale = Math.min(1, MAX_SIDE / Math.max(sw, sh));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(sw * scale)); canvas.height = Math.max(1, Math.round(sh * scale));
        canvas.getContext('2d').drawImage(image, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.86);
    };
    const call = async dataUrl => {
        if (typeof TerminCloud === 'undefined' || !TerminCloud.callFunction) return { configured: false };
        const answer = await TerminCloud.callFunction({ action: 'receiptSheet', image: dataUrl });
        if (!answer.ok) return { configured: true, error: answer.reason || 'keine Antwort' };
        return answer.data || { configured: true, receipts: [] };
    };
    const num = value => { const n = Number(String(value ?? '').replace(',', '.')); return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0; };
    // Lage in Blatt-Pixeln aus einer Antwort (Anteile 0…1 bezogen auf den gesendeten Ausschnitt)
    const toPage = (box, part) => (Array.isArray(box) && box.length === 4 ? { x0: part.sx + box[0] * part.sw, y0: part.sy + box[1] * part.sh, x1: part.sx + box[2] * part.sw, y1: part.sy + box[3] * part.sh } : null);
    const overlap = (a, b) => {
        if (!a || !b) return 0;
        const w = Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)), h = Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
        const inter = w * h; const smaller = Math.min((a.x1 - a.x0) * (a.y1 - a.y0), (b.x1 - b.x0) * (b.y1 - b.y0)) || 1;
        return inter / smaller;
    };
    const same = (a, b) => overlap(a.box, b.box) > 0.45 || (a.amount && a.date && a.amount === b.amount && a.date === b.date && (!a.box || !b.box || overlap(a.box, b.box) > 0.05));
    const run = async (tasks, limit) => { const out = []; let next = 0; const worker = async () => { while (next < tasks.length) { const index = next++; out[index] = await tasks[index]().catch(error => ({ configured: true, error: error?.message || 'Fehler' })); } }; await Promise.all(Array.from({ length: Math.min(limit, tasks.length) }, worker)); return out; };

    // page: { url, width, height } → { configured, error?, receipts: [{ date, amount, place, kind, box:{x0,y0,x1,y1}|null, confidence, source }], person, month, calls, notes }
    async function read(page, options = {}) {
        const image = await loadImage(page.url);
        const W = image.naturalWidth, H = image.naturalHeight;
        const whole = { sx: 0, sy: 0, sw: W, sh: H, kind: 'ganz' };
        const parts = [];
        // Kacheln nur, wenn das Blatt groß genug ist, dass sie mehr Schärfe bringen – sonst das ganze Blatt als ein Bild
        if (options.tiles !== false && Math.max(W, H) > TILE_FROM) {
            const tw = W / TILE_COLS, th = H / TILE_ROWS;
            for (let row = 0; row < TILE_ROWS; row += 1) for (let col = 0; col < TILE_COLS; col += 1) {
                const sx = Math.max(0, Math.round(col * tw - tw * OVERLAP)), sy = Math.max(0, Math.round(row * th - th * OVERLAP));
                const ex = Math.min(W, Math.round((col + 1) * tw + tw * OVERLAP)), ey = Math.min(H, Math.round((row + 1) * th + th * OVERLAP));
                parts.push({ sx, sy, sw: ex - sx, sh: ey - sy, kind: 'kachel' });
            }
        } else parts.push(whole);
        const answers = await run(parts.map(part => () => call(toDataUrl(image, part.sx, part.sy, part.sw, part.sh))), PARALLEL);
        const first = answers[0] || {};
        if (first.configured === false) return { configured: false, receipts: [], person: '', month: '', calls: parts.length };
        const good = answers.filter(answer => answer && answer.configured !== false && !answer.error);
        if (!good.length) return { configured: true, error: first.error || answers.find(answer => answer?.error)?.error || 'keine Antwort', receipts: [], person: '', month: '', calls: parts.length };
        // Zusammenführen: Kacheln zuerst (schärfer), dann das ganze Blatt für alles, was die Kacheln nicht hatten.
        const found = [];
        const ordered = parts.map((part, index) => ({ part, answer: answers[index] })).filter(item => item.answer && !item.answer.error && item.answer.configured !== false).sort((a, b) => (a.part.kind === 'kachel' ? 0 : 1) - (b.part.kind === 'kachel' ? 0 : 1));
        ordered.forEach(({ part, answer }) => (answer.receipts || []).forEach(item => {
            const box = toPage(item.box, part);
            // Belege, die am Rand einer Kachel abgeschnitten sind, bringt eine Nachbarkachel vollständig – abgeschnittene (Rand berührt) gelten weniger.
            const cut = part.kind === 'kachel' && box && (box.x0 <= part.sx + 2 && part.sx > 0 || box.y0 <= part.sy + 2 && part.sy > 0 || box.x1 >= part.sx + part.sw - 2 && part.sx + part.sw < W || box.y1 >= part.sy + part.sh - 2 && part.sy + part.sh < H);
            const entry = { date: item.date || '', amount: num(item.amount), place: String(item.place || '').trim(), kind: item.kind || 'Parken', box, confidence: (Number(item.confidence) || 0.5) * (cut ? 0.6 : 1) * (part.kind === 'kachel' ? 1 : 0.9), source: part.kind };
            const twin = found.find(other => same(other, entry));
            if (!twin) { found.push(entry); return; }
            // Der sicherere Fund gewinnt; fehlende Felder werden ergänzt.
            const keep = twin.confidence >= entry.confidence ? twin : entry; const drop = keep === twin ? entry : twin;
            ['date', 'amount', 'place'].forEach(key => { if (!keep[key] && drop[key]) keep[key] = drop[key]; });
            if (!keep.box && drop.box) keep.box = drop.box;
            if (keep !== twin) found[found.indexOf(twin)] = keep;
        }));
        found.sort((a, b) => (a.box && b.box ? (Math.round(a.box.y0 / (H / 12)) - Math.round(b.box.y0 / (H / 12))) || (a.box.x0 - b.box.x0) : 0));
        return { configured: true, receipts: found, person: good.map(answer => answer.person).find(Boolean) || '', month: good.map(answer => answer.month).find(Boolean) || '', calls: parts.length, tiled: parts[0].kind === 'kachel', notes: first.notes || '' };
    }

    // ---------- PDF → Blatt-Bilder ----------
    let pdfLib = null;
    const absolute = path => new URL(path, document.baseURI).href;
    const isPdf = file => /pdf$/i.test(file.type || '') || /\.pdf$/i.test(file.name || '');
    function loadPdf() {
        if (!pdfLib) pdfLib = import(absolute('vendor/pdfjs/pdf.min.js')).then(lib => { lib.GlobalWorkerOptions.workerSrc = absolute('vendor/pdfjs/pdf.worker.min.js'); return lib; }).catch(error => { pdfLib = null; throw new Error(`Die PDF-Anzeige konnte nicht geladen werden (${error.message || error}).`); });
        return pdfLib;
    }
    // Liefert je Seite { blob (JPEG), width, height, name }
    async function pdfPages(file, options = {}) {
        const lib = await loadPdf();
        const doc = await lib.getDocument({ data: await file.arrayBuffer(), wasmUrl: absolute('vendor/pdfjs/wasm/'), standardFontDataUrl: absolute('vendor/pdfjs/standard_fonts/'), isEvalSupported: false }).promise;
        const pages = [];
        const max = Math.min(doc.numPages, options.maxPages || 20);
        for (let number = 1; number <= max; number += 1) {
            const page = await doc.getPage(number);
            const base = page.getViewport({ scale: 1 });
            const scale = Math.min(4, (options.longSide || 3000) / Math.max(base.width, base.height));
            const viewport = page.getViewport({ scale });
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
            const context = canvas.getContext('2d');
            context.fillStyle = '#fff'; context.fillRect(0, 0, canvas.width, canvas.height);
            await page.render({ canvasContext: context, viewport }).promise;
            const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.9));
            pages.push({ blob, width: canvas.width, height: canvas.height, name: `${(file.name || 'blatt').replace(/\.pdf$/i, '')}-${number}.jpg` });
            page.cleanup?.();
        }
        try { await doc.destroy(); } catch (error) { /* schon zu */ }
        return pages;
    }

    window.ReceiptAi = { read, pdfPages, isPdf, loadImage, MAX_SIDE };
})();
