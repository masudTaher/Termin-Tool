// R102: Mitteilungen von der Seite – für das Büro und die Dolmetscher-App.
// Eine neue Nachricht, ein neuer Auftrag, eine neue Unterlage: Oben rechts (Handy: oben) schiebt sich eine Karte herein
// mit Name, Text und Uhrzeit, bleibt ein paar Sekunden und verschwindet von selbst. Ein Tipp öffnet die passende Stelle,
// „×“ oder Wischen schließt sie. Während die Maus darauf liegt, läuft die Zeit nicht weiter.
// Verwendung: Notices.show({ id, title, text, meta, avatar, kind, href, onOpen, duration, actions: [{ label, run }] })
(function () {
    const HISTORY_MAX = 40;
    const history = [];
    const ICONS = {
        chat: '<path d="M4.5 6.5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H11l-4.5 3.5v-3.5a2 2 0 0 1-2-2z"/><path d="M8.5 9h7M8.5 12h4.5"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
        success: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.8 2.8 5.7-5.8"/>',
        warn: '<path d="M12 4 3 19.5h18z"/><path d="M12 10v4.5M12 17h.01"/>',
        error: '<path d="M12 4 3 19.5h18z"/><path d="M12 10v4.5M12 17h.01"/>',
        job: '<rect x="4" y="5.5" width="16" height="14" rx="2"/><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4"/>',
        doc: '<path d="M7.5 3.5H14l4.5 4.5V19a1.5 1.5 0 0 1-1.5 1.5H7.5A1.5 1.5 0 0 1 6 19V5a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M14 3.5V8h4.5M9 12.5h6M9 16h4"/>',
        car: '<path d="M5 16.5V12l1.8-5a2 2 0 0 1 1.9-1.3h6.6A2 2 0 0 1 17.2 7L19 12v4.5"/><path d="M4 12h16"/><circle cx="7.5" cy="16.5" r="1.8"/><circle cx="16.5" cy="16.5" r="1.8"/>',
        bell: '<path d="M6 9.5a6 6 0 0 1 12 0c0 4.5 2 5.5 2 6.5H4c0-1 2-2 2-6.5z"/><path d="M10 19.5a2 2 0 0 0 4 0"/>'
    };
    const reduced = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    let region = null;

    // Die Karten wohnen in <body>. Ist ein Dialog offen (showModal), nimmt der Browser außerhalb davon keine Klicks an –
    // deshalb ziehen sie in den obersten offenen Dialog um (wie die Anzeigen in appShell.js).
    function place() {
        if (!region) {
            region = document.createElement('div');
            region.id = 'noticeRegion';
            region.className = 'notice-region';
            region.setAttribute('role', 'region');
            region.setAttribute('aria-label', 'Mitteilungen');
            region.setAttribute('aria-live', 'polite');
            try { region.setAttribute('popover', 'manual'); } catch (error) { /* ältere Browser */ }
        }
        let modal = null;
        try { modal = [...document.querySelectorAll('dialog[open]')].filter(node => node.matches(':modal')).pop() || null; } catch (error) { modal = null; }
        const home = modal || document.body;
        if (region.parentElement !== home) {
            try { if (region.matches(':popover-open')) region.hidePopover(); } catch (error) { /* ältere Browser */ }
            home.append(region);
            if (modal) modal.addEventListener('close', () => window.setTimeout(() => { if (place().children.length) raise(); }, 0), { once: true });
        }
        return region;
    }
    function raise() {
        if (!region || typeof region.showPopover !== 'function') return;
        try { if (region.matches(':popover-open')) region.hidePopover(); region.showPopover(); } catch (error) { /* normale Ebene */ }
    }
    function settle() {
        if (region && !region.children.length) { try { if (region.matches(':popover-open')) region.hidePopover(); } catch (error) { /* egal */ } }
    }

    const initials = name => String(name || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0].toUpperCase()).join('') || '?';
    const timeText = at => {
        const date = at ? new Date(at) : new Date();
        if (Number.isNaN(date.getTime())) return '';
        return `${date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr`;
    };

    function show(options = {}) {
        const box = place();
        const kind = options.kind || 'info';
        const id = options.id ? String(options.id) : `n${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
        const old = box.querySelector(`.notice[data-id="${CSS.escape(id)}"]`);
        if (old) old.remove();
        const card = document.createElement('article');
        card.className = 'notice';
        card.dataset.kind = kind;
        card.dataset.id = id;
        card.setAttribute('aria-label', options.title || 'Mitteilung');
        const duration = Math.max(2500, Number(options.duration) || (kind === 'error' || kind === 'warn' ? 15000 : 8000));
        card.style.setProperty('--notice-time', `${duration}ms`);

        // Links: Kreis mit Initialen (Person) oder Symbol (Art der Mitteilung)
        const face = document.createElement('span');
        face.className = 'notice-face';
        face.setAttribute('aria-hidden', 'true');
        if (options.avatar) { face.textContent = initials(options.avatar); face.classList.add('is-person'); }
        else face.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[options.icon] || ICONS[kind] || ICONS.info}</svg>`;

        const body = document.createElement('div');
        body.className = 'notice-body';
        const head = document.createElement('div');
        head.className = 'notice-head';
        const title = document.createElement('strong');
        title.textContent = options.title || '';
        const meta = document.createElement('small');
        meta.textContent = options.meta === undefined ? timeText(options.at) : options.meta;
        head.append(title, meta);
        body.append(head);
        if (options.text) {
            const text = document.createElement('p');
            text.textContent = String(options.text);
            // Was eine Person geschrieben hat, bleibt wörtlich – auch in EN / AR.
            if (options.avatar || options.verbatim) text.setAttribute('data-no-i18n', '');
            body.append(text);
        }
        if (options.href || typeof options.onOpen === 'function') {
            const hint = document.createElement('em');
            hint.className = 'notice-open';
            hint.textContent = options.openLabel || 'Öffnen ›';
            body.append(hint);
        }
        const close = document.createElement('button');
        close.type = 'button';
        close.className = 'notice-close';
        close.setAttribute('aria-label', 'Schließen');
        close.textContent = '×';
        card.append(face, body, close);
        if (Array.isArray(options.actions) && options.actions.length) {
            const row = document.createElement('div');
            row.className = 'notice-actions';
            options.actions.forEach(action => {
                if (!action || typeof action.run !== 'function') return;
                const button = document.createElement('button');
                button.type = 'button';
                button.className = action.primary ? 'button-primary' : 'button-secondary';
                button.textContent = action.label;
                button.addEventListener('click', async event => {
                    event.stopPropagation();
                    button.disabled = true;
                    try { const result = await action.run(); if (result !== false) dismiss(); else button.disabled = false; } catch (error) { button.disabled = false; }
                });
                row.append(button);
            });
            body.append(row);
        }
        const bar = document.createElement('i');
        bar.className = 'notice-bar';
        card.append(bar);

        let gone = false;
        let timer = 0;
        let left = duration;
        let startedAt = 0;
        const dismiss = reason => {
            if (gone) return;
            gone = true;
            window.clearTimeout(timer);
            card.classList.add('is-leaving');
            const finish = () => { card.remove(); settle(); };
            if (reduced()) finish(); else { card.addEventListener('animationend', finish, { once: true }); window.setTimeout(finish, 400); }
            card.dispatchEvent(new CustomEvent('notice-dismiss', { bubbles: true, detail: { id, reason } }));
        };
        const run = () => { startedAt = Date.now(); card.classList.remove('is-paused'); timer = window.setTimeout(() => dismiss('time'), left); };
        const pause = () => { if (gone || card.classList.contains('is-paused')) return; window.clearTimeout(timer); left = Math.max(1200, left - (Date.now() - startedAt)); card.classList.add('is-paused'); card.style.setProperty('--notice-time', `${left}ms`); };
        card.addEventListener('mouseenter', pause);
        card.addEventListener('mouseleave', () => { if (!gone) run(); });
        card.addEventListener('focusin', pause);
        card.addEventListener('focusout', () => { if (!gone && !card.matches(':hover')) run(); });
        close.addEventListener('click', event => { event.stopPropagation(); dismiss('close'); });
        const open = () => {
            if (gone) return;
            dismiss('open');
            if (typeof options.onOpen === 'function') options.onOpen();
            else if (options.href) window.location.href = options.href;
        };
        if (options.href || typeof options.onOpen === 'function') {
            card.classList.add('is-link');
            card.tabIndex = 0;
            card.setAttribute('role', 'link');
            card.addEventListener('click', event => { if (event.target.closest('button')) return; open(); });
            card.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open(); } });
        } else {
            card.addEventListener('click', event => { if (!event.target.closest('button')) dismiss('tap'); });
        }
        // Wischen: nach außen (zur Seite) oder nach oben schiebt die Karte weg.
        let startX = 0; let startY = 0; let dragging = false;
        card.addEventListener('pointerdown', event => { if (event.target.closest('button') || event.button) return; startX = event.clientX; startY = event.clientY; dragging = true; pause(); card.setPointerCapture?.(event.pointerId); });
        card.addEventListener('pointermove', event => {
            if (!dragging) return;
            const dx = event.clientX - startX; const dy = event.clientY - startY;
            if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
            const horizontal = Math.abs(dx) >= Math.abs(dy);
            card.style.transform = horizontal ? `translateX(${dx}px)` : `translateY(${Math.min(0, dy)}px)`;
            card.style.opacity = String(Math.max(.25, 1 - Math.max(Math.abs(dx), -dy) / 220));
            card.dataset.swiping = '1';
        });
        const endDrag = event => {
            if (!dragging) return;
            dragging = false;
            const dx = event.clientX - startX; const dy = event.clientY - startY;
            const far = Math.abs(dx) > 90 || dy < -60;
            card.style.transform = ''; card.style.opacity = '';
            if (far) { dismiss('swipe'); return; }
            window.setTimeout(() => { delete card.dataset.swiping; }, 50);
            if (!card.matches(':hover')) run();
        };
        card.addEventListener('pointerup', endDrag);
        card.addEventListener('pointercancel', endDrag);
        card.addEventListener('click', event => { if (card.dataset.swiping) { event.stopImmediatePropagation(); event.preventDefault(); } }, true);

        history.unshift({ id, kind, title: options.title || '', text: options.text || '', href: options.href || '', at: options.at || new Date().toISOString() });
        if (history.length > HISTORY_MAX) history.length = HISTORY_MAX;
        document.dispatchEvent(new CustomEvent('tt-notice', { detail: history[0] }));
        // Ist der Eingang (Glocke) gerade offen, steht die Meldung dort unter „Zuletzt gemeldet“ – keine Karte darüber.
        if (document.body.classList.contains('inbox-open')) { gone = true; return { element: card, dismiss: () => null }; }
        // Höchstens vier Karten gleichzeitig – die älteste geht.
        box.prepend(card);
        while (box.children.length > 4) box.lastElementChild.remove();
        raise();
        run();
        return { element: card, dismiss };
    }

    function dismissAll() { if (region) [...region.children].forEach(card => card.remove()); settle(); }

    window.Notices = { show, dismissAll, history: () => history.slice(), initials, timeText };
})();
