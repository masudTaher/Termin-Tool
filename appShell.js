// Gemeinsame Oberfläche aller Seiten: Seitenleiste, Hell/Dunkel, Einblendungen,
// Bestätigungsdialog und die Gesamtsicherung der Stammdaten.
(function () {
    const THEME_KEY = 'terminTool.theme';
    const MASTER_DATA_KEYS = [
        'terminTool.interpreterDirectory.v1',
        'terminTool.fleet.vehicles.v1',
        'terminTool.fleet.handovers.v1',
        'terminTool.fleet.drivers.v1',
        'terminTool.filterRules.v1'
    ];

    function readTheme() {
        try {
            return localStorage.getItem(THEME_KEY) === 'dark' ? 'dark' : 'light';
        } catch (error) {
            return 'light';
        }
    }

    function applyTheme(theme) {
        document.documentElement.dataset.theme = theme;
        const button = document.getElementById('themeToggle');
        if (button) {
            button.setAttribute('aria-pressed', String(theme === 'dark'));
            button.querySelector('span').textContent = theme === 'dark' ? 'Hell' : 'Dunkel';
        }
    }

    // Sofort setzen, damit die Seite nicht erst hell aufblitzt.
    applyTheme(readTheme());

    // R102: Seitenleiste breit oder schmal (nur Symbole). Ohne eigene Wahl richtet sie sich nach der Fensterbreite;
    // ein Klick auf den Pfeil merkt sich die Wahl. Auf dem Handy ist das Menü ein Einschub – da gilt beides nicht.
    const NAV_KEY = 'terminTool.nav';
    const narrowScreen = window.matchMedia('(max-width: 1320px)');
    const phoneScreen = window.matchMedia('(max-width: 760px)');
    function readNavPref() { try { const value = localStorage.getItem(NAV_KEY); return value === 'compact' || value === 'wide' ? value : ''; } catch (error) { return ''; } }
    function applyNav() {
        const pref = readNavPref();
        const mode = phoneScreen.matches ? 'phone' : pref || (narrowScreen.matches ? 'compact' : 'wide');
        document.documentElement.dataset.nav = mode;
        const button = document.getElementById('navCollapse');
        if (button) {
            const compact = mode === 'compact';
            button.setAttribute('aria-expanded', String(!compact));
            button.title = compact ? 'Menü breit anzeigen' : 'Menü schmal anzeigen (nur Symbole)';
            button.setAttribute('aria-label', button.title);
        }
    }
    applyNav();
    const onScreenChange = () => applyNav();
    (narrowScreen.addEventListener ? narrowScreen.addEventListener('change', onScreenChange) : narrowScreen.addListener(onScreenChange));
    (phoneScreen.addEventListener ? phoneScreen.addEventListener('change', onScreenChange) : phoneScreen.addListener(onScreenChange));
    function toggleNav() {
        const compact = document.documentElement.dataset.nav === 'compact';
        try { localStorage.setItem(NAV_KEY, compact ? 'wide' : 'compact'); } catch (error) { /* gilt dann nur bis zum Neuladen */ }
        applyNav();
    }

    // Die Einsatzleitung lässt sich wie das Portal als App aufs Handy legen.
    (function addAppMeta() {
        const add = (tag, attributes) => { const node = document.createElement(tag); Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value)); document.head.append(node); };
        add('link', { rel: 'manifest', href: 'manifest-admin.json' });
        add('meta', { name: 'theme-color', content: '#10243d' });
        add('meta', { name: 'mobile-web-app-capable', content: 'yes' });
        add('meta', { name: 'apple-mobile-web-app-capable', content: 'yes' });
        add('meta', { name: 'apple-mobile-web-app-title', content: 'Einsatzleitung' });
        add('meta', { name: 'apple-mobile-web-app-status-bar-style', content: 'black-translucent' });
        add('link', { rel: 'apple-touch-icon', href: 'icon-admin-180.png' });
        add('link', { rel: 'icon', type: 'image/png', sizes: '192x192', href: 'icon-admin-192.png' });
    })();

    const icon = paths => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
    const ICONS = {
        check: icon('<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.5l2.5 2.5 4.5-5"/>'),
        card: icon('<rect x="3" y="6" width="18" height="12.5" rx="2"/><path d="M3 10h18M7 14.5h4"/>'),
        swap: icon('<path d="M7 7h12l-3-3M17 17H5l3 3"/>'),
        gate: icon('<path d="M4 21V8l8-5 8 5v13"/><path d="M9 21v-7h6v7"/><path d="M4 12h16"/>'),
        stetho: icon('<path d="M6 3v6a4 4 0 0 0 8 0V3"/><path d="M10 13v3a4 4 0 0 0 8 0v-3"/><circle cx="18" cy="11" r="2"/>'),
        pin: icon('<path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>'),
        filter: icon('<path d="M4 5h16l-6 7.5V19l-4 1.5v-8z"/>'),
        tracking: icon('<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>'),
        people: icon('<circle cx="9" cy="8" r="3.2"/><path d="M3 19.5c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5"/><path d="M16 5.2a3.2 3.2 0 0 1 0 5.6"/><path d="M17.5 14.3c2 .7 3.5 2.6 3.5 5.2"/>'),
        car: icon('<path d="M5 16.5V12l1.8-5a2 2 0 0 1 1.9-1.3h6.6A2 2 0 0 1 17.2 7L19 12v4.500"/><path d="M4 12h16"/><circle cx="7.5" cy="16.5" r="1.8"/><circle cx="16.500" cy="16.500" r="1.800"/><path d="M9.3 16.5h5.4"/>'),
        save: icon('<path d="M12 4v11"/><path d="M7.5 10.500 12 15l4.500-4.500"/><path d="M5 19.500h14"/>'),
        load: icon('<path d="M12 15V4"/><path d="M7.500 8.500 12 4l4.500 4.500"/><path d="M5 19.500h14"/>'),
        folder: icon('<path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/>'),
        archive: icon('<rect x="3.5" y="5" width="17" height="4.5" rx="1.2"/><path d="M5 9.5V18a1.5 1.5 0 0 0 1.5 1.5h11A1.5 1.5 0 0 0 19 18V9.5"/><path d="M10 13.5h4"/>'),
        euro: icon('<path d="M17.5 6.5a6.5 6.5 0 1 0 0 11"/><path d="M4 10.5h9M4 13.5h9"/>'),
        cloud: icon('<path d="M7 18.5a4.5 4.5 0 0 1-.6-8.96 5.5 5.5 0 0 1 10.7 1.1A3.9 3.9 0 0 1 17 18.5z"/>'),
        moon: icon('<path d="M20 14.500A8 8 0 0 1 9.500 4a8 8 0 1 0 10.500 10.500z"/>'),
        home: icon('<path d="M4 11.5 12 5l8 6.500"/><path d="M6 10.500V19h4.500v-5h3v5H18v-8.500"/>'),
        menu: icon('<path d="M4 7h16M4 12h16M4 17h16"/>'),
        clock: icon('<circle cx="12" cy="12.500" r="8"/><path d="M12 8v4.500l3 2M9.500 2.500h5"/>'),
        message: icon('<path d="M4.500 6.500a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.500 3.500v-3.500a2 2 0 0 1-2-2z"/><path d="M8.500 9h7M8.500 12h4.500"/>'),
        calendar: icon('<rect x="4" y="5.5" width="16" height="14" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/><path d="M12 12.5v4M10 14.5h4"/>'),
        patients: icon('<path d="M7.500 3.500H14l4.500 4.500V19a1.500 1.500 0 0 1-1.500 1.500H7.500A1.500 1.500 0 0 1 6 19V5a1.500 1.500 0 0 1 1.500-1.500z"/><path d="M14 3.500V8h4.500"/><path d="M9 12.500h6M9 16h4"/>'),
        collapse: icon('<path d="M14.5 7.5 10 12l4.5 4.5"/><path d="M19 5v14"/>'),
        search: icon('<circle cx="11" cy="11" r="6.5"/><path d="m20 20-4.2-4.2"/>'),
        bell: icon('<path d="M6 9.5a6 6 0 0 1 12 0c0 4.5 2 5.5 2 6.5H4c0-1 2-2 2-6.5z"/><path d="M10 19.5a2 2 0 0 0 4 0"/>'),
        tool: icon('<path d="M14.5 6.5a3.5 3.5 0 0 0 4.3 4.3l-8.3 8.3a2 2 0 0 1-2.8-2.8l8.3-8.3a3.5 3.5 0 0 0-1.5-1.5z"/><path d="M15 4.5 19.5 9"/>')
    };

    // Vier Bereiche: Tagesablauf (Live-Tracking) · Patienten · Fahrzeuge · Dolmetscher – dazu die Verwaltung der Konten.
    const NAV = [
        { group: '', items: [
            { page: 'start', href: 'index.html', label: 'Übersicht', icon: ICONS.home }
        ] },
        { group: 'Tagesablauf', items: [
            { page: 'filtern', href: 'termineFiltern.html', label: 'Filtern', step: '1', icon: ICONS.filter },
            { page: 'tracking', href: 'termineTracking.html', label: 'Live-Tracking', step: '2', icon: ICONS.tracking },
            { page: 'archiv', href: 'archiv.html', label: 'Tagesarchiv', icon: ICONS.archive },
            { page: 'termine', href: 'neueTermine.html', label: 'Neue Termine', icon: ICONS.calendar },
            { page: 'berichte', href: 'neueBerichte.html', label: 'Neue Berichte', icon: ICONS.patients },
            { page: 'rezepte', href: 'neueRezepte.html', label: 'Neue Rezepte', icon: ICONS.patients }
        ] },
        { group: 'Patienten', items: [
            { page: 'patienten', href: 'patienten.html', label: 'Patientenakten', icon: ICONS.patients }
        ] },
        // R109: Jeder Bereich des Fuhrparks ist ein eigener Punkt im Menü – kein Aufklappen mehr. Alle öffnen fahrzeugakte.html
        // mit ?ansicht=<Bereich>; auf der Seite selbst schaltet ein Klick ohne Neuladen um (fahrzeugakteApp.js).
        { group: 'Fahrzeuge', items: [
            // R149: „Fuhrpark“ ist die Tafel (Heute), „Meldungen“ die ausführliche Liste; Heidelberg und Düsseldorf zusammen unter „Standorte“.
            { page: 'fahrzeugakte', view: 'heute', href: 'fahrzeugakte.html?ansicht=heute', label: 'Fuhrpark', icon: ICONS.car, hint: 'Schlüsselbrett und Zu erledigen' },
            { page: 'fahrzeugakte', view: 'uebersicht', href: 'fahrzeugakte.html?ansicht=uebersicht', label: 'Meldungen', icon: ICONS.message, hint: 'Alle offenen Punkte mit Details' },
            { page: 'fahrzeugakte', view: 'fahrzeuge', href: 'fahrzeugakte.html?ansicht=fahrzeuge', label: 'Fahrzeuge', icon: ICONS.folder, hint: 'Große Karten oder Liste, Akte je Fahrzeug' },
            { page: 'fahrzeugakte', view: 'werkstatt', href: 'fahrzeugakte.html?ansicht=werkstatt', label: 'Werkstatt', icon: ICONS.tool, hint: 'Reifen, ATU, Prüfpunkte' },
            { page: 'fahrzeugakte', view: 'fahrerakte', href: 'fahrzeugakte.html?ansicht=fahrerakte', label: 'Fahrerakte', icon: ICONS.people, hint: 'Meldungen über Vorfahrer' },
            { page: 'fahrzeugakte', view: 'tankkarten', href: 'fahrzeugakte.html?ansicht=tankkarten', label: 'Tankkarten', icon: ICONS.card, hint: 'Wer hat welche Karte' },
            { page: 'fahrzeugakte', view: 'standorte', href: 'fahrzeugakte.html?ansicht=standorte', label: 'Heidelberg · Düsseldorf', icon: ICONS.pin, hint: 'Fahrzeuge der Kollegen dort' },
            { page: 'fahrzeugakte', view: 'archiv', href: 'fahrzeugakte.html?ansicht=archiv', label: 'Fuhrpark-Archiv', icon: ICONS.archive, hint: 'Abgegebene Fahrzeuge' },
            { page: 'fahrzeuge', href: 'fahrzeuge.html', label: 'Übergaben', icon: ICONS.swap, hint: 'Wer hat welches Auto' }
        ] },
        { group: 'Dolmetscher', items: [
            { page: 'dolmetscher', href: 'dolmetscher.html', label: 'Dolmetscher', icon: ICONS.people },
            { page: 'aerzte', href: 'aerzte.html', label: 'Ärzte & Standorte', icon: ICONS.pin },
            { page: 'abrechnung', href: 'abrechnung.html', label: 'Abrechnung', icon: ICONS.euro },
            { page: 'heidelberg', href: 'heidelberg.html', label: 'Abrechnung Heidelberg', icon: ICONS.euro, hint: 'Nur Parkbelege' },
            { page: 'fest', href: 'festangestellte.html', label: 'Festangestellte', icon: ICONS.clock },
            { page: 'kontrolle', href: 'kontrolle.html', label: 'Kontrolle', icon: ICONS.check },
            { page: 'nachrichten', href: 'nachrichten.html', label: 'Nachrichten', icon: ICONS.message }
        ] },
        { group: 'Verwaltung', items: [
            { page: 'team', href: 'team.html', label: 'Team', icon: ICONS.cloud },
            { page: 'pforte', href: 'pforte.html', label: 'Pforte', icon: ICONS.gate },
            { page: 'arzt', href: 'arzt.html', label: 'Ärzte · PR', icon: ICONS.stetho },
            { page: 'technik', href: 'technik.html', label: 'Technik', icon: ICONS.tool, hint: 'Problemmeldungen aus der App' }
        ] }
    ];

    function buildShell() {
        // R87/R89: Der Fuhrpark hat Bereiche; ein Sprung mit ?ansicht=<Bereich> öffnet den passenden (die Seite selbst schaltet um
        // und markiert den Unterpunkt links im Menü).
        const wantedView = document.body.dataset.page === 'fahrzeugakte' ? (location.search.match(/[?&]ansicht=([a-z]+)/) || [])[1] : '';
        if (wantedView) document.body.dataset.view = wantedView;
        const current = document.body.dataset.page || '';
        // Bereiche des Fuhrparks (view): aktuell ist nur der Bereich aus der Adresse – die Seite selbst markiert beim Umschalten nach.
        // Der erste Bereich („Fuhrpark“) trägt data-nav="fahrzeugakte" und bekommt so das Zählerschild aus dem Eingang; Werkstatt und
        // Fahrerakte zählen ihre offenen Punkte selbst (data-nav-view-badge).
        const isCurrent = item => item.page === current && (!item.view || item.view === (wantedView || ''));
        const navKey = item => (item.view && item.view !== 'heute' ? `${item.page}-${item.view}` : item.page);   // R149: der erste Bereich ist „Heute“
        const viewAttrs = item => (item.view ? ` data-nav-view="${item.view}"` : '');
        const viewBadge = item => (item.view && ['uebersicht', 'werkstatt', 'fahrerakte'].includes(item.view) ? `<b class="nav-badge" data-nav-view-badge="${item.view}" hidden></b>` : '');
        const nav = document.createElement('aside');
        nav.className = 'app-nav';
        nav.innerHTML = `
            <div class="app-nav-top">
                <a class="app-brand" href="index.html" aria-label="Medical Office Bonn – Übersicht">
                    <span class="app-brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false"><path d="M3 12.5h4l2-4.5 3.2 8.6 2.6-6.4 1.4 2.3H21"/></svg></span>
                    <span class="app-brand-copy"><strong>Medical Office Bonn</strong><small>Transport und Dolmetscher</small></span>
                </a>
                <button type="button" class="app-nav-collapse" id="navCollapse" aria-expanded="true" title="Menü schmal anzeigen (nur Symbole)" aria-label="Menü schmal anzeigen (nur Symbole)">${ICONS.collapse}</button>
            </div>
            <button type="button" class="app-nav-link app-nav-search" id="quickOpenButton" title="Seite suchen und öffnen (Strg + K)">${ICONS.search}<span>Seite suchen …<small>Strg + K</small></span><kbd aria-hidden="true">⌘K</kbd></button>
            <a class="app-nav-link app-nav-switch" id="switchToPortal" data-admin-switch href="portal.html" title="Zur App der Dolmetscher wechseln (nur für Admins sichtbar)" hidden>${ICONS.swap}<span>Zur Dolmetscher-App</span></a>
            <nav aria-label="Hauptnavigation">
                ${NAV.map(section => `
                    ${section.group ? `<p class="app-nav-group">${section.group}</p>` : ''}
                    ${section.items.map(item => `
                        <a class="app-nav-link" data-nav="${navKey(item)}"${viewAttrs(item)} href="${item.href}" title="${item.hint ? `${item.label} – ${item.hint}` : item.label}"${isCurrent(item) ? ' aria-current="page"' : ''}>
                            ${item.icon}<span>${item.label}${item.hint && !item.view ? `<small>${item.hint}</small>` : ''}</span>${item.step ? `<em aria-hidden="true">${item.step}</em>` : ''}${viewBadge(item)}
                        </a>`).join('')}
                `).join('')}
            </nav>
            <div class="app-nav-footer">
                <div class="app-nav-tools">
                    <button type="button" class="app-nav-link" id="exportMasterData" title="Dolmetscher, Fahrzeuge, Übergaben und Filterregeln in eine Datei sichern">${ICONS.save}<span>Sichern</span></button>
                    <button type="button" class="app-nav-link" id="importMasterDataButton" title="Sicherungsdatei laden">${ICONS.load}<span>Laden</span></button>
                    <button type="button" class="app-nav-link" id="themeToggle" aria-pressed="false" title="Hell / Dunkel umschalten">${ICONS.moon}<span>Dunkel</span></button>
                </div>
                <input type="file" id="importMasterDataFile" accept=".json,application/json" hidden>
                <div class="app-nav-cloud" id="navCloud">
                    <a class="app-nav-note" id="navCloudState" href="team.html"><i aria-hidden="true"></i><span>Lokal gespeichert; mit Anmeldung unter „Team“ auch online</span></a>
                    <div id="navStorage" class="nav-storage" hidden></div>
                </div>
            </div>`;
        document.body.prepend(nav);
        // R99: Sprache (DE · EN · AR) direkt unter dem Namen.
        if (window.I18n) { const top = nav.querySelector('.app-nav-top'); const slot = document.createElement('div'); top.after(slot); window.I18n.mount(slot); slot.replaceWith(...slot.childNodes); }

        // Handy: unten eine feste Leiste mit den wichtigsten Seiten, „Mehr“ öffnet das ganze Menü.
        const tabs = [
            { page: 'start', href: 'index.html', label: 'Übersicht', icon: ICONS.home },
            { page: 'tracking', href: 'termineTracking.html', label: 'Tag', icon: ICONS.tracking },
            { page: 'patienten', href: 'patienten.html', label: 'Patienten', icon: ICONS.patients },
            { page: 'fahrzeugakte', href: 'fahrzeugakte.html', label: 'Fuhrpark', icon: ICONS.car }
        ];
        const tabbar = document.createElement('nav');
        tabbar.className = 'app-tabbar';
        tabbar.setAttribute('aria-label', 'Schnellzugriff');
        tabbar.innerHTML = tabs.map(item => `<a class="app-tab" data-tab="${item.page}" href="${item.href}"${item.page === current ? ' aria-current="page"' : ''}>${item.icon}<span>${item.label}</span></a>`).join('')
            + `<button type="button" class="app-tab" id="appMenuToggle" aria-expanded="false" aria-controls="appNavDrawer">${ICONS.menu}<span>Mehr</span></button>`;
        nav.id = 'appNavDrawer';
        document.body.append(tabbar);
        const closeButton = document.createElement('button');
        closeButton.type = 'button';
        closeButton.className = 'app-nav-close';
        closeButton.setAttribute('aria-label', 'Menü schließen');
        closeButton.textContent = '×';
        nav.prepend(closeButton);
        const setMenu = open => {
            document.body.classList.toggle('nav-open', open);
            document.getElementById('appMenuToggle').setAttribute('aria-expanded', String(open));
        };
        document.getElementById('appMenuToggle').addEventListener('click', () => setMenu(!document.body.classList.contains('nav-open')));
        closeButton.addEventListener('click', () => setMenu(false));
        document.addEventListener('keydown', event => { if (event.key === 'Escape') setMenu(false); });

        const toasts = document.createElement('div');
        toasts.id = 'toastRegion';
        toasts.className = 'toast-region';
        toasts.setAttribute('role', 'status');
        toasts.setAttribute('aria-live', 'polite');
        toasts.setAttribute('popover', 'manual');      // damit Anzeigen auch über geöffneten Dialogen liegen
        document.body.append(toasts);

        applyTheme(readTheme());
        // Kein Internet: schmales Band oben (R74)
        const offlineBand = document.createElement('p');
        offlineBand.id = 'offlineBand'; offlineBand.className = 'offline-band'; offlineBand.setAttribute('role', 'status'); offlineBand.hidden = true;
        offlineBand.textContent = 'Kein Internet – die Seite zeigt den letzten Stand. Speichern klappt wieder, sobald die Verbindung da ist.';
        document.body.prepend(offlineBand);
        const showOffline = () => { offlineBand.hidden = navigator.onLine !== false; };
        window.addEventListener('online', showOffline); window.addEventListener('offline', showOffline); showOffline();
        document.getElementById('themeToggle').addEventListener('click', () => {
            const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
            try { localStorage.setItem(THEME_KEY, next); } catch (error) { /* Auswahl gilt dann nur bis zum Neuladen. */ }
            applyTheme(next);
        });
        document.getElementById('exportMasterData').addEventListener('click', exportMasterData);
        document.getElementById('importMasterDataButton').addEventListener('click', () => document.getElementById('importMasterDataFile').click());
        document.getElementById('importMasterDataFile').addEventListener('change', importMasterData);
        document.getElementById('navCollapse').addEventListener('click', toggleNav);
        applyNav();
        buildInbox();
        buildCarsBell();
        buildFuelBell();
        buildQuickOpen();
    }

    // ---------- R106: Tankkarten-Glocke ----------
    // Wer hat gerade eine Tankkarte (oder an welchem Standort liegt sie)? Dazu Rückgaben, die ein Dolmetscher per Nachricht
    // gemeldet hat – der Admin nimmt die Karte hier mit einem Klick ins Büro zurück. Keine Karten von der Seite, nur die Glocke.
    let fuelState = { cards: [], returns: [], admin: false, takeBack: null };
    function buildFuelBell() {
        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'fuelBell';
        button.className = 'fuel-bell';
        button.hidden = true;
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-controls', 'fuelPanel');
        button.innerHTML = `${ICONS.card}<b class="fuel-bell-count" hidden></b>`;
        const panel = document.createElement('div');
        panel.id = 'fuelPanel';
        panel.className = 'cars-panel fuel-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-labelledby', 'fuelPanelTitle');
        panel.hidden = true;
        panel.innerHTML = `<header class="cars-panel-head"><h2 id="fuelPanelTitle">Tankkarten unterwegs</h2><button type="button" class="cars-panel-close" id="fuelPanelClose" aria-label="Schließen">×</button></header>
            <ul class="cars-list" id="fuelList"></ul>
            <footer class="cars-panel-foot"><a href="fahrzeugakte.html?ansicht=tankkarten" class="button-secondary">Tankkarten verwalten</a></footer>`;
        document.body.append(button, panel);
        const setOpen = open => {
            panel.hidden = !open;
            button.setAttribute('aria-expanded', String(open));
            if (open) { renderFuel(); window.setTimeout(() => document.getElementById('fuelPanelClose').focus(), 30); }
        };
        button.addEventListener('click', () => setOpen(panel.hidden));
        document.getElementById('fuelPanelClose').addEventListener('click', () => setOpen(false));
        document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) setOpen(false); });
        document.addEventListener('click', event => { if (!panel.hidden && !panel.contains(event.target) && !button.contains(event.target)) setOpen(false); });
        const refresh = () => {
            button.hidden = button.dataset.ready !== '1';
            const count = fuelState.cards.length;
            const badge = button.querySelector('.fuel-bell-count');
            badge.hidden = !count; badge.textContent = String(count);
            button.classList.toggle('is-out', count > 0);
            button.classList.toggle('has-return', fuelState.returns.length > 0);
            button.title = fuelState.returns.length ? `${fuelState.returns.length} ${fuelState.returns.length === 1 ? 'Tankkarte wurde' : 'Tankkarten wurden'} abgegeben – bitte ins Büro zurücknehmen` : count ? `${count} ${count === 1 ? 'Tankkarte ist' : 'Tankkarten sind'} unterwegs` : 'Alle Tankkarten sind im Büro';
            button.setAttribute('aria-label', button.title);
            if (!panel.hidden) renderFuel();
        };
        window.AppFuel = {
            set(state, ready = true) { fuelState = { cards: [], returns: [], admin: false, takeBack: null, ...(state || {}) }; button.dataset.ready = ready ? '1' : '0'; refresh(); },
            open: () => { refresh(); window.setTimeout(() => setOpen(true), 0); }, close: () => setOpen(false), state: () => fuelState
        };
    }
    function renderFuel() {
        const list = document.getElementById('fuelList');
        if (!list) return;
        const day = iso => iso ? new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) : '';
        const returnedIds = new Set(fuelState.returns.map(item => item.refId).filter(Boolean));
        list.replaceChildren(...fuelState.cards.map(item => {
            const row = document.createElement('li');
            const returned = returnedIds.has(item.id) || fuelState.returns.some(entry => !entry.refId && entry.name === item.name);
            row.className = `cars-item fuel-item${item.place ? ' is-allowed' : ''}${returned ? ' is-returned' : ''}`;
            const name = document.createElement('strong'); name.textContent = item.name;
            const card = document.createElement('span'); card.className = 'cars-item-car'; card.textContent = `Karte ${item.number}`; card.setAttribute('data-no-i18n', '');
            const meta = document.createElement('small');
            meta.textContent = returned ? 'abgegeben – laut Nachricht wieder im Büro' : item.place ? 'liegt am Standort' : item.since ? `seit ${day(item.since)}` : '';
            row.append(name, card, meta);
            if (returned && fuelState.admin && typeof fuelState.takeBack === 'function') {
                const entry = fuelState.returns.find(r => r.refId === item.id) || fuelState.returns.find(r => r.name === item.name);
                const take = document.createElement('button');
                take.type = 'button'; take.className = 'button-primary fuel-take'; take.textContent = 'Zurücknehmen';
                take.addEventListener('click', async event => { event.stopPropagation(); take.disabled = true; const ok = await fuelState.takeBack(entry); if (!ok) take.disabled = false; });
                row.append(take);
            } else if (item.holderId) {
                const link = document.createElement('a');
                link.href = `nachrichten.html?an=${encodeURIComponent(item.holderId)}`;
                link.className = 'cars-item-chat'; link.title = `${item.name} anschreiben`; link.setAttribute('aria-label', `${item.name} anschreiben`);
                link.innerHTML = ICONS.message;
                row.append(link);
            }
            return row;
        }));
        if (!fuelState.cards.length) { const empty = document.createElement('li'); empty.className = 'cars-empty'; empty.textContent = 'Alle Tankkarten sind im Büro.'; list.append(empty); }
    }

    // ---------- R104: Auto-Glocke ab 14:30 Uhr ----------
    // Neben der Glocke: Auto mit Zähler – wie viele Autos noch draußen sind. Ein Klick zeigt kurz und knapp, wer welches Auto
    // (Mietwagen / Diplomatisch) noch abgeben muss. Autos, die über Nacht bleiben dürfen (früher Termin, Notdienst), stehen
    // grau darunter und zählen nicht. Die Liste liefert cloudInbox.js (AppCars.set).
    const CARS_FROM = 14 * 60 + 30;
    let carsList = [];
    const minutesNow = () => { const now = new Date(); return now.getHours() * 60 + now.getMinutes(); };
    function buildCarsBell() {
        const button = document.createElement('button');
        button.type = 'button';
        button.id = 'carsBell';
        button.className = 'cars-bell';
        button.hidden = true;
        button.setAttribute('aria-haspopup', 'dialog');
        button.setAttribute('aria-expanded', 'false');
        button.setAttribute('aria-controls', 'carsPanel');
        button.innerHTML = `${ICONS.car}<i class="cars-bell-ring" aria-hidden="true">${ICONS.bell}</i><b class="cars-bell-count" hidden></b>`;
        const panel = document.createElement('div');
        panel.id = 'carsPanel';
        panel.className = 'cars-panel';
        panel.setAttribute('role', 'dialog');
        panel.setAttribute('aria-labelledby', 'carsPanelTitle');
        panel.hidden = true;
        panel.innerHTML = `<header class="cars-panel-head"><h2 id="carsPanelTitle">Autos noch draußen</h2><button type="button" class="cars-panel-close" id="carsPanelClose" aria-label="Schließen">×</button></header>
            <p class="cars-panel-hint" id="carsPanelHint"></p>
            <ul class="cars-list" id="carsList"></ul>
            <footer class="cars-panel-foot"><a href="fahrzeuge.html" class="button-secondary">Zu den Übergaben</a><a href="nachrichten.html" class="button-secondary">Nachricht schreiben</a></footer>`;
        document.body.append(button, panel);
        const setOpen = open => {
            panel.hidden = !open;
            button.setAttribute('aria-expanded', String(open));
            if (open) { renderCars(); window.setTimeout(() => document.getElementById('carsPanelClose').focus(), 30); }
        };
        button.addEventListener('click', () => setOpen(panel.hidden));
        document.getElementById('carsPanelClose').addEventListener('click', () => setOpen(false));
        document.addEventListener('keydown', event => { if (event.key === 'Escape' && !panel.hidden) setOpen(false); });
        document.addEventListener('click', event => { if (!panel.hidden && !panel.contains(event.target) && !button.contains(event.target)) setOpen(false); });
        // Die Glocke ist immer da (nur für angemeldete Einsatzleitung) und zeigt, wie viele Autos gerade draußen sind.
        // Ab 14:30 Uhr blinkt sie, solange noch ein Auto abgegeben werden muss – als Erinnerung, die Fahrer anzusprechen.
        const refresh = () => {
            const due = carsList.filter(item => !item.keep);
            const late = due.length > 0 && minutesNow() >= CARS_FROM;
            button.hidden = button.dataset.ready !== '1';
            const badge = button.querySelector('.cars-bell-count');
            badge.hidden = !due.length; badge.textContent = String(due.length);
            button.classList.toggle('is-out', due.length > 0);
            button.classList.toggle('is-due', late);
            button.title = late ? `${due.length} ${due.length === 1 ? 'Auto ist' : 'Autos sind'} noch draußen – Zeit, die Fahrer an die Rückgabe zu erinnern` : due.length ? `${due.length} ${due.length === 1 ? 'Auto ist' : 'Autos sind'} gerade unterwegs` : carsList.length ? 'Alle Autos, die draußen sind, dürfen über Nacht bleiben' : 'Alle Autos sind zurück';
            button.setAttribute('aria-label', button.title);
            if (!panel.hidden) renderCars();
        };
        window.setInterval(refresh, 60000);
        window.AppCars = {
            // ready: erst zeigen, wenn die Einsatzleitung angemeldet ist (cloudInbox.js ruft set() nur dann mit Liste auf).
            set(list, ready = true) { carsList = Array.isArray(list) ? list : []; button.dataset.ready = ready ? '1' : '0'; refresh(); },
            // Öffnen erst nach dem laufenden Klick – sonst schließt der „Klick außerhalb“ das Fenster sofort wieder.
            open: () => { refresh(); window.setTimeout(() => setOpen(true), 0); }, close: () => setOpen(false),
            due: () => carsList.filter(item => !item.keep), all: () => carsList.slice()
        };
    }
    function renderCars() {
        const list = document.getElementById('carsList');
        if (!list) return;
        const typeShort = type => type === 'Mietwagen' ? 'Mietwagen' : 'Dipl.';
        const hint = document.getElementById('carsPanelHint');
        const due = carsList.filter(item => !item.keep);
        if (hint) hint.textContent = !carsList.length ? '' : minutesNow() >= CARS_FROM ? (due.length ? 'Ab 14:30 Uhr: Diese Fahrer sollten das Auto jetzt zurückbringen.' : 'Alle, die noch unterwegs sind, dürfen das Auto behalten.') : 'Gerade unterwegs – ab 14:30 Uhr erinnert die Glocke an die Rückgabe.';
        list.replaceChildren(...carsList.map(item => {
            const row = document.createElement('li');
            row.className = `cars-item${item.keep ? ' is-allowed' : ''}`;
            const name = document.createElement('strong'); name.textContent = item.name;
            const car = document.createElement('span'); car.className = 'cars-item-car';
            car.textContent = `${item.plate} · ${typeShort(item.type)}`;
            car.setAttribute('data-no-i18n', '');
            const meta = document.createElement('small');
            meta.textContent = item.keep ? (item.reason || 'darf bleiben') : (item.since ? `seit ${item.since} Uhr` : '');
            row.append(name, car, meta);
            if (item.driverId) {
                const link = document.createElement('a');
                link.href = `nachrichten.html?an=${encodeURIComponent(item.driverId)}`;
                link.className = 'cars-item-chat';
                link.title = `${item.name} anschreiben`;
                link.setAttribute('aria-label', `${item.name} anschreiben`);
                link.innerHTML = ICONS.message;
                row.append(link);
            }
            return row;
        }));
        if (!carsList.length) { const empty = document.createElement('li'); empty.className = 'cars-empty'; empty.textContent = 'Alle Autos sind zurück.'; list.append(empty); }
    }

    // ---------- R102: Glocke oben rechts + Einschub „Eingang“ ----------
    // Auf jeder Seite: Was gerade auf die Einsatzleitung wartet (Nachrichten, Unterlagen, Schäden …) und was zuletzt
    // hereinkam – ohne erst zur Übersicht oder zu „Nachrichten“ zu gehen. Die Punkte liefert cloudInbox.js (AppInbox.setItems).
    let inboxItems = [];
    function buildInbox() {
        const bell = document.createElement('button');
        bell.type = 'button';
        bell.id = 'inboxBell';
        bell.className = 'inbox-bell';
        bell.setAttribute('aria-haspopup', 'dialog');
        bell.setAttribute('aria-expanded', 'false');
        bell.setAttribute('aria-controls', 'inboxDrawer');
        bell.title = 'Eingang – was gerade wartet';
        bell.setAttribute('aria-label', 'Eingang – was gerade wartet');
        bell.innerHTML = `${ICONS.bell}<b class="inbox-bell-count" hidden></b>`;
        const drawer = document.createElement('aside');
        drawer.id = 'inboxDrawer';
        drawer.className = 'inbox-drawer';
        drawer.setAttribute('role', 'dialog');
        drawer.setAttribute('aria-labelledby', 'inboxDrawerTitle');
        drawer.hidden = true;
        drawer.innerHTML = `
            <header class="inbox-drawer-head">
                <h2 id="inboxDrawerTitle">Eingang</h2>
                <button type="button" class="inbox-drawer-close" id="inboxDrawerClose" aria-label="Eingang schließen">×</button>
            </header>
            <p class="inbox-drawer-hint">Ein Klick öffnet die Stelle direkt.</p>
            <section class="inbox-section"><h3>Wartet auf dich</h3><ul class="inbox-list" id="inboxWaiting"></ul><p class="inbox-empty" id="inboxWaitingEmpty">Alles erledigt – im Moment wartet nichts.</p></section>
            <section class="inbox-section"><h3>Zuletzt gemeldet</h3><ul class="inbox-list inbox-list-recent" id="inboxRecent"></ul><p class="inbox-empty" id="inboxRecentEmpty">Seit dem Öffnen kam nichts Neues herein.</p></section>
            <footer class="inbox-drawer-foot"><a href="nachrichten.html" class="button-secondary">Zu den Nachrichten</a><a href="index.html" class="button-secondary">Zur Übersicht</a></footer>`;
        const backdrop = document.createElement('div');
        backdrop.className = 'inbox-backdrop';
        backdrop.hidden = true;
        document.body.append(bell, backdrop, drawer);
        const setOpen = open => {
            drawer.hidden = !open; backdrop.hidden = !open;
            document.body.classList.toggle('inbox-open', open);
            bell.setAttribute('aria-expanded', String(open));
            if (open) { window.Notices?.dismissAll(); renderInbox(); window.setTimeout(() => document.getElementById('inboxDrawerClose').focus(), 30); }
            else if (document.activeElement && drawer.contains(document.activeElement)) bell.focus();
        };
        bell.addEventListener('click', () => setOpen(drawer.hidden));
        backdrop.addEventListener('click', () => setOpen(false));
        document.getElementById('inboxDrawerClose').addEventListener('click', () => setOpen(false));
        document.addEventListener('keydown', event => { if (event.key === 'Escape' && !drawer.hidden) setOpen(false); });
        document.addEventListener('tt-notice', () => { if (!drawer.hidden) renderInbox(); });
        window.AppInbox = {
            open: () => setOpen(true), close: () => setOpen(false),
            setItems(items) {
                inboxItems = Array.isArray(items) ? items : [];
                const count = inboxItems.reduce((sum, item) => sum + (Number(item.count) || 1), 0);
                const badge = bell.querySelector('.inbox-bell-count');
                badge.hidden = !count; badge.textContent = count > 99 ? '99+' : String(count);
                bell.classList.toggle('has-items', count > 0);
                bell.title = count ? `Eingang – ${count} ${count === 1 ? 'Punkt wartet' : 'Punkte warten'}` : 'Eingang – nichts wartet';
                bell.setAttribute('aria-label', bell.title);
                if (!drawer.hidden) renderInbox();
            },
            // Kurzes Wackeln der Glocke, wenn etwas Neues hereinkommt.
            ring() { bell.classList.remove('is-ringing'); void bell.offsetWidth; bell.classList.add('is-ringing'); window.setTimeout(() => bell.classList.remove('is-ringing'), 1200); }
        };
    }
    function renderInbox() {
        const waiting = document.getElementById('inboxWaiting');
        const recent = document.getElementById('inboxRecent');
        if (!waiting || !recent) return;
        waiting.replaceChildren(...inboxItems.map(item => {
            const row = document.createElement('li');
            row.dataset.key = String(item.key || '').split(':')[0];
            const link = document.createElement('a');
            link.href = item.href || 'index.html';
            link.className = 'inbox-link';
            const strong = document.createElement('strong'); strong.textContent = item.title;
            const span = document.createElement('span'); span.textContent = item.text || '';
            link.append(strong, span);
            row.append(link);
            if (item.action && typeof item.action.run === 'function') {
                const button = document.createElement('button');
                button.type = 'button'; button.className = 'button-primary inbox-action'; button.textContent = item.action.label;
                button.addEventListener('click', async () => { button.disabled = true; const ok = await item.action.run(); if (ok) row.remove(); else button.disabled = false; document.getElementById('inboxWaitingEmpty').hidden = Boolean(waiting.children.length); });
                row.append(button);
            }
            return row;
        }));
        document.getElementById('inboxWaitingEmpty').hidden = Boolean(inboxItems.length);
        // Autos und Tankkarten haben eigene Glocken – hier nur der Rest.
        const list = (window.Notices?.history() || []).filter(item => !/^(cars|fuel):/.test(String(item.id))).slice(0, 12);
        recent.replaceChildren(...list.map(item => {
            const row = document.createElement('li');
            row.dataset.kind = item.kind;
            const link = document.createElement(item.href ? 'a' : 'div');
            if (item.href) link.href = item.href;
            link.className = 'inbox-link';
            const strong = document.createElement('strong'); strong.textContent = item.title;
            const span = document.createElement('span'); span.textContent = item.text || '';
            const small = document.createElement('small'); small.textContent = window.Notices?.timeText(item.at) || '';
            link.append(strong, span, small);
            row.append(link);
            return row;
        }));
        document.getElementById('inboxRecentEmpty').hidden = Boolean(list.length);
    }

    // ---------- R102: Schnell öffnen (Strg + K) ----------
    // Tippen, was man sucht („rez“, „tank“, „fest“) – Pfeiltasten, Enter öffnet. Findet alle Seiten und Bereiche des Menüs.
    const fold = text => String(text || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ß/g, 'ss');
    function quickTargets() {
        const list = [];
        NAV.forEach(section => section.items.forEach(item => {
            list.push({ label: item.label, hint: [item.view ? 'Fuhrpark' : section.group, item.hint].filter(Boolean).join(' · '), href: item.href, icon: item.icon });
        }));
        if (!document.getElementById('switchToPortal')?.hidden) list.push({ label: 'Zur Dolmetscher-App', hint: 'Portal der Dolmetscher', href: 'portal.html', icon: ICONS.swap });
        list.push({ label: document.documentElement.dataset.theme === 'dark' ? 'Helle Ansicht' : 'Dunkle Ansicht', hint: 'Hell / Dunkel umschalten', run: () => document.getElementById('themeToggle').click(), icon: ICONS.moon });
        list.push({ label: document.documentElement.dataset.nav === 'compact' ? 'Menü breit anzeigen' : 'Menü schmal anzeigen', hint: 'Seitenleiste', run: toggleNav, icon: ICONS.collapse });
        list.push({ label: 'Eingang öffnen', hint: 'Was gerade wartet', run: () => window.AppInbox?.open(), icon: ICONS.bell });
        return list;
    }
    function buildQuickOpen() {
        const dialog = document.createElement('dialog');
        dialog.id = 'quickOpen';
        dialog.className = 'quick-open';
        dialog.setAttribute('aria-label', 'Seite suchen und öffnen');
        dialog.innerHTML = `
            <form class="quick-open-form" role="search">
                ${ICONS.search}
                <input type="search" id="quickOpenInput" placeholder="Seite oder Bereich suchen …" autocomplete="off" spellcheck="false" aria-label="Seite oder Bereich suchen" aria-controls="quickOpenList" aria-expanded="true" role="combobox">
                <kbd>Esc</kbd>
            </form>
            <ul id="quickOpenList" class="quick-open-list" role="listbox"></ul>
            <p class="quick-open-foot">↑↓ wählen · Enter öffnet · Strg + K von überall</p>`;
        document.body.append(dialog);
        const input = dialog.querySelector('#quickOpenInput');
        const list = dialog.querySelector('#quickOpenList');
        let rows = [];
        let active = 0;
        const paint = () => rows.forEach((row, index) => { row.classList.toggle('is-active', index === active); row.setAttribute('aria-selected', String(index === active)); if (index === active) row.scrollIntoView({ block: 'nearest' }); });
        const choose = target => { dialog.close(); if (!target) return; if (typeof target.run === 'function') target.run(); else window.location.href = target.href; };
        const render = () => {
            const query = fold(input.value.trim());
            const words = query.split(/\s+/).filter(Boolean);
            const scored = quickTargets().map(target => {
                const label = fold(target.label); const hint = fold(target.hint);
                if (!words.length) return { target, score: 1 };
                let score = 0;
                for (const word of words) {
                    if (label.startsWith(word)) score += 3;
                    else if (label.includes(word)) score += 2;
                    else if (hint.includes(word)) score += 1;
                    else return null;
                }
                return { target, score };
            }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 10);
            rows = scored.map(({ target }) => {
                const row = document.createElement('li');
                row.setAttribute('role', 'option');
                row.innerHTML = `${target.icon || ''}<span><strong>${target.label}</strong>${target.hint ? `<small>${target.hint}</small>` : ''}</span>`;
                row.addEventListener('mousedown', event => { event.preventDefault(); choose(target); });
                row.dataset.href = target.href || '';
                return row;
            });
            list.replaceChildren(...rows);
            if (!rows.length) { const empty = document.createElement('li'); empty.className = 'quick-open-empty'; empty.textContent = 'Nichts gefunden – anders schreiben, zum Beispiel „Rezepte“ oder „Tankkarten“.'; list.append(empty); }
            active = 0; paint();
            list.dataset.targets = JSON.stringify(scored.map(({ target }) => target.label));
        };
        input.addEventListener('input', render);
        dialog.querySelector('form').addEventListener('submit', event => { event.preventDefault(); const picked = quickTargets().find(target => target.label === (rows[active]?.querySelector('strong')?.textContent || '')); choose(picked); });
        input.addEventListener('keydown', event => {
            if (event.key === 'ArrowDown') { event.preventDefault(); active = Math.min(rows.length - 1, active + 1); paint(); }
            else if (event.key === 'ArrowUp') { event.preventDefault(); active = Math.max(0, active - 1); paint(); }
        });
        dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
        const open = () => { if (dialog.open) return; input.value = ''; render(); dialog.showModal(); input.focus(); };
        document.getElementById('quickOpenButton').addEventListener('click', open);
        document.addEventListener('keydown', event => {
            if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') { event.preventDefault(); open(); }
        });
        window.openQuickOpen = open;
    }

    // Anzeige oben in der Mitte: grün = gespeichert (5 Sekunden), rot = Problem (bleibt länger).
    // Ein Tipp auf die rote Anzeige führt zur Stelle des Fehlers (options.target: Element oder CSS-Auswahl;
    // ohne Angabe das erste sichtbare Feld mit Fehlermeldung). Optional mit einer Aktion wie „Rückgängig“.
    const TOAST_ICONS = {
        success: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8 12.500l2.800 2.800L16.500 9.500"/></svg>',
        error: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 3 19.500h18z"/><path d="M12 10v4.500M12 17h.01"/></svg>',
        info: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>'
    };

    function findProblem(target) {
        if (typeof target === 'string') { try { target = document.querySelector(target); } catch (error) { target = null; } }
        if (target instanceof Element) return target;
        return [...document.querySelectorAll('.field-error:not([hidden]), [aria-invalid="true"]')].find(node => node.getClientRects().length) || null;
    }

    window.jumpToProblem = function (target) {
        const node = findProblem(target);
        if (!node) return false;
        // Zugeklappte Bereiche öffnen, damit die Stelle sichtbar ist.
        for (let parent = node.parentElement; parent; parent = parent.parentElement) { if (parent.tagName === 'DETAILS') parent.open = true; }
        node.scrollIntoView({ behavior: 'smooth', block: 'center' });
        if (node.matches('input, select, textarea, button, a[href], [tabindex]')) node.focus({ preventScroll: true });
        node.classList.add('is-flagged');
        window.setTimeout(() => node.classList.remove('is-flagged'), 2600);
        return true;
    };

    // Die Anzeige wohnt in <body>. Ist ein Dialog offen (showModal), nimmt der Browser außerhalb davon keine Klicks an –
    // „Rückgängig“ oder „Zur Stelle“ blieben tot. Deshalb zieht die Anzeige in den obersten offenen Dialog um und kehrt
    // zurück, sobald er sich schließt (auch wenn der Dialog dabei ganz von der Seite verschwindet).
    let toastRegion = null;
    const raiseToasts = region => {
        // Oberste Ebene des Browsers: so liegt die Anzeige auch über einem geöffneten Dialog.
        if (typeof region.showPopover !== 'function') return;
        try { if (region.matches(':popover-open')) region.hidePopover(); region.showPopover(); } catch (error) { /* ältere Browser: normale Ebene */ }
    };
    function placeToasts() {
        const region = toastRegion || (toastRegion = document.getElementById('toastRegion'));
        if (!region) return null;
        let modal = null;
        try { modal = [...document.querySelectorAll('dialog[open]')].filter(node => node.matches(':modal')).pop() || null; } catch (error) { modal = null; }
        const home = modal || document.body;
        if (region.parentElement !== home) {
            try { if (region.matches(':popover-open')) region.hidePopover(); } catch (error) { /* ältere Browser */ }
            home.append(region);
            if (modal) modal.addEventListener('close', () => window.setTimeout(() => { if (placeToasts()?.children.length) raiseToasts(toastRegion); }, 0), { once: true });
        }
        return region;
    }

    window.showToast = function (message, kind = 'info', options = {}) {
        const region = placeToasts();
        if (!region) return;
        const toast = document.createElement('div');
        toast.className = 'toast';
        toast.dataset.kind = kind;
        toast.insertAdjacentHTML('afterbegin', TOAST_ICONS[kind] || TOAST_ICONS.info);
        const text = document.createElement('span');
        text.textContent = message;
        toast.append(text);
        const duration = options.duration || (kind === 'error' ? 10000 : 5000);
        toast.style.setProperty('--toast-time', `${duration}ms`);
        const remove = () => toast.remove();
        if (options.actionLabel && typeof options.onAction === 'function') {
            const action = document.createElement('button');
            action.type = 'button';
            action.textContent = options.actionLabel;
            action.addEventListener('click', event => { event.stopPropagation(); remove(); options.onAction(); });
            toast.append(action);
        }
        // options.href: Meldung von außen (neue Nachricht, neuer Schaden …) – ein Klick führt zur passenden Seite.
        if (options.href && kind !== 'error') {
            toast.classList.add('has-target', 'toast-link');
            toast.setAttribute('role', 'link');
            toast.tabIndex = 0;
            const hint = document.createElement('em');
            hint.className = 'toast-jump';
            hint.textContent = 'Öffnen';
            toast.append(hint);
            const go = () => { remove(); window.location.href = options.href; };
            toast.addEventListener('click', go);
            toast.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); go(); } });
        } else if (kind === 'error') {
            const target = findProblem(options.target);
            if (target) {
                toast.classList.add('has-target');
                toast.setAttribute('role', 'button');
                toast.tabIndex = 0;
                const hint = document.createElement('em');
                hint.className = 'toast-jump';
                hint.textContent = 'Zur Stelle';
                toast.append(hint);
                const jump = () => { remove(); window.jumpToProblem(options.target || target); };
                toast.addEventListener('click', jump);
                toast.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); jump(); } });
            } else {
                toast.addEventListener('click', remove);
            }
        } else if (!options.actionLabel) {
            toast.addEventListener('click', remove);
        }
        // Eine Anzeige je Art: Eine neue rote ersetzt die alte; sobald etwas geklappt hat, sind ältere Fehlermeldungen überholt.
        // Anzeigen mit einer Aktion („Rückgängig“) bleiben stehen, bis ihre Zeit abgelaufen ist.
        // options.keep: Meldungen von außen (ein Dolmetscher sagt zu, sagt ab, ist fertig …) – jede zählt. Sie werden
        // nicht von der nächsten Anzeige ersetzt, sondern stehen untereinander (höchstens fünf), bis ihre Zeit um ist.
        if (options.keep) toast.dataset.keep = '1';
        region.querySelectorAll(kind === 'error' ? '.toast[data-kind="error"]' : `.toast[data-kind="${kind}"], .toast[data-kind="error"]`)
            .forEach(old => { if (!old.querySelector('button') && !old.dataset.keep) old.remove(); });
        region.append(toast);
        const limit = region.querySelector('.toast[data-keep]') ? 5 : 3;
        while (region.children.length > limit) region.firstElementChild.remove();
        raiseToasts(region);
        window.setTimeout(remove, duration);
    };

    // Ersatz für confirm(): liefert true/false als Promise.
    window.confirmDialog = function (message, okLabel = 'OK', cancelLabel = 'Abbrechen') {
        return new Promise(resolve => {
            const dialog = document.createElement('dialog');
            dialog.className = 'confirm-dialog';
            const text = document.createElement('p');
            text.textContent = message;
            const buttons = document.createElement('div');
            buttons.className = 'modal-buttons';
            const cancel = document.createElement('button');
            cancel.type = 'button';
            cancel.className = 'button-secondary';
            cancel.textContent = cancelLabel;
            const ok = document.createElement('button');
            ok.type = 'button';
            ok.className = 'button-primary';
            ok.textContent = okLabel;
            buttons.append(cancel, ok);
            dialog.append(text, buttons);
            document.body.append(dialog);
            const finish = result => { dialog.close(); dialog.remove(); resolve(result); };
            cancel.addEventListener('click', () => finish(false));
            ok.addEventListener('click', () => finish(true));
            dialog.addEventListener('cancel', event => { event.preventDefault(); finish(false); });
            dialog.showModal();
            ok.focus();
        });
    };

    function exportMasterData() {
        const data = {};
        MASTER_DATA_KEYS.forEach(key => {
            try {
                const raw = localStorage.getItem(key);
                if (raw !== null) data[key] = JSON.parse(raw);
            } catch (error) { /* Unlesbare Einträge werden übersprungen. */ }
        });
        if (!Object.keys(data).length) {
            showToast('Es gibt noch keine Stammdaten zum Sichern.', 'info');
            return;
        }
        const now = new Date();
        const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const blob = new Blob([JSON.stringify({ app: 'termin-tool', version: 1, exportedAt: now.toISOString(), data }, null, 2)], { type: 'application/json' });
        const link = document.createElement('a');
        link.href = URL.createObjectURL(blob);
        link.download = `Medical-Office-Bonn_Stammdaten_${stamp}.json`;
        link.click();
        URL.revokeObjectURL(link.href);
        showToast('Dolmetscher, Fahrzeuge, Übergaben und Filterregeln wurden in eine Datei gesichert.', 'success');
    }

    async function importMasterData(event) {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        let backup;
        try {
            backup = JSON.parse(await file.text());
        } catch (error) {
            showToast('Die Datei ist keine gültige Sicherung dieser App.', 'error');
            return;
        }
        const entries = backup?.app === 'termin-tool' && backup.data && typeof backup.data === 'object'
            ? Object.entries(backup.data).filter(([key, value]) => MASTER_DATA_KEYS.includes(key) && value && typeof value === 'object')
            : [];
        if (!entries.length) {
            showToast('Die Datei ist keine gültige Sicherung dieser App.', 'error');
            return;
        }
        const confirmed = await confirmDialog('Die Sicherung ersetzt die Dolmetscher, Fahrzeuge, Übergaben und Filterregeln auf diesem Gerät. Fortfahren?', 'Sicherung laden');
        if (!confirmed) return;
        try {
            entries.forEach(([key, value]) => localStorage.setItem(key, JSON.stringify(value)));
        } catch (error) {
            showToast('Die Sicherung konnte nicht gespeichert werden. Prüfe den Browserspeicher.', 'error');
            return;
        }
        window.location.reload();
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', buildShell);
    else buildShell();

    // Für Mitteilungen aufs Gerät der Einsatzleitung (z. B. „Dolmetscher wieder frei“) – der Rest der Seite braucht ihn nicht.
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
        navigator.serviceWorker.register('sw.js').catch(() => { /* ohne Service Worker gibt es nur die Anzeigen in der App */ });
    }
})();
