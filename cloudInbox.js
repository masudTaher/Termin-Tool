// Seitenleiste online: Zählerschilder, Anmeldestatus und Speicheranzeige (unten links)
// sowie Hinweise bei neuen Meldungen – nur für angemeldete Einsatzleitung / Sekretariat.
// Benachrichtigungen erscheinen, solange die App in einem Browser-Tab geöffnet ist.
(function () {
    if (typeof TerminCloud === 'undefined' || !TerminCloud.available) return;
    const SEEN_KEY = 'terminTool.cloudInbox.seen.v1';
    const BADGES = ['fahrzeugakte', 'team', 'abrechnung', 'fest', 'patienten', 'berichte', 'rezepte', 'termine', 'nachrichten', 'technik'];

    function setBadge(page, count) {
        // Seitenleiste und – auf dem Handy – die untere Leiste bekommen dasselbe Zählerschild.
        document.querySelectorAll(`.app-nav-link[data-nav="${page}"], .app-tab[data-tab="${page}"]`).forEach(link => {
            let badge = link.querySelector('.nav-badge');
            if (!count) { badge?.remove(); return; }
            if (!badge) {
                badge = document.createElement('b');
                badge.className = 'nav-badge';
                link.append(badge);
            }
            badge.textContent = String(count);
            badge.title = `${count} offen`;
        });
    }

    // ---------- Eilmeldungen (Update 49): rotes Band oben auf jeder Büro-Seite, bis die Nachricht gelesen ist ----------
    const KIND_TEXT = { hilfe: 'Hilfe', korrektur: 'Korrektur anfragen' };
    let lastUrgentIds = '';
    function renderUrgent(list) {
        let band = document.getElementById('urgentBand');
        document.body.classList.toggle('urgent-shown', list.length > 0);
        if (!list.length) { band?.remove(); lastUrgentIds = ''; return; }
        if (!band) {
            band = document.createElement('div');
            band.id = 'urgentBand';
            band.className = 'urgent-band';
            band.setAttribute('role', 'alert');
            document.body.prepend(band);
        }
        band.replaceChildren(...list.map(item => {
            const link = document.createElement('a');
            link.className = 'urgent-band-item';
            link.href = `nachrichten.html?an=${encodeURIComponent(item.threadId)}`;
            const when = item.at ? new Date(item.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) : '';
            const label = document.createElement('strong');
            label.textContent = `EILMELDUNG · ${item.name}${KIND_TEXT[item.kind] ? ` · ${KIND_TEXT[item.kind]}` : ''}${when ? ` · ${when} Uhr` : ''}`;
            const text = document.createElement('span');
            text.textContent = item.text;
            const open = document.createElement('em');
            open.textContent = 'Öffnen ›';
            link.append(label, text, open);
            return link;
        }));
        const ids = list.map(item => item.id).join(',');
        // Neue Eilmeldung: zusätzlich eine Meldung wie auf dem Handy (nur einmal je Nachricht).
        if (ids !== lastUrgentIds && lastUrgentIds !== null) {
            list.filter(item => !lastUrgentIds.includes(item.id)).forEach(item => {
                if (typeof showToast === 'function') showToast(`EILMELDUNG von ${item.name}: ${item.text}`, 'error', { duration: 20000, keep: true, href: `nachrichten.html?an=${encodeURIComponent(item.threadId)}` });
                if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
                    try { new Notification(`EILMELDUNG · ${item.name}`, { body: item.text, requireInteraction: true }); } catch (error) { /* nicht überall erlaubt */ }
                }
            });
        }
        lastUrgentIds = ids;
    }

    // ---------- Anmeldestatus ----------
    function renderState(profile) {
        // Wechsel zur App der Dolmetscher: nur für Admins (sie testen und betreuen beide Seiten).
        document.querySelectorAll('[data-admin-switch]').forEach(node => { node.hidden = !(profile && TerminCloud.isAdmin(profile)); });
        const state = document.getElementById('navCloudState');
        if (!state) return;
        const text = state.querySelector('span');
        state.dataset.state = profile ? (TerminCloud.isStaff(profile) ? 'online' : 'waiting') : 'offline';
        text.textContent = !profile ? 'Nicht online angemeldet – hier anmelden'
            : TerminCloud.isStaff(profile) ? `Online: ${profile.full_name || profile.email} · alles wird in der Datenbank gespeichert`
            : 'Konto wartet auf Freischaltung';
    }

    // ---------- Speicheranzeige ----------
    const size = megabytes => megabytes >= 1000 ? `${(megabytes / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB` : `${megabytes.toLocaleString('de-DE', { maximumFractionDigits: megabytes < 10 ? 1 : 0 })} MB`;

    function meter(label, used, limit, detail) {
        const share = limit > 0 ? Math.min(1, used / limit) : 0;
        const row = document.createElement('div');
        row.className = 'nav-meter';
        row.dataset.level = share >= 0.9 ? 'full' : share >= 0.7 ? 'high' : 'ok';
        row.title = `${label}: ${size(used)} von ${size(limit)} belegt, ${size(Math.max(0, limit - used))} frei${detail ? ` · ${detail}` : ''}`;
        const head = document.createElement('span');
        head.className = 'nav-meter-head';
        const name = document.createElement('b');
        name.textContent = label;
        const value = document.createElement('span');
        value.textContent = `${size(Math.max(0, limit - used))} frei`;
        head.append(name, value);
        const bar = document.createElement('span');
        bar.className = 'nav-meter-bar';
        const fill = document.createElement('i');
        fill.style.width = `${Math.max(2, Math.round(share * 100))}%`;
        bar.append(fill);
        const foot = document.createElement('small');
        foot.textContent = `${size(used)} von ${size(limit)} belegt`;
        row.append(head, bar, foot);
        return row;
    }

    let lastUsage = 0;
    async function refreshUsage(force) {
        const box = document.getElementById('navStorage');
        if (!box) return;
        if (!force && Date.now() - lastUsage < 5 * 60000) return;
        lastUsage = Date.now();
        let usage = null;
        try { usage = await TerminCloud.usage(); } catch (error) { /* Anzeige bleibt dann ausgeblendet */ }
        box.hidden = !usage;
        if (!usage) return;
        box.replaceChildren(
            meter('Datenbank', usage.databaseMb, usage.databaseLimitMb),
            meter('Fotos & Unterlagen', usage.photosMb, usage.photosLimitMb, `${usage.photos} ${usage.photos === 1 ? 'Foto' : 'Fotos'}, ${usage.documents || 0} ${usage.documents === 1 ? 'Unterlage' : 'Unterlagen'}`)
        );
        if (usage.databaseMb / usage.databaseLimitMb >= 0.9 || usage.photosMb / usage.photosLimitMb >= 0.9) {
            if (typeof showToast === 'function' && !refreshUsage.warned) showToast('Der Online-Speicher ist fast voll. Bitte alte Fotos löschen oder den Tarif erhöhen.', 'error', { duration: 12000 });
            refreshUsage.warned = true;
        }
    }

    const loadScript = src => new Promise((resolve, reject) => { const node = document.createElement('script'); node.src = src; node.onload = resolve; node.onerror = reject; document.head.append(node); });

    // ---------- Ärzte & Standorte: fehlende Fachrichtung / Gebäude von selbst im Internet suchen ----------
    let doctorLoading = null;
    function autoDoctors() {
        if (window.__noDoctorAuto) return;
        if (!doctorLoading) doctorLoading = (async () => {
            if (typeof ArztVerzeichnis === 'undefined') await loadScript('arztVerzeichnis.js');
            if (typeof ArztAuto === 'undefined') await loadScript('arztAuto.js');
        })().catch(() => { doctorLoading = null; });
        Promise.resolve(doctorLoading).then(() => { if (typeof ArztAuto !== 'undefined') ArztAuto.run(false); });
    }

    // ---------- Zähler und Hinweise ----------
    async function refreshCloudInbox() {
        let profile = null;
        try { profile = await TerminCloud.getProfile(); } catch (error) { /* wie nicht angemeldet */ }
        renderState(profile);
        let counts;
        try { counts = await TerminCloud.inboxCounts(); } catch (error) { return; }
        if (!counts) { renderUrgent([]); BADGES.forEach(page => setBadge(page, 0)); window.AppCars?.set([], false); window.AppFuel?.set({ cards: [], returns: [] }, false); const box = document.getElementById('navStorage'); if (box) box.hidden = true; return; }
        setBadge('abrechnung', counts.payroll);
        setBadge('fahrzeugakte', counts.damages + counts.alerts + (counts.requests || 0));
        setBadge('team', counts.accounts);
        setBadge('fest', counts.fest);
        setBadge('patienten', 0);
        setBadge('berichte', counts.reports ?? counts.documents ?? 0);
        setBadge('rezepte', counts.prescriptions || 0);
        setBadge('termine', counts.appointments || 0);
        setBadge('nachrichten', counts.chat || 0);
        setBadge('technik', counts.feedback || 0);
        renderUrgent(Array.isArray(counts.urgent) ? counts.urgent : []);
        // R102: Das Pop-up „Was wartet“ nur beim Öffnen der Übersicht – was danach hereinkommt, meldet die Karte von der Seite,
        // und die Glocke oben rechts zeigt jederzeit die ganze Liste.
        const popupShown = TerminCloud.isStaff(profile) && !refreshCloudInbox.ran ? renderStartPopup(counts, profile) : false;
        refreshCloudInbox.ran = true;
        refreshUsage(false);
        if (TerminCloud.isStaff(profile)) { autoDoctors(); listenLive(); }

        let seen = null;
        try { seen = JSON.parse(localStorage.getItem(SEEN_KEY) || 'null'); } catch (error) { /* erster Aufruf */ }
        const messages = [];
        if (seen) {
            // Jede Meldung führt mit einem Klick zur passenden Seite.
            if (counts.alerts > seen.alerts) messages.push(['Neue Meldung aus einem Fahrzeug', 'fahrzeugakte.html']);
            if (counts.damages > seen.damages) messages.push(['Neuer Schaden gemeldet', 'fahrzeugakte.html']);
            if (counts.accounts > seen.accounts) messages.push(['Ein Konto wartet: neue Anmeldung oder Passwort vergessen', 'team.html']);
            if (counts.payroll > (seen.payroll || 0)) messages.push([(counts.extraDays || 0) > (seen.extraDays || 0) ? 'Abrechnung: ein Dolmetscher meldet einen fehlenden Arbeitstag' : 'Abrechnung: neuer Beleg oder Einwand', 'abrechnung.html']);
            if ((counts.absences || 0) > (seen.absences || 0)) messages.push(['Festangestellte: neuer Urlaubsantrag oder neue Krank-/Notfallmeldung', 'festangestellte.html']);
            if (counts.fest - (counts.absences || 0) > (seen.fest || 0) - (seen.absences || 0)) messages.push(['Festangestellte: neue Überstunden oder Belege', 'festangestellte.html']);
            if ((counts.documents || 0) > (seen.documents || 0)) messages.push(['Neue Unterlage eines Dolmetschers', (counts.prescriptions || 0) > (seen.prescriptions || 0) ? 'neueRezepte.html' : 'neueBerichte.html']);
            if ((counts.requests || 0) > (seen.requests || 0)) messages.push(['Ein angefordertes Foto ist da (Fuhrpark)', 'fahrzeugakte.html']);
            if ((counts.appointments || 0) > (seen.appointments || 0)) messages.push(['Ein Dolmetscher hat einen neuen Termin gemeldet', 'neueTermine.html']);
            // Auf der Seite „Nachrichten“ meldet der Chat neue Nachrichten selbst (mit Namen).
            // Tankkarten-Rückgaben zählen hier nicht – die laufen über die Tankkarten-Glocke (R106).
            const chatNow = (counts.chat || 0) - (counts.fuelReturns || []).length;
            const chatBefore = (seen.chat || 0) - (Array.isArray(seen.fuelReturns) ? seen.fuelReturns.length : 0);
            if (chatNow > chatBefore && document.body.dataset.page !== 'nachrichten') messages.push(['Neue Nachricht eines Dolmetschers', 'nachrichten.html']);
            if ((counts.corrections || 0) > (seen.corrections || 0)) messages.push(['Ein Dolmetscher hat etwas zurückgenommen oder korrigiert', 'index.html#korrekturen']);
            if ((counts.driverNotes || 0) > (seen.driverNotes || 0)) messages.push(['Meldung über einen Vorfahrer (nicht sauber, Tank leer oder Schaden)', 'fahrzeugakte.html']);
            if ((counts.doctor || 0) > (seen.doctor || 0)) messages.push(['Neue Meldung des Arztes an die Einsatzleitung', 'index.html#arzt']);
            if ((counts.feedbackUnseen || 0) > (seen.feedbackUnseen || 0)) { const item = (counts.feedbackNew || [])[0]; messages.push([item ? `${item.name} meldet ein Problem (${item.area}): ${item.text}` : 'Neue Problemmeldung aus der App', 'technik.html']); }
        }
        try { localStorage.setItem(SEEN_KEY, JSON.stringify(counts)); } catch (error) { /* ohne Speicher gibt es nur die Schilder */ }
        // R104: Auto-Glocke – wer hat noch ein Auto (ab 14:30 Uhr sichtbar), dazu um 14:30 und 16:30 Uhr eine Karte von der Seite.
        if (window.AppCars) { window.AppCars.set(TerminCloud.isStaff(profile) ? (counts.carsOut || []) : [], TerminCloud.isStaff(profile)); noticeCars(counts.carsOut || []); }
        // R106: Tankkarten-Glocke – wer hat gerade eine Karte, und wer hat sie laut Nachricht abgegeben (Zurücknehmen für Admins).
        if (window.AppFuel) window.AppFuel.set(TerminCloud.isStaff(profile) ? { cards: counts.fuelOut || [], returns: counts.fuelReturns || [], admin: TerminCloud.isAdmin(profile), takeBack: takeBackFuelCard } : { cards: [], returns: [] }, TerminCloud.isStaff(profile));
        // R102: Glocke oben rechts – auf jeder Seite dieselbe Liste wie im Start-Pop-up.
        if (window.AppInbox) window.AppInbox.setItems(TerminCloud.isStaff(profile) ? inboxItems(counts, profile) : []);
        // R102: Neue Nachricht eines Dolmetschers – Karte von der Seite mit Name und Text (nicht auf „Nachrichten“, dort macht es der Chat selbst).
        const chatShown = noticeChat(Array.isArray(counts.chatNew) ? counts.chatNew : []);
        // Zahl am Symbol der App (wie bei WhatsApp): alles, was gerade auf die Einsatzleitung wartet.
        try {
            const waitingTotal = ['payroll', 'damages', 'alerts', 'requests', 'accounts', 'fest', 'appointments', 'chat'].reduce((sum, key) => sum + (Number(counts[key]) || 0), 0) + (Number(counts.reports ?? counts.documents) || 0) + (Number(counts.prescriptions) || 0);
            if (waitingTotal > 0) navigator.setAppBadge?.(waitingTotal)?.catch?.(() => null); else navigator.clearAppBadge?.()?.catch?.(() => null);
        } catch (error) { /* nicht jeder Browser kann das */ }
        // Zeigt das Pop-up beim Start schon alles, braucht es die einzelnen Hinweise oben nicht noch einmal.
        (popupShown ? [] : messages).forEach(([message, href]) => {
            // Nachrichten kamen eben schon als Karte mit Name und Text.
            if (chatShown && /^Neue Nachricht/.test(message)) return;
            // R102: Wie eine Mitteilung auf dem Handy: schiebt sich von der Seite herein, bleibt kurz, ein Tipp öffnet die Seite.
            const [, title, icon] = NOTICE_TITLE.find(([pattern]) => pattern.test(href)) || [null, 'Medical Office Bonn', 'info'];
            if (window.Notices) { window.Notices.show({ id: `inbox:${href}:${message}`, title, text: message, icon, href, duration: 9000 }); window.AppInbox?.ring(); }
            else if (typeof showToast === 'function') showToast(message, 'info', { duration: 9000, keep: true, href });
            if ('Notification' in window && Notification.permission === 'granted' && document.hidden) {
                try { new Notification('Medical Office Bonn', { body: message }); } catch (error) { /* manche Browser erlauben das nur mit Service Worker */ }
            }
        });
    }
    // Überschrift und Symbol der Karte je nach Zielseite.
    const NOTICE_TITLE = [
        [/fahrzeugakte/, 'Fuhrpark', 'car'], [/team\.html/, 'Team', 'info'], [/abrechnung/, 'Abrechnung', 'info'], [/festangestellte/, 'Festangestellte', 'info'],
        [/neueRezepte|neueBerichte|patienten/, 'Neue Unterlage', 'doc'], [/neueTermine/, 'Neuer Termin', 'job'], [/nachrichten/, 'Nachricht', 'chat'], [/#korrekturen/, 'Korrektur', 'info'], [/#arzt/, 'Arzt', 'info'], [/technik/, 'Problemmeldung', 'warn']
    ];

    // ---------- R104: Karte „Autos noch draußen“ um 14:30 und 16:30 Uhr (je einmal am Tag in diesem Browser) ----------
    const CARS_NOTICE_KEY = 'office.notices.cars';
    function noticeCars(list) {
        const due = list.filter(item => !item.keep);
        if (!due.length || !window.Notices) return;
        const now = new Date(); const minutes = now.getHours() * 60 + now.getMinutes();
        const slot = minutes >= 16 * 60 + 30 ? '1630' : minutes >= 14 * 60 + 30 ? '1430' : '';
        if (!slot) return;
        const key = `${TerminCloud.todayIso()}:${slot}`;
        let done = [];
        try { done = JSON.parse(localStorage.getItem(CARS_NOTICE_KEY) || '[]'); } catch (error) { done = []; }
        if (done.includes(key)) return;
        try { localStorage.setItem(CARS_NOTICE_KEY, JSON.stringify([...done.filter(item => item.startsWith(TerminCloud.todayIso())), key])); } catch (error) { /* dann beim nächsten Mal */ }
        const short = due.slice(0, 4).map(item => `${item.name.split(' ')[0]} · ${item.plate}${item.type === 'Mietwagen' ? ' (Miet)' : ''}`).join(' · ');
        window.Notices.show({ id: `cars:${key}`, kind: 'warn', icon: 'car', title: `${due.length} ${due.length === 1 ? 'Auto' : 'Autos'} noch draußen`, text: `${short}${due.length > 4 ? ` · +${due.length - 4}` : ''}`, verbatim: true, openLabel: 'Wer muss abgeben? ›', onOpen: () => window.AppCars?.open(), duration: 15000 });
    }

    // ---------- R102: Karte von der Seite bei neuen Nachrichten ----------
    // Gemerkt wird je Sitzung, welche Nachrichten schon gemeldet wurden – ein Seitenwechsel meldet sie nicht noch einmal.
    const CHAT_SEEN_KEY = 'office.notices.chatSeen';
    let chatSeen = null;
    function noticeChat(list) {
        if (chatSeen === null) {
            try { chatSeen = new Set(JSON.parse(sessionStorage.getItem(CHAT_SEEN_KEY) || 'null') || []); } catch (error) { chatSeen = new Set(); }
            // Erster Aufruf in dieser Sitzung: Was schon da ist, steht im Pop-up / Eingang – nur Neues bekommt eine Karte.
            if (!sessionStorage.getItem(CHAT_SEEN_KEY)) { list.forEach(item => chatSeen.add(item.id)); remember(); return false; }
        }
        // Tankkarten-Rückgaben laufen über die Tankkarten-Glocke, nicht über die Mitteilungen (R106).
        const fresh = list.filter(item => !chatSeen.has(item.id) && item.kind !== 'tankkarte' && !/^TANKKARTE\b/.test(item.text || ''));
        list.forEach(item => chatSeen.add(item.id));
        if (fresh.length) remember();
        if (!fresh.length || !window.Notices) return false;
        // Auf der Seite „Nachrichten“ meldet der Chat selbst (mit dem offenen Gespräch im Blick).
        if (document.body.dataset.page === 'nachrichten') return true;
        fresh.slice(-4).forEach(item => {
            window.Notices.show({
                id: `chat:${item.id}`, kind: item.urgent ? 'error' : 'chat', avatar: item.name,
                title: item.urgent ? `EILMELDUNG · ${item.name}` : item.name,
                text: item.text, at: item.at, href: `nachrichten.html?an=${encodeURIComponent(item.threadId)}`, openLabel: 'Antworten ›',
                duration: item.urgent ? 20000 : 9000
            });
        });
        window.AppInbox?.ring();
        return true;
        function remember() { try { sessionStorage.setItem(CHAT_SEEN_KEY, JSON.stringify([...chatSeen].slice(-400))); } catch (error) { /* dann beim nächsten Mal wieder */ } }
    }

    // ---------- R102: Sofort statt alle 30 Sekunden – die Datenbank meldet neue Zeilen (Update 62) ----------
    // Ohne Update 62 passiert hier nichts Schlimmes: der Kanal bleibt still, der 30-Sekunden-Takt bleibt.
    let liveStarted = false;
    function listenLive() {
        const client = TerminCloud.client;
        if (liveStarted || !client || typeof client.channel !== 'function') return;
        liveStarted = true;
        let timer = 0;
        const soon = () => { window.clearTimeout(timer); timer = window.setTimeout(() => refreshCloudInbox(), 400); };
        try {
            client.channel('office-inbox')
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tt_chat' }, payload => { if (!payload?.new?.from_staff) soon(); })
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tt_documents' }, soon)
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tt_new_appointments' }, soon)
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tt_damages' }, soon)
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tt_alerts' }, soon)
                .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'tt_feedback' }, soon)
                .subscribe();
        } catch (error) { /* dann nur der Takt */ }
    }

    // ---------- R97: Pop-up beim Start – was wartet, direkt anklickbar ----------
    // Erscheint auf der Startseite, sobald etwas Neues da ist (je Stand einmal; „Später“ legt es für diese Sitzung weg).
    const POPUP_KEY = 'office.startPopup.seen';
    // Was auf die Einsatzleitung wartet – als Liste fürs Start-Pop-up und für den Eingang (Glocke, R102).
    function inboxItems(counts, profile) {
        const items = [];
        const add = (key, title, text, href, action) => items.push({ key, title, text, href, action });
        (counts.urgent || []).forEach(item => add(`urgent:${item.id}`, `EILMELDUNG · ${item.name}`, item.text, `nachrichten.html?an=${encodeURIComponent(item.threadId)}`));
        // R106: Tankkarten haben ihre eigene Glocke (AppFuel) – sie stehen nicht mehr im Pop-up / Eingang.
        (counts.editRequests || []).forEach(item => add(`edit:${item.id}`, `Korrekturanfrage · ${item.name}`, `${item.kind}${item.patient ? ` · ${item.patient}` : ''}${item.note ? ` – „${item.note}“` : ''} (älter als 14 Tage)`, 'neueBerichte.html',
            { label: 'Erlauben (48 Std.)', run: () => allowEdit(item) }));
        (counts.feedbackNew || []).forEach(item => add(`feedback:${item.id}`, `Problemmeldung · ${item.name}`, `${item.area}: ${item.text}`, 'technik.html'));
        if ((counts.feedback || 0) > (counts.feedbackNew || []).length) add(`feedbackOpen:${counts.feedback}`, 'Technik', `${counts.feedback - (counts.feedbackNew || []).length} ${counts.feedback - (counts.feedbackNew || []).length === 1 ? 'Problemmeldung noch offen' : 'Problemmeldungen noch offen'}`, 'technik.html');
        (counts.replies || []).forEach(item => add(`reply:${item.id}`, `Stellungnahme · ${item.name}`, `Zur Meldung „${{ unsauber: 'nicht sauber', tank: 'Tank fast leer', schaden: 'neuer Schaden', hinweis: 'Hinweis' }[item.kind] || 'Hinweis'}“ ${item.plate ? `am ${item.plate} ` : ''}– bitte bestätigen oder verwerfen.`, 'fahrzeugakte.html?ansicht=fahrerakte'));
        if ((counts.driverNotes || 0) > (counts.replies || []).length) add(`notes:${counts.driverNotes}`, 'Meldungen über Vorfahrer', `${counts.driverNotes - (counts.replies || []).length} neu (nicht sauber, Tank leer oder Schaden)`, 'fahrzeugakte.html?ansicht=fahrerakte');
        if (counts.damages) add(`damages:${counts.damages}`, 'Schäden', `${counts.damages} ${counts.damages === 1 ? 'offener Schaden' : 'offene Schäden'}`, 'fahrzeugakte.html?ansicht=uebersicht');
        if (counts.requests) add(`requests:${counts.requests}`, 'Angeforderte Fotos', `${counts.requests} ${counts.requests === 1 ? 'Foto ist' : 'Fotos sind'} da`, 'fahrzeugakte.html?ansicht=uebersicht');
        if (counts.accounts) add(`accounts:${counts.accounts}`, 'Konten', `${counts.accounts} ${counts.accounts === 1 ? 'wartet' : 'warten'}: Anmeldung oder Passwort`, 'team.html');
        if (counts.documents) add(`documents:${counts.documents}`, 'Neue Unterlagen', `${counts.documents} neu (Berichte, Rezepte, Überweisungen)`, (counts.prescriptions || 0) ? 'neueRezepte.html' : 'neueBerichte.html');
        if (counts.appointments) add(`appointments:${counts.appointments}`, 'Neue Termine', `${counts.appointments} von Dolmetschern gemeldet`, 'neueTermine.html');
        const otherChat = (counts.chat || 0) - (counts.fuelReturns || []).length - (counts.urgent || []).length;
        if (otherChat > 0) add(`chat:${otherChat}`, 'Nachrichten', `${otherChat} ungelesen`, 'nachrichten.html');
        if (counts.payroll) add(`payroll:${counts.payroll}`, 'Abrechnung', `${counts.payroll} offen (Belege, Einwände, Arbeitstage)`, 'abrechnung.html');
        if (counts.fest) add(`fest:${counts.fest}`, 'Festangestellte', `${counts.fest} offen (Urlaub, Krank, Überstunden, Belege)`, 'festangestellte.html');
        return items;
    }
    function renderStartPopup(counts, profile) {
        if (document.body.dataset.page !== 'start') return false;
        if (document.querySelector('dialog[open]')) return false;
        const items = inboxItems(counts, profile);
        const existing = document.getElementById('startPopup');
        if (!items.length) { existing?.remove(); return false; }
        const stamp = items.map(item => item.key).join('|');
        let seen = '';
        try { seen = sessionStorage.getItem(POPUP_KEY) || ''; } catch (error) { /* dann jedes Mal */ }
        if (seen === stamp) return false;
        if (existing) existing.remove();
        const dialog = document.createElement('dialog');
        dialog.id = 'startPopup';
        dialog.className = 'confirm-dialog start-popup';
        dialog.setAttribute('aria-labelledby', 'startPopupTitle');
        const title = document.createElement('h2'); title.id = 'startPopupTitle'; title.textContent = `Was wartet (${items.length})`;
        const hint = document.createElement('p'); hint.className = 'field-hint'; hint.textContent = 'Ein Klick öffnet die Stelle direkt. „Später“ legt die Liste bis zur nächsten Änderung weg.';
        const list = document.createElement('ul'); list.className = 'start-popup-list';
        items.slice(0, 12).forEach(item => {
            const row = document.createElement('li');
            row.dataset.key = item.key.split(':')[0];
            row.dataset.fullKey = item.key;
            const link = document.createElement('a'); link.href = item.href; link.className = 'start-popup-link';
            const strong = document.createElement('strong'); strong.textContent = item.title;
            const small = document.createElement('span'); small.textContent = item.text;
            link.append(strong, small);
            row.append(link);
            if (item.action) {
                const button = document.createElement('button'); button.type = 'button'; button.className = 'button-primary start-popup-action'; button.textContent = item.action.label;
                button.addEventListener('click', async () => { button.disabled = true; const ok = await item.action.run(); if (ok) row.remove(); else button.disabled = false; if (!list.children.length) dialog.close(); });
                row.append(button);
            }
            list.append(row);
        });
        const buttons = document.createElement('div'); buttons.className = 'modal-buttons';
        const later = document.createElement('button'); later.type = 'button'; later.className = 'button-secondary'; later.textContent = 'Später';
        later.addEventListener('click', () => dialog.close());
        buttons.append(later);
        dialog.append(title, hint, list, buttons);
        dialog.addEventListener('close', () => {
            // Gemerkt wird der Stand der noch offenen Punkte – was hier erledigt wurde, zählt nicht mehr dazu.
            const left = items.filter(item => [...list.children].some(row => row.dataset.fullKey === item.key)).map(item => item.key).join('|');
            try { sessionStorage.setItem(POPUP_KEY, left); } catch (error) { /* dann beim nächsten Mal wieder */ }
            dialog.remove();
        });
        document.body.append(dialog);
        dialog.showModal();
        return true;
    }
    // R101: Korrektur freigeben (48 Stunden) – Einsatzleitung oder Sekretariat; der Dolmetscher bekommt eine Mitteilung.
    async function allowEdit(item) {
        const client = TerminCloud.client;
        const { data, error } = await client.rpc('tt_document_edit_decide', { p_id: item.id, p_allow: true, p_hours: 48 });
        if (error) { if (typeof showToast === 'function') showToast(/does not exist|schema cache|could not find/i.test(error.message || '') ? 'Dafür fehlt in der Datenbank noch Update 61 (supabase/update-61.sql).' : TerminCloud.germanError(error), 'error'); return false; }
        const until = data?.allowed_until ? new Date(data.allowed_until).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '';
        TerminCloud.callFunction?.({ action: 'notify', audience: 'einzeln', recipientIds: [item.uploaderId], title: 'Korrektur freigegeben', body: `${item.kind}${item.patient ? ` · ${item.patient}` : ''} – du kannst bis ${until} Uhr bearbeiten (Unterlagen › Bearbeiten).` });
        if (typeof showToast === 'function') showToast(`Freigegeben bis ${until} Uhr – ${item.name} bekommt eine Mitteilung.`, 'success');
        window.setTimeout(refreshCloudInbox, 500);
        return true;
    }
    // Tankkarte vom Dolmetscher nehmen (Admin): zurück ins Büro, Nachricht als gelesen vermerken.
    async function takeBackFuelCard(item) {
        const client = TerminCloud.client;
        const { error } = await client.rpc('tt_fuel_card_set', { p_card: item.refId, p_profile: null, p_place: '' });
        if (error) { if (typeof showToast === 'function') showToast(TerminCloud.germanError(error), 'error'); return false; }
        await client.from('tt_chat').update({ read_at: new Date().toISOString() }).eq('id', item.id);
        if (typeof showToast === 'function') showToast(`Tankkarte ist wieder im Büro – ${item.name} steht nicht mehr als Inhaber.`, 'success');
        window.setTimeout(refreshCloudInbox, 500);
        return true;
    }

    window.refreshCloudInbox = refreshCloudInbox;
    window.refreshCloudUsage = () => refreshUsage(true);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) refreshCloudInbox(); });
    window.setInterval(refreshCloudInbox, 30000);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', refreshCloudInbox);
    else refreshCloudInbox();
})();
