// Liest Park- und Tankbelege aus einem Foto (kostenlos, direkt auf dem Handy – das Foto wird dafür nirgends hingeschickt).
// Die Texterkennung (Tesseract) wird erst geladen, wenn wirklich ein Foto gewählt wurde.
// Das Ergebnis ist immer nur ein Vorschlag: Die Person prüft Betrag, Datum und Ort vor dem Einreichen.
const ReceiptReader = (() => {
    const LIBRARY = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    let libraryPromise = null;

    function loadLibrary() {
        if (window.Tesseract) return Promise.resolve(window.Tesseract);
        if (!libraryPromise) {
            libraryPromise = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = LIBRARY;
                script.onload = () => window.Tesseract ? resolve(window.Tesseract) : reject(new Error('Texterkennung nicht verfügbar'));
                script.onerror = () => { libraryPromise = null; reject(new Error('Texterkennung konnte nicht geladen werden')); };
                document.head.append(script);
            });
        }
        return libraryPromise;
    }

    const toNumber = text => Number(String(text).replace(/\s/g, '').replace(/\.(?=\d{3}\b)/g, '').replace(',', '.'));
    const AMOUNT = /(?<![\d.,\/-])(\d{1,4}(?:[.,]\d{3})*[.,]\d{2})(?![.,\/-]?\d)/g;
    const TOTAL_WORDS = /(summe|gesamt|betrag|total|zu\s*zahlen|zahlbetrag|bezahlt|endbetrag|parkgeb|geb[üu]hr|entgelt|brutto|\beur\b|€)/i;
    const NOT_TOTAL = /(mwst|ust|steuer|netto|r[üu]ckgeld|gegeben|wechselgeld|liter|€\s*\/|\/\s*l\b|preis\s*\/)/i;
    const NOT_PLACE = /(beleg|quittung|rechnung|\bbon\b|\bkasse|datum|uhrzeit|summe|gesamt|betrag|mwst|\bust\b|steuer|\btel\b|\bfax\b|www\.|http|danke|kartenzahlung|girocard|\bvisa\b|mastercard|terminal|ta-?nr|trace|r[üu]ckgeld|gegeben|\beur\b|€|\d[.,]\d{2})/i;

    // Wandelt erkannten Text in Vorschläge um. today: 'JJJJ-MM-TT' (Datum darf nicht in der Zukunft liegen).
    function parse(text, today) {
        const lines = String(text || '').split(/\r?\n/).map(line => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
        const result = { amount: null, date: '', place: '', kind: '', note: '' };

        // Betrag: zuerst Zeilen mit „Summe“, „Betrag“, „EUR“ …, sonst der größte Betrag auf dem Beleg.
        const candidates = [];
        lines.forEach((line, index) => {
            for (const match of line.matchAll(AMOUNT)) {
                const value = toNumber(match[1]);
                if (!(value > 0) || value >= 2000) continue;
                let score = 0;
                if (TOTAL_WORDS.test(line)) score += 3;
                if (index > 0 && TOTAL_WORDS.test(lines[index - 1]) && !/\d[.,]\d{2}/.test(lines[index - 1])) score += 2;
                if (/(summe|gesamt|zu\s*zahlen|zahlbetrag|endbetrag|total)/i.test(line)) score += 3;
                if (NOT_TOTAL.test(line)) score -= 4;
                candidates.push({ value, score });
            }
        });
        if (candidates.length) {
            candidates.sort((left, right) => right.score - left.score || right.value - left.value);
            result.amount = Math.round(candidates[0].value * 100) / 100;
        }

        // Datum: TT.MM.JJJJ, TT.MM.JJ oder JJJJ-MM-TT – nicht in der Zukunft, höchstens ein Jahr alt.
        // „Heute“ nach der Uhr des Handys (nicht nach Weltzeit – sonst gälte ein Beleg von kurz nach Mitternacht als „in der Zukunft“).
        const now = new Date();
        const limit = today || `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const oldest = `${Number(limit.slice(0, 4)) - 1}${limit.slice(4)}`;
        const dates = [];
        const joined = lines.join('\n');
        for (const match of joined.matchAll(/(?<!\d)(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{4}|\d{2})(?!\d)/g)) {
            const year = match[3].length === 2 ? `20${match[3]}` : match[3];
            dates.push(`${year}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`);
        }
        for (const match of joined.matchAll(/(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/g)) dates.push(`${match[1]}-${match[2]}-${match[3]}`);
        const valid = dates.filter(iso => {
            const [year, month, day] = iso.split('-').map(Number);
            const date = new Date(year, month - 1, day);
            return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day && iso <= limit && iso >= oldest;
        });
        if (valid.length) result.date = valid.sort().at(-1);

        // Art: Tankstelle oder Parken?
        if (/(tankstelle|diesel|super\s?e?\d*|benzin|kraftstoff|liter|\baral\b|\bshell\b|\besso\b|\bjet\b|totalenergies|zapfs[äa]ule)/i.test(joined)) result.kind = 'Tanken';
        else if (/(park|tiefgarage|garage|einfahrt|ausfahrt|stellplatz|apcoa|contipark|q-?park)/i.test(joined)) result.kind = 'Parken';

        // Ort: die erste Zeile, die wie ein Name aussieht (meist steht der Betreiber ganz oben).
        const place = lines.slice(0, 8).find(line => {
            const letters = (line.match(/\p{L}/gu) || []).length;
            return letters >= 5 && letters / line.length > 0.55 && !NOT_PLACE.test(line);
        });
        if (place) result.place = place.replace(/[|_*#~]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

        // Parkdauer als Bemerkung: zwei Uhrzeiten auf dem Beleg.
        const times = [...new Set([...joined.matchAll(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/g)].map(match => `${match[1].padStart(2, '0')}:${match[2]}`))];
        if (result.kind !== 'Tanken' && times.length >= 2) result.note = `${times[0]}–${times[1]} Uhr`;
        return result;
    }

    // Liest das Foto. onProgress(0…1) meldet den Fortschritt. Wirft einen Fehler, wenn nichts erkannt werden kann.
    async function read(file, onProgress) {
        const Tesseract = await loadLibrary();
        const worker = await Tesseract.createWorker('deu', 1, {
            logger: message => { if (message.status === 'recognizing text' && typeof onProgress === 'function') onProgress(message.progress || 0); }
        });
        try {
            const { data } = await worker.recognize(file);
            return { text: data?.text || '', ...parse(data?.text || '', new Date().toLocaleDateString('sv-SE')) };
        } finally {
            await worker.terminate();
        }
    }

    // ---------- Belegblatt (R110): mehrere Belege auf einem weißen Blatt ----------
    // Die Texterkennung liefert Zeilen mit Position. Zeilen, die nah beieinander liegen, gehören zu demselben Beleg:
    // untereinander (kleiner Abstand, überlappend in der Breite) oder nebeneinander in derselben Zeile. So wird jeder
    // aufgeklebte Beleg zu einem Haufen Zeilen – und jeder Haufen wird wie ein einzelner Beleg gelesen (parse).
    function splitSheet(lines, width, height) {
        const rows = (lines || []).filter(line => line && line.text && /[\p{L}\d]{2}/u.test(line.text) && line.x1 > line.x0 && line.y1 > line.y0)
            .map(line => ({ ...line, text: String(line.text).replace(/\s+/g, ' ').trim() }));
        if (!rows.length) return [];
        const heights = rows.map(line => line.y1 - line.y0).sort((a, b) => a - b);
        const H = Math.max(8, heights[Math.floor(heights.length / 2)]);
        const parent = rows.map((_, index) => index);
        const find = index => (parent[index] === index ? index : (parent[index] = find(parent[index])));
        const join = (a, b) => { parent[find(a)] = find(b); };
        const xOverlap = (a, b) => Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        const yOverlap = (a, b) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
        for (let i = 0; i < rows.length; i++) {
            for (let j = i + 1; j < rows.length; j++) {
                const a = rows[i], b = rows[j];
                const vGap = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);     // negativ = überlappend
                const hGap = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
                const under = vGap < 1.8 * H && xOverlap(a, b) > -0.6 * H;      // untereinander, (fast) in derselben Spalte
                const beside = yOverlap(a, b) > 0.3 * H && hGap < 2.2 * H;      // nebeneinander in derselben Zeile
                if (under || beside) join(i, j);
            }
        }
        const groups = new Map();
        rows.forEach((line, index) => { const root = find(index); if (!groups.has(root)) groups.set(root, []); groups.get(root).push(line); });
        const boxOf = list => ({ x0: Math.min(...list.map(l => l.x0)), y0: Math.min(...list.map(l => l.y0)), x1: Math.max(...list.map(l => l.x1)), y1: Math.max(...list.map(l => l.y1)) });
        // Zweiter Durchgang: Haufen, deren Kästen sich (leicht vergrößert) berühren, werden eins.
        let clusters = [...groups.values()].map(list => ({ lines: list, box: boxOf(list) }));
        let merged = true;
        while (merged && clusters.length > 1) {
            merged = false;
            outer: for (let i = 0; i < clusters.length; i++) {
                for (let j = i + 1; j < clusters.length; j++) {
                    const a = clusters[i].box, b = clusters[j].box, pad = 1.2 * H;
                    const touch = a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;
                    if (!touch) continue;
                    clusters[i] = { lines: clusters[i].lines.concat(clusters[j].lines), box: boxOf(clusters[i].lines.concat(clusters[j].lines)) };
                    clusters.splice(j, 1);
                    merged = true;
                    break outer;
                }
            }
        }
        const today = new Date().toLocaleDateString('sv-SE');
        const padX = Math.round((width || 1000) * 0.025), padY = Math.round((height || 1400) * 0.015);
        return clusters.map(cluster => {
            const ordered = cluster.lines.sort((a, b) => (a.y0 - b.y0) || (a.x0 - b.x0));
            const text = ordered.map(line => line.text).join('\n');
            const found = parse(text, today);
            const box = { x0: Math.max(0, cluster.box.x0 - padX), y0: Math.max(0, cluster.box.y0 - padY), x1: Math.min(width || Infinity, cluster.box.x1 + padX), y1: Math.min(height || Infinity, cluster.box.y1 + padY) };
            return { ...found, text, lines: ordered.length, box };
        })
            // Nur Haufen, die wie ein Beleg aussehen: ein Betrag oder ein Datum – oder genug Text, dass man ihn von Hand ergänzt.
            .filter(item => item.amount || item.date || item.lines >= 4)
            .sort((a, b) => (a.box.y0 - b.box.y0) || (a.box.x0 - b.box.x0));
    }

    // Ein ganzes Blatt lesen: Zeilen mit Position, Belege daraus zusammensetzen. onProgress(0…1).
    async function readSheet(file, onProgress) {
        const Tesseract = await loadLibrary();
        const worker = await Tesseract.createWorker('deu', 1, {
            logger: message => { if (message.status === 'recognizing text' && typeof onProgress === 'function') onProgress(message.progress || 0); }
        });
        try {
            const { data } = await worker.recognize(file);
            const lines = (data?.lines || []).filter(line => line?.text && line.bbox).map(line => ({ text: line.text, x0: line.bbox.x0, y0: line.bbox.y0, x1: line.bbox.x1, y1: line.bbox.y1 }));
            const size = await new Promise(resolve => { const image = new Image(); image.onload = () => resolve([image.naturalWidth, image.naturalHeight]); image.onerror = () => resolve([0, 0]); image.src = URL.createObjectURL(file); });
            return { text: data?.text || '', lines, width: size[0], height: size[1], receipts: splitSheet(lines, size[0], size[1]) };
        } finally {
            await worker.terminate();
        }
    }

    return { read, parse, readSheet, splitSheet };
})();
if (typeof module !== 'undefined') module.exports = ReceiptReader;
