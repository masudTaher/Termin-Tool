// Excel der Monatsabrechnung (R117): nur noch die Endliste und je Person eine Parkbelege-Vorlage – frisch erzeugt,
// so viele Zeilen wie Personen, Spalten so breit wie der längste Name, Platz für die Unterschrift mit dem Namen der
// Bearbeiterin / des Bearbeiters. Formeln rechnen in Excel weiter (Salary, Total, Summen).
// Ohne Fremdbibliothek: Die .xlsx-Datei ist ein ZIP-Archiv mit XML-Dateien.
const XlsxEndliste = (() => {
    'use strict';

    // ---------- ZIP schreiben ----------
    const CRC_TABLE = (() => {
        const table = new Int32Array(256);
        for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c; }
        return table;
    })();
    const crc32 = bytes => { let crc = -1; for (let i = 0; i < bytes.length; i++) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8); return (crc ^ -1) >>> 0; };
    async function pipe(bytes, stream) { const response = new Response(new Blob([bytes]).stream().pipeThrough(stream)); return new Uint8Array(await response.arrayBuffer()); }
    const canStream = name => { try { return typeof CompressionStream === 'function' && Boolean(new CompressionStream(name)); } catch (error) { return false; } };
    async function zip(entries) {
        const encoder = new TextEncoder();
        const deflate = canStream('deflate-raw');
        const parts = []; const directory = [];
        let offset = 0;
        for (const [name, raw] of entries) {
            const data = raw instanceof Uint8Array ? raw : encoder.encode(raw);
            const nameBytes = encoder.encode(name);
            const crc = crc32(data);
            let body = data; let method = 0;
            if (deflate && data.length > 64) { const packed = await pipe(data, new CompressionStream('deflate-raw')); if (packed.length < data.length) { body = packed; method = 8; } }
            const header = new DataView(new ArrayBuffer(30));
            header.setUint32(0, 0x04034b50, true); header.setUint16(4, 20, true); header.setUint16(6, 0x0800, true); header.setUint16(8, method, true);
            header.setUint16(10, 0, true); header.setUint16(12, 0x21, true); header.setUint32(14, crc, true); header.setUint32(18, body.length, true); header.setUint32(22, data.length, true);
            header.setUint16(26, nameBytes.length, true); header.setUint16(28, 0, true);
            parts.push(new Uint8Array(header.buffer), nameBytes, body);
            const central = new DataView(new ArrayBuffer(46));
            central.setUint32(0, 0x02014b50, true); central.setUint16(4, 20, true); central.setUint16(6, 20, true); central.setUint16(8, 0x0800, true); central.setUint16(10, method, true);
            central.setUint16(12, 0, true); central.setUint16(14, 0x21, true); central.setUint32(16, crc, true); central.setUint32(20, body.length, true); central.setUint32(24, data.length, true);
            central.setUint16(28, nameBytes.length, true); central.setUint32(42, offset, true);
            directory.push(new Uint8Array(central.buffer), nameBytes);
            offset += 30 + nameBytes.length + body.length;
        }
        const directorySize = directory.reduce((sum, part) => sum + part.length, 0);
        const end = new DataView(new ArrayBuffer(22));
        end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.size, true); end.setUint16(10, entries.size, true); end.setUint32(12, directorySize, true); end.setUint32(16, offset, true);
        return new Blob([...parts, ...directory, new Uint8Array(end.buffer)], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    }

    // ---------- Zellen ----------
    const esc = text => String(text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
    const col = index => { let name = ''; let n = index; while (n > 0) { const rest = (n - 1) % 26; name = String.fromCharCode(65 + rest) + name; n = Math.floor((n - 1) / 26); } return name; };
    const serial = iso => { const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); if (!match) return null; return Math.round((Date.UTC(+match[1], +match[2] - 1, +match[3]) - Date.UTC(1899, 11, 30)) / 86400000); };
    // Formate (cellXfs): 0 normal · 1 Titel · 2 Untertitel · 3 Kopf · 4 Text · 5 Zahl · 6 Euro · 7 Euro fett (Summe) · 8 Text fett
    //                    9 Datum · 10 Hinweis klein · 11 Beschriftung fett · 12 Zahl fett (Summe) · 13 Text zentriert · 14 Unterschriftslinie
    const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="#,##0.00\\ &quot;€&quot;"/><numFmt numFmtId="165" formatCode="DD.MM.YYYY"/></numFmts>
<fonts count="6"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF555555"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><i/><sz val="9"/><color rgb="FF666666"/><name val="Calibri"/></font><font><b/><sz val="12"/><name val="Calibri"/></font></fonts>
<fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFDCE6F1"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFF2F2F2"/><bgColor indexed="64"/></patternFill></fill></fills>
<borders count="3"><border><left/><right/><top/><bottom/><diagonal/></border><border><left style="thin"><color rgb="FF999999"/></left><right style="thin"><color rgb="FF999999"/></right><top style="thin"><color rgb="FF999999"/></top><bottom style="thin"><color rgb="FF999999"/></bottom><diagonal/></border><border><left/><right/><top/><bottom style="thin"><color rgb="FF333333"/></bottom><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="15">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="1" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="164" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="0" fontId="3" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="1" fontId="3" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="2" xfId="0" applyFont="1" applyBorder="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Standard" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
    const S = { title: 1, sub: 2, head: 3, text: 4, int: 5, euro: 6, euroSum: 7, textSum: 8, date: 9, note: 10, label: 11, intSum: 12, center: 13, signLine: 14 };

    // Ein Blatt: rows = [{ cells: [{ v | f | d, s }], h }], widths = [Spaltenbreiten], merges = ['A1:H1'], freeze = Zeile
    function sheetXml({ rows, widths, merges = [], freeze = 0, landscape = false }) {
        const cellXml = (cell, r, c) => {
            if (cell == null) return '';
            const ref = `${col(c)}${r}`;
            const style = cell.s != null ? ` s="${cell.s}"` : '';
            if (cell.f != null) return `<c r="${ref}"${style}><f>${esc(cell.f)}</f></c>`;
            if (cell.d != null) { const number = serial(cell.d); return number == null ? `<c r="${ref}"${style}/>` : `<c r="${ref}"${style}><v>${number}</v></c>`; }
            if (typeof cell.v === 'number' && Number.isFinite(cell.v)) return `<c r="${ref}"${style}><v>${cell.v}</v></c>`;
            if (cell.v == null || cell.v === '') return `<c r="${ref}"${style}/>`;
            return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${esc(cell.v)}</t></is></c>`;
        };
        const body = rows.map((row, index) => {
            const r = index + 1;
            const cells = (row?.cells || []).map((cell, c) => cellXml(cell, r, c + 1)).join('');
            const height = row?.h ? ` ht="${row.h}" customHeight="1"` : '';
            return `<row r="${r}"${height}>${cells}</row>`;
        }).join('');
        const cols = widths.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${width}" customWidth="1"/>`).join('');
        const pane = freeze ? `<pane ySplit="${freeze}" topLeftCell="A${freeze + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freeze + 1}" sqref="A${freeze + 1}"/>` : '';
        const mergeXml = merges.length ? `<mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : '';
        return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView workbookViewId="0" showGridLines="0">${pane}</sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${body}</sheetData>${mergeXml}
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="${landscape ? 'landscape' : 'portrait'}" fitToWidth="1" fitToHeight="0"/>
</worksheet>`;
    }

    const euroText = value => `${(Math.round((Number(value) || 0) * 100) / 100).toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
    const longDate = iso => { const [year, month, day] = String(iso).split('-'); return `${day}.${month}.${year}`; };
    const widthFor = (texts, minimum, maximum = 60) => Math.min(maximum, Math.max(minimum, Math.ceil(Math.max(0, ...texts.map(text => String(text || '').length)) * 1.15) + 2));
    const sheetName = (text, used) => {
        let base = String(text || 'Blatt').replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Blatt';
        let name = base; let n = 2;
        while (used.has(name.toLowerCase())) { const suffix = ` (${n++})`; name = `${base.slice(0, 31 - suffix.length)}${suffix}`; }
        used.add(name.toLowerCase());
        return name;
    };
    const signature = (bearbeiter, checkDate) => [
        { cells: [] },
        { cells: [null, { v: 'Sachlich und rechnerisch richtig.', s: S.label }] },
        { cells: [null, { v: `Bearbeitet von: ${bearbeiter || '____________________'}`, s: 0 }, null, null, { v: `Datum: ${checkDate ? longDate(checkDate) : '____________'}`, s: 0 }] },
        { cells: [], h: 30 },
        { cells: [null, { v: '', s: S.signLine }, { v: '', s: S.signLine }, { v: '', s: S.signLine }] },
        { cells: [null, { v: 'Unterschrift Bearbeiter/in', s: S.note }] }
    ];

    // ---------- Endliste ----------
    // data = { month, label, period, rate, checkDate, bearbeiter, rows: [{ name, fullName, workdays, specialCount, specialSum, specialText, receiptSum, remark, receipts: [{date, place, proof, amount}] }] }
    function endlisteSheet(data) {
        const rows = [];
        rows.push({ cells: [{ v: `Endliste · ${data.group || 'Temporäre Dolmetscher/innen'} · ${data.label}`, s: S.title }], h: 24 });
        rows.push({ cells: [{ v: `Zeitraum ${data.period} · Arbeitstage, Sondertage und Parkgebühren · ${data.rows.length} ${data.rows.length === 1 ? 'Person' : 'Personen'}`, s: S.sub }] });
        rows.push({ cells: [] });
        rows.push({ cells: [null, { v: 'Tagessatz', s: S.label }, { v: Number(data.rate) || 0, s: S.euro }] });
        rows.push({ cells: [] });
        const HEAD = 6;
        rows.push({ cells: ['Nr.', 'Name of Employee', 'Arbeitstage', 'Sondertage (Anzahl)', 'Sondertage (Betrag)', 'Parkgebühr', 'Salary', 'Total Amount', 'Sondertage (Datum · Betrag)', 'Bemerkung'].map(v => ({ v, s: S.head })), h: 40 });
        data.rows.forEach((row, index) => {
            const r = HEAD + 1 + index;
            rows.push({ cells: [
                { v: index + 1, s: S.int }, { v: row.fullName || row.name, s: S.text }, { v: row.workdays ?? 0, s: S.int }, { v: row.specialCount || 0, s: S.int },
                { v: Number(row.specialSum) || 0, s: S.euro }, { v: Number(row.receiptSum) || 0, s: S.euro },
                { f: `(C${r}-D${r})*$C$4+E${r}`, s: S.euro }, { f: `G${r}+F${r}`, s: S.euro },
                { v: row.specialText || '', s: S.text }, { v: row.remark || '', s: S.text }
            ] });
        });
        const first = HEAD + 1; const last = HEAD + Math.max(1, data.rows.length);
        if (!data.rows.length) rows.push({ cells: [{ v: '', s: S.int }, { v: 'Niemand in diesem Monat', s: S.text }, { v: 0, s: S.int }, { v: 0, s: S.int }, { v: 0, s: S.euro }, { v: 0, s: S.euro }, { f: '0', s: S.euro }, { f: '0', s: S.euro }, { v: '', s: S.text }, { v: '', s: S.text }] });
        const sum = column => ({ f: `SUM(${column}${first}:${column}${last})`, s: column === 'C' || column === 'D' ? S.intSum : S.euroSum });
        rows.push({ cells: [{ v: '', s: S.textSum }, { v: 'Summe', s: S.textSum }, sum('C'), sum('D'), sum('E'), sum('F'), sum('G'), sum('H'), { v: '', s: S.textSum }, { v: '', s: S.textSum }] });
        rows.push(...signature(data.bearbeiter, data.checkDate));
        const names = data.rows.map(row => row.fullName || row.name);
        const widths = [5, widthFor(names, 20), 12, 12, 13, 13, 13, 14, widthFor(data.rows.map(row => row.specialText), 18, 44), widthFor(data.rows.map(row => row.remark), 18, 50)];
        return sheetXml({ rows, widths, freeze: HEAD, landscape: true });
    }

    // ---------- Parkbelege-Vorlage je Person ----------
    function receiptsSheet(data, row) {
        const own = [...(row.receipts || [])].sort((a, b) => String(a.date).localeCompare(String(b.date)));
        const rows = [];
        rows.push({ cells: [{ v: 'Abrechnung Parkgebühren', s: S.title }], h: 24 });
        rows.push({ cells: [{ v: `${data.group || (data.station === 'Heidelberg' ? 'Dolmetscher/innen Heidelberg' : 'Temporäre Dolmetscher/innen')} · Erstattung von Parkgebühren · ${data.label}`, s: S.sub }] });
        rows.push({ cells: [] });
        rows.push({ cells: [null, { v: 'Dolmetscher/in:', s: S.label }, { v: row.fullName || row.name, s: 0 }] });
        rows.push({ cells: [null, { v: 'Zeitraum:', s: S.label }, { v: data.period, s: 0 }] });
        rows.push({ cells: [] });
        const HEAD = 7;
        rows.push({ cells: ['Nr.', 'Datum', 'Ort / Parkplatz', 'Nachweis', 'Betrag'].map(v => ({ v, s: S.head })), h: 28 });
        own.forEach((item, index) => rows.push({ cells: [{ v: index + 1, s: S.int }, { d: item.date, s: S.date }, { v: item.place || '', s: S.text }, { v: item.proof || 'Parkbeleg', s: S.text }, { v: Number(item.amount) || 0, s: S.euro }] }));
        if (!own.length) rows.push({ cells: [{ v: '', s: S.int }, { v: '', s: S.date }, { v: 'Keine Belege', s: S.text }, { v: '', s: S.text }, { v: 0, s: S.euro }] });
        const first = HEAD + 1; const last = HEAD + Math.max(1, own.length);
        rows.push({ cells: [{ v: '', s: S.textSum }, { v: '', s: S.textSum }, { v: '', s: S.textSum }, { v: 'Gesamtbetrag', s: S.textSum }, { f: `SUM(E${first}:E${last})`, s: S.euroSum }] });
        // R131: Unterschrift nur auf der Endliste – nicht auf jeder Parkbelege-Vorlage.
        const widths = [5, 15, widthFor([row.fullName || row.name, ...own.map(item => item.place)], 28), widthFor(own.map(item => item.proof), 14), 13];
        return sheetXml({ rows, widths, freeze: HEAD });
    }

    // ---------- Endliste nur Parkgebühren (R125/R131, Heidelberg): gleicher Aufbau wie die Endliste – aber ohne Arbeitstage und Salary ----------
    // data = { label, period, checkDate, bearbeiter, station, group, rows: [{ name, receiptSum, receipts: [...] }] }
    function parkingSheet(data) {
        const group = data.group || `Dolmetscher/innen ${data.station || 'Heidelberg'}`;
        const rows = [];
        rows.push({ cells: [{ v: `Endliste · ${group} · ${data.label}`, s: S.title }], h: 24 });
        rows.push({ cells: [{ v: `Zeitraum ${data.period} · nur Parkgebühren · ${data.rows.length} ${data.rows.length === 1 ? 'Person' : 'Personen'}`, s: S.sub }] });
        rows.push({ cells: [] });
        const HEAD = 4;
        rows.push({ cells: ['Nr.', 'Name of Employee', 'Belege', 'Parkgebühr', 'Total Amount', 'Bemerkung'].map(v => ({ v, s: S.head })), h: 40 });
        data.rows.forEach((row, index) => { const r = HEAD + 1 + index; rows.push({ cells: [{ v: index + 1, s: S.int }, { v: row.fullName || row.name, s: S.text }, { v: (row.receipts || []).length, s: S.int }, { v: Number(row.receiptSum) || 0, s: S.euro }, { f: `D${r}`, s: S.euro }, { v: row.remark || ((row.receipts || []).length ? '' : 'keine Parkbelege'), s: S.text }] }); });
        if (!data.rows.length) rows.push({ cells: [{ v: '', s: S.int }, { v: 'Niemand in diesem Monat', s: S.text }, { v: 0, s: S.int }, { v: 0, s: S.euro }, { f: '0', s: S.euro }, { v: '', s: S.text }] });
        const first = HEAD + 1; const last = HEAD + Math.max(1, data.rows.length);
        rows.push({ cells: [{ v: '', s: S.textSum }, { v: 'Summe', s: S.textSum }, { f: `SUM(C${first}:C${last})`, s: S.intSum }, { f: `SUM(D${first}:D${last})`, s: S.euroSum }, { f: `SUM(E${first}:E${last})`, s: S.euroSum }, { v: '', s: S.textSum }] });
        rows.push(...signature(data.bearbeiter, data.checkDate));
        const widths = [5, widthFor(data.rows.map(row => row.fullName || row.name), 20), 10, 13, 14, widthFor(data.rows.map(row => row.remark), 18, 50)];
        return sheetXml({ rows, widths, freeze: HEAD });
    }

    // ---------- Arbeitsmappe ----------
    async function build(data) {
        const used = new Set();
        const sheets = [{ name: sheetName('Endliste', used), xml: endlisteSheet(data) }];
        data.rows.filter(row => (row.receipts || []).length).forEach(row => sheets.push({ name: sheetName(`Parkbelege ${row.fullName || row.name}`, used), xml: receiptsSheet(data, row) }));
        return workbook(sheets, `Endliste ${data.label}`);
    }
    async function buildParking(data) {
        const used = new Set();
        const sheets = [{ name: sheetName('Endliste', used), xml: parkingSheet(data) }];
        data.rows.filter(row => (row.receipts || []).length).forEach(row => sheets.push({ name: sheetName(`Parkbelege ${row.fullName || row.name}`, used), xml: receiptsSheet(data, row) }));
        return workbook(sheets, `Endliste ${data.group || data.station || 'Heidelberg'} ${data.label}`);
    }
    async function workbook(sheets, title) {
        const entries = new Map();
        entries.set('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
${sheets.map((sheet, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`);
        entries.set('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`);
        entries.set('docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>Termin-Tool</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`);
        entries.set('docProps/app.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Termin-Tool</Application></Properties>`);
        entries.set('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews>
<sheets>${sheets.map((sheet, index) => `<sheet name="${esc(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
        entries.set('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((sheet, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`);
        entries.set('xl/styles.xml', STYLES);
        sheets.forEach((sheet, index) => entries.set(`xl/worksheets/sheet${index + 1}.xml`, sheet.xml));
        return zip(entries);
    }

    // ---------- R139: Arbeitstage-Liste ohne Parkgebühren (Zwischenstand für die Buchhaltung) ----------
    function daysSheet(data) {
        const rows = [];
        rows.push({ cells: [{ v: `Arbeitstage-Liste · Temporäre Dolmetscher/innen · ${data.label}`, s: S.title }], h: 24 });
        rows.push({ cells: [{ v: `Zeitraum ${data.period} · Arbeitstage und Sondertage ohne Parkgebühren (Zwischenstand) · ${data.rows.length} ${data.rows.length === 1 ? 'Person' : 'Personen'}`, s: S.sub }] });
        rows.push({ cells: [] });
        rows.push({ cells: [null, { v: 'Tagessatz', s: S.label }, { v: Number(data.rate) || 0, s: S.euro }] });
        rows.push({ cells: [] });
        const HEAD = 6;
        rows.push({ cells: ['Nr.', 'Name of Employee', 'Arbeitstage', 'Sondertage (Anzahl)', 'Sondertage (Betrag)', 'Salary', 'Sondertage (Datum · Betrag)', 'Tage bestätigt', 'Bemerkung'].map(v => ({ v, s: S.head })), h: 40 });
        data.rows.forEach((row, index) => {
            const r = HEAD + 1 + index;
            rows.push({ cells: [
                { v: index + 1, s: S.int }, { v: row.fullName || row.name, s: S.text }, { v: row.workdays ?? 0, s: S.int }, { v: row.specialCount || 0, s: S.int },
                { v: Number(row.specialSum) || 0, s: S.euro }, { f: `(C${r}-D${r})*$C$4+E${r}`, s: S.euro },
                { v: row.specialText || '', s: S.text }, { v: row.daysConfirmed || '', s: S.text }, { v: row.remark || '', s: S.text }
            ] });
        });
        const first = HEAD + 1; const last = HEAD + Math.max(1, data.rows.length);
        if (!data.rows.length) rows.push({ cells: [{ v: '', s: S.int }, { v: 'Niemand in diesem Monat', s: S.text }, { v: 0, s: S.int }, { v: 0, s: S.int }, { v: 0, s: S.euro }, { f: '0', s: S.euro }, { v: '', s: S.text }, { v: '', s: S.text }, { v: '', s: S.text }] });
        const sum = column => ({ f: `SUM(${column}${first}:${column}${last})`, s: column === 'C' || column === 'D' ? S.intSum : S.euroSum });
        rows.push({ cells: [{ v: '', s: S.textSum }, { v: 'Summe', s: S.textSum }, sum('C'), sum('D'), sum('E'), sum('F'), { v: '', s: S.textSum }, { v: '', s: S.textSum }, { v: '', s: S.textSum }] });
        rows.push(...signature(data.bearbeiter, data.checkDate));
        const names = data.rows.map(row => row.fullName || row.name);
        const widths = [5, widthFor(names, 20), 12, 12, 13, 13, widthFor(data.rows.map(row => row.specialText), 18, 44), 16, widthFor(data.rows.map(row => row.remark), 18, 50)];
        return sheetXml({ rows, widths, freeze: HEAD, landscape: true });
    }
    async function buildDays(data) {
        return workbook([{ name: 'Arbeitstage', xml: daysSheet(data) }], `Arbeitstage ${data.label}`);
    }
    const daysFileName = label => `Arbeitstage ${label} (Medical Office Bonn).xlsx`;
    const fileName = (label, group = '') => `Endliste ${group ? `${group} ` : ''}${label} (Medical Office Bonn).xlsx`;
    return { build, buildParking, buildDays, fileName, daysFileName, euroText, sheetName, widthFor, endlisteSheet, receiptsSheet, parkingSheet, sheetXml, STYLES };
})();
if (typeof module !== 'undefined') module.exports = XlsxEndliste;
