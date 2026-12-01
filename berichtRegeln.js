// Berichtsregeln (R94): Zu welchen Terminen schreibt der Dolmetscher KEINEN Bericht?
// Gilt überall gleich – in der Kontrolle (Büro), in der Dolmetscher-App („Bericht über Termin“, „Berichte schreiben“ auf der Startseite).
// Erkannt am Titel des Auftrags, am Arzt/Praxis-Namen und an der Fachrichtung im Auftrag sowie an den Feldern des Tagesplans –
// nicht an der Bemerkung (dort steht „KG“ für Kostengarantie, und „Rezept Physiotherapie“ in einem Hinweis wäre ein Fehlalarm).
// Neue Begriffe einfach in die Liste aufnehmen (Groß-/Kleinschreibung egal).
(function () {
    const WORDS = [
        'physiotherap', 'physio\\b', 'krankengymnast', 'visite', 'ergotherap', 'lo[gk]op[äa]e?d',                       // Therapie und Visiten
        'novum\\s*(2|ii)\\b', 'novum\\b', 'uni[\\s-]?reha',                                                                 // Einrichtungen ohne Bericht
        'visum', 'visa\\b', 'visa-?verl', 'aufenthaltstitel', 'aufenthaltserlaubnis',                                        // Visum, Visa-Verlängerung
        '\\bbank\\b', 'commerzbank', 'sparkasse', 'volksbank',                                                              // Bank
        'flughafen', 'airport', 'bahnhof', 'abfl[uü]g', 'ank[uü]nft', '\\bfl[uü]g\\b', 'transport', 'transfer', 'abholung', 'abholen', 'hinfahrt', 'r[üu]e?ckfahrt', 'fahrdienst', 'nur fahr',   // Transport
        'beh[öo]e?rde', 'ausl[äa]e?nderamt', 'rathaus', 'b[üu]e?rgeramt', 'konsulat', 'botschaft', 'einwohnermelde',       // Behörden
        '\\bhotel\\b', 'wohnung', 'einkauf', 'umzug', 'umz[üu]e?ge',                                                        // Hotel, Wohnung, Einkauf, Umzug
        'apothek', 'theaterpassage', 'optiker', 'fielmann', 'apollo', 'brille',                                             // Apotheke, Theaterpassage, Optiker
        'mercedes', 'autohaus', 'automobil', 'werkstatt', '\\batu\\b', 't[üu]e?v\\b'                                        // Auto (Mercedes-Benz, Werkstatt)
    ];
    const NO_REPORT = new RegExp(WORDS.join('|'), 'i');
    // R116: Eindeutige Begriffe gelten auch, wenn sie nur in der Bemerkung stehen (dort sind sie kein Fehlalarm).
    const SURE_WORDS = ['automobil', 'autohaus', 'mercedes', 'werkstatt', '\\batu\\b', 't[üu]e?v\\b', 'visite', 'visum', 'visa-?verl', 'flughafen', 'bahnhof', 'beh[öo]e?rde', 'ausl[äa]e?nderamt', 'konsulat', 'botschaft', 'einwohnermelde'];
    const SURE = new RegExp(SURE_WORDS.join('|'), 'i');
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
            || SURE.test(String(assignment?.message || '')) || SURE.test(String(row.Bemerkung || ''));
    };
    // Aktennummer aus dem Auftragstext („*Aktennummer: 1234*“) – zum Zuordnen von Berichten, die an einem anderen Auftrag hängen.
    const recordNumberOf = assignment => (String(assignment?.message || '').match(/Aktennummer:\s*\*?\s*([\w-]+)/i) || [])[1] || '';
    window.BerichtRegeln = { NO_REPORT, SURE, noReportExpected, recordNumberOf, words: WORDS };
})();
