// Berichtsregeln (R94/R126): Zu welchen Terminen schreibt der Dolmetscher KEINEN Bericht?
// Gilt überall gleich – in der Kontrolle (Büro), in der Dolmetscher-App („Bericht über Termin“, „Berichte schreiben“ auf der Startseite).
// Erkannt am Titel des Auftrags, am Arzt/Praxis-Namen und an der Fachrichtung im Auftrag sowie an den Feldern des Tagesplans.
// In der Bemerkung („Weitere Hinweise“) zählen nur klare Begriffe (R116/R126: abholen, vorbeibringen, Blutentnahme, Physio, Visite …) –
// „KG“ allein heißt dort Kostengarantie. Steht in der Bemerkung zusätzlich „Untersuchung“ o. Ä., wird doch ein Bericht erwartet.
// Neue Begriffe einfach in die Liste aufnehmen (Groß-/Kleinschreibung egal).
(function () {
    const WORDS = [
        'physiotherap', 'physio\\b', 'krankengymnast', 'visite', 'ergotherap', 'lo[gk]op[äa]e?d',                       // Therapie und Visiten
        'novum\\s*(2|ii)\\b', 'novum\\b', 'uni[\\s-]?reha',                                                                 // Einrichtungen ohne Bericht
        'visum', 'visa\\b', 'visa-?verl', 'aufenthaltstitel', 'aufenthaltserlaubnis',                                        // Visum, Visa-Verlängerung
        '\\bbank\\b', 'commerzbank', 'sparkasse', 'volksbank',                                                              // Bank
        'flughafen', 'airport', 'bahnhof', 'abfl[uü]g', 'ank[uü]nft', '\\bfl[uü]g\\b', 'transport', 'transfer', 'abholung', 'abholen', 'abhol', 'vorbei\\s*bring', 'hinfahrt', 'r[üu]e?ckfahrt', 'fahrdienst', 'nur fahr',   // Transport, Abholen, Vorbeibringen
        'blutentnahme', 'blutabnahme', 'blut\\s*abnehmen',                                                                 // Blutentnahme (R126)
        'beh[öo]e?rde', 'ausl[äa]e?nderamt', 'rathaus', 'b[üu]e?rgeramt', 'konsulat', 'botschaft', 'einwohnermelde',       // Behörden
        '\\bhotel\\b', 'wohnung', 'einkauf', 'umzug', 'umz[üu]e?ge',                                                        // Hotel, Wohnung, Einkauf, Umzug
        'apothek', 'theaterpassage', 'optiker', 'fielmann', 'apollo', 'brille',                                             // Apotheke, Theaterpassage, Optiker
        'mercedes', 'autohaus', 'automobil', 'werkstatt', '\\batu\\b', 't[üu]e?v\\b'                                        // Auto (Mercedes-Benz, Werkstatt)
    ];
    const NO_REPORT = new RegExp(WORDS.join('|'), 'i');
    // R116: Eindeutige Begriffe gelten auch, wenn sie nur in der Bemerkung stehen (dort sind sie kein Fehlalarm).
    // R126: Dazu alles, wo nur etwas abgeholt oder vorbeigebracht wird (Belege, Berichte, Rezepte, Blutentnahme …), Physiotherapie
    // und Visiten – auch wenn es nur in der Bemerkung steht. Steht in der Bemerkung zusätzlich „untersuchen“, „Sprechstunde“,
    // „Behandlung“ o. Ä. (z. B. „Visite + Untersuchung“), wird doch ein Bericht erwartet (EXAM).
    const SURE_WORDS = ['automobil', 'autohaus', 'mercedes', 'werkstatt', '\\batu\\b', 't[üu]e?v\\b', 'visite', 'visum', 'visa-?verl', 'flughafen', 'bahnhof', 'beh[öo]e?rde', 'ausl[äa]e?nderamt', 'konsulat', 'botschaft', 'einwohnermelde'];
    const SURE = new RegExp(SURE_WORDS.join('|'), 'i');
    // Begriffe, die in der Bemerkung („Weitere Hinweise“) zählen: etwas abholen oder vorbeibringen, Blutentnahme, Physiotherapie, Visite …
    // R135: „abholen“/„vorbeibringen“ zählt nur mit Sache (Belege, Berichte, Rezept, Unterlagen, Befund, Medikamente …) –
    // „Abholung 08:30 Uhr im Hotel“ ist die Abholzeit des Patienten, dazu gehört ein ganz normaler Bericht.
    const THINGS = '(?:belege?n?|berichte?n?|rezepte?n?|unterlagen|papiere?n?|befunde?n?|medikamente?n?|atteste?n?|ergebnisse?n?|briefe?n?|dokumente?n?|formulare?n?|bescheinigung(?:en)?|überweisung(?:en)?|röntgenbilder|bilder|\\bcd\\b|proben?)';
    // „mitbringen“ zählt nicht – Unterlagen zum Termin mitzubringen ist normal.
    const FETCH = '(?:abholen|abzuholen|abholung|holen|holt|geholt|vorbei\\s*bringen|vorbeizubringen|vorbei\\s*bringt|vorbei\\s*gebracht|hinbringen|hinbringt|abgeben|abzugeben)';
    const NOTE_WORDS = [...SURE_WORDS, `${THINGS}[^\\n.;,]{0,40}?${FETCH}`, `${FETCH}[^\\n.;,]{0,40}?${THINGS}`, 'nur\\s+(abholen|abholung|vorbeibringen)',
        'blutentnahme', 'blutabnahme', 'blut\\s*abnehmen',
        'physiotherap', 'physio\\b', 'krankengymnast', '\\bkg-?termin', 'ergotherap', 'lo[gk]op[äa]e?d', 'nur\\s+(rezept|belege?|bericht[e]?|unterlagen|papiere|visite)'];
    const NOTE = new RegExp(NOTE_WORDS.join('|'), 'i');
    const EXAM = /untersuch|sprechstunde|behandl|aufkl[äa]rung|befundbesprech|gespr[äa]ch\s+mit\s+(dem\s+)?arzt|arztgespr[äa]ch|\bop\b|operation|eingriff|\bmrt\b|\bct\b|r[öo]ntgen|sonograph|ultraschall|endoskop|biopsie|termin\s+beim\s+arzt/i;
    const sureInNote = text => NOTE.test(String(text || '')) && !EXAM.test(String(text || ''));
    // Die Bemerkung des Termins steht im Auftrag unter „*WEITERE HINWEISE*“ (bis zur nächsten Überschrift).
    const noteOf = message => (String(message || '').match(/\*WEITERE HINWEISE\*\s*([\s\S]*?)(?=\n\*|$)/i) || [])[1] || '';
    // Die Stellen im Auftragstext, an denen die Terminart steht.
    const messageParts = message => {
        const text = String(message || '');
        return [(text.match(/^Name:\s*(.+)$/m) || [])[1], (text.match(/^Fachrichtung:\s*(.+)$/m) || [])[1], (text.match(/^\*?Ort:\s*(.+?)\*?$/m) || [])[1]];
    };
    // assignment: Auftrag (tt_assignments) – record: passender Termin aus dem Tagesplan (optional).
    const noReportExpected = (assignment, record) => {
        const row = record || {};
        return [assignment?.title, ...messageParts(assignment?.message), row['Arzt Nr::Name'], row['Arzt / Abteilung'], row['Wofür'], row['Arzt Nr::Fachrichtung'], row.Fachrichtung]
            .some(value => NO_REPORT.test(String(value || '')))
            || (SURE.test(String(assignment?.message || '')) && !EXAM.test(noteOf(assignment?.message))) || sureInNote(noteOf(assignment?.message)) || sureInNote(row.Bemerkung);
    };
    // Aktennummer aus dem Auftragstext („*Aktennummer: 1234*“) – zum Zuordnen von Berichten, die an einem anderen Auftrag hängen.
    const recordNumberOf = assignment => (String(assignment?.message || '').match(/Aktennummer:\s*\*?\s*([\w-]+)/i) || [])[1] || '';
    window.BerichtRegeln = { NO_REPORT, SURE, NOTE, EXAM, noteOf, noReportExpected, recordNumberOf, words: WORDS };
})();
