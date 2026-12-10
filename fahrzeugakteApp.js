// Fuhrpark: Zustand, Schäden mit Skizze, Meldungen und Verlauf je Fahrzeug – mit Archiv.
// Dazu: Tankkarten (nur der Admin gibt sie aus und nimmt sie zurück), Schäden selbst eintragen,
// fehlerhafte Meldungen löschen (nur Admin) und Kilometer einer Fahrt korrigieren.
(function () {
    const $ = id => document.getElementById(id);
    const client = TerminCloud.client;
    const FUEL = window.TERMIN_CLOUD_CONFIG?.fuelLabels || ['Leer', '1/4', '1/2', '3/4', 'Voll'];
    const DAMAGE_STATUS = [['offen', 'Neu gemeldet'], ['bekannt', 'Altschaden'], ['in Arbeit', 'In Reparatur'], ['erledigt', 'Repariert (Archiv)']];
    let profile = null;
    let vehicles = [];
    let profiles = [];
    let damages = [];
    let alerts = [];
    let openHandovers = [];
    // ---------- Unterreiter (R87): Übersicht · Fahrzeuge · Werkstatt · Fahrerakte · Heidelberg · Tankkarten · Archiv ----------
    // Die Abschnitte bleiben alle im Dokument (die Renderer schreiben weiter hinein); sichtbar ist nur der gewählte Reiter.
    const REMOTE_STATIONS = ['Heidelberg', 'Düsseldorf'];   // Standorte der Kollegen (Update 41, 56) – nicht zur Übernahme in Bonn
    // R149: Heidelberg und Düsseldorf stehen zusammen unter „Standorte“; alte Adressen (?ansicht=heidelberg) führen dorthin.
    const STATION_TAB = { Heidelberg: 'standorte', Düsseldorf: 'standorte' };
    const TAB_ALIAS = { heidelberg: 'standorte', duesseldorf: 'standorte' };
    const FLEET_TABS = ['heute', 'uebersicht', 'fahrzeuge', 'werkstatt', 'fahrerakte', 'tankkarten', 'standorte', 'archiv'];
    const FLEET_TAB_TITLE = { heute: 'Fuhrpark', uebersicht: 'Meldungen', fahrzeuge: 'Fahrzeuge', werkstatt: 'Werkstatt', fahrerakte: 'Fahrerakte', standorte: 'Heidelberg · Düsseldorf', tankkarten: 'Tankkarten', archiv: 'Fuhrpark-Archiv' };
    const tabOf = name => TAB_ALIAS[name] || name;
    let fleetTab = (() => {
        const wanted = tabOf(new URLSearchParams(location.search).get('ansicht'));
        if (FLEET_TABS.includes(wanted)) return wanted;
        try { const saved = tabOf(sessionStorage.getItem('fleet.tab')); if (FLEET_TABS.includes(saved)) return saved; } catch (error) { /* ohne Speicher */ }
        return 'heute';
    })();
    function applyFleetTab() {
        document.body.dataset.view = fleetTab;
        document.title = `${FLEET_TAB_TITLE[fleetTab]} · Medical Office Bonn`;
        document.querySelectorAll('[data-fleet-panel]').forEach(panel => { if (panel.dataset.fleetPanel === fleetTab) panel.removeAttribute('data-tab-hidden'); else panel.setAttribute('data-tab-hidden', ''); });
        document.querySelectorAll('[data-fleet-tab]').forEach(button => { const on = button.dataset.fleetTab === fleetTab; button.classList.toggle('is-active', on); button.setAttribute('aria-selected', String(on)); });
        // R89: Die Bereiche stehen links im Menü als Unterpunkte – der aktive wird dort markiert.
        document.querySelectorAll('.app-nav [data-nav-view]').forEach(link => { if (link.dataset.navView === fleetTab) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); });
    }
    function setFleetBadge(tab, count) {
        document.querySelectorAll(`[data-tab-badge="${tab}"], [data-nav-view-badge="${tab}"]`).forEach(badge => { badge.hidden = !count; badge.textContent = count ? String(count) : ''; });
    }
    function showFleetTab(tab) { tab = tabOf(tab); if (!FLEET_TABS.includes(tab)) return; fleetTab = tab; try { sessionStorage.setItem('fleet.tab', tab); } catch (error) { /* ohne Speicher */ } applyFleetTab(); }
    document.querySelectorAll('[data-fleet-tab]').forEach(button => button.addEventListener('click', () => showFleetTab(button.dataset.fleetTab)));
    // Unterpunkt im Menü: ohne Neuladen umschalten, Adresse mitführen (so bleibt der Bereich beim Aktualisieren erhalten).
    // Das Menü baut appShell.js erst beim DOMContentLoaded – also erst danach anbinden.
    const bindNavSub = () => {
        document.querySelectorAll('.app-nav [data-nav-view]').forEach(link => link.addEventListener('click', event => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
            event.preventDefault();
            showFleetTab(link.dataset.navView);
            try { history.replaceState(null, '', `?ansicht=${link.dataset.navView}`); } catch (error) { /* dann eben ohne Adresse */ }
            document.body.classList.remove('nav-open');
            window.scrollTo({ top: 0 });
        }));
        // Zähler, die schon vor dem Menü gesetzt wurden, ins Menü spiegeln
        document.querySelectorAll('[data-tab-badge]').forEach(badge => setFleetBadge(badge.dataset.tabBadge, badge.hidden ? 0 : Number(badge.textContent) || 0));
        applyFleetTab();
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindNavSub); else bindNavSub();
    applyFleetTab();
    let takeoverNotes = [];
    let driverNotes = [];           // Meldungen über den Vorfahrer (Update 42)
    let driverNotesReady = false;
    let vehicleEvents = [];         // Verlauf: Tausch, Rückgabe, Aufnahme (Update 44)
    let swapReady = false;          // Update 44 vorhanden (tt_vehicle_events, tt_vehicle_swap, Reifen, Extras für ATU)
    const TYRES = { sommer: 'Sommerreifen', winter: 'Winterreifen', ganzjahr: 'Ganzjahresreifen' };
    const SWAP_KIND = { tausch: 'Getauscht', ersetzt: 'Ersetzt', rueckgabe: 'Zurückgegeben', sonstiges: 'Aus dem Fuhrpark genommen', aufnahme: 'Aufgenommen', wieder: 'Wieder aufgenommen', standort: 'Standort gewechselt' };
    const tyreText = vehicle => vehicle?.tyres ? `${TYRES[vehicle.tyres] || vehicle.tyres}${vehicle.tyres_since ? ` seit ${formatDate(vehicle.tyres_since)}` : ''}` : '';
    let selectedId = null;
    let fileTab = 'uebersicht';      // R119: uebersicht | schaeden | verlauf | einstellungen
    let sketch = null;
    let fleetFilter = 'alle';
    let fuelCards = [];
    let fuelLog = [];
    let fuelReady = true;          // false: Tabellen fehlen noch (Update 10)
    let fileHandovers = [];
    let allVehicles = [];          // auch die aus dem Fuhrpark genommenen (für „Nicht mehr im Fuhrpark“)
    const lastReturns = new Map(); // Fahrzeug → letzte beendete Fahrt
    const photoUrls = new Map();   // Fahrzeugfoto: Pfad → zeitlich begrenzte Adresse
    const DAMAGE_KINDS = window.TERMIN_CLOUD_CONFIG?.damageKinds || ['Kratzer', 'Schramme', 'Delle', 'Steinschlag', 'Unfall mit Bericht', 'Unfall ohne Bericht', 'Schiebetür defekt', 'Sonstiges'];
    const isAdmin = () => TerminCloud.isAdmin(profile);

    const el = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text != null) node.textContent = text;
        return node;
    };
    const vehicleLabel = vehicle => [vehicle.plate, [vehicle.brand, vehicle.body].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
    const formatKm = value => value == null ? '–' : `${Number(value).toLocaleString('de-DE')} km`;
    const formatDate = value => value ? new Date(value).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '–';
    const formatDateTime = value => value ? new Date(value).toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '–';
    const damageWhat = item => [item.category, item.description].filter((text, index, list) => text && list.indexOf(text) === index).join(' – ');
    const cleanText = value => value == null ? '–' : value ? 'sauber' : 'nicht sauber';
    const profileName = id => profiles.find(item => item.id === id)?.full_name || '';
    // Reserviert für: eine Person mit Konto (assigned_to) oder ein selbst eingetragener Name ohne Konto (driver_note, Update 47).
    const reservedName = vehicle => vehicle?.assigned_to ? (profileName(vehicle.assigned_to) || '–') : String(vehicle?.driver_note || '').trim();
    const OTHER_NAME = '__name';

    function setStatus(message, kind = 'info') {
        const status = $('fileStatus');
        status.hidden = !message;
        status.textContent = message || '';
        status.dataset.kind = kind;
    }

    function pill(status, text) {
        const node = el('span', 'status-pill', text);
        node.dataset.status = status;
        return node;
    }

    async function refresh() {
        setStatus('');
        if (!client) { $('fileApp').hidden = true; setStatus('Die Verbindung zur Datenbank konnte nicht geladen werden. Prüfe das Internet und lade die Seite neu.', 'error'); return; }
        try { profile = await TerminCloud.getProfile(true); } catch (error) { setStatus(error.message, 'error'); return; }
        if (!TerminCloud.isStaff(profile)) {
            $('fileApp').hidden = true;
            setStatus('Bitte melde dich zuerst auf der Seite „Team“ als Einsatzleitung an.', 'error');
            return;
        }
        await TerminCloud.syncFleet();
        if (window.PhotoRequest) await PhotoRequest.load().catch(() => []);
        const [vehicleResult, profileResult, damageResult, alertResult, handoverResult] = await Promise.all([
            client.from('tt_vehicles').select('*').order('plate'),
            client.from('tt_profiles').select('*').order('full_name'),
            client.from('tt_damages').select('*').order('created_at'),
            client.from('tt_alerts').select('*').order('created_at'),
            client.from('tt_handovers').select('*').is('end_time', null)
        ]);
        const [cardResult, cardLogResult] = await Promise.all([
            client.from('tt_fuel_cards').select('*').eq('active', true).order('number'),
            client.from('tt_fuel_card_log').select('*').order('created_at', { ascending: false }).limit(40)
        ]);
        fuelReady = !cardResult.error;
        // Nach Nummer sortiert, wie Menschen zählen (TK-2 vor TK-10).
        fuelCards = (cardResult.error ? [] : cardResult.data).slice().sort((left, right) => String(left.number || '').localeCompare(String(right.number || ''), 'de', { numeric: true, sensitivity: 'base' }));
        fuelLog = cardLogResult.error ? [] : cardLogResult.data;
        const noteResult = await client.from('tt_handovers').select('*').eq('note_seen', false).order('created_at', { ascending: false }).limit(200);
        takeoverNotes = noteResult.error ? [] : noteResult.data.filter(item => item.start_note);
        const driverNoteResult = await client.from('tt_driver_notes').select('*').order('created_at', { ascending: false }).limit(500);
        driverNotesReady = !driverNoteResult.error;
        driverNotes = driverNotesReady ? driverNoteResult.data : [];
        // Ein Übernahme-Hinweis, der schon als Meldung an den Vorfahrer ging, erscheint nur einmal (als Meldung).
        takeoverNotes = takeoverNotes.filter(item => !driverNotes.some(note => note.handover_id === item.id));
        const eventResult = await client.from('tt_vehicle_events').select('*').order('created_at', { ascending: false }).limit(500);
        swapReady = !eventResult.error;
        vehicleEvents = swapReady ? eventResult.data : [];
        // Letzte Rückgabe je Fahrzeug – für „zuletzt Ahmad, 04.10. 17:40“ bei freien Fahrzeugen
        const returnResult = await client.from('tt_handovers').select('*').not('end_time', 'is', null).order('created_at', { ascending: false }).limit(400);
        lastReturns.clear();
        (returnResult.error ? [] : returnResult.data).forEach(item => { if (!lastReturns.has(item.vehicle_id)) lastReturns.set(item.vehicle_id, item); });
        const failed = [vehicleResult, profileResult, damageResult, alertResult, handoverResult].find(result => result.error);
        if (failed) {
            setStatus(`${TerminCloud.germanError(failed.error)} Falls Spalten oder Tabellen fehlen: supabase/update-2.sql im SQL Editor ausführen.`, 'error');
            return;
        }
        allVehicles = vehicleResult.data;
        vehicles = allVehicles.filter(vehicle => vehicle.active);
        profiles = profileResult.data;
        damages = damageResult.data;
        alerts = alertResult.data;
        openHandovers = handoverResult.data;
        $('fileApp').hidden = false;
        $('enableNotifications').hidden = !('Notification' in window) || Notification.permission !== 'default';
        renderInbox();
        renderFuel();
        renderGrid();
        renderStation();
        renderDriverFile();
        renderRetired();
        loadPhotoUrls();
        loadTyre();
        if (selectedId && vehicles.some(vehicle => vehicle.id === selectedId)) await renderFile();
        else { selectedId = null; $('vehicleFile').hidden = true; $('fileBackdrop').hidden = true; $('fileApp').classList.remove('is-file-open'); document.documentElement.classList.remove('has-drawer'); }
        window.refreshCloudInbox?.();
        // Sprung aus der Kontrolle (R86): fahrzeugakte.html?rueckgabe=<Übernahme> öffnet direkt „Rückgabe eintragen“.
        const wantedReturn = new URLSearchParams(location.search).get('rueckgabe');
        if (wantedReturn && !refresh.returnOpened) {
            refresh.returnOpened = true;
            const item = openHandovers.find(entry => entry.id === wantedReturn);
            if (item) openOfficeReturn(item); else showToast('Diese Übernahme ist schon beendet – das Fahrzeug ist zurück.', 'info');
        }
    }

    // ---------- Fotos ----------
    async function showPhoto(path) {
        const url = await TerminCloud.photoUrl(path);
        if (!url) { showToast('Das Foto konnte nicht geladen werden.', 'error'); return; }
        $('photoDialogImage').src = url;
        $('photoDialog').showModal();
    }
    $('photoDialogClose').addEventListener('click', () => $('photoDialog').close());

    function photoButtons(paths) {
        const wrap = el('span', 'photo-buttons');
        paths.filter(Boolean).forEach((path, index) => {
            const button = el('button', 'button-secondary fleet-end-button', paths.length > 1 ? `Foto ${index + 1}` : 'Foto');
            button.type = 'button';
            button.addEventListener('click', () => showPhoto(path));
            wrap.append(button);
        });
        return wrap;
    }
    const damagePhotos = item => item.photo_paths?.length ? item.photo_paths : (item.photo_path ? [item.photo_path] : []);

    // „Foto neu anfordern“: nur bei Einträgen, die jemand im Portal gemeldet hat (nicht bei eigenen Einträgen der Einsatzleitung).
    const plateOf = item => vehicles.find(vehicle => vehicle.id === item.vehicle_id)?.plate || allVehicles.find(vehicle => vehicle.id === item.vehicle_id)?.plate || '';
    function requestButton(kind, item) {
        const reporter = profiles.find(person => person.id === item.reporter_id);
        if (!window.PhotoRequest || !reporter || !reporter.active || reporter.role !== 'dolmetscher') return null;
        return PhotoRequest.button({
            kind, refId: item.id, profileId: reporter.id, profileName: reporter.full_name || item.reporter_name,
            title: kind === 'schaden' ? ['Schaden', item.category, item.zone, plateOf(item)].filter(Boolean).join(' · ') : ['Meldung', item.kind, plateOf(item)].filter(Boolean).join(' · '),
            paths: kind === 'schaden' ? damagePhotos(item) : [item.photo_path]
        }, refresh);
    }
    const withRequest = (row, kind, item) => {
        const meta = row.querySelector('span:not(.status-pill):not(.vehicle-entry-actions)');
        const state = window.PhotoRequest?.pill(item.id);
        if (state) meta?.append(state);
        if (item.feedback_at) {
            const sent = el('span', 'status-pill request-pill feedback-pill', `Rückmeldung gesendet ${formatDate(item.feedback_at)}`);
            sent.dataset.status = 'erledigt';
            sent.title = `${item.feedback_by ? `${item.feedback_by}: ` : ''}${item.feedback_text || ''}`;
            meta?.append(sent);
        }
        return row;
    };

    // „Rückmeldung“: kurze Nachricht an die Person, die den Schaden oder die Meldung im Portal gemeldet hat.
    // Sie steht im Portal unter der Glocke und kommt als Mitteilung aufs Handy. Korrigieren oder löschen geht
    // danach auf der Seite „Nachrichten“.
    const FEEDBACK_TEXTS = {
        schaden: ['Danke für die Meldung.', 'Der Schaden ist aufgenommen.', 'Das Auto geht in die Werkstatt.', 'Der Schaden ist repariert.', 'Bitte ruf mich kurz an.', 'Bitte Schäden immer sofort melden.'],
        meldung: ['Danke für die Meldung.', 'Wir kümmern uns darum.', 'Bitte fahr das Auto vorerst nicht.', 'Du kannst normal weiterfahren.', 'Bitte ruf mich kurz an.', 'Ist erledigt.']
    };
    let feedbackDialog = null;
    function buildFeedbackDialog() {
        feedbackDialog = el('dialog', 'confirm-dialog request-dialog feedback-dialog');
        feedbackDialog.setAttribute('aria-labelledby', 'feedbackDialogTitle');
        feedbackDialog.innerHTML = `
            <form class="fleet-form" novalidate>
               <h2 id="feedbackDialogTitle">Rückmeldung</h2>
               <p class="field-hint" data-part="what"></p>
               <span class="field-label" id="feedbackTextsLabel">Schnell antworten</span>
               <div class="board-chips request-reasons" role="group" aria-labelledby="feedbackTextsLabel" data-part="texts"></div>
               <label for="feedbackDialogMessage">Deine Nachricht</label>
               <textarea id="feedbackDialogMessage" rows="3" maxlength="600"></textarea>
               <p class="workflow-status" data-part="problem" data-kind="error" role="alert" hidden></p>
               <p class="field-hint">Die Person sieht die Nachricht im Portal unter der Glocke, bekommt eine Mitteilung aufs Handy und kann antworten. Korrigieren oder löschen kannst du sie danach auf der Seite „Nachrichten“ im Chat.</p>
               <div class="modal-buttons"><button type="button" class="button-secondary" data-part="cancel">Abbrechen</button><button type="submit" class="button-primary" data-part="submit">Senden</button></div>
            </form>`;
        document.body.append(feedbackDialog);
        feedbackDialog.querySelector('[data-part=cancel]').addEventListener('click', () => feedbackDialog.close('cancel'));
    }
    function askFeedback(kind, item, reporter) {
        if (!feedbackDialog) buildFeedbackDialog();
        const part = name => feedbackDialog.querySelector(`[data-part=${name}]`);
        const message = feedbackDialog.querySelector('#feedbackDialogMessage');
        const name = reporter.full_name || item.reporter_name || 'die Person';
        const what = kind === 'schaden' ? ['Schaden', item.category, item.zone, plateOf(item)].filter(Boolean).join(' · ') : ['Meldung', item.kind, plateOf(item)].filter(Boolean).join(' · ');
        feedbackDialog.querySelector('#feedbackDialogTitle').textContent = `Rückmeldung an ${name}`;
        part('what').textContent = `${what} · gemeldet am ${formatDate(item.created_at)}${item.feedback_at ? ` · letzte Rückmeldung am ${formatDate(item.feedback_at)}: „${item.feedback_text}“` : ''}`;
        part('problem').hidden = true;
        const chosen = new Set();
        let touched = false;      // selbst getippter Text bleibt stehen
        message.value = '';
        part('texts').replaceChildren(...FEEDBACK_TEXTS[kind].map(text => {
            const chip = el('button', 'board-chip', text.replace(/\.$/, ''));
            chip.type = 'button';
            chip.setAttribute('aria-pressed', 'false');
            chip.addEventListener('click', () => {
                if (touched) {
                    // Zum eigenen Text dazusetzen statt ihn zu ersetzen.
                    if (!message.value.includes(text)) message.value = `${message.value.trim()} ${text}`.trim();
                    chip.setAttribute('aria-pressed', 'true');
                    return;
                }
                if (chosen.has(text)) chosen.delete(text); else chosen.add(text);
                chip.setAttribute('aria-pressed', String(chosen.has(text)));
                message.value = [...chosen].join(' ');
            });
            return chip;
        }));
        message.oninput = () => { touched = true; part('problem').hidden = true; };
        const form = feedbackDialog.querySelector('form');
        const submit = part('submit');
        submit.disabled = false;
        form.onsubmit = async event => {
            event.preventDefault();
            const text = message.value.trim();
            if (!text) { part('problem').textContent = 'Bitte schreib eine kurze Rückmeldung oder tippe einen Vorschlag an.'; part('problem').hidden = false; message.focus(); return; }
            submit.disabled = true;
            const body = `Rückmeldung zu deiner ${kind === 'schaden' ? 'Schadenmeldung' : 'Meldung'} (${what.replace(/^(Schaden|Meldung) · /, '')}, ${formatDate(item.created_at)}): ${text}`;
            // Die Rückmeldung geht in den Chat der Person – dort kann sie antworten. Ohne Update 21 wie früher als Nachricht.
            const pushTitle = `Rückmeldung von ${profile.full_name || 'der Einsatzleitung'}`;
            let sent = await TerminCloud.sendChat(reporter.id, body, { title: pushTitle });
            if (!sent.ok && sent.missing) {
                const { error } = await client.from('tt_messages').insert({ sender_id: profile.id, sender_name: profile.full_name || 'Einsatzleitung', audience: 'einzeln', recipient_ids: [reporter.id], body });
                if (!error) { const old = await TerminCloud.callFunction({ action: 'notify', audience: 'einzeln', recipientIds: [reporter.id], title: pushTitle, body: body.slice(0, 300) }); sent = { ok: true, pushed: Boolean(old.ok && old.data?.sent) }; }
                else sent = { ok: false, message: TerminCloud.germanError(error) };
            }
            if (!sent.ok) { submit.disabled = false; part('problem').textContent = sent.message; part('problem').hidden = false; return; }
            feedbackDialog.close('sent');
            // Vermerk am Eintrag (Spalten aus Update 18; ohne das Update fehlt nur das Schildchen).
            const noted = { feedback_at: new Date().toISOString(), feedback_text: text.slice(0, 600), feedback_by: profile.full_name || '' };
            const mark = await client.from(kind === 'schaden' ? 'tt_damages' : 'tt_alerts').update(noted).eq('id', item.id);
            if (!mark.error) Object.assign(item, noted);
            showToast(sent.pushed
                ? `Rückmeldung an ${name} gesendet – mit Mitteilung aufs Handy. Antworten erscheinen unter „Nachrichten“.`
                : `Rückmeldung an ${name} gesendet. Sie steht im Portal unter der Glocke (Mitteilungen aufs Handy sind dort nicht eingeschaltet). Antworten erscheinen unter „Nachrichten“.`, 'success', { duration: 9000 });
            await refresh();
        };
        feedbackDialog.showModal();
        message.focus();
    }
    // Knopf nur bei Einträgen, die jemand anderes gemeldet hat und dessen Konto noch aktiv ist.
    function feedbackButton(kind, item) {
        const reporter = profiles.find(person => person.id === item.reporter_id);
        if (!reporter || !reporter.active || reporter.id === profile?.id) return null;
        const node = el('button', 'button-quiet feedback-button', item.feedback_at ? 'Noch eine Rückmeldung' : 'Rückmeldung');
        node.type = 'button';
        node.title = `${reporter.full_name || item.reporter_name} eine kurze Rückmeldung schicken`;
        node.addEventListener('click', () => askFeedback(kind, item, reporter));
        return node;
    }

    // ---------- Aktionen ----------
    async function setDamageStatus(item, status) {
        const { error } = await client.from('tt_damages').update({ status, resolved_at: status === 'erledigt' ? new Date().toISOString() : null }).eq('id', item.id);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        showToast(status === 'erledigt' ? 'Repariert – der Schaden liegt jetzt im Archiv' : status === 'in Arbeit' ? 'In Reparatur gegeben' : 'Status gespeichert', 'success');
        await refresh();
    }

    async function resolveAlert(item, resolved) {
        const { error } = await client.from('tt_alerts').update({
            status: resolved ? 'erledigt' : 'offen',
            resolved_at: resolved ? new Date().toISOString() : null,
            resolved_by: resolved ? (profile.full_name || '') : ''
        }).eq('id', item.id);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        showToast(resolved ? 'Meldung erledigt und archiviert' : 'Meldung wieder geöffnet', 'success');
        await refresh();
    }

    // Fehlerhafte Einträge ganz entfernen – das darf nur der Admin. Fotos werden mit gelöscht.
    function deleteButton(label, question, action) {
        const button = el('button', 'button-quiet-danger', 'Löschen');
        button.type = 'button';
        button.title = label;
        button.addEventListener('click', async () => {
            if (!await confirmDialog(question, 'Endgültig löschen')) return;
            button.disabled = true;
            const error = await action();
            if (error) { showToast(TerminCloud.germanError(error), 'error'); button.disabled = false; return; }
            showToast('Gelöscht', 'success');
            await refresh();
        });
        return button;
    }

    async function removeRow(table, item, paths) {
        const { data, error } = await client.from(table).delete().eq('id', item.id).select();
        if (error) return error;
        if (!data?.length) return new Error('Der Eintrag konnte nicht gelöscht werden. Löschen darf nur der Admin.');
        const files = (paths || []).filter(Boolean);
        if (files.length) await client.storage.from('schaeden').remove(files);
        return null;
    }
    const deleteDamage = item => deleteButton('Schaden löschen', `Diesen Schaden wirklich löschen?\n\n${item.zone || 'ohne Position'} · ${damageWhat(item)}\n\nDer Eintrag und seine Fotos sind danach weg – das lässt sich nicht rückgängig machen.`, () => removeRow('tt_damages', item, damagePhotos(item)));
    const deleteAlert = item => deleteButton('Meldung löschen', `Diese Meldung wirklich löschen?\n\n${item.kind}${item.note ? ` – ${item.note}` : ''}\n\nDas lässt sich nicht rückgängig machen.`, () => removeRow('tt_alerts', item, [item.photo_path]));

    // ---------- Übersicht: offene Punkte über alle Fahrzeuge ----------
    // Erinnerung direkt aufs Handy der Person (wenn sie Mitteilungen eingeschaltet hat).
    async function remindDriver(item, button) {
        const plate = vehicles.find(vehicle => vehicle.id === item.vehicle_id)?.plate || 'dein Fahrzeug';
        if (button) button.disabled = true;
        const result = await TerminCloud.callFunction({ action: 'notify', audience: 'einzeln', recipientIds: [item.driver_id], title: 'Fahrzeug zurückgeben', body: `Bitte gib ${plate} zurück und trag Kilometer, Tank und Parkort ein.` });
        if (button) button.disabled = false;
        if (!result.ok) showToast(`Erinnerung nicht gesendet: ${result.reason}`, 'error');
        else showToast(result.data.sent ? `Erinnerung an ${item.driver_name} gesendet.` : `${item.driver_name} hat Mitteilungen noch nicht eingeschaltet – bitte anrufen.`, result.data.sent ? 'success' : 'info');
    }

    function renderInbox() {
        const list = $('inboxList');
        list.replaceChildren();
        const openAlerts = alerts.filter(item => item.status === 'offen');
        const newDamages = damages.filter(item => item.status === 'offen');
        const now = new Date();
        const overdue = openHandovers.filter(item => !item.emergency && !TerminCloud.keepsOvernight(item) && item.driver_id && (item.date < TerminCloud.todayIso() || now.getHours() >= 16));
        const newDriverNotes = driverNotes.filter(item => !item.office_seen_at && !item.archived_at);
        setFleetBadge('uebersicht', openAlerts.length + newDamages.length + takeoverNotes.length + overdue.length + newDriverNotes.length);
        $('inboxSummary').textContent = openAlerts.length || newDamages.length || takeoverNotes.length || overdue.length || newDriverNotes.length
            ? [
                `${openAlerts.length} ${openAlerts.length === 1 ? 'offene Meldung' : 'offene Meldungen'}`,
                `${newDamages.length} ${newDamages.length === 1 ? 'neuer Schaden' : 'neue Schäden'}`,
                newDriverNotes.length ? `${newDriverNotes.length} ${newDriverNotes.length === 1 ? 'Meldung' : 'Meldungen'} über einen Vorfahrer` : '',
                takeoverNotes.length ? `${takeoverNotes.length} ${takeoverNotes.length === 1 ? 'Hinweis' : 'Hinweise'} zur Übernahme` : '',
                overdue.length ? `${overdue.length} nicht zurückgegeben` : ''
            ].filter(Boolean).join(', ')
            : 'Alles erledigt – es gibt nichts Offenes.';
        const vehicleOf = item => vehicles.find(vehicle => vehicle.id === item.vehicle_id);

        // Meldungen über den Vorfahrer (nicht sauber, Tank leer, Schaden) – neu für das Büro
        newDriverNotes.forEach(item => {
            const row = el('li', 'vehicle-entry inbox-entry driver-note-inbox');
            const meta = el('span');
            meta.append(el('strong', 'driver-file-inbox', `${item.plate || vehicleOf(item)?.plate || 'Fahrzeug'} · ${DRIVER_NOTE_KIND[item.kind] || 'Hinweis'} · Vorfahrer ${item.driver_name || 'unbekannt'}`),
                el('small', null, [item.text ? `„${item.text}“` : '', `gemeldet von ${item.reporter_name || 'unbekannt'}`, formatDateTime(item.created_at), item.seen_at ? 'vom Vorfahrer gesehen' : 'vom Vorfahrer noch nicht gesehen'].filter(Boolean).join(' · ')));
            const actions = el('span', 'vehicle-entry-actions');
            actions.append(photoButtons(Array.isArray(item.photo_paths) ? item.photo_paths : []));
            const seen = el('button', 'button-primary account-approve', 'Gesehen');
            seen.type = 'button';
            seen.addEventListener('click', () => markDriverNoteSeen(item, seen));
            const file = el('button', 'button-quiet', 'Fahrerakte');
            file.type = 'button';
            file.addEventListener('click', () => openDriverFile(item.driver_id));
            actions.append(seen, file);
            row.append(pill('offen', 'Vorfahrer'), meta, actions);
            list.append(row);
        });

        // Auf Bitte neu geschickte Fotos (Schaden oder Meldung): ansehen und abhaken
        const answeredPhotos = window.PhotoRequest ? PhotoRequest.unseen().filter(item => item.kind === 'schaden' || item.kind === 'meldung') : [];
        answeredPhotos.forEach(request => {
            const target = request.kind === 'schaden' ? damages.find(item => item.id === request.ref_id) : alerts.find(item => item.id === request.ref_id);
            const row = el('li', 'vehicle-entry inbox-entry');
            const meta = el('span');
            meta.append(el('strong', null, `Neues Foto von ${request.profile_name || 'unbekannt'}`), el('small', null, [request.title, request.answer_note ? `„${request.answer_note}“` : '', formatDateTime(request.answered_at)].filter(Boolean).join(' · ')));
            const actions = el('span', 'vehicle-entry-actions');
            actions.append(photoButtons(request.answer_paths || []));
            if (target) {
                const open = el('button', 'button-quiet', 'Akte');
                open.type = 'button';
                open.addEventListener('click', () => selectVehicle(target.vehicle_id));
                actions.append(open);
            }
            const seen = el('button', 'button-primary account-approve', 'Gesehen');
            seen.type = 'button';
            seen.addEventListener('click', async () => {
                seen.disabled = true;
                const error = await PhotoRequest.markSeen(request);
                if (error) { seen.disabled = false; showToast(TerminCloud.germanError(error), 'error'); return; }
                renderInbox();
                window.refreshCloudInbox?.();
            });
            actions.append(seen);
            row.append(pill('erledigt', 'Neues Foto'), meta, actions);
            list.append(row);
        });

        overdue.forEach(item => {
            const row = el('li', 'vehicle-entry inbox-entry');
            const meta = el('span');
            const phone = profiles.find(person => person.id === item.driver_id)?.phone;
            meta.append(el('strong', null, `${vehicleOf(item)?.plate || 'Fahrzeug'} · noch bei ${item.driver_name}`), el('small', null, [`übernommen am ${formatDate(item.date)} um ${String(item.start_time).slice(0, 5)} Uhr`, phone ? `Handy: ${phone}` : 'keine Handynummer hinterlegt'].join(' · ')));
            const actions = el('span', 'vehicle-entry-actions');
            const open = el('button', 'button-quiet', 'Akte');
            open.type = 'button';
            open.addEventListener('click', () => selectVehicle(item.vehicle_id));
            // Erinnerung direkt aufs Handy der Person (wenn sie Mitteilungen eingeschaltet hat).
            const remind = el('button', 'button-secondary fleet-end-button', 'Erinnern');
            remind.type = 'button';
            remind.addEventListener('click', () => remindDriver(item, remind));
            // Nicht zurückgegeben oder vergessen: Die Einsatzleitung trägt die Rückgabe selbst ein (Kilometer, Tank, Parkort) – mit Hinweis an die Person.
            const takeBack = el('button', 'button-primary fleet-office-return', 'Rückgabe eintragen');
            takeBack.type = 'button';
            takeBack.addEventListener('click', () => openOfficeReturn(item));
            // R148: Entscheiden – bleibt beim Fahrer / woanders abgegeben / zurück
            const decide = el('button', 'button-secondary fleet-office-decide', 'Entscheiden …');
            decide.type = 'button'; decide.title = 'Bleibt beim Fahrer (keine Meldung mehr), woanders abgegeben oder Rückgabe eintragen';
            decide.addEventListener('click', () => openDecide(item));
            actions.append(decide, takeBack, remind, open);
            row.append(pill('offen', 'Nicht zurückgegeben'), meta, actions);
            list.append(row);
        });
        takeoverNotes.forEach(item => {
            const row = el('li', 'vehicle-entry inbox-entry');
            const meta = el('span');
            meta.append(el('strong', null, `${vehicleOf(item)?.plate || 'Fahrzeug'} · Hinweis von ${item.driver_name}`), el('small', null, `„${item.start_note}“ · vorher gefahren von ${item.previous_driver_name || 'unbekannt'} · ${formatDate(item.created_at)}`));
            const actions = el('span', 'vehicle-entry-actions');
            const seen = el('button', 'button-primary account-approve', 'Gelesen');
            seen.type = 'button';
            seen.addEventListener('click', async () => {
                const { error } = await client.from('tt_handovers').update({ note_seen: true }).eq('id', item.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                await refresh();
            });
            actions.append(seen);
            row.append(pill('bekannt', 'Übernahme'), meta, actions);
            list.append(row);
        });

        openAlerts.forEach(item => {
            const row = el('li', 'vehicle-entry inbox-entry');
            const meta = el('span');
            meta.append(el('strong', null, `${vehicleOf(item)?.plate || 'Fahrzeug'} · ${item.kind}`), el('small', null, [item.note, `${item.reporter_name}, ${formatDate(item.created_at)}`].filter(Boolean).join(' · ')));
            const actions = el('span', 'vehicle-entry-actions');
            actions.append(photoButtons([item.photo_path]));
            const done = el('button', 'button-primary account-approve', 'Erledigt');
            done.type = 'button';
            done.addEventListener('click', () => resolveAlert(item, true));
            const open = el('button', 'button-quiet', 'Akte');
            open.type = 'button';
            open.addEventListener('click', () => selectVehicle(item.vehicle_id));
            actions.append(done, open);
            const again = requestButton('meldung', item);
            if (again) actions.append(again);
            const reply = feedbackButton('meldung', item);
            if (reply) actions.append(reply);
            if (isAdmin()) actions.append(deleteAlert(item));
            row.append(pill('in Arbeit', 'Meldung'), meta, actions);
            list.append(withRequest(row, 'meldung', item));
        });
        newDamages.forEach(item => {
            const row = el('li', 'vehicle-entry inbox-entry');
            const meta = el('span');
            meta.append(el('strong', null, `${vehicleOf(item)?.plate || 'Fahrzeug'} · ${item.category || 'Schaden'} · ${item.zone || 'ohne Position'}`), el('small', null, `${damageWhat(item)} · ${item.reporter_name}, ${formatDate(item.created_at)}`));
            const actions = el('span', 'vehicle-entry-actions');
            actions.append(photoButtons(damagePhotos(item)));
            const known = el('button', 'button-primary account-approve', 'Als Altschaden übernehmen');
            known.type = 'button';
            known.addEventListener('click', () => setDamageStatus(item, 'bekannt'));
            const open = el('button', 'button-quiet', 'Akte');
            open.type = 'button';
            open.addEventListener('click', () => selectVehicle(item.vehicle_id));
            actions.append(known, open);
            const again = requestButton('schaden', item);
            if (again) actions.append(again);
            const reply = feedbackButton('schaden', item);
            if (reply) actions.append(reply);
            if (isAdmin()) actions.append(deleteDamage(item));
            row.append(pill('offen', 'Neuer Schaden'), meta, actions);
            list.append(withRequest(row, 'schaden', item));
        });
        // Bei vielen Fahrzeugen bleibt die Übersicht oben: zuerst nur die ersten Punkte, der Rest auf einen Tipp.
        const rows = [...list.children];
        const LIMIT = 4;
        rows.forEach((row, index) => { row.hidden = !inboxOpen && index >= LIMIT; });
        $('inboxMore').hidden = rows.length <= LIMIT;
        $('inboxMore').textContent = inboxOpen ? 'Weniger anzeigen' : `Alle ${rows.length} Punkte anzeigen`;
        renderToday();
    }

    // ---------- R149: „Heute“ – Schlüsselbrett und „Zu erledigen“ auf einem Bildschirm ----------
    // Vorbild sind das Schlüsselbrett am Tresen einer Autovermietung und die Arbeitsliste einer Disposition:
    // links jedes Auto als kleine Karte (Zustand = Farbe, Fahrer, seit wann, kleine Zeichen für Auffälligkeiten),
    // rechts alles, was das Büro heute entscheiden oder abhaken muss – eine Zeile je Punkt mit dem wichtigsten Knopf.
    let todayFilter = 'alle';
    let todayQuery = '';
    const DRIVER_NOTE_SHORT = { unsauber: 'nicht sauber übergeben', tank: 'Tank leer übergeben', schaden: 'Schaden nicht gemeldet' };
    function todayTasks() {
        const vehicleOf = item => vehicles.find(vehicle => vehicle.id === item.vehicle_id);
        const plate = item => vehicleOf(item)?.plate || item.plate || 'Fahrzeug';
        const now = new Date();
        const tasks = [];
        const button = (label, kind, run) => ({ label, kind, run });
        openHandovers.filter(item => !item.emergency && !TerminCloud.keepsOvernight(item) && item.driver_id && (item.date < TerminCloud.todayIso() || now.getHours() >= 16))
            .sort((left, right) => startOf(left) - startOf(right))
            .forEach(item => tasks.push({
                group: 'rueckgabe', vehicleId: item.vehicle_id, plate: plate(item), level: item.date < TerminCloud.todayIso() ? 2 : 1,
                text: `${item.driver_name} · ${sinceText(item)}`,
                actions: [button('Entscheiden …', 'primary', () => openDecide(item)), button('Rückgabe', 'secondary', () => openOfficeReturn(item)), button('Erinnern', 'quiet', node => remindDriver(item, node))]
            }));
        damages.filter(item => item.status === 'offen').forEach(item => tasks.push({
            group: 'schaden', vehicleId: item.vehicle_id, plate: plate(item), level: 2, photos: damagePhotos(item),
            text: [item.category || 'Schaden', item.zone, `${item.reporter_name || ''}, ${formatDate(item.created_at)}`].filter(Boolean).join(' · '),
            actions: [button('Altschaden', 'primary', () => setDamageStatus(item, 'bekannt')), button('Akte', 'quiet', () => selectVehicle(item.vehicle_id, 'schaeden'))]
        }));
        alerts.filter(item => item.status === 'offen').forEach(item => tasks.push({
            group: 'meldung', vehicleId: item.vehicle_id, plate: plate(item), level: 1, photos: item.photo_path ? [item.photo_path] : [],
            text: [item.kind, item.note, `${item.reporter_name || ''}, ${formatDate(item.created_at)}`].filter(Boolean).join(' · '),
            actions: [button('Erledigt', 'primary', () => resolveAlert(item, true)), button('Akte', 'quiet', () => selectVehicle(item.vehicle_id))]
        }));
        driverNotes.filter(item => !item.office_seen_at && !item.archived_at).forEach(item => tasks.push({
            group: 'vorfahrer', vehicleId: item.vehicle_id, plate: plate(item), level: 1, photos: Array.isArray(item.photo_paths) ? item.photo_paths : [],
            text: [`${DRIVER_NOTE_SHORT[item.kind] || DRIVER_NOTE_KIND[item.kind] || 'Hinweis'} – Vorfahrer ${item.driver_name || 'unbekannt'}`, item.text ? `„${item.text}“` : '', `von ${item.reporter_name || 'unbekannt'}`].filter(Boolean).join(' · '),
            actions: [button('Gesehen', 'primary', node => markDriverNoteSeen(item, node)), button('Fahrerakte', 'quiet', () => openDriverFile(item.driver_id))]
        }));
        takeoverNotes.forEach(item => tasks.push({
            group: 'hinweis', vehicleId: item.vehicle_id, plate: plate(item), level: 0,
            text: `${item.driver_name}: „${item.start_note}“ · vorher ${item.previous_driver_name || 'unbekannt'}`,
            actions: [button('Gelesen', 'primary', async node => { node.disabled = true; const { error } = await client.from('tt_handovers').update({ note_seen: true }).eq('id', item.id); if (error) { node.disabled = false; showToast(TerminCloud.germanError(error), 'error'); return; } await refresh(); })]
        }));
        const answered = window.PhotoRequest ? PhotoRequest.unseen().filter(item => item.kind === 'schaden' || item.kind === 'meldung') : [];
        answered.forEach(request => {
            const target = request.kind === 'schaden' ? damages.find(item => item.id === request.ref_id) : alerts.find(item => item.id === request.ref_id);
            tasks.push({
                group: 'foto', vehicleId: target?.vehicle_id, plate: target ? plate(target) : 'Foto', level: 0, photos: request.answer_paths || [],
                text: `Neues Foto von ${request.profile_name || 'unbekannt'} · ${request.title || ''}${request.answer_note ? ` · „${request.answer_note}“` : ''}`,
                actions: [button('Gesehen', 'primary', async node => { node.disabled = true; const error = await PhotoRequest.markSeen(request); if (error) { node.disabled = false; showToast(TerminCloud.germanError(error), 'error'); return; } renderInbox(); window.refreshCloudInbox?.(); })]
            });
        });
        return tasks;
    }
    const TASK_GROUPS = [
        ['rueckgabe', 'Nicht zurückgegeben', 'Hier entscheidest du: bleibt beim Fahrer, woanders abgegeben oder Rückgabe eintragen.'],
        ['schaden', 'Neue Schäden', ''],
        ['meldung', 'Offene Meldungen', ''],
        ['vorfahrer', 'Meldungen über den Vorfahrer', ''],
        ['hinweis', 'Hinweise zur Übernahme', ''],
        ['foto', 'Neue Fotos', '']
    ];
    function keyTile(vehicle, facts) {
        const tile = el('button', `key-tile${vehicle.id === selectedId ? ' is-active' : ''}`);
        tile.type = 'button';
        tile.dataset.state = facts.status;
        if (facts.overdue) tile.dataset.overdue = String(facts.overdue);
        const top = el('span', 'key-top');
        top.append(el('strong', 'key-plate', vehicle.plate), el('small', 'key-model', facts.model === 'Ohne Modell' ? (vehicle.body || '') : [facts.model.replace('Mercedes ', ''), vehicle.body].filter(Boolean).join(' ')));
        tile.append(top);
        const who = el('span', 'key-who');
        if (facts.holder) {
            // kurz: „07:00 Uhr · 4 Std 10 Min“, von einem früheren Tag „Mi. 07:00 · 1 Tag“
            const start = startOf(facts.holder);
            const time = String(facts.holder.start_time || '').slice(0, 5);
            const since = facts.holder.date === TerminCloud.todayIso() ? `${time} Uhr` : `${start.toLocaleDateString('de-DE', { weekday: 'short' })} ${time}`;
            who.append(el('b', null, facts.holder.driver_name), el('small', facts.overdue ? 'is-overdue' : '', `${since} · ${durationText(facts.minutesOut)}${facts.holder.emergency ? ' · Notdienst' : TerminCloud.keepsOvernight(facts.holder) ? ' · über Nacht' : ''}`));
        } else if (facts.status === 'werkstatt') {
            who.append(el('b', null, vehicle.service_status === 'gesperrt' ? 'Gesperrt' : 'Bei ATU / Werkstatt'), el('small', null, [vehicle.service_note, vehicle.service_until ? `zurück etwa ${formatDate(vehicle.service_until)}` : ''].filter(Boolean).join(' · ')));
        } else if (facts.status === 'reserviert') {
            who.append(el('b', null, `für ${reservedName(vehicle)}`), el('small', null, vehicle.parking || 'hier bei uns'));
        } else {
            who.append(el('b', null, vehicle.parking || 'hier bei uns'), el('small', null, facts.last ? `zuletzt ${String(facts.last.driver_name || '').split(' ')[0]}, ${formatDate(facts.last.end_date || facts.last.date)}` : ''));
        }
        tile.append(who);
        const flags = flagIcons(vehicle, facts);
        if (vehicle.fuel != null && vehicle.fuel <= 1) { const low = el('span', 'row-flag'); low.dataset.kind = 'gelb'; low.title = `Tank ${FUEL[vehicle.fuel]}`; low.innerHTML = svgIcon('<path d="M5 20V6a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v14"/><path d="M3 20h14M15 9h2.500a1.500 1.500 0 0 1 1.500 1.500V16a1.500 1.500 0 0 0 3 0v-5.500L19.500 8"/><path d="M8 12h4"/>'); flags.append(low); }
        if (flags.children.length) tile.append(flags);
        tile.setAttribute('aria-label', `${vehicle.plate}, ${STATE[facts.status].label}${facts.holder ? `, ${facts.holder.driver_name}` : ''} – Akte öffnen`);
        tile.addEventListener('click', () => selectVehicle(vehicle.id));
        return tile;
    }
    function renderToday() {
        if (!$('todayBoard')) return;
        const all = vehicles.filter(vehicle => stationOf(vehicle) === 'Bonn').map(vehicle => ({ vehicle, facts: vehicleFacts(vehicle) }));
        const count = key => all.filter(item => item.facts.status === key).length;
        const late = all.filter(item => item.facts.overdue).length;
        // Zustandszahlen oben – ein Klick filtert die Tafel
        const states = $('todayStates');
        states.replaceChildren(...[{ key: 'alle', label: 'Alle', count: all.length }, ...STATES.map(state => ({ key: state.key, label: state.key === 'ausgegeben' ? 'Unterwegs' : state.label, count: count(state.key), icon: state.icon }))].map(entry => {
            const node = el('button', 'today-state');
            node.type = 'button';
            node.dataset.state = entry.key;
            node.setAttribute('aria-pressed', String(todayFilter === entry.key));
            if (entry.icon) node.innerHTML = svgIcon(entry.icon);
            node.append(el('b', null, String(entry.count)), el('span', null, entry.label));
            if (entry.key === 'ausgegeben' && late) node.append(el('i', 'today-late', `${late} überfällig`));
            node.addEventListener('click', () => { todayFilter = todayFilter === entry.key && entry.key !== 'alle' ? 'alle' : entry.key; renderToday(); });
            return node;
        }));
        const board = $('todayBoard');
        board.replaceChildren();
        const query = fold(todayQuery);
        const matches = ({ vehicle, facts }) => !query || query.split(/\s+/).filter(Boolean).every(word => fold([vehicle.plate, String(vehicle.plate || '').replace(/[\s-]/g, ''), vehicle.brand, vehicle.body, facts.holder?.driver_name, reservedName(vehicle), vehicle.parking].filter(Boolean).join(' ')).includes(word));
        if (!all.length) board.append(el('p', 'directory-empty', 'Noch keine Fahrzeuge. Lege das erste Fahrzeug mit „+ Fahrzeug“ an.'));
        let shownAny = false;
        STATES.forEach(state => {
            if (todayFilter !== 'alle' && todayFilter !== state.key) return;
            const entries = sortEntries(all.filter(item => item.facts.status === state.key && matches(item)), state.key);
            if (!entries.length) return;
            shownAny = true;
            const lane = el('section', 'key-lane');
            lane.dataset.group = state.key;
            const head = el('h3', 'key-lane-head');
            head.innerHTML = svgIcon(state.icon);
            head.append(el('span', null, state.key === 'ausgegeben' ? 'Unterwegs' : state.label), el('b', null, String(entries.length)));
            if (state.key === 'ausgegeben') { const lateHere = entries.filter(item => item.facts.overdue).length; if (lateHere) head.append(el('small', 'is-overdue', `${lateHere} Rückgabe${lateHere === 1 ? '' : 'n'} offen`)); }
            if (state.key === 'frei') head.append(el('small', null, [...new Set(entries.map(item => item.facts.model))].map(model => `${entries.filter(item => item.facts.model === model).length} × ${model}`).join(' · ')));
            const tiles = el('div', 'key-tiles');
            entries.forEach(({ vehicle, facts }) => tiles.append(keyTile(vehicle, facts)));
            lane.append(head, tiles);
            board.append(lane);
        });
        if (all.length && !shownAny) board.append(el('p', 'directory-empty', query ? `Kein Fahrzeug passt zu „${todayQuery}“.` : todayFilter === 'frei' ? 'Gerade ist kein Fahrzeug frei.' : 'In diesem Zustand ist gerade kein Fahrzeug.'));

        // Rechts: Zu erledigen
        const tasks = todayTasks();
        setFleetBadge('heute', 0);
        $('todayTasksCount').textContent = tasks.length ? String(tasks.length) : '';
        $('todayTasksCount').hidden = !tasks.length;
        $('todayAllTasks').hidden = !tasks.length;
        const list = $('todayTaskList');
        list.replaceChildren();
        if (!tasks.length) { list.append(el('p', 'today-empty', 'Alles erledigt – es gibt nichts Offenes.')); return; }
        TASK_GROUPS.forEach(([key, label, hint]) => {
            const items = tasks.filter(task => task.group === key);
            if (!items.length) return;
            const group = el('section', 'task-group');
            group.dataset.group = key;
            const head = el('h4', 'task-group-head');
            head.append(el('span', null, label), el('b', null, String(items.length)));
            group.append(head);
            if (hint) group.append(el('p', 'task-group-hint', hint));
            items.forEach(task => {
                const row = el('div', 'task-row');
                row.dataset.level = String(task.level);
                const main = el('button', 'task-main');
                main.type = 'button';
                main.title = 'Akte öffnen';
                main.append(el('strong', null, task.plate), el('small', null, task.text));
                main.addEventListener('click', () => { if (task.vehicleId) selectVehicle(task.vehicleId); });
                const actions = el('span', 'task-actions');
                if (task.photos?.length) actions.append(photoButtons(task.photos));
                task.actions.forEach(action => {
                    const node = el('button', action.kind === 'primary' ? 'button-primary' : action.kind === 'secondary' ? 'button-secondary' : 'button-quiet', action.label);
                    node.type = 'button';
                    node.addEventListener('click', () => action.run(node));
                    actions.append(node);
                });
                row.append(main, actions);
                group.append(row);
            });
            list.append(group);
        });
    }
    $('todaySearch')?.addEventListener('input', event => { todayQuery = event.target.value.trim(); renderToday(); });
    $('todayAdd')?.addEventListener('click', () => $('vehicleAddOpen')?.click());
    $('todayAllTasks')?.addEventListener('click', () => { inboxOpen = true; renderInbox(); showFleetTab('uebersicht'); try { history.replaceState(null, '', '?ansicht=uebersicht'); } catch (error) { /* ohne Adresse */ } window.scrollTo({ top: 0 }); });

    // ---------- Fahrzeugbild: eigenes Foto, sonst die schwarze Zeichnung passend zur Bauart ----------
    function fillArt(node, vehicle) {
        const url = vehicle.photo_path ? photoUrls.get(vehicle.photo_path) : '';
        node.classList.toggle('has-photo', Boolean(url));
        if (url) {
            const image = el('img');
            image.src = url;
            image.alt = `Foto ${vehicle.plate}`;
            image.loading = 'lazy';
            node.replaceChildren(image);
        } else {
            node.innerHTML = CarArt.svg([vehicle.body, vehicle.brand].filter(Boolean).join(' '));
        }
    }

    async function loadPhotoUrls() {
        const missing = vehicles.filter(vehicle => vehicle.photo_path && !photoUrls.has(vehicle.photo_path));
        if (!missing.length) return;
        await Promise.all(missing.map(async vehicle => { photoUrls.set(vehicle.photo_path, await TerminCloud.photoUrl(vehicle.photo_path)); }));
        renderGrid();
        if (selectedId) { const vehicle = vehicles.find(item => item.id === selectedId); if (vehicle) fillArt($('fileArt'), vehicle); }
    }

    // ---------- Übersicht für viele Fahrzeuge ----------
    // Vier Zustände, die zusammen den ganzen Fuhrpark ergeben – jeweils mit Farbe, Zeichen UND Wort.
    // Schäden, Meldungen, Tank und Tankkarte sind Merkmale an der Zeile, keine eigenen Zustände.
    const STATES = [
        { key: 'ausgegeben', label: 'Ausgegeben', icon: '<path d="M5 12h12M12.500 7.500 17 12l-4.500 4.500"/><path d="M20 5v14"/>' },
        { key: 'frei', label: 'Frei', icon: '<path d="m5 12.500 4.500 4.500L19 7.500"/>' },
        { key: 'reserviert', label: 'Reserviert', icon: '<rect x="5.500" y="11" width="13" height="9" rx="2"/><path d="M8.500 11V8a3.500 3.500 0 0 1 7 0v3"/>' },
        { key: 'werkstatt', label: 'Werkstatt', icon: '<path d="M14.500 6.500a4 4 0 0 0-5.300 5.300L4 17l3 3 5.200-5.200a4 4 0 0 0 5.300-5.300L15 12l-3-3z"/>' }
    ];
    const STATE = Object.fromEntries(STATES.map(item => [item.key, item]));
    const FLAGS = [
        ['ueberfaellig', 'Rückgabe offen', facts => facts.overdue > 0],
        ['schaden', 'Neue Schäden', facts => facts.newDamages > 0],
        ['meldung', 'Offene Meldungen', facts => facts.openAlerts > 0],
        ['reparatur', 'In Reparatur', facts => facts.inRepair > 0],
        ['tank', 'Tank niedrig', (facts, vehicle) => vehicle.fuel != null && vehicle.fuel <= 1],
        ['sauber', 'Nicht sauber', (facts, vehicle) => vehicle.clean_inside === false || vehicle.clean_outside === false],
        ['karte', 'Tankkarte dabei', facts => Boolean(facts.card)],
        ['winter', 'Winterreifen', (facts, vehicle) => vehicle.tyres === 'winter'],
        ['sommer', 'Sommerreifen', (facts, vehicle) => vehicle.tyres === 'sommer'],
        ['ohnereifen', 'Reifen nicht eingetragen', (facts, vehicle) => swapReady && !vehicle.tyres],
        ['atu', 'Extras für ATU', (facts, vehicle) => Boolean(vehicle.atu_note)]
    ];
    const VIEW_KEY = 'terminTool.fleet.view.v1';
    const readView = () => { try { return JSON.parse(localStorage.getItem(VIEW_KEY) || '{}') || {}; } catch (error) { return {}; } };
    const savedView = readView();
    let fleetView = savedView.view === 'liste' ? 'liste' : 'kacheln';      // R119: die Tafel (Karten) ist die Regel
    let fleetSort = ['standard', 'kennzeichen', 'dauer', 'kilometer'].includes(savedView.sort) ? savedView.sort : 'standard';
    const collapsedGroups = new Set(Array.isArray(savedView.collapsed) ? savedView.collapsed : []);
    let fleetQuery = '';
    let fleetModel = '';
    let fleetFlag = '';
    let shownIds = [];               // Reihenfolge der gerade sichtbaren Fahrzeuge (für „voriges / nächstes“ in der Akte)
    let inboxOpen = false;
    const saveView = () => { try { localStorage.setItem(VIEW_KEY, JSON.stringify({ view: fleetView, sort: fleetSort, collapsed: [...collapsedGroups] })); } catch (error) { /* Ansicht gilt dann nur für diesen Besuch */ } };
    const svgIcon = paths => `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
    const fold = text => String(text ?? '').toLocaleLowerCase('de-DE').normalize('NFD').replace(/[̀-ͯ]/g, '');

    // Drei Modelle im Fuhrpark – daraus werden die Modell-Filter. Alles andere läuft unter seiner Marke.
    function modelOf(vehicle) {
        const text = fold(`${vehicle.brand} ${vehicle.label}`);
        if (/v[\s-]?klasse|vito|viano/.test(text)) return 'V-Klasse';
        if (/e[\s-]?klasse/.test(text)) return 'E-Klasse';
        if (/5er|5 er|bmw/.test(text)) return 'BMW 5er';
        return String(vehicle.brand || '').trim() || 'Ohne Modell';
    }

    const startOf = handover => new Date(`${handover.date}T${String(handover.start_time || '00:00').slice(0, 5)}:00`);
    function durationText(minutes) {
        if (minutes < 1) return 'gerade eben';
        if (minutes < 60) return `${minutes} Min`;
        if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} Std ${String(minutes % 60).padStart(2, '0')} Min`;
        const days = Math.floor(minutes / (24 * 60));
        return `${days} ${days === 1 ? 'Tag' : 'Tage'}`;
    }
    function sinceText(handover) {
        const start = startOf(handover);
        const time = String(handover.start_time || '').slice(0, 5);
        return handover.date === TerminCloud.todayIso()
            ? `seit ${time} Uhr`
            : `seit ${start.toLocaleDateString('de-DE', { weekday: 'short', day: '2-digit', month: '2-digit' })} ${time} Uhr`;
    }

    // Was ist mit diesem Fahrzeug los? Eine Stelle für Übersicht, Filter und Akte.
    function vehicleFacts(vehicle) {
        const own = damages.filter(item => item.vehicle_id === vehicle.id);
        const holder = openHandovers.find(item => item.vehicle_id === vehicle.id) || null;
        const now = new Date();
        // Rückgabe offen: ab 16 Uhr (gelb), seit einem früheren Tag (rot). Notdienst ist ausgenommen.
        const overdue = holder && !holder.emergency && !TerminCloud.keepsOvernight(holder) && holder.driver_id
            ? (holder.date < TerminCloud.todayIso() ? 2 : now.getHours() >= 16 ? 1 : 0) : 0;
        return {
            holder,
            status: holder ? 'ausgegeben' : vehicle.service_status ? 'werkstatt' : reservedName(vehicle) ? 'reserviert' : 'frei',
            overdue,
            minutesOut: holder ? Math.max(0, Math.round((now - startOf(holder)) / 60000)) : 0,
            card: holder ? fuelCards.find(card => card.holder_id && card.holder_id === holder.driver_id) || null : null,
            last: lastReturns.get(vehicle.id) || null,
            model: modelOf(vehicle),
            newDamages: own.filter(item => item.status === 'offen').length,
            knownDamages: own.filter(item => item.status === 'bekannt').length,
            inRepair: own.filter(item => item.status === 'in Arbeit').length,
            repaired: own.filter(item => item.status === 'erledigt').length,
            openAlerts: alerts.filter(item => item.vehicle_id === vehicle.id && item.status === 'offen').length
        };
    }

    function statePill(vehicle, facts) {
        const state = STATE[facts.status];
        const label = facts.status === 'werkstatt' && vehicle.service_status === 'gesperrt' ? 'Gesperrt' : state.label;
        const node = el('span', 'state-pill');
        node.dataset.state = facts.status;
        node.innerHTML = svgIcon(state.icon);
        node.append(el('span', null, label));
        return node;
    }

    function vehicleBadges(vehicle, facts) {
        const badges = el('span', 'vehicle-card-badges');
        if (facts.holder?.emergency) badges.append(pill('in Arbeit', 'Notdienst'));
        else if (TerminCloud.keepsOvernight(facts.holder)) badges.append(pill('in Arbeit', 'Über Nacht · früher Termin'));
        if (facts.overdue) badges.append(pill(facts.overdue > 1 ? 'offen' : 'in Arbeit', 'Rückgabe offen'));
        if (vehicle.service_status) badges.append(pill('bekannt', vehicle.service_status === 'gesperrt' ? 'Gesperrt' : 'Bei ATU / Werkstatt'));
        if (vehicle.atu_note) badges.append(pill('in Arbeit', 'Extras für ATU'));
        if (facts.newDamages) badges.append(pill('offen', `${facts.newDamages} ${facts.newDamages === 1 ? 'neuer Schaden' : 'neue Schäden'}`));
        if (facts.inRepair) badges.append(pill('in Arbeit', `${facts.inRepair} in Reparatur`));
        if (facts.knownDamages) badges.append(pill('bekannt', `${facts.knownDamages} ${facts.knownDamages === 1 ? 'Altschaden' : 'Altschäden'}`));
        if (facts.openAlerts) badges.append(pill('in Arbeit', `${facts.openAlerts} ${facts.openAlerts === 1 ? 'Meldung' : 'Meldungen'}`));
        if (vehicle.clean_inside === false || vehicle.clean_outside === false) badges.append(pill('offen', 'nicht sauber'));
        if (vehicle.fuel != null && vehicle.fuel <= 1) badges.append(pill('in Arbeit', 'Tank niedrig'));
        if (facts.card) badges.append(pill('bekannt', `Tankkarte ${facts.card.number}`));
        if (!badges.children.length) badges.append(pill('erledigt', 'alles in Ordnung'));
        // Reifen sind kein Problem, nur eine Angabe – darum nach „alles in Ordnung“.
        if (vehicle.tyres) { const tyre = pill('bekannt', TYRES[vehicle.tyres] || vehicle.tyres); tyre.dataset.tyres = vehicle.tyres; badges.append(tyre); }
        return badges;
    }

    // Tank als kleine Anzeige mit vier Feldern – plus Wort, damit es auch ohne Farbe lesbar ist.
    function fuelGauge(vehicle) {
        const wrap = el('span', 'tank-gauge');
        if (vehicle.fuel == null) { wrap.append(el('small', null, 'Tank –')); return wrap; }
        const bar = el('span', 'tank-bar');
        bar.dataset.level = String(vehicle.fuel);
        for (let index = 1; index <= 4; index += 1) bar.append(el('i', index <= vehicle.fuel ? 'is-on' : ''));
        wrap.append(bar, el('small', null, FUEL[vehicle.fuel]));
        wrap.title = `Tank: ${FUEL[vehicle.fuel]}`;
        return wrap;
    }

    // Wer / wo / seit wann – der wichtigste Text einer Zeile.
    function whoLines(vehicle, facts) {
        const reserved = reservedName(vehicle) ? `Reserviert für ${reservedName(vehicle)}${vehicle.assigned_to ? '' : ' (ohne Konto)'}`
            : vehicle.preferred_driver ? `Stammfahrzeug von ${profileName(vehicle.preferred_driver) || '–'}` : '';
        if (facts.holder) {
            return [
                `${facts.holder.driver_name}${facts.holder.emergency ? ' · Notdienst' : TerminCloud.keepsOvernight(facts.holder) ? ' · über Nacht (früher Termin)' : ''}`,
                `${sinceText(facts.holder)} · ${durationText(facts.minutesOut)}`,
                reserved
            ];
        }
        if (facts.status === 'werkstatt') {
            return [
                vehicle.service_note || (vehicle.service_status === 'gesperrt' ? 'Gesperrt' : 'Bei ATU / Werkstatt'),
                [vehicle.service_since ? `seit ${formatDate(vehicle.service_since)}` : '', vehicle.service_until ? `zurück etwa ${formatDate(vehicle.service_until)}` : ''].filter(Boolean).join(' · '),
                reserved
            ];
        }
        const last = facts.last ? `zuletzt ${facts.last.driver_name}, ${formatDate(facts.last.end_date || facts.last.date)} ${String(facts.last.end_time || '').slice(0, 5)}` : '';
        return [reserved || `Hier bei uns${vehicle.parking ? ` · ${vehicle.parking}` : ''}`, [reserved ? `Hier bei uns${vehicle.parking ? ` · ${vehicle.parking}` : ''}` : '', last].filter(Boolean).join(' · '), ''];
    }

    function flagIcons(vehicle, facts) {
        const wrap = el('span', 'row-flags');
        const add = (kind, text, paths, count) => {
            const node = el('span', 'row-flag');
            node.dataset.kind = kind;
            node.title = text;
            node.setAttribute('aria-label', text);
            node.innerHTML = svgIcon(paths);
            if (count > 1) node.append(el('b', null, String(count)));
            wrap.append(node);
        };
        if (facts.newDamages) add('rot', `${facts.newDamages} ${facts.newDamages === 1 ? 'neuer Schaden' : 'neue Schäden'}`, '<path d="M12 4 3 19.500h18z"/><path d="M12 10v4.500M12 17.200v.300"/>', facts.newDamages);
        if (facts.openAlerts) add('gelb', `${facts.openAlerts} ${facts.openAlerts === 1 ? 'offene Meldung' : 'offene Meldungen'}`, '<path d="M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15z"/><path d="M10 20.500a2 2 0 0 0 4 0"/>', facts.openAlerts);
        if (facts.inRepair) add('blau', `${facts.inRepair} in Reparatur`, STATE.werkstatt.icon, facts.inRepair);
        if (facts.knownDamages) add('grau', `${facts.knownDamages} ${facts.knownDamages === 1 ? 'Altschaden' : 'Altschäden'}`, '<circle cx="12" cy="12" r="8"/><path d="M12 8v4.500l3 1.500"/>', facts.knownDamages);
        if (vehicle.clean_inside === false || vehicle.clean_outside === false) add('gelb', 'Nicht sauber', '<path d="M12 4c3 4 5 6.500 5 9.500a5 5 0 0 1-10 0C7 10.500 9 8 12 4z"/>', 1);
        if (facts.card) add('grau', `Tankkarte ${facts.card.number} bei ${facts.holder.driver_name}`, '<rect x="3" y="6" width="18" height="12.500" rx="2"/><path d="M3 10h18M7 14.500h4"/>', 1);
        return wrap;
    }

    const FLEET_FILTERS = {
        alle: () => true,
        ausgegeben: (vehicle, facts) => facts.status === 'ausgegeben',
        frei: (vehicle, facts) => facts.status === 'frei',
        reserviert: (vehicle, facts) => facts.status === 'reserviert',
        werkstatt: (vehicle, facts) => facts.status === 'werkstatt'
    };

    function matchesQuery(vehicle, facts) {
        if (!fleetQuery) return true;
        const haystack = fold([vehicle.plate, String(vehicle.plate || '').replace(/[\s-]/g, ''), vehicle.brand, vehicle.body, vehicle.type, vehicle.label, vehicle.parking,
            facts.holder?.driver_name, reservedName(vehicle), vehicle.service_note, facts.card?.number].filter(Boolean).join(' '));
        return fold(fleetQuery).split(/\s+/).filter(Boolean).every(word => haystack.includes(word));
    }

    function sortEntries(entries, groupKey) {
        const byPlate = (left, right) => String(left.vehicle.plate).localeCompare(String(right.vehicle.plate), 'de', { numeric: true });
        if (fleetSort === 'kennzeichen') return entries.sort(byPlate);
        if (fleetSort === 'kilometer') return entries.sort((left, right) => (right.vehicle.mileage ?? -1) - (left.vehicle.mileage ?? -1) || byPlate(left, right));
        if (fleetSort === 'dauer') return entries.sort((left, right) => right.facts.minutesOut - left.facts.minutesOut || byPlate(left, right));
        // Wichtiges zuerst: überfällige Rückgaben, dann die längste Ausgabe; freie nach Modell und Kennzeichen.
        if (groupKey === 'ausgegeben') return entries.sort((left, right) => right.facts.overdue - left.facts.overdue || right.facts.minutesOut - left.facts.minutesOut || byPlate(left, right));
        return entries.sort((left, right) => left.facts.model.localeCompare(right.facts.model, 'de') || byPlate(left, right));
    }

    function chip(text, count, pressed, onClick, kind) {
        const button = el('button', 'board-chip');
        button.type = 'button';
        button.setAttribute('aria-pressed', String(pressed));
        if (kind) button.dataset.kind = kind;
        button.append(el('span', null, text));
        if (count != null) button.append(el('b', null, String(count)));
        button.addEventListener('click', onClick);
        return button;
    }

    function vehicleRow(vehicle, facts) {
        const card = el('button', `vehicle-card vehicle-row${vehicle.id === selectedId ? ' is-active' : ''}`);
        card.type = 'button';
        card.dataset.state = facts.status;
        if (facts.overdue) card.dataset.overdue = String(facts.overdue);
        const main = el('span', 'row-main');
        main.append(el('strong', null, vehicle.plate), el('small', null, [vehicle.brand, vehicle.body, vehicle.type].filter(Boolean).join(' · ')));
        const [first, second, third] = whoLines(vehicle, facts);
        const who = el('span', 'row-who');
        who.append(el('strong', null, first));
        if (second) who.append(el('small', facts.overdue ? 'is-overdue' : '', second));
        if (third) who.append(el('small', 'vehicle-reserved', third));
        const numbers = el('span', 'row-numbers');
        numbers.append(el('small', 'row-km', formatKm(vehicle.mileage)), fuelGauge(vehicle));
        card.append(statePill(vehicle, facts), main, who, numbers, flagIcons(vehicle, facts));
        card.setAttribute('aria-label', `${vehicle.plate}, ${STATE[facts.status].label}${facts.holder ? `, ${facts.holder.driver_name}` : ''} – Akte öffnen`);
        card.addEventListener('click', () => selectVehicle(vehicle.id));
        return card;
    }

    // R119: Fahrzeug-Tafel – jede Karte zeigt auf einen Blick Stand, Kilometer, Tank, Reifen, Tankkarte, Schäden und Meldungen.
    function vehicleTile(vehicle, facts) {
        const card = el('button', `vehicle-card vehicle-tile${vehicle.id === selectedId ? ' is-active' : ''}`);
        card.type = 'button';
        card.dataset.state = facts.status;
        if (facts.overdue) card.dataset.overdue = String(facts.overdue);
        const art = el('span', 'vehicle-art');
        fillArt(art, vehicle);
        const head = el('span', 'vehicle-card-head');
        head.append(el('strong', null, vehicle.plate), el('small', null, [vehicle.brand, vehicle.body, vehicle.type].filter(Boolean).join(' · ')));
        const [first, second, third] = whoLines(vehicle, facts);
        const people = el('span', 'vehicle-card-people');
        people.append(el('small', 'tile-who', first));
        if (second) people.append(el('small', facts.overdue ? 'is-overdue' : '', second));
        if (third) people.append(el('small', 'vehicle-reserved', third));
        const grid = el('span', 'tile-facts');
        const fact = (label, value, kind = '') => { const cell = el('span', `tile-fact${kind ? ` is-${kind}` : ''}`); cell.append(el('small', null, label), typeof value === 'string' ? el('b', null, value) : value); grid.append(cell); };
        fact('Kilometer', formatKm(vehicle.mileage));
        const tank = el('b'); tank.append(fuelGauge(vehicle)); fact('Tank', tank, vehicle.fuel != null && vehicle.fuel <= 1 ? 'warn' : '');
        fact('Reifen', vehicle.tyres ? (TYRES[vehicle.tyres] || vehicle.tyres).replace('reifen', '') : '–');
        fact('Tankkarte', facts.card ? facts.card.number : (facts.holder ? 'keine' : '–'));
        const damageCount = facts.newDamages + facts.knownDamages + facts.inRepair;
        fact('Schäden', damageCount ? [facts.newDamages ? `${facts.newDamages} neu` : '', facts.inRepair ? `${facts.inRepair} in Rep.` : '', facts.knownDamages ? `${facts.knownDamages} alt` : ''].filter(Boolean).join(' · ') : 'keine', facts.newDamages ? 'bad' : facts.inRepair ? 'warn' : '');
        fact('Meldungen', facts.openAlerts ? String(facts.openAlerts) : 'keine', facts.openAlerts ? 'warn' : '');
        const chipWrap = el('span', 'tile-state');
        chipWrap.append(statePill(vehicle, facts));
        card.append(art, chipWrap, head, people, grid, vehicleBadges(vehicle, facts));
        card.addEventListener('click', () => selectVehicle(vehicle.id));
        return card;
    }

    // ---------- Fahrzeugübersicht ----------
    // Standort (Update 41, R91): Fahrzeuge der Kollegen in Heidelberg und Düsseldorf stehen in ihrem eigenen Bereich, nicht in der Bonner Übersicht.
    const stationOf = vehicle => REMOTE_STATIONS.includes(vehicle?.station) ? vehicle.station : 'Bonn';
    const atStation = station => vehicles.filter(vehicle => stationOf(vehicle) === station);
    function renderStation() {
        document.querySelectorAll('[data-station]').forEach(section => renderStationPanel(section, section.dataset.station));
    }
    function renderStationPanel(section, station) {
        const pick = name => section.querySelector(`.station-${name}`);
        const cars = atStation(station).sort((left, right) => String(left.plate).localeCompare(String(right.plate), 'de', { numeric: true }));
        const cards = fuelCards.filter(card => !card.holder_id && card.holder_name === station);
        setFleetBadge(STATION_TAB[station], 0);       // R109: kein Zähler an Heidelberg/Düsseldorf – die Zahl der Autos ist keine Meldung
        pick('summary').textContent = cars.length || cards.length
            ? `${cars.length} ${cars.length === 1 ? 'Fahrzeug' : 'Fahrzeuge'} · ${cards.length} ${cards.length === 1 ? 'Tankkarte' : 'Tankkarten'} bei den Kollegen in ${station}`
            : `Noch nichts eingetragen. Lege die Fahrzeuge der Kollegen in ${station} an und gib ihre Tankkarten unter „Tankkarten“ an „${station}“ aus.`;
        pick('vehicles').replaceChildren(...(cars.length ? cars.map(vehicle => {
            const row = el('li', 'vehicle-entry file-entry station-vehicle');
            const meta = el('span');
            meta.append(el('strong', null, vehicle.plate), el('small', null, [[vehicle.brand, vehicle.body, vehicle.type].filter(Boolean).join(' · '), vehicle.driver_note ? `Fahrer: ${vehicle.driver_note}` : 'fester Fahrer nicht eingetragen', vehicle.mileage != null ? formatKm(vehicle.mileage) : '', vehicle.parking || '', vehicle.label || ''].filter(Boolean).join(' · ')));
            const actions = el('span', 'vehicle-entry-actions');
            const edit = el('button', 'button-quiet', 'Bearbeiten');
            edit.type = 'button';
            edit.addEventListener('click', () => openVehicleDialog(vehicle));
            const open = el('button', 'button-secondary fleet-end-button', 'Akte');
            open.type = 'button';
            open.addEventListener('click', () => selectVehicle(vehicle.id));
            // R98: zurück zu uns, Tausch mit unserer Flotte oder Tausch gegen ein neues Kennzeichen
            const move = el('button', 'button-primary fleet-end-button station-move', 'Zurückgeben / Tausch');
            move.type = 'button';
            move.addEventListener('click', () => openStationMove(vehicle, 'zurueck'));
            actions.append(move, edit, open);
            row.append(pill(vehicle.service_status ? 'in Arbeit' : 'bekannt', vehicle.service_status ? 'Werkstatt' : station), meta, actions);
            return row;
        }) : [el('li', 'directory-empty', `Noch kein Fahrzeug für ${station} angelegt.`)]));
        pick('cards').replaceChildren(...(cards.length ? cards.map(card => {
            const row = el('li', 'vehicle-entry file-entry');
            const meta = el('span');
            meta.append(el('strong', null, `Tankkarte ${card.number}`), el('small', null, [`in ${station} seit ${formatDateTime(card.assigned_at)}`, card.note || ''].filter(Boolean).join(' · ')));
            row.append(pill('in Arbeit', station), meta);
            return row;
        }) : [el('li', 'directory-empty', `Keine Tankkarte in ${station}. Unter „Tankkarten“ bei „Ausgeben an …“ „${station} (Kollegen)“ wählen.`)]));
    }
    function renderGrid() {
        const grid = $('vehicleGrid');
        grid.replaceChildren();
        grid.dataset.view = fleetView;
        const all = vehicles.filter(vehicle => stationOf(vehicle) === 'Bonn').map(vehicle => ({ vehicle, facts: vehicleFacts(vehicle) }));
        const count = name => all.filter(({ vehicle, facts }) => FLEET_FILTERS[name](vehicle, facts)).length;
        $('fleetCountAll').textContent = String(all.length);
        $('fleetCountOut').textContent = String(count('ausgegeben'));
        $('fleetCountFree').textContent = String(count('frei'));
        $('fleetCountReserved').textContent = String(count('reserviert'));
        $('fleetCountService').textContent = String(count('werkstatt'));
        document.querySelectorAll('[data-fleet-filter]').forEach(button => {
            const active = button.dataset.fleetFilter === fleetFilter;
            button.classList.toggle('is-active', active);
            button.setAttribute('aria-pressed', String(active));
        });
        document.querySelectorAll('[data-fleet-view]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.fleetView === fleetView)));
        $('fleetSort').value = fleetSort;

        // Modell-Filter (nur wenn es mehr als ein Modell gibt) und Auffälligkeiten (nur was es gerade gibt)
        const models = [...new Set(all.map(item => item.facts.model))].sort((left, right) => left.localeCompare(right, 'de'));
        if (fleetModel && !models.includes(fleetModel)) fleetModel = '';
        $('fleetModels').hidden = models.length < 2;
        $('fleetModels').replaceChildren(...(models.length < 2 ? [] : [
            chip('Alle Modelle', null, !fleetModel, () => { fleetModel = ''; renderGrid(); }),
            ...models.map(model => chip(model, all.filter(item => item.facts.model === model).length, fleetModel === model, () => { fleetModel = fleetModel === model ? '' : model; renderGrid(); }))
        ]));
        const flags = FLAGS.map(([key, label, test]) => ({ key, label, test, count: all.filter(({ vehicle, facts }) => test(facts, vehicle)).length })).filter(flag => flag.count > 0);
        if (fleetFlag && !flags.some(flag => flag.key === fleetFlag)) fleetFlag = '';
        $('fleetFlags').hidden = !flags.length;
        $('fleetFlags').replaceChildren(...flags.map(flag => chip(flag.label, flag.count, fleetFlag === flag.key, () => { fleetFlag = fleetFlag === flag.key ? '' : flag.key; renderGrid(); }, flag.key)));

        if (!vehicles.length) {
            $('fleetResult').textContent = '';
            grid.append(el('p', 'directory-empty', 'Noch keine Fahrzeuge. Lege das erste Fahrzeug mit „+ Fahrzeug“ an.'));
            shownIds = [];
            return;
        }
        const flagTest = FLAGS.find(flag => flag[0] === fleetFlag)?.[2];
        const shown = all.filter(({ vehicle, facts }) => FLEET_FILTERS[fleetFilter](vehicle, facts)
            && (!fleetModel || facts.model === fleetModel) && (!flagTest || flagTest(facts, vehicle)) && matchesQuery(vehicle, facts));

        // Ergebniszeile: wie viele sind zu sehen und welche Filter sind aktiv (mit einem Tipp wieder löschen)
        const result = $('fleetResult');
        const active = [fleetFilter !== 'alle' ? STATE[fleetFilter].label : '', fleetModel, FLAGS.find(flag => flag[0] === fleetFlag)?.[1] || '', fleetQuery ? `„${fleetQuery}“` : ''].filter(Boolean);
        result.replaceChildren(el('span', null, active.length ? `${shown.length} von ${all.length} Fahrzeugen · Filter: ${active.join(', ')}` : `${all.length} ${all.length === 1 ? 'Fahrzeug' : 'Fahrzeuge'}`));
        if (active.length) {
            const clear = el('button', 'button-quiet board-clear', 'Filter löschen');
            clear.type = 'button';
            clear.addEventListener('click', () => { fleetFilter = 'alle'; fleetModel = ''; fleetFlag = ''; fleetQuery = ''; $('fleetSearch').value = ''; renderGrid(); });
            result.append(clear);
        }

        shownIds = [];
        if (!shown.length) {
            // Leere Auswahl erklärt sich selbst – bei „Frei“ mit dem Hinweis, was als Nächstes zurückkommt.
            const out = all.filter(item => item.facts.status === 'ausgegeben').sort((left, right) => right.facts.minutesOut - left.facts.minutesOut)[0];
            const text = fleetFilter === 'frei' && !fleetQuery && !fleetModel && !fleetFlag
                ? `Gerade ist kein Fahrzeug frei.${out ? ` Am längsten unterwegs: ${out.vehicle.plate} bei ${out.facts.holder.driver_name} (${sinceText(out.facts.holder)}).` : ''}`
                : 'Für diese Auswahl gibt es gerade kein Fahrzeug.';
            grid.append(el('p', 'directory-empty', text));
            return;
        }

        STATES.forEach(state => {
            const entries = sortEntries(shown.filter(item => item.facts.status === state.key), state.key);
            if (!entries.length) return;
            const group = el('section', 'board-group');
            group.dataset.group = state.key;
            const isCollapsed = collapsedGroups.has(state.key) && fleetFilter === 'alle' && !fleetQuery;
            const head = el('button', 'board-group-head');
            head.type = 'button';
            head.setAttribute('aria-expanded', String(!isCollapsed));
            const title = el('span', 'board-group-title');
            title.innerHTML = svgIcon(state.icon);
            title.append(el('span', null, state.label), el('b', null, String(entries.length)));
            const late = entries.filter(item => item.facts.overdue).length;
            const extra = state.key === 'ausgegeben' && late ? `${late} ${late === 1 ? 'Rückgabe' : 'Rückgaben'} offen`
                : state.key === 'frei' ? [...new Set(entries.map(item => item.facts.model))].map(model => `${entries.filter(item => item.facts.model === model).length} × ${model}`).join(' · ') : '';
            head.append(title, el('small', late && state.key === 'ausgegeben' ? 'is-overdue' : '', extra), el('span', 'board-group-fold', isCollapsed ? 'anzeigen' : 'einklappen'));
            head.addEventListener('click', () => { if (collapsedGroups.has(state.key)) collapsedGroups.delete(state.key); else collapsedGroups.add(state.key); saveView(); renderGrid(); });
            group.append(head);
            if (!isCollapsed) {
                const rows = el('div', fleetView === 'kacheln' ? 'vehicle-grid' : 'board-rows');
                entries.forEach(({ vehicle, facts }) => { shownIds.push(vehicle.id); rows.append(fleetView === 'kacheln' ? vehicleTile(vehicle, facts) : vehicleRow(vehicle, facts)); });
                group.append(rows);
            }
            grid.append(group);
        });
        updateDrawerNav();
    }

    // ---------- Akte als Seitenfenster: Die Übersicht bleibt mit Filter und Stelle erhalten ----------
    function updateDrawerNav() {
        const position = shownIds.indexOf(selectedId);
        $('filePosition').textContent = position >= 0 && shownIds.length > 1 ? `${position + 1} von ${shownIds.length}` : '';
        $('filePrev').disabled = position <= 0;
        $('fileNext').disabled = position < 0 || position >= shownIds.length - 1;
    }

    function closeFile() {
        if ($('vehicleFile').hidden) return;
        const id = selectedId;
        selectedId = null;
        $('vehicleFile').hidden = true;
        $('fileBackdrop').hidden = true;
        $('fileApp').classList.remove('is-file-open');      // R119: die Akte ist eine ganze Seite, kein Schubfach mehr
        document.documentElement.classList.remove('has-drawer');
        renderGrid();
        window.scrollTo({ top: 0 });
        // Zurück zu der Zeile, von der man kam
        [...document.querySelectorAll('#vehicleGrid .vehicle-card')].find(card => card.getAttribute('aria-label')?.startsWith(`${vehicles.find(vehicle => vehicle.id === id)?.plate},`))?.focus({ preventScroll: true });
    }

    async function selectVehicle(id, tab = 'uebersicht') {
        const wasOpen = !$('vehicleFile').hidden;
        selectedId = id;
        fileTab = tab;
        renderGrid();
        $('fileApp').classList.add('is-file-open');
        await renderFile();
        window.scrollTo({ top: 0 });
        if (!wasOpen) $('fileCloseButton').focus({ preventScroll: true });
        updateDrawerNav();
    }
    $('fileCloseButton').addEventListener('click', closeFile);
    $('fileRefresh').addEventListener('click', () => refresh());
    $('fileBackdrop').addEventListener('click', closeFile);
    $('filePrev').addEventListener('click', () => { const position = shownIds.indexOf(selectedId); if (position > 0) selectVehicle(shownIds[position - 1]); });
    $('fileNext').addEventListener('click', () => { const position = shownIds.indexOf(selectedId); if (position >= 0 && position < shownIds.length - 1) selectVehicle(shownIds[position + 1]); });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && !$('vehicleFile').hidden && !document.querySelector('dialog[open]')) closeFile();
    });

    // ---------- Akte eines Fahrzeugs ----------
    function damageEntry(item, number) {
        const row = el('li', 'vehicle-entry file-entry');
        row.id = `damage-${item.id}`;
        const meta = el('span');
        meta.append(
            el('strong', null, `${number != null ? `${number} · ` : ''}${[item.category, item.zone || 'ohne Position'].filter(Boolean).join(' · ')}`),
            ...(item.description && item.description !== item.category ? [el('small', null, item.description)] : []),
            el('small', null, `${item.source === 'werkstatt' ? `Festgehalten von ${item.reporter_name || 'Werkstatt'}${item.stage === 'abholung' ? ' bei der Abholung' : item.stage === 'rueckgabe' ? ' bei der Rückgabe' : ''}` : `Gemeldet von ${item.reporter_name || '–'}`} am ${formatDate(item.created_at)}${item.resolved_at ? ` · behoben am ${formatDate(item.resolved_at)}` : ''}`)
        );
        const actions = el('span', 'vehicle-entry-actions');
        actions.append(photoButtons(damagePhotos(item)));
        // Schadenabwicklung in klaren Schritten: neu → (Altschaden) → in Reparatur → repariert (Archiv).
        const step = (text, status, className = 'button-secondary fleet-end-button') => {
            const button = el('button', className, text);
            button.type = 'button';
            button.addEventListener('click', () => setDamageStatus(item, status));
            return button;
        };
        if (item.status === 'offen') actions.append(step('Als Altschaden', 'bekannt'));
        if (item.status === 'offen' || item.status === 'bekannt') actions.append(step('In Reparatur', 'in Arbeit'));
        if (item.status === 'in Arbeit') actions.append(step('Doch nicht in Reparatur', 'bekannt', 'button-quiet'));
        if (item.status !== 'erledigt') actions.append(step('Repariert ✓', 'erledigt', 'button-primary account-approve'));
        else actions.append(step('Wieder öffnen', 'bekannt', 'button-quiet'));
        const again = requestButton('schaden', item);
        if (again) actions.append(again);
        const reply = feedbackButton('schaden', item);
        if (reply) actions.append(reply);
        if (isAdmin()) actions.append(deleteDamage(item));
        row.append(pill(item.status, CarSketch.STATUS_LABELS[item.status] || item.status), meta, actions);
        return withRequest(row, 'schaden', item);
    }

    function alertEntry(item) {
        const row = el('li', 'vehicle-entry file-entry');
        const meta = el('span');
        meta.append(
            el('strong', null, item.kind),
            el('small', null, [item.note, `Gemeldet von ${item.reporter_name || '–'} am ${formatDate(item.created_at)}`].filter(Boolean).join(' · ')),
            ...(item.status === 'erledigt' ? [el('small', null, `Erledigt am ${formatDate(item.resolved_at)}${item.resolved_by ? ` von ${item.resolved_by}` : ''}`)] : [])
        );
        const actions = el('span', 'vehicle-entry-actions');
        actions.append(photoButtons([item.photo_path]));
        const button = el('button', item.status === 'offen' ? 'button-primary account-approve' : 'button-quiet', item.status === 'offen' ? 'Erledigt' : 'Wieder öffnen');
        button.type = 'button';
        button.addEventListener('click', () => resolveAlert(item, item.status === 'offen'));
        actions.append(button);
        const again = requestButton('meldung', item);
        if (again) actions.append(again);
        const reply = feedbackButton('meldung', item);
        if (reply) actions.append(reply);
        if (isAdmin()) actions.append(deleteAlert(item));
        row.append(meta, actions);
        return withRequest(row, 'meldung', item);
    }

    const fillList = (id, nodes, emptyText) => $(id).replaceChildren(...(nodes.length ? nodes : [el('li', 'directory-empty', emptyText)]));

    async function renderFile() {
        const vehicle = vehicles.find(item => item.id === selectedId);
        if (!vehicle) return;
        $('vehicleFile').hidden = false;
        const holder = openHandovers.find(item => item.vehicle_id === vehicle.id);
        $('fileTitle').textContent = vehicleLabel(vehicle);
        $('fileSubtitle').textContent = [vehicle.type, reservedName(vehicle) ? `Reserviert für ${reservedName(vehicle)}${vehicle.assigned_to ? '' : ' (ohne Konto)'}` : vehicle.preferred_driver ? `Stammfahrzeug von ${profileName(vehicle.preferred_driver) || '–'} (nicht reserviert)` : 'nicht reserviert', holder ? `gerade bei ${holder.driver_name}${holder.emergency ? ' (Notdienst)' : TerminCloud.keepsOvernight(holder) ? ' (über Nacht, früher Termin)' : ''}` : 'frei'].filter(Boolean).join(' · ');
        fillArt($('fileArt'), vehicle);
        $('fileBadges').replaceChildren(...vehicleBadges(vehicle, vehicleFacts(vehicle)).children);
        $('filePhotoRemove').hidden = !vehicle.photo_path;
        $('filePhoto').value = '';
        const service = $('fileService');
        service.hidden = !vehicle.service_status;
        service.textContent = vehicle.service_status
            ? [`${vehicle.service_status === 'gesperrt' ? 'Gesperrt' : 'Bei ATU / Werkstatt'}${vehicle.service_note ? ` – ${vehicle.service_note}` : ''}`, vehicle.service_since ? `seit ${formatDate(vehicle.service_since)}` : '', vehicle.service_until ? `zurück etwa ${formatDate(vehicle.service_until)}` : ''].filter(Boolean).join(' · ')
            : '';
        $('serviceOpen').textContent = vehicle.service_status ? 'Werkstatt / Sperre ändern' : 'Werkstatt / sperren';
        $('fileReturnOpen').hidden = !holder || !TerminCloud.isStaff(profile);
        $('fileReturnOpen').onclick = holder ? () => openOfficeReturn(holder) : null;
        $('vehicleDelete').hidden = !isAdmin();
        updateDrawerNav();

        const vehicleDamages = damages.filter(item => item.vehicle_id === vehicle.id);
        const current = vehicleDamages.filter(item => item.status !== 'erledigt');
        const archived = vehicleDamages.filter(item => item.status === 'erledigt');
        const vehicleAlerts = alerts.filter(item => item.vehicle_id === vehicle.id);

        if (!sketch) {
            sketch = CarSketch.create($('fileSketch'), {
                onMarker: marker => {
                    const target = document.getElementById(`damage-${marker.id}`);
                    if (!target) return;
                    target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    target.classList.add('is-highlighted');
                    window.setTimeout(() => target.classList.remove('is-highlighted'), 1600);
                }
            });
        }
        const shown = current;
        sketch.setMarkers(shown.map((item, index) => ({ id: item.id, x: item.pos_x, y: item.pos_y, status: item.status, label: damageWhat(item), number: index + 1 })));

        const where = holder ? `Unterwegs mit ${holder.driver_name}` : vehicle.service_status === 'gesperrt' ? 'Gesperrt' : vehicle.service_status ? `Bei ATU / Werkstatt${vehicle.service_note ? ` – ${vehicle.service_note}` : ''}` : 'Hier bei uns';
        const previous = vehicle.replaces ? allVehicles.find(item => item.id === vehicle.replaces) : null;
        const stateRows = [
            ['Wo', where],
            ['Kilometer', formatKm(vehicle.mileage)],
            ['Tank', vehicle.fuel == null ? '–' : FUEL[vehicle.fuel]],
            ['Parkort', vehicle.parking || '–'],
            ['Innen', cleanText(vehicle.clean_inside)],
            ['Außen', cleanText(vehicle.clean_outside)],
            ['Reifen', swapReady ? (tyreText(vehicle) || 'nicht eingetragen') : '–'],
            ['Für ATU', swapReady ? (vehicle.atu_note || '–') : '–'],
            ...(previous ? [['Vorgänger', `${previous.plate}${previous.retired_at ? ` · getauscht am ${formatDate(previous.retired_at)}` : ''}`]] : []),
            ['Stand', vehicle.state_updated_at ? `${formatDate(vehicle.state_updated_at)}${vehicle.state_updated_by ? `, ${vehicle.state_updated_by}` : ''}` : '–']
        ];
        $('fileState').replaceChildren(...stateRows.flatMap(([term, value]) => {
            const cell = el('dd', null, value);
            cell.dataset.term = term;
            // Kilometer und Parkort lassen sich gleich hier korrigieren (springt zum Feld darunter); Reifen und Extras im eigenen Fenster.
            const field = { Kilometer: 'fileMileage', Parkort: 'fileParking' }[term];
            if (field && TerminCloud.isStaff(profile)) {
                const fix = el('button', 'link-button state-fix', 'korrigieren');
                fix.type = 'button';
                fix.setAttribute('aria-label', `${term} korrigieren`);
                // R124: Die Felder liegen seit R119 im Reiter „Einstellungen“ – erst dorthin wechseln, dann den aktuellen Wert
                // vorbelegen und den Cursor ins Feld setzen (vorher sprang der Knopf zu einem ausgeblendeten Feld: nichts passierte).
                fix.addEventListener('click', async () => {
                    fileTab = 'einstellungen';
                    await renderFile();
                    const input = $(field);
                    if (!input) return;
                    input.value = term === 'Kilometer' ? (vehicle.mileage ?? '') : (vehicle.parking || '');
                    input.scrollIntoView({ block: 'center', behavior: 'smooth' });
                    input.focus();
                    if (input.select) input.select();
                });
                cell.append(' ', fix);
            }
            if ((term === 'Reifen' || term === 'Für ATU') && swapReady) {
                const fix = el('button', 'link-button state-edit', 'ändern');
                fix.type = 'button';
                fix.setAttribute('aria-label', `${term} ändern`);
                fix.addEventListener('click', () => openTyreState(vehicle));
                cell.append(' ', fix);
            }
            if (term === 'Vorgänger' && previous) {
                const open = el('button', 'link-button state-edit', 'Verlauf');
                open.type = 'button';
                open.addEventListener('click', () => { fileTab = 'verlauf'; renderFile().then(() => $('fileEvents')?.scrollIntoView({ block: 'center', behavior: 'smooth' })); });
                cell.append(' ', open);
            }
            return [el('dt', null, term), cell];
        }));

        const assigned = $('fileAssigned');
        assigned.replaceChildren(...[{ id: '', full_name: 'Kein fester Fahrer' }, ...profiles.filter(item => item.active), { id: OTHER_NAME, full_name: 'Anderer Name (ohne Konto) …' }].map(item => {
            const option = el('option', null, item.id && item.id !== OTHER_NAME ? `${item.full_name}${item.employment === 'fest' ? ' (fest)' : ''}` : item.full_name);
            option.value = item.id;
            return option;
        }));
        const ownName = !vehicle.assigned_to && String(vehicle.driver_note || '').trim();
        assigned.value = vehicle.assigned_to || (ownName ? OTHER_NAME : '');
        // R93: Stammfahrer – Festangestellte zuerst, dann alle anderen aktiven Konten.
        const preferred = $('filePreferred');
        if (preferred) {
            const people = profiles.filter(item => item.active).sort((left, right) => Number(right.employment === 'fest') - Number(left.employment === 'fest') || String(left.full_name).localeCompare(String(right.full_name), 'de'));
            preferred.replaceChildren(...[{ id: '', full_name: 'Kein Stammfahrer' }, ...people].map(item => { const option = el('option', null, item.id ? `${item.full_name}${item.employment === 'fest' ? ' (fest)' : ''}` : item.full_name); option.value = item.id; return option; }));
            preferred.value = vehicle.preferred_driver || '';
        }
        $('fileAssignedNameBox').hidden = !ownName;
        $('fileAssignedName').value = ownName || '';
        $('fileMileage').value = '';
        $('fileMileage').placeholder = vehicle.mileage == null ? 'km' : String(vehicle.mileage);
        $('fileParking').value = '';
        $('fileParking').placeholder = vehicle.parking || 'Parkort';
        // Vorschläge: die Parkorte, die es im Fuhrpark schon gibt
        $('fileParkingList').replaceChildren(...[...new Set(vehicles.map(item => String(item.parking || '').trim()).filter(Boolean))].sort((left, right) => left.localeCompare(right, 'de')).map(place => { const option = el('option'); option.value = place; return option; }));

        if (!['uebersicht', 'schaeden', 'verlauf', 'einstellungen'].includes(fileTab)) fileTab = 'uebersicht';
        document.querySelectorAll('[data-file-tab]').forEach(button => { button.classList.toggle('is-active', button.dataset.fileTab === fileTab); button.setAttribute('aria-selected', String(button.dataset.fileTab === fileTab)); });
        document.querySelectorAll('[data-file-panel]').forEach(panel => { panel.hidden = panel.dataset.filePanel !== fileTab; });
        // Skizze und Stand gehören zur Übersicht und zu den Schäden; Verlauf und Einstellungen brauchen die ganze Breite.
        $('fileSide').hidden = !(fileTab === 'uebersicht' || fileTab === 'schaeden');
        $('vehicleFile').classList.toggle('is-wide', $('fileSide').hidden);
        const openAlerts = vehicleAlerts.filter(item => item.status === 'offen');
        const tabBadge = $('fileTabDamages');
        if (tabBadge) { const count = current.length + openAlerts.length; tabBadge.hidden = !count; tabBadge.textContent = String(count); }

        fillList('fileDamages', current.map((item, index) => damageEntry(item, index + 1)), 'Keine Schäden eingetragen.');
        fillList('fileAlerts', openAlerts.map(alertEntry), 'Keine offenen Meldungen.');
        fillList('fileDamagesArchive', archived.map((item, index) => damageEntry(item, index + 1)), 'Noch keine behobenen Schäden.');
        fillList('fileAlertsArchive', vehicleAlerts.filter(item => item.status === 'erledigt').reverse().map(alertEntry), 'Noch keine erledigten Meldungen.');
        $('vehicleTakeOffice').hidden = !TerminCloud.isStaff(profile);
        $('vehicleTakeOffice').textContent = vehicle.assigned_to === profile?.id ? 'Ich habe das Auto – wieder freigeben' : 'Ich übernehme das Auto selbst';

        if (fileTab === 'uebersicht') {
            renderQuick(vehicle, holder, current, openAlerts);
            const { data } = await client.from('tt_handovers').select('*').eq('vehicle_id', vehicle.id).order('created_at', { ascending: false }).limit(12);
            renderTimeline(vehicle, data || [], vehicleDamages, vehicleAlerts);
        }
        if (fileTab === 'verlauf') {
            const { data, error } = await client.from('tt_handovers').select('*').eq('vehicle_id', vehicle.id).order('created_at', { ascending: false }).limit(60);
            const body = $('fileHandovers');
            body.replaceChildren();
            fileHandovers = error ? [] : data;
            fileHandovers.forEach((item, position) => {
                const row = el('tr');
                [
                    formatDate(item.date),
                    item.driver_name,
                    `${String(item.start_time).slice(0, 5)} – ${item.end_time ? String(item.end_time).slice(0, 5) : 'offen'}`,
                    `${item.start_mileage ?? '–'} → ${item.end_mileage ?? '–'}`,
                    item.end_fuel == null ? '–' : FUEL[item.end_fuel],
                    item.end_parking || '–',
                    cleanText(item.end_clean_inside),
                    cleanText(item.end_clean_outside),
                    [item.emergency ? 'Notdienst' : '', item.keep_reason === 'frueh' && item.keep_until ? `Über Nacht behalten (früher Termin am ${formatDate(item.keep_until)})` : '', item.start_note ? `Übernahme: „${item.start_note}“` : '', item.note || ''].filter(Boolean).join(' · ') || '–'
                ].forEach(text => row.append(el('td', null, text)));
                const edit = el('button', 'button-quiet', 'Kilometer ändern');
                edit.type = 'button';
                edit.addEventListener('click', () => openMileage(item, position === 0));
                const cell = el('td');
                cell.append(edit);
                if (isAdmin()) {
                    const remove = el('button', 'button-quiet-danger', 'Löschen');
                    remove.type = 'button';
                    remove.title = 'Fahrt löschen';
                    remove.addEventListener('click', () => deleteTrip(item));
                    cell.append(remove);
                }
                row.append(cell);
                body.append(row);
            });
            if (!body.children.length) {
                const row = el('tr');
                const cell = el('td', null, 'Noch keine Fahrten.');
                cell.colSpan = 10;
                row.append(cell);
                body.append(row);
            }
            renderEvents(vehicle, $('fileEvents'));
        }
    }

    // R119: Schnellzugriffe oben in der Übersicht der Akte.
    function renderQuick(vehicle, holder, current, openAlerts) {
        const box = $('fileQuick');
        if (!box) return;
        box.replaceChildren();
        const quick = (text, className, onClick, hint = '') => { const button = el('button', className, text); button.type = 'button'; if (hint) button.title = hint; button.addEventListener('click', onClick); box.append(button); };
        if (holder && TerminCloud.isStaff(profile)) { quick('Rückgabe eintragen', 'button-primary', () => openOfficeReturn(holder), 'Das Auto ist zurück – Kilometer, Tank, Parkort eintragen'); quick('Entscheiden …', 'button-secondary', () => openDecide(holder), 'Bleibt beim Fahrer, woanders abgegeben oder zurück'); }
        quick(`Schäden${current.length ? ` (${current.length})` : ''}`, current.some(item => item.status === 'offen') ? 'button-primary' : 'button-secondary', () => { fileTab = 'schaeden'; renderFile(); });
        if (openAlerts.length) quick(`Meldungen (${openAlerts.length})`, 'button-secondary', () => { fileTab = 'schaeden'; renderFile(); });
        quick('Schaden eintragen', 'button-secondary', () => $('staffDamageOpen').click());
        quick(vehicle.service_status ? 'Werkstatt / Sperre ändern' : 'Werkstatt / sperren', 'button-secondary', () => $('serviceOpen').click());
        if (TerminCloud.isStaff(profile)) quick(vehicle.assigned_to === profile?.id ? 'Wieder freigeben' : 'Ich übernehme das Auto', 'button-secondary', () => takeOffice(vehicle), 'Reserviert das Auto für dich – die Dolmetscher sehen es dann nicht mehr zur Übernahme');
        quick('Einstellungen', 'button-quiet', () => { fileTab = 'einstellungen'; renderFile(); });
    }
    // „Ich übernehme das Auto selbst“: reserviert für die eigene Person – damit steht es den Dolmetschern nicht mehr zur Übernahme.
    async function takeOffice(vehicle) {
        const mine = vehicle.assigned_to === profile?.id;
        const { error } = await client.from('tt_vehicles').update({ assigned_to: mine ? null : profile.id, driver_note: '' }).eq('id', vehicle.id);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        showToast(mine ? `${vehicle.plate} ist wieder frei für alle.` : `${vehicle.plate} ist jetzt für dich reserviert – aus der Liste der Dolmetscher genommen.`, 'success');
        await refresh();
    }
    $('vehicleTakeOffice')?.addEventListener('click', () => { const vehicle = vehicles.find(item => item.id === selectedId); if (vehicle) takeOffice(vehicle); });

    // R119: „Zuletzt am Fahrzeug“ – Fahrten, Schäden, Meldungen, Werkstatt und Verlauf in einer Zeitleiste.
    function renderTimeline(vehicle, handovers, vehicleDamages, vehicleAlerts) {
        const list = $('fileTimeline');
        if (!list) return;
        const entries = [];
        const add = (at, kind, title, text, action) => { if (at) entries.push({ at: new Date(at).getTime(), kind, title, text, action }); };
        handovers.forEach(item => {
            add(item.created_at, 'fahrt', `Übernommen von ${item.driver_name}`, [`${formatDate(item.date)}, ${String(item.start_time).slice(0, 5)} Uhr`, item.start_mileage != null ? formatKm(item.start_mileage) : '', item.emergency ? 'Notdienst' : '', item.start_note ? `„${item.start_note}“` : ''].filter(Boolean).join(' · '));
            if (item.end_time) add(item.returned_at || `${item.date}T${item.end_time}`, 'rueckgabe', `Zurückgegeben von ${item.driver_name}`, [`${formatDate(item.date)}, ${String(item.end_time).slice(0, 5)} Uhr`, item.end_mileage != null ? formatKm(item.end_mileage) : '', item.end_fuel != null ? `Tank ${FUEL[item.end_fuel]}` : '', item.end_parking || '', item.note ? `„${item.note}“` : ''].filter(Boolean).join(' · '));
        });
        vehicleDamages.forEach(item => {
            add(item.created_at, item.status === 'erledigt' ? 'repariert' : 'schaden', `${item.source === 'werkstatt' ? 'Werkstatt hält fest' : 'Schaden gemeldet'}: ${damageWhat(item) || item.description || 'Schaden'}`, [item.description && item.description !== item.category ? item.description : '', `${item.reporter_name || '–'}`, item.stage === 'abholung' ? 'bei der Abholung' : item.stage === 'rueckgabe' ? 'bei der Rückgabe' : '', CarSketch.STATUS_LABELS[item.status] || item.status].filter(Boolean).join(' · '), () => { fileTab = 'schaeden'; renderFile().then(() => document.getElementById(`damage-${item.id}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' })); });
            if (item.resolved_at) add(item.resolved_at, 'repariert', `Repariert: ${damageWhat(item)}`, formatDate(item.resolved_at));
        });
        vehicleAlerts.forEach(item => {
            add(item.created_at, 'meldung', `Meldung: ${item.kind}`, [item.note, item.reporter_name].filter(Boolean).join(' · '), () => { fileTab = 'schaeden'; renderFile(); });
            if (item.resolved_at) add(item.resolved_at, 'erledigt', `Meldung erledigt: ${item.kind}`, item.resolved_by || '');
        });
        if (vehicle.service_since) add(vehicle.service_since, 'werkstatt', vehicle.service_status === 'gesperrt' ? 'Gesperrt' : 'Bei ATU / Werkstatt', [vehicle.service_note, vehicle.service_until ? `zurück etwa ${formatDate(vehicle.service_until)}` : ''].filter(Boolean).join(' · '));
        vehicleEvents.filter(item => item.vehicle_id === vehicle.id).forEach(item => add(item.created_at, 'verlauf', SWAP_KIND[item.kind] || item.kind, [item.created_by, item.note ? `„${item.note}“` : ''].filter(Boolean).join(' · '), () => { fileTab = 'verlauf'; renderFile(); }));
        entries.sort((left, right) => right.at - left.at);
        const shown = entries.slice(0, 14);
        list.replaceChildren(...(shown.length ? shown.map(entry => {
            const row = el('li', 'file-timeline-entry');
            row.dataset.kind = entry.kind;
            const when = el('time', 'file-timeline-when', formatDateTime(entry.at));
            const body = el('div', 'file-timeline-body');
            body.append(el('strong', null, entry.title));
            if (entry.text) body.append(el('small', null, entry.text));
            row.append(el('i', 'file-timeline-dot'), when, body);
            if (entry.action) { const open = el('button', 'button-quiet file-timeline-open', 'Öffnen'); open.type = 'button'; open.addEventListener('click', entry.action); row.append(open); }
            return row;
        }) : [el('li', 'directory-empty', 'Noch nichts passiert – keine Fahrt, kein Schaden, keine Meldung.')]));
        if (entries.length > shown.length) { const more = el('li', 'file-timeline-more'); const button = el('button', 'button-quiet', `Alles im Verlauf (${entries.length})`); button.type = 'button'; button.addEventListener('click', () => { fileTab = 'verlauf'; renderFile(); }); more.append(button); list.append(more); }
    }

    // Verlauf eines Fahrzeugs: getauscht gegen …, ersetzt …, zurückgegeben, wieder aufgenommen (Update 44).
    function eventEntry(item) {
        const row = el('li', 'vehicle-entry file-entry vehicle-event');
        row.dataset.kind = item.kind;
        const other = item.other_vehicle_id ? allVehicles.find(vehicle => vehicle.id === item.other_vehicle_id) : null;
        const otherPlate = other?.plate || item.other_plate || '';
        const title = item.kind === 'tausch' ? `Getauscht gegen ${otherPlate || 'ein anderes Fahrzeug'}`
            : item.kind === 'ersetzt' ? `Ersetzt ${otherPlate || 'ein früheres Fahrzeug'}`
            : SWAP_KIND[item.kind] || item.kind;
        const meta = el('span');
        meta.append(el('strong', null, title), el('small', null, [`${formatDateTime(item.created_at)} Uhr`, item.created_by, item.mileage != null ? formatKm(item.mileage) : '', item.note ? `„${item.note}“` : ''].filter(Boolean).join(' · ')));
        row.append(pill(item.kind === 'ersetzt' || item.kind === 'wieder' || item.kind === 'aufnahme' ? 'erledigt' : 'bekannt', SWAP_KIND[item.kind] || item.kind), meta);
        if (other) {
            const actions = el('span', 'vehicle-entry-actions');
            const open = el('button', 'button-secondary fleet-end-button', other.active ? 'Akte öffnen' : 'Nicht mehr im Fuhrpark');
            open.type = 'button';
            open.disabled = !other.active;
            open.addEventListener('click', () => selectVehicle(other.id));
            actions.append(open);
            row.append(actions);
        }
        return row;
    }
    function renderEvents(vehicle, list) {
        if (!list) return;
        const own = vehicleEvents.filter(item => item.vehicle_id === vehicle.id);
        list.replaceChildren(...(own.length ? own.map(eventEntry) : [el('li', 'directory-empty', !swapReady ? 'Dafür fehlt noch das Datenbank-Update 44.' : 'Noch kein Tausch, keine Rückgabe – das Fahrzeug ist so im Fuhrpark, wie es angelegt wurde.')]));
    }

    document.querySelectorAll('[data-file-tab]').forEach(button => {
        button.addEventListener('click', () => { fileTab = button.dataset.fileTab; renderFile(); });
    });

    $('fileAssigned').addEventListener('change', async () => {
        const value = $('fileAssigned').value;
        // „Anderer Name“: erst den Namen eintragen, gespeichert wird mit „Speichern“ (oder Enter).
        if (value === OTHER_NAME) { $('fileAssignedNameBox').hidden = false; $('fileAssignedName').focus(); return; }
        $('fileAssignedNameBox').hidden = true;
        const { error } = await client.from('tt_vehicles').update({ assigned_to: value || null, driver_note: '' }).eq('id', selectedId);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        showToast(value ? `Reserviert für ${profileName(value)}` : 'Reservierung aufgehoben', 'success');
        await refresh();
    });
    $('filePreferred')?.addEventListener('change', async () => {
        const value = $('filePreferred').value;
        const { error } = await client.from('tt_vehicles').update({ preferred_driver: value || null }).eq('id', selectedId);
        if (error) { showToast(/preferred_driver/i.test(error.message || '') ? 'Für das Stammfahrzeug fehlt noch das Datenbank-Update 57 (supabase/update-57.sql).' : TerminCloud.germanError(error), 'error'); return; }
        showToast(value ? `Stammfahrzeug von ${profileName(value)} – nicht reserviert` : 'Stammfahrer entfernt', 'success');
        await refresh();
    });
    async function saveAssignedName() {
        const name = $('fileAssignedName').value.trim().replace(/\s+/g, ' ');
        if (!name) { showToast('Bitte trag den Namen ein.', 'error', { target: '#fileAssignedName' }); return; }
        if (name.length > 80) { showToast('Der Name ist zu lang (höchstens 80 Zeichen).', 'error', { target: '#fileAssignedName' }); return; }
        const { error } = await client.from('tt_vehicles').update({ assigned_to: null, driver_note: name }).eq('id', selectedId);
        if (error) { showToast(/driver_note/i.test(error.message || '') ? 'Für Namen ohne Konto fehlt noch das Datenbank-Update 47.' : TerminCloud.germanError(error), 'error'); return; }
        showToast(`Reserviert für ${name} (ohne Konto)`, 'success');
        await refresh();
    }
    $('fileAssignedNameSave').addEventListener('click', saveAssignedName);
    $('fileAssignedName').addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); saveAssignedName(); } });

    $('fileSettings').addEventListener('submit', async event => {
        event.preventDefault();
        const text = $('fileMileage').value.trim();
        const place = $('fileParking').value.trim().replace(/\s+/g, ' ');
        if (!text && !place) { showToast('Trag den richtigen Kilometerstand oder Parkort ein.', 'info', { target: '#fileMileage' }); return; }
        if (text && !(Number.isInteger(Number(text)) && Number(text) >= 0)) { showToast('Bitte nur ganze Kilometer eintragen.', 'error', { target: '#fileMileage' }); return; }
        const vehicle = vehicles.find(item => item.id === selectedId);
        const changes = {};
        if (text && Number(text) !== vehicle?.mileage) changes.mileage = Number(text);
        if (place && place !== (vehicle?.parking || '')) changes.parking = place;
        if (!Object.keys(changes).length) { showToast('Das steht schon so da – nichts geändert.', 'info'); return; }
        // Ein viel kleinerer Kilometerstand ist meist ein Tippfehler: lieber nachfragen.
        if (changes.mileage != null && vehicle?.mileage != null && changes.mileage < vehicle.mileage
            && !await confirmDialog(`Der neue Kilometerstand (${formatKm(changes.mileage)}) ist kleiner als der bisherige (${formatKm(vehicle.mileage)}). Stimmt das?`, 'Ja, korrigieren')) return;
        const { error } = await client.from('tt_vehicles').update({ ...changes, state_updated_at: new Date().toISOString(), state_updated_by: `${profile.full_name || 'Admin'} (Korrektur)` }).eq('id', selectedId);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        showToast([changes.mileage != null ? `Kilometerstand korrigiert: ${formatKm(changes.mileage)}` : '', changes.parking ? `Parkort korrigiert: ${changes.parking}` : ''].filter(Boolean).join(' · '), 'success');
        await refresh();
    });

    // ---------- Übersicht bedienen: Zustand, Modell, Suche, Sortierung, Ansicht ----------
    document.querySelectorAll('[data-fleet-filter]').forEach(button => button.addEventListener('click', () => {
        // Ein zweiter Tipp auf denselben Zustand zeigt wieder alle.
        fleetFilter = fleetFilter === button.dataset.fleetFilter ? 'alle' : button.dataset.fleetFilter;
        renderGrid();
    }));
    document.querySelectorAll('[data-fleet-view]').forEach(button => button.addEventListener('click', () => { fleetView = button.dataset.fleetView; saveView(); renderGrid(); }));
    $('fleetSort').addEventListener('change', () => { fleetSort = $('fleetSort').value; saveView(); renderGrid(); });
    $('fleetSearch').addEventListener('input', () => { fleetQuery = $('fleetSearch').value.trim(); renderGrid(); });
    $('inboxMore').addEventListener('click', () => { inboxOpen = !inboxOpen; renderInbox(); });

    // ---------- Fahrzeug anlegen und bearbeiten ----------
    let editVehicleId = null;
    function openVehicleDialog(vehicle) {
        editVehicleId = vehicle?.id || null;
        const known = [...$('vehicleFormModel').options].map(option => option.value).filter(Boolean);
        const brand = vehicle?.brand || '';
        $('vehicleDialogTitle').textContent = vehicle ? `${vehicle.plate} bearbeiten` : 'Fahrzeug anlegen';
        $('vehicleFormSubmit').textContent = vehicle ? 'Änderung speichern' : 'Fahrzeug anlegen';
        $('vehicleFormPlate').value = vehicle?.plate || '';
        $('vehicleFormModel').value = !vehicle ? known[0] : known.includes(brand) ? brand : '';
        $('vehicleFormBrand').value = known.includes(brand) ? '' : brand;
        $('vehicleFormBrand').hidden = $('vehicleFormModel').value !== '';
        $('vehicleFormBody').value = ['Limousine', 'Kombi', 'Bus'].includes(vehicle?.body) ? vehicle.body : 'Limousine';
        $('vehicleFormType').value = vehicle?.type === 'Mietwagen' ? 'Mietwagen' : 'Diplomatisch';
        $('vehicleFormStation').value = stationOf(vehicle || { station: openVehicleDialog.preset || 'Bonn' });
        $('vehicleFormDriver').value = vehicle?.driver_note || '';
        openVehicleDialog.preset = '';
        syncStationFields();
        $('vehicleFormLabel').value = vehicle?.label || '';
        $('vehicleFormMileage').value = '';
        // Kilometer eines vorhandenen Fahrzeugs ändert man in der Akte („Kilometerstand korrigieren“).
        $('vehicleFormMileage').hidden = Boolean(vehicle);
        $('vehicleFormMileageLabel').hidden = Boolean(vehicle);
        // R148: Nur beim Anlegen – ersetzt das neue Fahrzeug ein vorhandenes? (Mietwagen zuerst)
        const replaces = $('vehicleFormReplaces');
        if (replaces) {
            const candidates = [...vehicles].sort((left, right) => (left.type === 'Mietwagen' ? 0 : 1) - (right.type === 'Mietwagen' ? 0 : 1) || String(left.plate).localeCompare(String(right.plate), 'de', { numeric: true }));
            replaces.replaceChildren(el('option', null, 'Nein – kommt zusätzlich dazu'), ...candidates.map(item => { const option = el('option', null, `Ja – ersetzt ${item.plate} (${vehicleLabel(item)}${item.type === 'Mietwagen' ? ', Mietwagen' : ''})`); option.value = item.id; return option; }));
            replaces.value = '';
            replaces.hidden = Boolean(vehicle) || !swapReady; $('vehicleFormReplacesLabel').hidden = replaces.hidden; $('vehicleFormReplacesHint').hidden = replaces.hidden;
        }
        $('vehicleDialog').showModal();
        $('vehicleFormPlate').focus();
    }
    $('vehicleFormModel').addEventListener('change', () => {
        const other = $('vehicleFormModel').value === '';
        $('vehicleFormBrand').hidden = !other;
        if ($('vehicleFormModel').value === 'Mercedes V-Klasse') $('vehicleFormBody').value = 'Bus';
        if (other) $('vehicleFormBrand').focus();
    });
    // R91: Der feste Fahrer lässt sich für jeden Standort gleich beim Anlegen eintragen (z. B. der Vizechef in Bonn).
    // Ein Konto verknüpft man danach in der Akte unter „Reserviert für“ – dann sieht die Person ihr Auto in der App.
    function syncStationFields() {
        const station = $('vehicleFormStation').value;
        $('vehicleFormDriverLabel').firstChild.textContent = station === 'Bonn' ? 'Fester Fahrer ' : `Fester Fahrer in ${station} `;
        $('vehicleFormDriver').placeholder = station === 'Bonn' ? 'Name, z. B. der Vizechef – das Auto ist dann nur für ihn' : 'Name des Kollegen';
    }
    $('vehicleFormStation').addEventListener('change', syncStationFields);
    $('vehicleAddOpen').addEventListener('click', () => openVehicleDialog(null));
    document.querySelectorAll('.station-add').forEach(button => button.addEventListener('click', () => { openVehicleDialog.preset = button.closest('[data-station]')?.dataset.station || 'Heidelberg'; openVehicleDialog(null); }));
    document.querySelectorAll('.station-take').forEach(button => button.addEventListener('click', () => openStationMove(null, 'uebernahme', button.closest('[data-station]')?.dataset.station || 'Heidelberg')));

    // ---------- R98: Fahrzeug zwischen Bonn und einem Standort bewegen ----------
    // vehicle: das Standort-Fahrzeug (zurück / Tausch) – oder null bei „Aus unserer Liste übernehmen“ (dann station = Ziel).
    let moveVehicle = null, moveStation = '';
    const freeBonn = except => vehicles.filter(item => stationOf(item) === 'Bonn' && item.id !== except?.id && !vehicleFacts(item).holder && !item.service_status && !reservedName(item))
        .sort((left, right) => String(left.plate).localeCompare(String(right.plate), 'de', { numeric: true }));
    function openStationMove(vehicle, kind, station) {
        moveVehicle = vehicle;
        moveStation = vehicle ? stationOf(vehicle) : station;
        const take = kind === 'uebernahme';
        $('stationMoveTitle').textContent = take ? `Fahrzeug aus unserer Liste nach ${moveStation}` : `${vehicle.plate} – zurückgeben oder tauschen`;
        $('stationMoveInfo').textContent = take ? `Ein freies Auto aus Bonn geht zu den Kollegen in ${moveStation}. Es verschwindet aus unserer Liste und steht ab sofort unter „${moveStation}“.`
            : `${vehicle.plate} · ${[vehicle.brand, vehicle.body, vehicle.type].filter(Boolean).join(' · ')} · steht bei den Kollegen in ${moveStation}${vehicle.driver_note ? ` (Fahrer: ${vehicle.driver_note})` : ''}.`;
        $('stationMoveKinds').hidden = take;
        document.querySelectorAll('input[name="stationMoveKind"]').forEach(input => { input.checked = input.value === (take ? 'tausch' : 'zurueck'); });
        const partner = $('stationMovePartner');
        partner.replaceChildren(...freeBonn(vehicle).map(item => { const option = el('option', null, `${item.plate} · ${[item.brand, item.body, item.type].filter(Boolean).join(' · ')}${item.mileage != null ? ` · ${formatKm(item.mileage)}` : ''}`); option.value = item.id; return option; }));
        if (!partner.options.length) partner.append(Object.assign(el('option', null, 'Kein freies Fahrzeug in Bonn'), { value: '' }));
        $('stationMovePartnerLabel').textContent = take ? `Unser Auto, das nach ${moveStation} geht` : 'Unser Auto, das zu den Kollegen geht';
        $('stationMoveDriver').value = take ? '' : (vehicle.driver_note || '');
        $('stationMoveNote').value = '';
        syncStationMove();
        $('stationMoveDialog').showModal();
    }
    const stationMoveKind = () => $('stationMoveKinds').hidden ? 'uebernahme' : (document.querySelector('input[name="stationMoveKind"]:checked')?.value || 'zurueck');
    function syncStationMove() {
        const kind = stationMoveKind();
        $('stationMovePartnerBox').hidden = !(kind === 'tausch' || kind === 'uebernahme');
        $('stationMoveDriverBox').hidden = !(kind === 'tausch' || kind === 'uebernahme');
        $('stationMoveHint').textContent = kind === 'zurueck' ? `${moveVehicle?.plate || 'Das Auto'} steht danach in Bonn, ohne festen Fahrer, und kann sofort übernommen werden. Der Wechsel steht im Verlauf beider Seiten.`
            : kind === 'tausch' ? `${moveVehicle?.plate || 'Das Auto'} kommt zu uns nach Bonn; das gewählte Auto geht nach ${moveStation} und bekommt den festen Fahrer. Beide Wechsel stehen im Verlauf.`
            : kind === 'extern' ? 'Öffnet den Tausch-Dialog: Dort trägst du das neue Kennzeichen ein (ATU, Vermieter). Das neue Auto bleibt am Standort der Kollegen, das alte geht ins Archiv.'
            : `Das gewählte Auto steht danach unter „${moveStation}“ und ist in Bonn nicht mehr zu übernehmen.`;
        $('stationMoveSave').textContent = kind === 'zurueck' ? 'Zurück zu uns eintragen' : kind === 'tausch' ? 'Tausch eintragen' : kind === 'extern' ? 'Weiter zum Tausch-Dialog' : `Nach ${moveStation} übernehmen`;
    }
    document.querySelectorAll('input[name="stationMoveKind"]').forEach(input => input.addEventListener('change', syncStationMove));
    $('stationMoveCancel')?.addEventListener('click', () => $('stationMoveDialog').close());
    $('stationMoveForm')?.addEventListener('submit', async event => {
        event.preventDefault();
        const kind = stationMoveKind();
        if (kind === 'extern') {
            $('stationMoveDialog').close(); openSwap(moveVehicle);
            // Beim Tausch über ATU/Vermieter ist „getauscht gegen ein anderes Fahrzeug“ gemeint – vorwählen.
            const swapKind = document.querySelector('input[name="swapKind"][value="tausch"]'); if (swapKind && !swapKind.disabled) { swapKind.checked = true; swapKind.dispatchEvent(new Event('change', { bubbles: true })); }
            return;
        }
        const partnerId = $('stationMovePartner').value;
        if ((kind === 'tausch' || kind === 'uebernahme') && !partnerId) { showToast('Bitte wähle ein freies Fahrzeug aus Bonn.', 'error', { target: '#stationMovePartner' }); return; }
        const note = $('stationMoveNote').value.trim();
        const driver = $('stationMoveDriver').value.trim();
        const button = $('stationMoveSave');
        button.disabled = true;
        // zurueck: A (Standort) → Bonn · tausch: A → Bonn, Partner (Bonn) → Standort · uebernahme: Partner (Bonn) → Standort
        const args = kind === 'uebernahme'
            ? { p_vehicle: partnerId, p_to_station: moveStation, p_note: note, p_partner: null, p_driver_note: driver }
            : { p_vehicle: moveVehicle.id, p_to_station: 'Bonn', p_note: note, p_partner: kind === 'tausch' ? partnerId : null, p_driver_note: driver };
        const { data, error } = await client.rpc('tt_vehicle_move', args);
        button.disabled = false;
        if (error) { showToast(/tt_vehicle_move/.test(error.message || '') ? 'Dafür fehlt noch das Datenbank-Update 60 (supabase/update-60.sql).' : TerminCloud.germanError(error), 'error'); return; }
        $('stationMoveDialog').close();
        const partnerPlate = vehicles.find(item => item.id === partnerId)?.plate || '';
        showToast(kind === 'zurueck' ? `${data?.plate || moveVehicle.plate} steht jetzt bei uns in Bonn.` : kind === 'tausch' ? `Getauscht: ${moveVehicle.plate} ist jetzt in Bonn, ${partnerPlate} bei den Kollegen in ${moveStation}.` : `${partnerPlate} steht jetzt bei den Kollegen in ${moveStation}.`, 'success');
        await refresh();
    });
    $('vehicleEditOpen').addEventListener('click', () => openVehicleDialog(vehicles.find(vehicle => vehicle.id === selectedId) || null));
    $('vehicleFormCancel').addEventListener('click', () => $('vehicleDialog').close());
    $('vehicleForm').addEventListener('submit', async event => {
        event.preventDefault();
        const plate = $('vehicleFormPlate').value.trim().toLocaleUpperCase('de-DE').replace(/\s+/g, ' ');
        const key = TerminCloud.plateKey(plate);
        if (!key) { showToast('Bitte trage das Kennzeichen ein.', 'error', { target: '#vehicleFormPlate' }); return; }
        const brand = ($('vehicleFormModel').value || $('vehicleFormBrand').value).trim().replace(/\s+/g, ' ');
        if (!brand) { showToast('Bitte wähle das Modell oder trage Marke und Modell ein.', 'error', { target: '#vehicleFormBrand' }); return; }
        const mileageText = $('vehicleFormMileage').value.trim();
        if (mileageText && !(Number(mileageText) >= 0)) { showToast('Der Kilometerstand muss eine Zahl sein.', 'error', { target: '#vehicleFormMileage' }); return; }
        const vehicle = editVehicleId ? vehicles.find(item => item.id === editVehicleId) : null;
        const twin = allVehicles.find(item => item.plate_key === key && item.id !== editVehicleId);
        if (twin && (twin.active || editVehicleId)) { showToast(`Das Kennzeichen ${twin.plate} gibt es schon${twin.active ? ' im Fuhrpark' : ' (unter „Nicht mehr im Fuhrpark“)'}.`, 'error', { target: '#vehicleFormPlate' }); return; }
        const row = { plate, plate_key: key, brand, body: $('vehicleFormBody').value, type: $('vehicleFormType').value, label: $('vehicleFormLabel').value.trim(), station: $('vehicleFormStation').value, driver_note: $('vehicleFormDriver').value.trim() };
        // R148: Ersetzt ein vorhandenes Fahrzeug → Tausch mit Verlauf (altes raus, neues übernimmt Standort/Fahrer/Parkort).
        const replacesId = !editVehicleId && swapReady ? ($('vehicleFormReplaces')?.value || '') : '';
        if (replacesId) {
            const old = vehicles.find(item => item.id === replacesId);
            const holder = old ? openHandovers.find(item => item.vehicle_id === old.id) : null;
            if (!old) { showToast('Das zu ersetzende Fahrzeug wurde nicht gefunden – bitte Seite aktualisieren.', 'error'); return; }
            if (holder) { showToast(`${old.plate} ist gerade bei ${holder.driver_name}. Bitte zuerst die Rückgabe eintragen – dann den Tausch.`, 'error'); return; }
            if (twin) { showToast(`Das Kennzeichen ${twin.plate} gibt es schon – ein Tausch legt ein neues Fahrzeug an.`, 'error', { target: '#vehicleFormPlate' }); return; }
            const submitButton = $('vehicleFormSubmit');
            submitButton.disabled = true;
            const { data, error } = await client.rpc('tt_vehicle_swap', { p_vehicle: old.id, p_kind: 'tausch', p_note: `Neues Fahrzeug ${plate} angelegt – ersetzt ${old.plate}`, p_new: { plate, brand, body: $('vehicleFormBody').value, type: $('vehicleFormType').value, label: $('vehicleFormLabel').value.trim(), mileage: mileageText, tyres: '' } });
            submitButton.disabled = false;
            if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
            $('vehicleDialog').close();
            showToast(`${plate} angelegt – ersetzt ${old.plate}. ${old.plate} ist jetzt unter „Nicht mehr im Fuhrpark“.`, 'success');
            await refresh();
            if (data?.new_id) selectVehicle(data.new_id);
            return;
        }
        const state = mileageText ? { mileage: Number(mileageText), state_updated_at: new Date().toISOString(), state_updated_by: profile.full_name || '' } : {};
        const submit = $('vehicleFormSubmit');
        submit.disabled = true;
        // Ein früher aus dem Fuhrpark genommenes Kennzeichen wird wieder aufgenommen statt doppelt angelegt.
        const save = fields => editVehicleId ? client.from('tt_vehicles').update(fields).eq('id', editVehicleId).select()
            : twin ? client.from('tt_vehicles').update({ ...fields, ...state, active: true }).eq('id', twin.id).select()
                : client.from('tt_vehicles').insert({ ...fields, ...state }).select();
        let result = await save(row);
        // Ohne Update 41 kennt die Datenbank Standort und Fahrer noch nicht.
        if (result.error && /station|driver_note/i.test(result.error.message || '')) {
            if (row.station !== 'Bonn') { submit.disabled = false; showToast(`Für den Standort ${row.station} fehlt noch das Datenbank-Update ${row.station === 'Heidelberg' ? '41' : '56'}.`, 'error'); return; }
            const { station, driver_note, ...plain } = row;
            result = await save(plain);
        }
        submit.disabled = false;
        if (result.error || !result.data?.length) {
            showToast(result.error ? (/duplicate|unique/i.test(result.error.message || '') ? 'Dieses Kennzeichen gibt es schon.' : TerminCloud.germanError(result.error)) : 'Das Fahrzeug konnte nicht gespeichert werden.', 'error', { target: '#vehicleFormPlate' });
            return;
        }
        $('vehicleDialog').close();
        showToast(editVehicleId ? `${plate} gespeichert` : twin ? `${plate} ist wieder im Fuhrpark` : `${plate} angelegt`, 'success');
        await refresh();
    });

    // ---------- Werkstatt / gesperrt ----------
    $('serviceOpen').addEventListener('click', () => {
        const vehicle = vehicles.find(item => item.id === selectedId);
        if (!vehicle) return;
        const holder = openHandovers.find(item => item.vehicle_id === vehicle.id);
        $('serviceDialogTitle').textContent = `${vehicle.plate}: Werkstatt / sperren`;
        $('serviceDialogInfo').textContent = holder ? `Das Fahrzeug ist gerade bei ${holder.driver_name}. Die Sperre gilt, sobald es zurück ist.` : '';
        $('serviceDialogInfo').hidden = !holder;
        document.querySelectorAll('input[name=serviceStatus]').forEach(input => { input.checked = input.value === (vehicle.service_status || ''); });
        $('serviceNote').value = vehicle.service_note || '';
        $('serviceUntil').value = vehicle.service_until || '';
        $('serviceDialog').showModal();
    });
    $('serviceCancel').addEventListener('click', () => $('serviceDialog').close());
    $('serviceForm').addEventListener('submit', async event => {
        event.preventDefault();
        const vehicle = vehicles.find(item => item.id === selectedId);
        if (!vehicle) return;
        const status = document.querySelector('input[name=serviceStatus]:checked')?.value || '';
        const { error } = await client.from('tt_vehicles').update({
            service_status: status,
            service_note: status ? $('serviceNote').value.trim() : '',
            service_since: status ? (vehicle.service_status === status && vehicle.service_since ? vehicle.service_since : new Date().toISOString()) : null,
            service_until: status && $('serviceUntil').value ? $('serviceUntil').value : null
        }).eq('id', vehicle.id);
        if (error) { showToast(/service_/.test(error.message || '') ? 'Dafür fehlt noch das Datenbank-Update 13 (supabase/update-13.sql).' : TerminCloud.germanError(error), 'error'); return; }
        $('serviceDialog').close();
        showToast(status === 'werkstatt' ? `${vehicle.plate} ist als „in der Werkstatt“ eingetragen` : status === 'gesperrt' ? `${vehicle.plate} ist gesperrt` : `${vehicle.plate} ist wieder einsatzbereit`, 'success');
        await refresh();
    });

    // ---------- Reifen und Extras für ATU (Update 44) ----------
    let tyreStateVehicle = null;
    function openTyreState(vehicle) {
        tyreStateVehicle = vehicle;
        $('tyreStateTitle').textContent = `${vehicle.plate}: Reifen / Extras für ATU`;
        $('tyreStateInfo').textContent = [vehicleLabel(vehicle), tyreText(vehicle) ? `bisher: ${tyreText(vehicle)}` : 'Reifen bisher nicht eingetragen'].join(' · ');
        document.querySelectorAll('input[name=tyreState]').forEach(input => { input.checked = input.value === (vehicle.tyres || ''); });
        $('tyreStateSince').value = vehicle.tyres_since || '';
        $('atuNote').value = vehicle.atu_note || '';
        $('tyreStateDialog').showModal();
    }
    $('tyreStateOpen').addEventListener('click', () => {
        const vehicle = vehicles.find(item => item.id === selectedId);
        if (!vehicle) return;
        if (!swapReady) { showToast('Dafür fehlt noch das Datenbank-Update 44 (supabase/update-44.sql).', 'error'); return; }
        openTyreState(vehicle);
    });
    $('tyreStateCancel').addEventListener('click', () => $('tyreStateDialog').close());
    $('tyreStateForm').addEventListener('submit', async event => {
        event.preventDefault();
        const vehicle = tyreStateVehicle;
        if (!vehicle) return;
        const tyres = document.querySelector('input[name=tyreState]:checked')?.value || '';
        const since = tyres ? ($('tyreStateSince').value || (vehicle.tyres === tyres ? vehicle.tyres_since : TerminCloud.todayIso())) : null;
        $('tyreStateSave').disabled = true;
        const { error } = await client.from('tt_vehicles').update({ tyres, tyres_since: since, atu_note: $('atuNote').value.trim() }).eq('id', vehicle.id);
        $('tyreStateSave').disabled = false;
        if (error) { showToast(/tyres|atu_note/.test(error.message || '') ? 'Dafür fehlt noch das Datenbank-Update 44 (supabase/update-44.sql).' : TerminCloud.germanError(error), 'error'); return; }
        $('tyreStateDialog').close();
        showToast(`${vehicle.plate}: ${tyres ? `${TYRES[tyres]} eingetragen` : 'Reifen nicht eingetragen'}${$('atuNote').value.trim() ? ' · Extras für ATU gespeichert' : ''}`, 'success');
        await refresh();
    });

    // ---------- Tausch, Rückgabe, aus dem Fuhrpark nehmen, wieder aufnehmen, endgültig löschen ----------
    // Ein Mietwagen wird oft getauscht oder zurückgegeben. Das alte Fahrzeug geht aus der Liste, das neue kommt dazu – und beide
    // wissen voneinander (Verlauf im Archiv der Akte). Ohne Update 44 bleibt nur „aus dem Fuhrpark nehmen“.
    let swapVehicle = null;
    function syncSwapFields() {
        const kind = document.querySelector('input[name=swapKind]:checked')?.value || 'tausch';
        $('swapNewBox').hidden = kind !== 'tausch';
        $('swapSave').textContent = kind === 'tausch' ? 'Tausch eintragen' : kind === 'rueckgabe' ? 'Rückgabe eintragen' : 'Aus dem Fuhrpark nehmen';
    }
    document.querySelectorAll('input[name=swapKind]').forEach(input => input.addEventListener('change', syncSwapFields));
    $('swapModel').addEventListener('change', () => { $('swapBrand').hidden = $('swapModel').value !== ''; if ($('swapModel').value === 'Mercedes V-Klasse') $('swapBody').value = 'Bus'; });
    function openSwap(vehicle) {
        const holder = openHandovers.find(item => item.vehicle_id === vehicle.id);
        if (holder) { showToast(`${vehicle.plate} ist gerade bei ${holder.driver_name}. Bitte zuerst die Rückgabe eintragen.`, 'error'); return; }
        swapVehicle = vehicle;
        $('swapTitle').textContent = `${vehicle.plate}: Tausch / Rückgabe`;
        $('swapInfo').textContent = [vehicleLabel(vehicle), vehicle.type, vehicle.mileage != null ? formatKm(vehicle.mileage) : '', reservedName(vehicle) ? `reserviert für ${reservedName(vehicle)}` : ''].filter(Boolean).join(' · ');
        document.querySelectorAll('input[name=swapKind]').forEach(input => { input.checked = input.value === (vehicle.type === 'Mietwagen' ? 'tausch' : 'sonstiges'); input.disabled = !swapReady && input.value !== 'sonstiges'; });
        $('swapPlate').value = ''; $('swapModel').value = ''; $('swapBrand').value = ''; $('swapBrand').hidden = false; $('swapBody').value = vehicle.body || 'Kombi';
        $('swapType').value = vehicle.type === 'Diplomatisch' ? 'Diplomatisch' : 'Mietwagen'; $('swapMileage').value = ''; $('swapTyres').value = ''; $('swapLabel').value = ''; $('swapNote').value = '';
        $('swapInherit').textContent = `Das neue Fahrzeug übernimmt Standort ${stationOf(vehicle)}${reservedName(vehicle) ? `, den festen Fahrer ${reservedName(vehicle)}` : ''}${vehicle.parking ? ` und den Parkort ${vehicle.parking}` : ''}.`;
        $('swapInfo').textContent += swapReady ? '' : ' · Tausch und Rückgabe brauchen das Datenbank-Update 44.';
        syncSwapFields();
        $('swapDialog').showModal();
    }
    $('swapCancel').addEventListener('click', () => $('swapDialog').close());
    $('swapForm').addEventListener('submit', async event => {
        event.preventDefault();
        const vehicle = swapVehicle;
        if (!vehicle) return;
        const kind = document.querySelector('input[name=swapKind]:checked')?.value || 'tausch';
        const note = $('swapNote').value.trim();
        const save = $('swapSave');
        if (!swapReady && kind !== 'sonstiges') { showToast('Dafür fehlt noch das Datenbank-Update 44 (supabase/update-44.sql).', 'error'); return; }
        let payload = null;
        if (kind === 'tausch') {
            const plate = $('swapPlate').value.trim().toLocaleUpperCase('de-DE').replace(/\s+/g, ' ');
            if (!TerminCloud.plateKey(plate)) { showToast('Bitte das Kennzeichen des neuen Fahrzeugs eintragen.', 'error', { target: '#swapPlate' }); return; }
            const brand = ($('swapModel').value || $('swapBrand').value).trim().replace(/\s+/g, ' ');
            if (!brand) { showToast('Bitte Marke und Modell des neuen Fahrzeugs eintragen.', 'error', { target: '#swapBrand' }); return; }
            const mileageText = $('swapMileage').value.trim();
            if (mileageText && !(Number.isInteger(Number(mileageText)) && Number(mileageText) >= 0)) { showToast('Der Kilometerstand muss eine ganze Zahl sein.', 'error', { target: '#swapMileage' }); return; }
            const twin = allVehicles.find(item => item.plate_key === TerminCloud.plateKey(plate));
            if (twin?.active) { showToast(`Das Kennzeichen ${twin.plate} gibt es schon im Fuhrpark.`, 'error', { target: '#swapPlate' }); return; }
            payload = { plate, brand, body: $('swapBody').value, type: $('swapType').value, label: $('swapLabel').value.trim(), mileage: mileageText, tyres: $('swapTyres').value };
        }
        save.disabled = true;
        if (!swapReady) {
            // Ohne Update 44: wie bisher nur aus der Liste nehmen.
            const { error } = await client.from('tt_vehicles').update({ active: false, assigned_to: null }).eq('id', vehicle.id);
            save.disabled = false;
            if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
            $('swapDialog').close(); closeFile();
            showToast(`${vehicle.plate} ist nicht mehr im Fuhrpark`, 'success');
            await refresh();
            return;
        }
        const { data, error } = await client.rpc('tt_vehicle_swap', { p_vehicle: vehicle.id, p_kind: kind, p_note: note, p_new: payload });
        save.disabled = false;
        if (error) { showToast(/tt_vehicle_swap/.test(error.message || '') ? 'Dafür fehlt noch das Datenbank-Update 44 (supabase/update-44.sql).' : TerminCloud.germanError(error), 'error'); return; }
        $('swapDialog').close();
        closeFile();
        showToast(kind === 'tausch' ? `${vehicle.plate} getauscht gegen ${data?.new_plate || payload.plate} – das neue Fahrzeug ist im Fuhrpark, das alte unter „Nicht mehr im Fuhrpark“.`
            : kind === 'rueckgabe' ? `${vehicle.plate} ist zurückgegeben und nicht mehr in der Liste.` : `${vehicle.plate} ist nicht mehr im Fuhrpark`, 'success');
        await refresh();
        if (data?.new_id) selectVehicle(data.new_id);
    });
    const retireVehicle = vehicle => openSwap(vehicle);

    async function restoreVehicle(vehicle) {
        const back = { active: true, retired_at: null, retired_kind: '', retired_note: '', replaced_by: null };
        let { error } = await client.from('tt_vehicles').update(back).eq('id', vehicle.id);
        if (error && /retired|replaced/.test(error.message || '')) ({ error } = await client.from('tt_vehicles').update({ active: true }).eq('id', vehicle.id));
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        if (swapReady) await client.from('tt_vehicle_events').insert({ vehicle_id: vehicle.id, kind: 'wieder', note: vehicle.replaced_by ? `zuvor getauscht gegen ${allVehicles.find(item => item.id === vehicle.replaced_by)?.plate || '–'}` : '' });
        showToast(`${vehicle.plate} ist wieder im Fuhrpark`, 'success');
        await refresh();
    }

    // Endgültig löschen darf nur der Admin – mit allen Fahrten, Schäden, Meldungen und Fotos.
    async function deleteVehicle(vehicle) {
        const holder = openHandovers.find(item => item.vehicle_id === vehicle.id);
        if (holder) { showToast(`${vehicle.plate} ist gerade bei ${holder.driver_name}. Bitte zuerst die Rückgabe eintragen.`, 'error'); return; }
        if (!await confirmDialog(`${vehicle.plate} endgültig löschen?\n\nGelöscht werden auch alle Fahrten, Schäden, Meldungen und Fotos dieses Fahrzeugs. Das lässt sich nicht rückgängig machen.\n\nWird das Fahrzeug nur nicht mehr genutzt, wähle besser „Aus dem Fuhrpark nehmen“ – dann bleibt der Verlauf erhalten.`, 'Endgültig löschen')) return;
        const { data, error } = await client.rpc('tt_vehicle_delete', { p_id: vehicle.id });
        if (error) { showToast(/tt_vehicle_delete/.test(error.message || '') ? 'Dafür fehlt noch das Datenbank-Update 13 (supabase/update-13.sql).' : TerminCloud.germanError(error), 'error'); return; }
        const photos = Array.isArray(data?.photos) ? data.photos.filter(Boolean) : [];
        if (photos.length) await client.storage.from('schaeden').remove(photos);
        closeFile();
        showToast(`${vehicle.plate} gelöscht${data ? ` – mit ${data.trips} ${data.trips === 1 ? 'Fahrt' : 'Fahrten'} und ${data.damages} ${data.damages === 1 ? 'Schaden' : 'Schäden'}` : ''}`, 'success');
        await refresh();
    }
    $('vehicleRetire').addEventListener('click', () => { const vehicle = vehicles.find(item => item.id === selectedId); if (vehicle) retireVehicle(vehicle); });
    $('vehicleDelete').addEventListener('click', () => { const vehicle = vehicles.find(item => item.id === selectedId); if (vehicle) deleteVehicle(vehicle); });

    function renderRetired() {
        const retired = allVehicles.filter(vehicle => !vehicle.active).sort((left, right) => String(left.plate).localeCompare(String(right.plate), 'de', { numeric: true }));
        $('retiredSection').hidden = !retired.length;
        $('retiredCount').textContent = String(retired.length);
        setFleetBadge('archiv', 0);                   // R109: auch das Archiv zählt nicht als offener Punkt
        $('retiredList').replaceChildren(...retired.map(vehicle => {
            const row = el('li', 'vehicle-entry retired-entry');
            row.dataset.kind = vehicle.retired_kind || '';
            const meta = el('span');
            const successor = vehicle.replaced_by ? allVehicles.find(item => item.id === vehicle.replaced_by) : null;
            const how = vehicle.retired_kind === 'tausch' ? `getauscht gegen ${successor?.plate || '–'}` : vehicle.retired_kind === 'rueckgabe' ? 'zurückgegeben' : vehicle.retired_kind === 'sonstiges' ? 'aus dem Fuhrpark genommen' : '';
            meta.append(el('strong', null, vehicle.plate), el('small', null, [vehicle.brand, vehicle.body, vehicle.type, vehicle.mileage != null ? formatKm(vehicle.mileage) : ''].filter(Boolean).join(' · ')));
            if (how || vehicle.retired_at) meta.append(el('small', 'retired-meta', [how, vehicle.retired_at ? `am ${formatDate(vehicle.retired_at)}` : '', vehicle.retired_note ? `„${vehicle.retired_note}“` : ''].filter(Boolean).join(' · ')));
            const actions = el('span', 'vehicle-entry-actions');
            if (successor?.active) {
                const open = el('button', 'button-quiet', `Akte ${successor.plate}`);
                open.type = 'button';
                open.addEventListener('click', () => selectVehicle(successor.id));
                actions.append(open);
            }
            const back = el('button', 'button-secondary fleet-end-button', 'Wieder aufnehmen');
            back.type = 'button';
            back.addEventListener('click', () => restoreVehicle(vehicle));
            actions.append(back);
            if (isAdmin()) {
                const remove = el('button', 'button-quiet-danger', 'Endgültig löschen');
                remove.type = 'button';
                remove.addEventListener('click', () => deleteVehicle(vehicle));
                actions.append(remove);
            }
            row.append(meta, actions);
            return row;
        }));
    }

    // Eine fehlerhafte Fahrt ganz entfernen (z. B. versehentlich übernommen) – nur der Admin.
    async function deleteTrip(item) {
        const open = !item.end_time;
        if (!await confirmDialog(`Diese Fahrt wirklich löschen?\n\n${formatDate(item.date)} · ${item.driver_name} · ${String(item.start_time).slice(0, 5)} – ${open ? 'offen' : String(item.end_time).slice(0, 5)}${open ? '\n\nDas Fahrzeug ist danach wieder frei.' : ''}\n\nDas lässt sich nicht rückgängig machen.`, 'Fahrt löschen')) return;
        const { data, error } = await client.from('tt_handovers').delete().eq('id', item.id).select();
        if (error || !data?.length) { showToast(error ? TerminCloud.germanError(error) : 'Die Fahrt konnte nicht gelöscht werden.', 'error'); return; }
        showToast('Fahrt gelöscht', 'success');
        await refresh();
    }

    // Eigenes Foto zum Fahrzeug (ersetzt die Zeichnung). Braucht supabase/update-9.sql.
    async function saveVehiclePhoto(path) {
        const { error } = await client.from('tt_vehicles').update({ photo_path: path }).eq('id', selectedId);
        if (error) {
            showToast(/photo_path/.test(error.message || '') ? 'Für Fahrzeugfotos fehlt noch das Datenbank-Update 9 (supabase/update-9.sql).' : TerminCloud.germanError(error), 'error');
            return false;
        }
        return true;
    }
    $('filePhoto').addEventListener('change', async event => {
        const file = event.target.files?.[0];
        if (!file || !selectedId) return;
        try {
            const path = await TerminCloud.uploadPhoto(file, profile.id);
            if (await saveVehiclePhoto(path)) { showToast('Foto gespeichert', 'success'); await refresh(); }
        } catch (error) {
            showToast(TerminCloud.germanError(error), 'error');
        }
        event.target.value = '';
    });
    $('filePhotoRemove').addEventListener('click', async () => {
        if (!selectedId) return;
        if (await saveVehiclePhoto(null)) { showToast('Foto entfernt – es wird wieder die Zeichnung gezeigt', 'success'); await refresh(); }
    });

    // ---------- Tankkarten ----------
    // Ausgeben und zurücknehmen darf nur der Admin (in der Datenbank abgesichert). Das Sekretariat sieht, wo die Karten sind.
    function renderFuel() {
        const list = $('fuelList');
        const admin = isAdmin();
        $('fuelAddForm').hidden = !admin || !fuelReady;
        $('fuelLogBox').hidden = !fuelLog.length;
        if (!fuelReady) {
            $('fuelSummary').textContent = 'Für Tankkarten fehlt noch das Datenbank-Update 10 (supabase/update-10.sql).';
            list.replaceChildren();
            return;
        }
        const given = card => Boolean(card.holder_id || card.holder_name);
        const out = fuelCards.filter(given);
        const fixed = out.filter(card => card.permanent);
        $('fuelSummary').textContent = !fuelCards.length
            ? (admin ? 'Noch keine Tankkarte angelegt. Lege unten die erste Karte an.' : 'Noch keine Tankkarte angelegt.')
            : `${fuelCards.length} ${fuelCards.length === 1 ? 'Karte' : 'Karten'} · ${out.length ? `${out.length} ausgegeben${fixed.length ? ` (davon ${fixed.length} dauerhaft)` : ''}` : 'alle im Büro'}${admin ? '' : ' · Ausgeben und Zurücknehmen macht nur der Admin.'}`;
        const people = profiles.filter(item => item.active).sort((left, right) => String(left.full_name).localeCompare(String(right.full_name), 'de'));
        list.replaceChildren(...fuelCards.map(card => {
            const row = el('li', 'vehicle-entry file-entry fuel-entry');
            const meta = el('span');
            meta.append(el('strong', null, `Tankkarte ${card.number}`),
                el('small', null, given(card) ? `bei ${card.holder_name || profileName(card.holder_id) || 'unbekannt'}${!card.holder_id ? (REMOTE_STATIONS.includes(card.holder_name) ? ' (Kollegen)' : ' (ohne Konto)') : ''} seit ${formatDateTime(card.assigned_at)}` : 'liegt im Büro'));
            if (card.note) meta.append(el('small', null, card.note));
            const actions = el('span', 'vehicle-entry-actions');
            if (card.permanent) meta.append(el('small', 'fuel-permanent-note', 'Dauerhaft bei dieser Person – keine Rückgabe-Erinnerung, zählt nicht in der Tankkarten-Glocke.'));
            if (admin && given(card)) {
                // R147: Karte bleibt fest bei der Person (z. B. Dolmetscher mit eigener Karte) – ein-/ausschalten.
                const fixedToggle = el('button', card.permanent ? 'button-quiet' : 'button-secondary', card.permanent ? 'Dauerhaft aufheben' : 'Dauerhaft bei dieser Person');
                fixedToggle.type = 'button';
                fixedToggle.title = card.permanent ? 'Die Karte gilt wieder als normal ausgegeben (mit Erinnerung und in der Glocke).' : 'Die Person hat die Karte immer dabei: keine Rückgabe-Erinnerung, nicht in der Tankkarten-Glocke.';
                fixedToggle.addEventListener('click', async () => {
                    fixedToggle.disabled = true;
                    const { error } = await client.from('tt_fuel_cards').update({ permanent: !card.permanent }).eq('id', card.id);
                    if (error) { showToast(/permanent/.test(error.message || '') ? 'Dafür fehlt noch das Datenbank-Update 78 (supabase/update-78.sql).' : TerminCloud.germanError(error), 'error'); fixedToggle.disabled = false; return; }
                    showToast(card.permanent ? `Tankkarte ${card.number} gilt wieder als normal ausgegeben.` : `Tankkarte ${card.number} bleibt dauerhaft bei ${card.holder_name || profileName(card.holder_id) || 'der Person'}.`, 'success');
                    await refresh();
                    window.refreshCloudInbox?.();
                });
                actions.append(fixedToggle);
                const back = el('button', 'button-primary account-approve', 'Zurückgenommen');
                back.type = 'button';
                back.addEventListener('click', () => setFuelCard(card, null, back));
                actions.append(back);
            } else if (admin) {
                // R76: ein Feld für alles – Name tippen (auch ohne Konto) oder aus der Liste wählen (Konten, Heidelberg).
                if (!document.getElementById('fuelPeopleList')) {
                    const list = el('datalist');
                    list.id = 'fuelPeopleList';
                    document.body.append(list);
                }
                $('fuelPeopleList').replaceChildren(...REMOTE_STATIONS.map(station => el('option', null, `${station} (Kollegen)`)), ...people.map(person => el('option', null, person.full_name)));
                const nameInput = el('input', 'fuel-name-input');
                nameInput.type = 'text'; nameInput.maxLength = 80; nameInput.placeholder = 'Ausgeben an: Name tippen oder wählen …'; nameInput.autocomplete = 'off'; nameInput.setAttribute('list', 'fuelPeopleList');
                nameInput.title = 'Jeder Name ist möglich – auch ohne Konto. Namen mit Konto sowie „Heidelberg (Kollegen)“ und „Düsseldorf (Kollegen)“ stehen zur Auswahl.';
                nameInput.setAttribute('aria-label', `Tankkarte ${card.number} ausgeben an`);
                const give = el('button', 'button-secondary fleet-end-button', 'Ausgeben');
                give.type = 'button';
                const giveNow = () => {
                    const name = nameInput.value.trim().replace(/\s+/g, ' ');
                    if (!name) { showToast('Bitte trag ein, wer die Karte bekommt – Name tippen oder aus der Liste wählen.', 'error', { target: nameInput }); return; }
                    const station = REMOTE_STATIONS.find(item => new RegExp(`^${item.replace('ü', '(ü|ue)')}\\b`, 'i').test(name));
                    if (station) { setFuelCard(card, null, give, station); return; }
                    // Steht der Name genau so in der Liste der Konten, wird die Karte dem Konto zugeordnet – sonst dem freien Namen.
                    const known = people.find(person => person.full_name.trim().toLocaleLowerCase('de-DE') === name.toLocaleLowerCase('de-DE'));
                    if (known) { setFuelCard(card, known.id, give); return; }
                    setFuelCard(card, null, give, name);
                };
                give.addEventListener('click', giveNow);
                nameInput.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); giveNow(); } });
                const remove = el('button', 'button-quiet-danger', 'Entfernen');
                remove.type = 'button';
                remove.addEventListener('click', async () => {
                    if (!await confirmDialog(`Tankkarte ${card.number} aus der Liste entfernen?\n\nDer Verlauf bleibt erhalten.`, 'Entfernen')) return;
                    const { error } = await client.from('tt_fuel_cards').update({ active: false }).eq('id', card.id);
                    if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                    showToast(`Tankkarte ${card.number} entfernt`, 'success');
                    await refresh();
                });
                actions.append(nameInput, give, remove);
            }
            row.append(pill(given(card) ? (card.permanent ? 'bekannt' : 'in Arbeit') : 'erledigt', given(card) ? (card.permanent ? 'dauerhaft' : (card.holder_id || !REMOTE_STATIONS.includes(card.holder_name) ? 'ausgegeben' : card.holder_name)) : 'im Büro'), meta, actions);
            return row;
        }));
        $('fuelLog').replaceChildren(...fuelLog.map(item => {
            const row = el('li', 'directory-entry');
            row.append(el('span', 'directory-entry-name', `${formatDateTime(item.created_at)} · Karte ${item.card_number} ${item.action === 'ausgegeben' ? 'ausgegeben an' : 'zurück von'} ${item.profile_name || 'unbekannt'}${item.by_name ? ` (${item.by_name})` : ''}`));
            return row;
        }));
    }

    async function setFuelCard(card, profileId, button, place = '') {
        button.disabled = true;
        let { error } = await client.rpc('tt_fuel_card_set', { p_card: card.id, p_profile: profileId, p_place: place });
        // Ohne Update 41 gibt es die Funktion nur mit zwei Parametern.
        if (error && /could not find the function|p_place/i.test(error.message || '')) {
            if (place) { button.disabled = false; showToast(`Für „${place}“ als Inhaber fehlt noch das Datenbank-Update 41.`, 'error'); return; }
            ({ error } = await client.rpc('tt_fuel_card_set', { p_card: card.id, p_profile: profileId }));
        }
        button.disabled = false;
        // Ohne Update 47 nimmt die Datenbank nur „Heidelberg“ als Namen ohne Konto an.
        if (error && /Unbekannter Standort/i.test(error.message || '')) { showToast('Für Namen ohne Konto fehlt noch das Datenbank-Update 47.', 'error'); return; }
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        showToast(REMOTE_STATIONS.includes(place) ? `Tankkarte ${card.number} ist jetzt bei den Kollegen in ${place}` : place ? `Tankkarte ${card.number} ausgegeben an ${place} (ohne Konto)` : profileId ? `Tankkarte ${card.number} ausgegeben an ${profileName(profileId)}` : `Tankkarte ${card.number} ist wieder im Büro`, 'success');
        await refresh();
    }

    $('fuelAddForm').addEventListener('submit', async event => {
        event.preventDefault();
        const number = $('fuelNumber').value.trim();
        if (!number) { showToast('Bitte trag die Kartennummer oder eine Bezeichnung ein.', 'error', { target: '#fuelNumber' }); return; }
        if (fuelCards.some(card => card.number.toLocaleLowerCase('de-DE') === number.toLocaleLowerCase('de-DE'))) { showToast('Diese Tankkarte gibt es schon.', 'error', { target: '#fuelNumber' }); return; }
        const { error } = await client.from('tt_fuel_cards').insert({ number, note: $('fuelNote').value.trim() });
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        event.target.reset();
        showToast(`Tankkarte ${number} angelegt`, 'success');
        await refresh();
    });

    // ---------- Schaden selbst eintragen (Stelle markieren, Art wählen, Foto) ----------
    let staffSketch = null;
    let staffPosition = null;
    const NO_POSITION = 'Noch keine Stelle gewählt.';
    $('staffDamageKinds').replaceChildren(...DAMAGE_KINDS.map(kind => {
        const label = el('label');
        const input = el('input');
        input.type = 'radio';
        input.name = 'staffDamageKind';
        input.value = kind;
        label.append(input, el('span', null, kind));
        return label;
    }));

    function photoRule() {
        const old = $('staffDamageStatus').value === 'bekannt';
        $('staffDamagePhotoHint').textContent = old ? 'bei Altschäden freiwillig · bis zu 3 Fotos' : 'Pflicht · bis zu 3 Fotos';
        return !old;
    }
    $('staffDamageStatus').addEventListener('change', photoRule);

    $('staffDamageOpen').addEventListener('click', () => {
        const vehicle = vehicles.find(item => item.id === selectedId);
        if (!vehicle) return;
        $('staffDamageForm').reset();
        staffPosition = null;
        $('staffDamageVehicle').textContent = vehicleLabel(vehicle);
        $('staffDamagePosition').textContent = NO_POSITION;
        delete $('staffDamagePosition').dataset.kind;
        photoRule();
        $('damageDialog').showModal();
        if (!staffSketch) {
            staffSketch = CarSketch.create($('staffDamageSketch'), {
                onPick: position => {
                    staffPosition = position;
                    $('staffDamagePosition').textContent = `Gewählt: ${CarSketch.zoneLabel(position.x, position.y)}`;
                    $('staffDamagePosition').dataset.kind = 'ok';
                }
            });
        }
        staffSketch.setPicked(null);
        const current = damages.filter(item => item.vehicle_id === vehicle.id && item.status !== 'erledigt');
        staffSketch.setMarkers(current.map((item, index) => ({ id: item.id, x: item.pos_x, y: item.pos_y, status: item.status, label: damageWhat(item), number: index + 1 })));
    });
    $('staffDamageCancel').addEventListener('click', () => $('damageDialog').close());

    $('staffDamageForm').addEventListener('submit', async event => {
        event.preventDefault();
        const category = document.querySelector('input[name="staffDamageKind"]:checked')?.value || '';
        const files = [...($('staffDamagePhoto').files || [])].slice(0, 3);
        const status = $('staffDamageStatus').value;
        // Die Anzeige liegt hinter dem Dialog – darum hier direkt zur Stelle springen.
        const stop = (message, target) => { showToast(message, 'error', { target }); window.jumpToProblem(target); };
        if (!staffPosition) { stop('Bitte tippe zuerst in der Skizze auf die Stelle des Schadens.', '#staffDamageSketch'); return; }
        if (!category) { stop('Bitte wähle die Art des Schadens.', '#staffDamageKinds'); return; }
        if (photoRule() && !files.length) { stop('Bitte füge ein Foto vom Schaden hinzu – bei einem neuen Schaden ist das Foto Pflicht.', '#staffDamagePhoto'); return; }
        const button = event.target.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
            const paths = [];
            for (const file of files) paths.push(await TerminCloud.uploadPhoto(file, profile.id));
            const description = $('staffDamageDescription').value.trim();
            const { error } = await client.from('tt_damages').insert({
                vehicle_id: selectedId, reporter_id: profile.id, reporter_name: profile.full_name || 'Einsatzleitung',
                category, description: description || category, status, pos_x: staffPosition.x, pos_y: staffPosition.y,
                zone: CarSketch.zoneLabel(staffPosition.x, staffPosition.y), photo_path: paths[0] || '', photo_paths: paths
            });
            if (error) throw error;
            $('damageDialog').close();
            showToast('Schaden gespeichert', 'success');
            await refresh();
        } catch (error) {
            showToast(/category/.test(error?.message || '') ? 'Für die Schadensart fehlt noch das Datenbank-Update 11 (supabase/update-11.sql).' : TerminCloud.germanError(error), 'error');
        } finally {
            button.disabled = false;
        }
    });

    // ---------- Kilometer einer Fahrt korrigieren ----------
    let mileageItem = null;
    // ---------- Reifenwechsel: Liste für die Werkstatt (Update 39) ----------
    // Die Einsatzleitung stellt eine Liste zusammen und schickt der Werkstatt einen Link ohne Zugangsdaten (reifen.html?k=…).
    // Beide sehen denselben Stand; die Werkstatt hakt ab, das Büro kann auch abhaken und die Liste schließen.
    let tyreCampaigns = [];
    let tyreItems = [];
    let tyreReady = false;
    const tyreLink = campaign => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}reifen.html?k=${encodeURIComponent(campaign.token)}`;
    const tyreToken = () => { const bytes = new Uint8Array(24); crypto.getRandomValues(bytes); return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
    // ---------- Fahrerakte: Meldungen über den Vorfahrer (Update 42) ----------
    const DRIVER_NOTE_KIND = { unsauber: 'Nicht sauber', tank: 'Tank fast leer', schaden: 'Neuer Schaden', hinweis: 'Hinweis' };
    const officeName = () => profile?.full_name || 'Einsatzleitung';
    async function saveDriverNote(item, changes, button) {
        if (button) button.disabled = true;
        const { error } = await client.from('tt_driver_notes').update(changes).eq('id', item.id);
        if (button) button.disabled = false;
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return false; }
        Object.assign(item, changes);
        renderInbox();
        renderDriverFile();
        window.refreshCloudInbox?.();
        return true;
    }
    const markDriverNoteSeen = (item, button) => saveDriverNote(item, { office_seen_at: new Date().toISOString(), office_seen_by: officeName() }, button);
    let admonishItem = null;
    // R96: Entscheidung – bestätigt (zählt in der Fahrerakte, der Fahrer sieht das) oder verworfen (zählt nicht).
    let decisionItem = null, decisionValue = '';
    function openDecision(item, value) {
        decisionItem = item; decisionValue = value;
        $('decisionTitle').textContent = value === 'bestaetigt' ? 'Meldung bestätigen – zählt in der Fahrerakte' : 'Meldung verwerfen – zählt nicht';
        $('decisionInfo').textContent = `${item.driver_name || 'Fahrer'} · ${item.plate || 'Fahrzeug'} · ${DRIVER_NOTE_KIND[item.kind] || 'Hinweis'} vom ${formatDateTime(item.created_at)}${item.text ? ` – „${item.text}“` : ''}`;
        $('decisionReply').textContent = item.reply ? `Stellungnahme des Fahrers: „${item.reply}“` : 'Der Fahrer hat (noch) keine Stellungnahme abgegeben.';
        $('decisionNote').value = item.decision_note || '';
        $('decisionHint').textContent = value === 'bestaetigt' ? 'Der Fahrer sieht „vom Büro bestätigt – zählt in deiner Akte“ und kann danach nichts mehr ändern.' : 'Der Fahrer sieht „geprüft – nicht dir zugeordnet“. Die Meldung bleibt beim Fahrzeug sichtbar.';
        $('decisionSave').textContent = value === 'bestaetigt' ? 'Bestätigen' : 'Verwerfen';
        $('decisionSave').className = value === 'bestaetigt' ? 'button-primary' : 'button-secondary';
        $('decisionDialog').showModal();
    }
    $('decisionCancel')?.addEventListener('click', () => $('decisionDialog').close());
    $('decisionForm')?.addEventListener('submit', async event => {
        event.preventDefault();
        if (!decisionItem) return;
        const now = new Date().toISOString();
        const ok = await saveDriverNote(decisionItem, { decision: decisionValue, decided_at: now, decided_by: officeName(), decision_note: $('decisionNote').value.trim(), office_seen_at: decisionItem.office_seen_at || now, office_seen_by: decisionItem.office_seen_by || officeName() }, $('decisionSave'));
        if (!ok) return;
        $('decisionDialog').close();
        showToast(decisionValue === 'bestaetigt' ? `Bestätigt – zählt in der Akte von ${decisionItem.driver_name || 'dem Fahrer'}.` : `Verworfen – zählt nicht für ${decisionItem.driver_name || 'den Fahrer'}.`, 'success');
    });
    function openAdmonish(item) {
        admonishItem = item;
        $('admonishInfo').textContent = `${item.driver_name || 'Fahrer'} · ${item.plate || 'Fahrzeug'} · ${DRIVER_NOTE_KIND[item.kind] || 'Hinweis'} vom ${formatDateTime(item.created_at)}`;
        $('admonishNote').value = item.office_note || '';
        $('admonishDialog').showModal();
        $('admonishNote').focus();
    }
    $('admonishCancel').addEventListener('click', () => $('admonishDialog').close());
    $('admonishForm').addEventListener('submit', async event => {
        event.preventDefault();
        if (!admonishItem) return;
        const now = new Date().toISOString();
        const ok = await saveDriverNote(admonishItem, { admonished_at: now, admonished_by: officeName(), office_note: $('admonishNote').value.trim(), office_seen_at: admonishItem.office_seen_at || now, office_seen_by: admonishItem.office_seen_by || officeName() }, $('admonishSave'));
        if (!ok) return;
        $('admonishDialog').close();
        showToast(`Ermahnung für ${admonishItem.driver_name || 'den Fahrer'} vermerkt.`, 'success');
    });
    // ---------- Ohne Zuordnung archivieren (Update 50) ----------
    const ARCHIVE_REASON = { alt: 'alter Schaden – war schon vorher da', entlastet: 'entlastet – nachweislich nicht verursacht', sonstiges: 'sonstiges' };
    let archiveItem = null;
    function openArchiveNote(item) {
        archiveItem = item;
        $('archiveNoteInfo').textContent = `${item.driver_name || 'Fahrer'} · ${item.plate || 'Fahrzeug'} · ${DRIVER_NOTE_KIND[item.kind] || 'Hinweis'} vom ${formatDateTime(item.created_at)}${item.text ? ` – „${item.text}“` : ''}`;
        document.querySelector('input[name="archiveReason"][value="alt"]').checked = true;
        $('archiveNoteText').value = '';
        $('archiveNoteDialog').showModal();
    }
    $('archiveNoteCancel').addEventListener('click', () => $('archiveNoteDialog').close());
    $('archiveNoteForm').addEventListener('submit', async event => {
        event.preventDefault();
        if (!archiveItem) return;
        const now = new Date().toISOString();
        const reason = document.querySelector('input[name="archiveReason"]:checked')?.value || 'sonstiges';
        $('archiveNoteSave').disabled = true;
        const { error } = await client.from('tt_driver_notes').update({ archived_at: now, archived_by: officeName(), archive_reason: reason, archive_note: $('archiveNoteText').value.trim(), office_seen_at: archiveItem.office_seen_at || now, office_seen_by: archiveItem.office_seen_by || officeName() }).eq('id', archiveItem.id);
        $('archiveNoteSave').disabled = false;
        if (error) {
            showToast(/archived_at|archive_reason/.test(error.message || '') ? 'Dafür fehlt noch das Datenbank-Update 50 (supabase/update-50.sql).' : TerminCloud.germanError(error), 'error');
            return;
        }
        Object.assign(archiveItem, { archived_at: now, archived_by: officeName(), archive_reason: reason, archive_note: $('archiveNoteText').value.trim(), office_seen_at: archiveItem.office_seen_at || now, office_seen_by: archiveItem.office_seen_by || officeName() });
        $('archiveNoteDialog').close();
        renderInbox(); renderDriverFile(); renderUnassigned();
        window.refreshCloudInbox?.();
        showToast(`In die Schadenakte ohne Zuordnung verschoben – zählt nicht mehr für ${archiveItem.driver_name || 'den Fahrer'}.`, 'success');
    });
    async function unarchiveNote(item, button) {
        if (!await confirmDialog(`Diese Meldung wieder in die Fahrerakte von ${item.driver_name || 'dem Fahrer'} aufnehmen?`, 'Zurück in die Fahrerakte')) return;
        const ok = await saveDriverNote(item, { archived_at: null, archived_by: '', archive_reason: '', archive_note: '' }, button);
        if (ok) { renderUnassigned(); showToast(`Wieder in der Fahrerakte von ${item.driver_name || 'dem Fahrer'}.`, 'success'); }
    }
    function renderUnassigned() {
        const section = $('unassignedSection');
        if (!section) return;
        const archived = driverNotes.filter(item => item.archived_at).sort((a, b) => String(b.archived_at).localeCompare(String(a.archived_at)));
        section.hidden = !archived.length;
        if (!archived.length) return;
        const plates = new Set(archived.map(item => item.plate || '?'));
        $('unassignedSummary').textContent = `${archived.length} ${archived.length === 1 ? 'Meldung' : 'Meldungen'} · ${plates.size} ${plates.size === 1 ? 'Fahrzeug' : 'Fahrzeuge'} · niemandem zugeordnet`;
        $('unassignedList').replaceChildren(...archived.map(item => {
            const entry = el('li', 'driver-file-entry unassigned-entry');
            entry.dataset.kind = item.kind;
            entry.append(el('strong', null, `${item.plate || 'Fahrzeug'} · ${DRIVER_NOTE_KIND[item.kind] || 'Hinweis'}`),
                el('span', 'driver-file-meta', [`gemeldet ${formatDateTime(item.created_at)} Uhr von ${item.reporter_name || 'unbekannt'}`, `ursprünglich an ${item.driver_name || 'unbekannt'}`].join(' · ')));
            if (item.text) entry.append(el('p', 'driver-file-text', `„${item.text}“`));
            const photos = Array.isArray(item.photo_paths) ? item.photo_paths : [];
            if (photos.length) entry.append(photoButtons(photos));
            entry.append(el('span', 'driver-file-note unassigned-reason', `Ohne Zuordnung seit ${formatDateTime(item.archived_at)} (${item.archived_by || 'Einsatzleitung'}) · ${ARCHIVE_REASON[item.archive_reason] || 'sonstiges'}${item.archive_note ? ` – „${item.archive_note}“` : ''}`));
            const actions = el('div', 'driver-file-actions');
            const back = el('button', 'button-secondary', 'Zurück in die Fahrerakte');
            back.type = 'button';
            back.addEventListener('click', () => unarchiveNote(item, back));
            actions.append(back);
            if (isAdmin()) {
                const remove = el('button', 'button-quiet', 'Löschen');
                remove.type = 'button';
                remove.addEventListener('click', async () => {
                    if (!await confirmDialog('Diese archivierte Meldung endgültig löschen?\n\nDas lässt sich nicht rückgängig machen.', 'Endgültig löschen')) return;
                    const { error } = await client.from('tt_driver_notes').delete().eq('id', item.id);
                    if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                    driverNotes = driverNotes.filter(note => note.id !== item.id);
                    renderUnassigned();
                });
                actions.append(remove);
            }
            entry.append(actions);
            return entry;
        }));
    }

    function openDriverFile(driverId) {
        const section = $('driverFileSection');
        section.scrollIntoView({ block: 'start', behavior: 'smooth' });
        const card = section.querySelector(`.driver-file-card[data-driver="${driverId}"]`);
        if (card) { card.querySelector('details').open = true; card.focus?.(); }
    }
    function renderDriverFile() {
        const section = $('driverFileSection');
        if (!section) return;
        const cards = $('driverFileCards');
        const wasOpen = new Set([...cards.querySelectorAll('.driver-file-card')].filter(card => card.querySelector('details')?.open).map(card => card.dataset.driver));
        cards.replaceChildren();
        if (!driverNotesReady) { $('driverFileSummary').textContent = 'Noch nicht eingerichtet – dafür fehlt Update 42 in der Datenbank.'; return; }
        renderUnassigned();
        const activeNotes = driverNotes.filter(item => !item.archived_at);
        if (!activeNotes.length) { $('driverFileSummary').textContent = driverNotes.length ? 'Keine Meldungen in einer Fahrerakte – alle bisherigen stehen ohne Zuordnung in der Schadenakte (unten).' : 'Keine Meldungen – bisher hat niemand ein Auto schmutzig, leer oder beschädigt vorgefunden.'; return; }
        const byDriver = new Map();
        activeNotes.forEach(item => {
            const key = item.driver_id || item.driver_name || '?';
            if (!byDriver.has(key)) byDriver.set(key, { id: item.driver_id, name: item.driver_name || profiles.find(person => person.id === item.driver_id)?.full_name || 'Unbekannt', items: [] });
            byDriver.get(key).items.push(item);
        });
        const groups = [...byDriver.values()].sort((a, b) => (b.items.filter(item => !item.office_seen_at).length - a.items.filter(item => !item.office_seen_at).length) || (b.items.length - a.items.length) || a.name.localeCompare(b.name, 'de'));
        const unseenTotal = activeNotes.filter(item => !item.office_seen_at).length;
        setFleetBadge('fahrerakte', unseenTotal);
        $('driverFileSummary').textContent = `${activeNotes.length} ${activeNotes.length === 1 ? 'Meldung' : 'Meldungen'} bei ${groups.length} ${groups.length === 1 ? 'Fahrer' : 'Fahrern'}${unseenTotal ? ` · ${unseenTotal} noch nicht gesehen` : ' · alles gesehen'}`;
        groups.forEach(group => {
            const unseen = group.items.filter(item => !item.office_seen_at).length;
            const admonished = group.items.filter(item => item.admonished_at).length;
            const confirmed = group.items.filter(item => item.decision === 'bestaetigt').length;
            const dismissed = group.items.filter(item => item.decision === 'verworfen').length;
            const pending = group.items.filter(item => !item.decision).length;
            const replied = group.items.filter(item => item.reply_at && !item.decision).length;
            const card = el('article', 'driver-file-card');
            card.dataset.driver = group.id || '';
            card.dataset.open = unseen ? 'ja' : '';
            card.tabIndex = -1;
            const head = el('div', 'driver-file-head');
            head.append(el('strong', null, group.name), el('span', 'driver-file-count', String(confirmed)));
            head.title = `${confirmed} bestätigt (zählt) · ${pending} in Prüfung · ${dismissed} verworfen`;
            const sum = el('div', 'driver-file-sum');
            const counts = { unsauber: 0, tank: 0, schaden: 0, hinweis: 0 };
            group.items.forEach(item => { counts[item.kind in counts ? item.kind : 'hinweis'] += 1; });
            sum.append(...Object.entries(counts).filter(([, n]) => n).map(([kind, n]) => { const s = el('span'); s.append(el('b', null, String(n)), ` ${DRIVER_NOTE_KIND[kind]}`); return s; }));
            const state = el('div', 'driver-file-sum');
            state.append(el('span', null, `zuletzt ${formatDateTime(group.items[0].created_at)}`));
            state.append(el('span', null, `${confirmed} bestätigt · ${pending} in Prüfung${dismissed ? ` · ${dismissed} verworfen` : ''}`));
            if (replied) { const s = el('span', 'driver-file-inbox', `${replied} ${replied === 1 ? 'Stellungnahme' : 'Stellungnahmen'} zu prüfen`); state.append(s); }
            if (unseen) { const s = el('span', 'driver-file-inbox', `${unseen} neu`); state.append(s); }
            if (admonished) { const s = el('span', 'driver-file-note', `${admonished} ${admonished === 1 ? 'Ermahnung' : 'Ermahnungen'}`); state.append(s); }
            const details = el('details');
            details.open = wasOpen.has(group.id || '');
            details.append(el('summary', null, 'Alle Meldungen ansehen'));
            const entries = el('ul', 'driver-file-entries');
            group.items.forEach(item => {
                const entry = el('li', 'driver-file-entry');
                entry.dataset.kind = item.kind;
                entry.dataset.admonished = item.admonished_at ? 'ja' : '';
                entry.append(el('strong', null, `${DRIVER_NOTE_KIND[item.kind] || 'Hinweis'} · ${item.plate || 'Fahrzeug'}`),
                    el('span', 'driver-file-meta', [`${formatDateTime(item.created_at)} Uhr`, `gemeldet von ${item.reporter_name || 'unbekannt'}`, item.seen_at ? `vom Fahrer gesehen ${formatDateTime(item.seen_at)}` : 'vom Fahrer noch nicht gesehen'].join(' · ')));
                if (item.text) entry.append(el('p', 'driver-file-text', `„${item.text}“`));
                const photos = Array.isArray(item.photo_paths) ? item.photo_paths : [];
                if (photos.length) entry.append(photoButtons(photos));
                // R96: Stellungnahme des Fahrers und Entscheidung
                entry.dataset.decision = item.decision || '';
                if (item.reply || (Array.isArray(item.reply_photo_paths) && item.reply_photo_paths.length)) {
                    const reply = el('div', 'driver-file-reply');
                    reply.append(el('strong', null, `Stellungnahme von ${item.driver_name || 'dem Fahrer'}${item.reply_at ? ` · ${formatDateTime(item.reply_at)}` : ''}`));
                    if (item.reply) reply.append(el('p', 'driver-file-text', `„${item.reply}“`));
                    const replyPhotos = Array.isArray(item.reply_photo_paths) ? item.reply_photo_paths : [];
                    if (replyPhotos.length) reply.append(photoButtons(replyPhotos));
                    entry.append(reply);
                }
                if (item.decision === 'bestaetigt') entry.append(el('span', 'driver-file-note', `Bestätigt am ${formatDateTime(item.decided_at)} von ${item.decided_by || 'Einsatzleitung'} – zählt in der Akte${item.decision_note ? ` („${item.decision_note}“)` : ''}`));
                else if (item.decision === 'verworfen') entry.append(el('span', 'driver-file-meta', `Verworfen am ${formatDateTime(item.decided_at)} von ${item.decided_by || 'Einsatzleitung'} – zählt nicht${item.decision_note ? ` („${item.decision_note}“)` : ''}`));
                else entry.append(el('span', 'driver-file-meta driver-file-pending', item.reply_at ? 'In Prüfung – Stellungnahme liegt vor. Bitte bestätigen oder verwerfen.' : 'In Prüfung – noch keine Entscheidung (der Fahrer kann Stellung nehmen).'));
                if (item.admonished_at) entry.append(el('span', 'driver-file-note', `Ermahnt am ${formatDateTime(item.admonished_at)} von ${item.admonished_by || 'Einsatzleitung'}${item.office_note ? ` – „${item.office_note}“` : ''}`));
                else if (item.office_seen_at) entry.append(el('span', 'driver-file-meta', `gesehen von ${item.office_seen_by || 'Einsatzleitung'} ${formatDateTime(item.office_seen_at)}`));
                const actions = el('div', 'driver-file-actions');
                if (!item.office_seen_at) { const seen = el('button', 'button-primary', 'Gesehen'); seen.type = 'button'; seen.addEventListener('click', () => markDriverNoteSeen(item, seen)); actions.append(seen); }
                if (!item.decision) {
                    const confirm = el('button', 'button-primary driver-note-confirm', 'Bestätigen – zählt in der Akte'); confirm.type = 'button'; confirm.addEventListener('click', () => openDecision(item, 'bestaetigt')); actions.append(confirm);
                    const dismiss = el('button', 'button-secondary driver-note-dismiss', 'Verwerfen – zählt nicht'); dismiss.type = 'button'; dismiss.addEventListener('click', () => openDecision(item, 'verworfen')); actions.append(dismiss);
                } else {
                    const undo = el('button', 'button-quiet', 'Entscheidung zurücknehmen'); undo.type = 'button';
                    undo.addEventListener('click', async () => { if (await confirmDialog(`Die Entscheidung zu dieser Meldung zurücknehmen? Sie steht dann wieder als „in Prüfung“.`, 'Zurücknehmen')) await saveDriverNote(item, { decision: '', decided_at: null, decided_by: '', decision_note: '' }, undo); });
                    actions.append(undo);
                }
                const warn = el('button', item.admonished_at ? 'button-quiet' : 'button-secondary', item.admonished_at ? 'Vermerk ändern' : 'Ermahnung vermerken');
                warn.type = 'button';
                warn.addEventListener('click', () => openAdmonish(item));
                actions.append(warn);
                // Update 50: aus der Fahrerakte herausnehmen – alter Schaden oder Fahrer entlastet
                const archive = el('button', 'button-quiet driver-note-archive', 'Ohne Zuordnung archivieren');
                archive.type = 'button';
                archive.title = 'Der Schaden war alt oder der Fahrer hat nachgewiesen, dass er es nicht war: Meldung aus seiner Akte nehmen, beim Fahrzeug behalten';
                archive.addEventListener('click', () => openArchiveNote(item));
                actions.append(archive);
                if (item.admonished_at) {
                    const undo = el('button', 'button-quiet', 'Ermahnung zurücknehmen');
                    undo.type = 'button';
                    undo.addEventListener('click', async () => { if (await confirmDialog(`Die Ermahnung für ${item.driver_name || 'den Fahrer'} zurücknehmen? Die Meldung selbst bleibt in der Akte.`, 'Zurücknehmen')) await saveDriverNote(item, { admonished_at: null, admonished_by: '', office_note: '' }, undo); });
                    actions.append(undo);
                }
                if (isAdmin()) {
                    const remove = el('button', 'button-quiet', 'Löschen');
                    remove.type = 'button';
                    remove.addEventListener('click', async () => {
                        if (!await confirmDialog(`Diese Meldung aus der Akte von ${item.driver_name || 'dem Fahrer'} endgültig löschen?\n\nDas lässt sich nicht rückgängig machen.`, 'Endgültig löschen')) return;
                        const { error } = await client.from('tt_driver_notes').delete().eq('id', item.id);
                        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                        driverNotes = driverNotes.filter(note => note.id !== item.id);
                        renderInbox(); renderDriverFile();
                    });
                    actions.append(remove);
                }
                entry.append(actions);
                entries.append(entry);
            });
            details.append(entries);
            card.append(head, sum, state, details);
            cards.append(card);
        });
    }

    async function loadTyre() {
        const [campaigns, items] = await Promise.all([
            client.from('tt_tyre_campaigns').select('*').order('created_at', { ascending: false }).limit(30),
            client.from('tt_tyre_items').select('*').order('position')
        ]);
        tyreReady = !campaigns.error && !items.error;
        tyreCampaigns = tyreReady ? campaigns.data : [];
        tyreItems = tyreReady ? items.data : [];
        renderTyre();
    }
    // Update 53: drei Abschnitte je Liste – noch nicht bearbeitet, gerade in der Werkstatt (gelb), fertig und zurückgebracht.
    const tyreStage = item => item.done ? 'fertig' : item.in_shop_at ? 'werkstatt' : 'offen';
    const TYRE_STAGE = { offen: ['offen', 'Noch nicht bearbeitet'], werkstatt: ['in Arbeit', 'In der Werkstatt'], fertig: ['erledigt', 'Fertig und zurückgebracht'] };
    const tyreCounts = list => { const count = { offen: 0, werkstatt: 0, fertig: 0 }; list.forEach(item => { count[tyreStage(item)] += 1; }); return count; };
    const tyreCountText = list => { const c = tyreCounts(list); return list.length && c.fertig === list.length ? 'Alles fertig und zurückgebracht' : [`${c.fertig} fertig`, c.werkstatt ? `${c.werkstatt} in der Werkstatt` : '', `${c.offen} offen`].filter(Boolean).join(' · '); };
    // Stand eines Eintrags durch das Büro ändern (die Werkstatt sieht es sofort). Am Fahrzeug wie bei der Werkstatt: in der Werkstatt → „Bei ATU / Werkstatt“.
    async function officeTyreStage(item, campaign, stage, button) {
        const now = new Date().toISOString();
        const who = `${profile.full_name || 'Einsatzleitung'} (Büro)`;
        const changes = stage === 'fertig' ? { done: true, done_at: now, done_by: who, updated_at: now }
            : stage === 'werkstatt' ? { done: false, done_at: null, done_by: '', in_shop_at: item.in_shop_at || now, in_shop_by: item.in_shop_by || who, updated_at: now }
            : { done: false, done_at: null, done_by: '', in_shop_at: null, in_shop_by: '', updated_at: now };
        if (button) button.disabled = true;
        let { error } = await client.from('tt_tyre_items').update(changes).eq('id', item.id);
        if (error && /in_shop/.test(error.message || '')) { delete changes.in_shop_at; delete changes.in_shop_by; ({ error } = await client.from('tt_tyre_items').update(changes).eq('id', item.id)); if (!error) showToast('Der Schritt „in der Werkstatt“ braucht noch das Datenbank-Update 53 (supabase/update-53.sql).', 'info'); }
        if (button) button.disabled = false;
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        if (item.vehicle_id) {
            const vehicle = vehicles.find(entry => entry.id === item.vehicle_id);
            const mark = `Werkstatt-Liste: ${campaign.title}`;
            if (stage === 'werkstatt' && vehicle && !vehicle.service_status) await client.from('tt_vehicles').update({ service_status: 'werkstatt', service_note: mark, service_since: now, service_until: null }).eq('id', vehicle.id);
            if (stage !== 'werkstatt' && vehicle && vehicle.service_status === 'werkstatt' && vehicle.service_note === mark) await client.from('tt_vehicles').update({ service_status: '', service_note: '', service_since: null, service_until: null }).eq('id', vehicle.id);
        }
        await refresh();
    }
    function renderTyre() {
        const section = $('tyreSection');
        if (!section) return;
        const open = tyreCampaigns.filter(item => item.active);
        const closed = tyreCampaigns.filter(item => !item.active);
        setFleetBadge('werkstatt', open.reduce((sum, campaign) => sum + tyreItems.filter(item => item.campaign_id === campaign.id && !item.done).length, 0) + vehicles.filter(vehicle => vehicle.service_status).length);
        $('tyreNewOpen').disabled = !tyreReady;
        $('tyreSummary').textContent = !tyreReady ? 'Noch nicht eingerichtet – dafür fehlt Update 39 in der Datenbank.'
            : open.length ? open.map(campaign => `${campaign.title}: ${tyreCountText(tyreItems.filter(item => item.campaign_id === campaign.id))}`).join(' · ')
            : 'Keine offene Liste. Mit „Neue Liste erstellen“ bekommst du einen Link für die Werkstatt.';
        $('tyreCampaigns').replaceChildren(...open.map(campaign => {
            const list = tyreItems.filter(item => item.campaign_id === campaign.id);
            const count = tyreCounts(list);
            const box = el('div', 'tyre-campaign');
            box.dataset.id = campaign.id;
            const head = el('div', 'tyre-campaign-head');
            const title = el('div', 'tyre-campaign-title');
            title.append(el('strong', null, campaign.title), el('small', null, [`Liste vom ${formatDate(campaign.created_at)}`, campaign.created_by_name, campaign.tyres_to ? `danach: ${TYRES[campaign.tyres_to] || campaign.tyres_to}` : '', campaign.note ? `Hinweis: ${campaign.note}` : ''].filter(Boolean).join(' · ')));
            const progress = el('div', 'tyre-office-progress');
            const bar = el('div', 'tyre-office-bar'); const fill = el('i'); fill.style.width = `${list.length ? Math.round(count.fertig / list.length * 100) : 0}%`; bar.append(fill);
            progress.append(bar, el('span', null, tyreCountText(list)));
            const tiles = el('div', 'tyre-office-tiles');
            tiles.append(...['offen', 'werkstatt', 'fertig'].map(stage => { const tile = el('span', 'tyre-office-tile'); tile.dataset.stage = stage; tile.append(el('strong', null, String(count[stage])), el('span', null, TYRE_STAGE[stage][1])); return tile; }));
            const actions = el('div', 'tyre-campaign-actions');
            const add = el('button', 'button-secondary', 'Fahrzeuge hinzufügen');
            add.type = 'button';
            add.addEventListener('click', () => openTyreAdd(campaign));
            const link = el('button', 'button-secondary', 'Link zeigen');
            link.type = 'button';
            link.addEventListener('click', () => showTyreLink(campaign));
            const close = el('button', 'button-quiet-danger', 'Liste schließen');
            close.type = 'button';
            close.addEventListener('click', async () => {
                if (!await confirmDialog(`„${campaign.title}“ schließen?\n\nDer Link der Werkstatt geht dann nicht mehr. Die Liste bleibt unter „Frühere Listen“ stehen und lässt sich dort wieder öffnen.`, 'Liste schließen')) return;
                const { error } = await client.from('tt_tyre_campaigns').update({ active: false, closed_at: new Date().toISOString() }).eq('id', campaign.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                showToast('Liste geschlossen – der Link ist nicht mehr gültig.', 'success');
                await loadTyre();
            });
            actions.append(add, link, close);
            head.append(title, progress, tiles, actions);
            box.append(head);
            // Drei Abschnitte: in der Werkstatt zuerst (das ist gerade los), dann offen, dann fertig
            ['werkstatt', 'offen', 'fertig'].forEach(stage => {
                const part = list.filter(item => tyreStage(item) === stage);
                if (!part.length) return;
                const group = el('section', 'tyre-office-group');
                group.dataset.stage = stage;
                const heading = el('h3');
                heading.append(TYRE_STAGE[stage][1], el('span', 'tyre-office-group-count', String(part.length)));
                group.append(heading);
                const rows = el('ul', 'directory-list tyre-office-list');
                rows.replaceChildren(...part.map(item => {
                    const row = el('li', 'vehicle-entry tyre-office-item');
                    row.dataset.stage = stage;
                    row.dataset.done = item.done ? 'ja' : '';
                    const meta = el('span');
                    const state = stage === 'fertig' ? `fertig ${formatDateTime(item.done_at)}${item.done_by ? ` von ${item.done_by}` : ''}` : stage === 'werkstatt' ? `in der Werkstatt seit ${formatDateTime(item.in_shop_at)}${item.in_shop_by ? ` (${item.in_shop_by})` : ''}` : 'noch nicht bearbeitet';
                    meta.append(el('strong', null, item.plate), el('small', null, [item.vehicle, item.vehicle_type, item.mileage != null ? formatKm(item.mileage) : '', state, item.note ? `„${item.note}“` : ''].filter(Boolean).join(' · ')));
                    if (item.extra) meta.append(el('small', 'tyre-office-extra', `Extras: ${item.extra}`));
                    // Prüfpunkte der Werkstatt (Update 52/53)
                    const checks = item.checks && typeof item.checks === 'object' ? item.checks : {};
                    const axle = checks.bremsen_vorne && checks.bremsen_hinten ? ' vorne und hinten' : checks.bremsen_vorne ? ' vorne' : checks.bremsen_hinten ? ' hinten' : '';
                    const checkWords = [checks.adblue ? 'AdBlue nachgefüllt' : '', checks.wischwasser ? 'Wischwasser nachgefüllt' : '', checks.checkup ? 'Check-up gemacht' : '', checks.bremsen === 'ok' ? 'Bremsen in Ordnung' : '', checks.bremsen === 'gewechselt' ? `Bremsen${axle} gewechselt` : ''].filter(Boolean);
                    if (checkWords.length || checks.bremsen === 'wechsel') {
                        const line = el('small', `tyre-office-checks${checks.bremsen === 'wechsel' ? ' is-bad' : ''}`);
                        line.textContent = `Werkstatt: ${[checks.bremsen === 'wechsel' ? `BREMSEN${axle.toUpperCase()} MÜSSEN GEWECHSELT WERDEN` : '', ...checkWords].filter(Boolean).join(' · ')}${checks.by ? ` (${checks.by}${checks.at ? `, ${formatDateTime(checks.at)}` : ''})` : ''}`;
                        meta.append(line);
                    }
                    const actions = el('span', 'vehicle-entry-actions');
                    const stageButton = (text, next, className) => { const node = el('button', className, text); node.type = 'button'; node.addEventListener('click', () => officeTyreStage(item, campaign, next, node)); return node; };
                    if (swapReady) {
                        const extra = el('button', 'button-quiet', item.extra ? 'Extras ändern' : 'Extras');
                        extra.type = 'button';
                        extra.addEventListener('click', () => openTyreExtra(item));
                        actions.append(extra);
                    }
                    if (stage === 'offen') actions.append(stageButton('In der Werkstatt', 'werkstatt', 'button-secondary'), stageButton('Fertig', 'fertig', 'button-secondary fleet-end-button'));
                    else if (stage === 'werkstatt') actions.append(stageButton('Doch nicht', 'offen', 'button-quiet'), stageButton('Fertig', 'fertig', 'button-secondary fleet-end-button'));
                    else actions.append(stageButton('Wieder offen', 'offen', 'button-quiet'));
                    if (stage !== 'fertig') {
                        const remove = el('button', 'button-quiet', 'Von der Liste nehmen');
                        remove.type = 'button';
                        remove.addEventListener('click', async () => {
                            if (!await confirmDialog(`${item.plate} von der Liste „${campaign.title}“ nehmen?`, 'Von der Liste nehmen')) return;
                            const { error } = await client.from('tt_tyre_items').delete().eq('id', item.id);
                            if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                            await loadTyre();
                        });
                        actions.append(remove);
                    }
                    row.append(pill(TYRE_STAGE[stage][0], TYRE_STAGE[stage][1]), meta, actions);
                    if (checks.bremsen === 'wechsel') row.dataset.brakes = 'wechsel';
                    return row;
                }));
                group.append(rows);
                box.append(group);
            });
            if (!list.length) box.append(el('p', 'field-hint', 'Noch kein Fahrzeug auf dieser Liste – mit „Fahrzeuge hinzufügen“ dazunehmen.'));
            return box;
        }));
        $('tyreClosedBox').hidden = !closed.length;
        $('tyreClosed').replaceChildren(...closed.map(campaign => {
            const list = tyreItems.filter(item => item.campaign_id === campaign.id);
            const row = el('li', 'directory-entry tyre-closed-entry');
            row.append(el('span', 'directory-entry-name', `${campaign.title} · ${formatDate(campaign.created_at)} · geschlossen ${campaign.closed_at ? formatDate(campaign.closed_at) : ''} · ${tyreCountText(list)}`));
            const reopen = el('button', 'button-quiet', 'Wieder öffnen');
            reopen.type = 'button';
            reopen.title = 'Die Liste wieder öffnen – dann gilt der alte Link wieder und du kannst Fahrzeuge dazunehmen';
            reopen.addEventListener('click', async () => {
                if (!await confirmDialog(`„${campaign.title}“ wieder öffnen?\n\nDer bisherige Link der Werkstatt gilt dann wieder, und du kannst Fahrzeuge dazunehmen.`, 'Wieder öffnen')) return;
                const { error } = await client.from('tt_tyre_campaigns').update({ active: true, closed_at: null }).eq('id', campaign.id);
                if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
                showToast(`„${campaign.title}“ ist wieder offen.`, 'success');
                await loadTyre();
            });
            row.append(reopen);
            return row;
        }));
    }
    // Fahrzeuge nachträglich auf eine offene Liste setzen (Update 53)
    let tyreAddCampaign = null;
    function openTyreAdd(campaign) {
        tyreAddCampaign = campaign;
        const onList = new Set(tyreItems.filter(item => item.campaign_id === campaign.id).map(item => item.vehicle_id));
        const candidates = vehicles.filter(vehicle => !onList.has(vehicle.id)).sort((left, right) => String(left.plate).localeCompare(String(right.plate), 'de', { numeric: true }));
        $('tyreAddTitle').textContent = `Fahrzeuge zu „${campaign.title}“ hinzufügen`;
        $('tyreAddEmpty').hidden = candidates.length > 0;
        $('tyreAddList').replaceChildren(...candidates.map(vehicle => {
            const row = el('li');
            const label = el('label', 'tyre-vehicle-option');
            const box = el('input');
            box.type = 'checkbox';
            box.value = vehicle.id;
            label.append(box, el('span', null, `${vehicle.plate} · ${[vehicle.brand, vehicle.body, vehicle.type, stationOf(vehicle) !== 'Bonn' ? stationOf(vehicle) : '', vehicle.tyres ? TYRES[vehicle.tyres] : '', vehicle.atu_note ? `Extras: ${vehicle.atu_note}` : ''].filter(Boolean).join(' · ')}${vehicle.service_status ? ` · ${vehicle.service_status === 'gesperrt' ? 'gesperrt' : 'Werkstatt'}` : ''}`));
            row.append(label);
            return row;
        }));
        $('tyreAddSave').disabled = !candidates.length;
        $('tyreAddDialog').showModal();
    }
    $('tyreAddCancel').addEventListener('click', () => $('tyreAddDialog').close());
    $('tyreAddForm').addEventListener('submit', async event => {
        event.preventDefault();
        const campaign = tyreAddCampaign;
        if (!campaign) return;
        const chosen = [...$('tyreAddList').querySelectorAll('input:checked')].map(box => vehicles.find(vehicle => vehicle.id === box.value)).filter(Boolean);
        if (!chosen.length) { showToast('Bitte mindestens ein Fahrzeug auswählen.', 'info'); return; }
        const start = Math.max(0, ...tyreItems.filter(item => item.campaign_id === campaign.id).map(item => item.position || 0));
        $('tyreAddSave').disabled = true;
        const { error } = await client.from('tt_tyre_items').insert(chosen.map((vehicle, index) => ({ campaign_id: campaign.id, vehicle_id: vehicle.id, plate: vehicle.plate, vehicle: [vehicle.brand, vehicle.body].filter(Boolean).join(' '), vehicle_type: vehicle.type || '', mileage: vehicle.mileage ?? null, position: start + index + 1, ...(swapReady ? { extra: vehicle.atu_note || '' } : {}) })));
        $('tyreAddSave').disabled = false;
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        $('tyreAddDialog').close();
        showToast(`${chosen.length} ${chosen.length === 1 ? 'Fahrzeug' : 'Fahrzeuge'} zu „${campaign.title}“ hinzugefügt – die Werkstatt sieht sie sofort.`, 'success');
        await loadTyre();
    });
    function showTyreLink(campaign) {
        const url = tyreLink(campaign);
        $('tyreLinkField').value = url;
        $('tyreLinkWhatsApp').onclick = () => window.open(`https://wa.me/?text=${encodeURIComponent(`Reifenwechsel ${campaign.title} – Medical Office Bonn. Bitte hier abhaken, was fertig ist: ${url}`)}`, '_blank', 'noopener');
        $('tyreLinkDialog').showModal();
        $('tyreLinkField').select();
    }
    $('tyreLinkCopy').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText($('tyreLinkField').value); showToast('Link kopiert.', 'success'); }
        catch (error) { $('tyreLinkField').select(); showToast('Bitte den Link markieren und kopieren.', 'info'); }
    });
    $('tyreLinkClose').addEventListener('click', () => $('tyreLinkDialog').close());
    $('tyreNewOpen').addEventListener('click', () => {
        const now = new Date();
        $('tyreNewName').value = `Reifenwechsel ${now.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' })}`;
        $('tyreNewNote').value = '';
        // Oktober bis Dezember: meist auf Winterreifen; März bis Mai: auf Sommerreifen.
        $('tyreNewTarget').value = !swapReady ? '' : now.getMonth() >= 9 ? 'winter' : now.getMonth() >= 2 && now.getMonth() <= 4 ? 'sommer' : '';
        $('tyreNewTarget').disabled = !swapReady;
        $('tyreVehicleList').replaceChildren(...vehicles.slice().sort((left, right) => String(left.plate).localeCompare(String(right.plate), 'de', { numeric: true })).map(vehicle => {
            const row = el('li');
            const label = el('label', 'tyre-vehicle-option');
            const box = el('input');
            box.type = 'checkbox';
            box.value = vehicle.id;
            box.checked = vehicle.type !== 'Mietwagen' && stationOf(vehicle) === 'Bonn';
            label.append(box, el('span', null, `${vehicle.plate} · ${[vehicle.brand, vehicle.body, vehicle.type, stationOf(vehicle) !== 'Bonn' ? stationOf(vehicle) : '', vehicle.tyres ? TYRES[vehicle.tyres] : '', vehicle.atu_note ? `Extras: ${vehicle.atu_note}` : ''].filter(Boolean).join(' · ')}${vehicle.service_status ? ` · ${vehicle.service_status === 'gesperrt' ? 'gesperrt' : 'Werkstatt'}` : ''}`));
            row.append(label);
            return row;
        }));
        $('tyreNewDialog').showModal();
    });
    $('tyreNewCancel').addEventListener('click', () => $('tyreNewDialog').close());
    $('tyreNewForm').addEventListener('submit', async event => {
        event.preventDefault();
        const chosen = [...$('tyreVehicleList').querySelectorAll('input:checked')].map(box => vehicles.find(vehicle => vehicle.id === box.value)).filter(Boolean);
        if (!chosen.length) { showToast('Bitte mindestens ein Fahrzeug auswählen.', 'info'); return; }
        const title = $('tyreNewName').value.trim() || 'Reifenwechsel';
        $('tyreNewSave').disabled = true;
        const target = swapReady ? $('tyreNewTarget').value : '';
        const campaign = await client.from('tt_tyre_campaigns').insert({ created_by: profile.id, created_by_name: profile.full_name || 'Einsatzleitung', title, note: $('tyreNewNote').value.trim(), token: tyreToken(), ...(swapReady ? { tyres_to: target } : {}) }).select().single();
        if (campaign.error) { $('tyreNewSave').disabled = false; showToast(TerminCloud.germanError(campaign.error), 'error'); return; }
        // Die „Extras für ATU“ jedes Fahrzeugs kommen mit auf die Liste (Update 44).
        const items = await client.from('tt_tyre_items').insert(chosen.map((vehicle, index) => ({ campaign_id: campaign.data.id, vehicle_id: vehicle.id, plate: vehicle.plate, vehicle: [vehicle.brand, vehicle.body].filter(Boolean).join(' '), vehicle_type: vehicle.type || '', mileage: vehicle.mileage ?? null, position: index + 1, ...(swapReady ? { extra: vehicle.atu_note || '' } : {}) })));
        $('tyreNewSave').disabled = false;
        if (items.error) { showToast(TerminCloud.germanError(items.error), 'error'); return; }
        $('tyreNewDialog').close();
        showToast(`Liste „${title}“ mit ${chosen.length} Fahrzeugen erstellt.`, 'success');
        await loadTyre();
        showTyreLink(campaign.data);
    });
    // Extras eines Fahrzeugs auf einer offenen Liste ändern – die Werkstatt sieht es sofort; am Fahrzeug bleibt es als „Extras für ATU“ stehen.
    let tyreExtraItem = null;
    function openTyreExtra(item) {
        tyreExtraItem = item;
        $('tyreExtraInfo').textContent = `${item.plate} · ${[item.vehicle, item.vehicle_type].filter(Boolean).join(' · ')}`;
        $('tyreExtraText').value = item.extra || '';
        $('tyreExtraDialog').showModal();
        $('tyreExtraText').focus();
    }
    $('tyreExtraCancel').addEventListener('click', () => $('tyreExtraDialog').close());
    $('tyreExtraForm').addEventListener('submit', async event => {
        event.preventDefault();
        const item = tyreExtraItem;
        if (!item) return;
        const extra = $('tyreExtraText').value.trim();
        $('tyreExtraSave').disabled = true;
        const { error } = await client.from('tt_tyre_items').update({ extra, updated_at: new Date().toISOString() }).eq('id', item.id);
        if (!error && item.vehicle_id) await client.from('tt_vehicles').update({ atu_note: extra }).eq('id', item.vehicle_id);
        $('tyreExtraSave').disabled = false;
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        $('tyreExtraDialog').close();
        showToast(extra ? `Extras für ${item.plate} gespeichert – die Werkstatt sieht sie auf der Liste.` : `Extras für ${item.plate} entfernt.`, 'success');
        await refresh();
    });

    // ---------- Rückgabe durch die Einsatzleitung ----------
    // Wurde ein Fahrzeug nicht zurückgegeben (vergessen, Person nicht erreichbar), beendet das Büro die Fahrt selbst:
    // Kilometer, Tank, Parkort, Zeitpunkt – und ein Hinweis geht an die Person (Nachricht in der App und Mitteilung aufs Handy).
    let officeReturnItem = null;
    const localStamp = date => { const pad = value => String(value).padStart(2, '0'); return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`; };
    function openOfficeReturn(item) {
        const vehicle = vehicles.find(entry => entry.id === item.vehicle_id);
        officeReturnItem = item;
        $('officeReturnInfo').textContent = `${vehicle ? vehicleLabel(vehicle) : 'Fahrzeug'} · bei ${item.driver_name} seit ${formatDate(item.date)} ${String(item.start_time).slice(0, 5)} Uhr${item.start_mileage != null ? ` · Kilometer bei Übernahme: ${formatKm(item.start_mileage)}` : ''}`;
        $('officeReturnMileage').value = '';
        $('officeReturnMileage').placeholder = vehicle?.mileage == null ? 'km' : String(vehicle.mileage);
        $('officeReturnFuel').value = '';
        $('officeReturnParking').value = '';
        $('officeReturnParking').placeholder = vehicle?.parking || 'Parkort';
        $('officeReturnParkingList').replaceChildren(...[...new Set(vehicles.map(entry => String(entry.parking || '').trim()).filter(Boolean))].sort((left, right) => left.localeCompare(right, 'de')).map(place => { const option = el('option'); option.value = place; return option; }));
        $('officeReturnWhen').value = localStamp(new Date());
        $('officeReturnWhen').min = `${item.date}T${String(item.start_time).slice(0, 5)}`;
        $('officeReturnSend').checked = Boolean(item.driver_id);
        $('officeReturnSend').disabled = !item.driver_id;
        $('officeReturnNote').value = `${vehicle?.plate || 'Dein Fahrzeug'} wurde von der Einsatzleitung als zurückgegeben eingetragen, weil die Rückgabe in der App fehlte. Bitte gib das Fahrzeug künftig selbst in der App zurück (Kilometer, Tank, Parkort).`;
        $('officeReturnDialog').showModal();
        $('officeReturnMileage').focus();
    }
    // ---------- R148: Fahrzeug nicht abgegeben – das Büro entscheidet ----------
    let decideItem = null;
    function openDecide(item) {
        const vehicle = vehicles.find(entry => entry.id === item.vehicle_id);
        decideItem = item;
        $('decideInfo').textContent = `${vehicle ? vehicleLabel(vehicle) : 'Fahrzeug'} · bei ${item.driver_name} seit ${formatDate(item.date)} ${String(item.start_time).slice(0, 5)} Uhr${item.keep_until ? ` · bisher erlaubt bis ${formatDate(item.keep_until)}` : ''}`;
        const tomorrow = new Date(); tomorrow.setDate(tomorrow.getDate() + 1);
        $('decideUntil').value = tomorrow.toLocaleDateString('sv-SE'); $('decideUntil').min = TerminCloud.todayIso();
        $('decidePlace').value = ''; $('decideNote').value = '';
        $('decideSend').checked = Boolean(item.driver_id); $('decideSend').disabled = !item.driver_id;
        document.querySelectorAll('input[name=decideKind]').forEach(input => { input.checked = input.value === 'nacht'; });
        syncDecide();
        $('decideDialog').showModal();
    }
    function syncDecide() {
        const kind = document.querySelector('input[name=decideKind]:checked')?.value || 'nacht';
        $('decideNightBox').hidden = kind !== 'nacht';
        $('decidePlaceBox').hidden = kind !== 'woanders';
        $('decideSave').textContent = kind === 'nacht' ? 'Bleibt beim Fahrer – eintragen' : kind === 'woanders' ? 'Fahrt beenden – Kilometer bleiben offen' : 'Weiter zur Rückgabe';
    }
    document.querySelectorAll('input[name=decideKind]').forEach(input => input.addEventListener('change', syncDecide));
    $('decideCancel').addEventListener('click', () => $('decideDialog').close());
    $('decideForm').addEventListener('submit', async event => {
        event.preventDefault();
        const item = decideItem;
        if (!item) return;
        const vehicle = vehicles.find(entry => entry.id === item.vehicle_id);
        const kind = document.querySelector('input[name=decideKind]:checked')?.value || 'nacht';
        const note = $('decideNote').value.trim();
        const byName = profile.full_name || 'Einsatzleitung';
        if (kind === 'zurueck') { $('decideDialog').close(); openOfficeReturn(item); return; }
        const save = $('decideSave');
        save.disabled = true;
        const inform = async (text) => {
            if (!$('decideSend').checked || !item.driver_id) return '';
            const message = await client.from('tt_messages').insert({ sender_id: profile.id, sender_name: byName, audience: 'einzeln', recipient_ids: [item.driver_id], body: text });
            if (!message.error) TerminCloud.callFunction({ action: 'notify', audience: 'einzeln', recipientIds: [item.driver_id], title: 'Fahrzeug', body: text.slice(0, 300), page: 'start' }).catch(() => null);
            return message.error ? ` Hinweis ließ sich nicht senden: ${TerminCloud.germanError(message.error)}` : ` ${item.driver_name} ist informiert.`;
        };
        if (kind === 'nacht') {
            const until = $('decideUntil').value;
            if (!until || until < TerminCloud.todayIso()) { save.disabled = false; showToast('Bitte den Tag wählen, bis zu dem das Fahrzeug bleibt.', 'error', { target: '#decideUntil' }); return; }
            const { error } = await client.from('tt_handovers').update({ keep_until: until, keep_reason: 'buero', note: [item.note || '', `Büro (${byName}, ${formatDate(new Date())}): bleibt bis ${formatDate(until)}${note ? ` – ${note}` : ''}`].filter(Boolean).join(' · ') }).eq('id', item.id).is('end_time', null);
            save.disabled = false;
            if (error) { showToast(/keep_until/.test(error.message || '') ? 'Dafür fehlt noch das Datenbank-Update 19.' : TerminCloud.germanError(error), 'error'); return; }
            const sent = await inform(`${vehicle?.plate || 'Dein Fahrzeug'} bleibt laut Einsatzleitung bis ${formatDate(until)} bei dir – keine Erinnerung an die Rückgabe bis dahin.${note ? ` (${note})` : ''}`);
            $('decideDialog').close();
            showToast(`${vehicle?.plate || 'Fahrzeug'} bleibt bis ${formatDate(until)} bei ${item.driver_name} – keine Meldung mehr.${sent}`, 'success');
            await refresh(); window.refreshCloudInbox?.();
            return;
        }
        // woanders abgegeben: Fahrt beenden ohne Kilometer – der nächste Fahrer trägt den Stand ein (gilt dann als Endstand).
        const place = $('decidePlace').value.trim().replace(/\s+/g, ' ');
        if (!place) { save.disabled = false; showToast('Bitte eintragen, wo das Fahrzeug steht.', 'error', { target: '#decidePlace' }); return; }
        const stamp = localStamp(new Date());
        const handover = await client.from('tt_handovers').update({ end_date: stamp.slice(0, 10), end_time: `${stamp.slice(11, 16)}:00`, end_mileage: null, end_parking: place,
            note: [item.note || '', `Büro (${byName}, ${formatDate(new Date())}): abgegeben in/an ${place}${note ? ` – ${note}` : ''} · Kilometer offen, trägt der nächste Fahrer ein`].filter(Boolean).join(' · ') }).eq('id', item.id).is('end_time', null).select();
        if (handover.error || !handover.data?.length) { save.disabled = false; showToast(handover.error ? TerminCloud.germanError(handover.error) : 'Diese Fahrt ist inzwischen schon beendet – bitte aktualisieren.', 'error'); return; }
        await client.from('tt_vehicles').update({ parking: place, state_updated_at: new Date().toISOString(), state_updated_by: `${byName} (woanders abgegeben)` }).eq('id', item.vehicle_id);
        const sent = await inform(`${vehicle?.plate || 'Dein Fahrzeug'} ist laut Einsatzleitung in/an ${place} abgegeben – die Fahrt ist beendet. Bitte gib das Fahrzeug künftig in der App zurück.`);
        save.disabled = false;
        $('decideDialog').close();
        showToast(`${vehicle?.plate || 'Fahrzeug'}: Fahrt von ${item.driver_name} beendet – steht in/an ${place}. Kilometer bleiben offen, bis der nächste Fahrer übernimmt.${sent}`, 'success');
        await refresh(); window.refreshCloudInbox?.();
    });
    $('officeReturnCancel').addEventListener('click', () => $('officeReturnDialog').close());
    $('officeReturnForm').addEventListener('submit', async event => {
        event.preventDefault();
        const item = officeReturnItem;
        if (!item) return;
        const vehicle = vehicles.find(entry => entry.id === item.vehicle_id);
        const kmText = $('officeReturnMileage').value.trim();
        if (kmText && !(Number.isInteger(Number(kmText)) && Number(kmText) >= 0)) { showToast('Bitte nur ganze Kilometer eintragen.', 'error', { target: '#officeReturnMileage' }); return; }
        const mileage = kmText ? Number(kmText) : null;
        if (mileage != null && item.start_mileage != null && mileage < item.start_mileage) { showToast(`Der Stand (${formatKm(mileage)}) ist kleiner als bei der Übernahme (${formatKm(item.start_mileage)}).`, 'error', { target: '#officeReturnMileage' }); return; }
        if (mileage != null && vehicle?.mileage != null && mileage < vehicle.mileage && !await confirmDialog(`Der Kilometerstand (${formatKm(mileage)}) ist kleiner als der bisherige (${formatKm(vehicle.mileage)}). Stimmt das?`, 'Ja, eintragen')) return;
        const when = $('officeReturnWhen').value ? new Date($('officeReturnWhen').value) : new Date();
        if (Number.isNaN(when.getTime())) { showToast('Bitte Datum und Uhrzeit der Rückgabe prüfen.', 'error', { target: '#officeReturnWhen' }); return; }
        if (when < new Date(`${item.date}T${String(item.start_time).slice(0, 8)}`)) { showToast('Die Rückgabe liegt vor der Übernahme – bitte Zeit prüfen.', 'error', { target: '#officeReturnWhen' }); return; }
        if (when > new Date(Date.now() + 5 * 60000)) { showToast('Die Rückgabe liegt in der Zukunft – bitte Zeit prüfen.', 'error', { target: '#officeReturnWhen' }); return; }
        const fuelText = $('officeReturnFuel').value;
        const fuel = fuelText === '' ? null : Number(fuelText);
        const parking = $('officeReturnParking').value.trim().replace(/\s+/g, ' ');
        const byName = profile.full_name || 'Einsatzleitung';
        const stamp = localStamp(when);
        $('officeReturnSave').disabled = true;
        const handover = await client.from('tt_handovers').update({
            end_date: stamp.slice(0, 10), end_time: `${stamp.slice(11, 16)}:00`,
            end_mileage: mileage, end_fuel: fuel, end_parking: parking,
            note: [item.note || '', `Rückgabe von der Einsatzleitung eingetragen (${byName}, ${formatDate(new Date())})`].filter(Boolean).join(' · ')
        }).eq('id', item.id).is('end_time', null).select();
        if (handover.error || !handover.data?.length) { $('officeReturnSave').disabled = false; showToast(handover.error ? TerminCloud.germanError(handover.error) : 'Diese Fahrt ist inzwischen schon beendet – bitte aktualisieren.', 'error'); return; }
        const changes = { state_updated_at: new Date().toISOString(), state_updated_by: `${byName} (Rückgabe fürs Büro)` };
        if (mileage != null) changes.mileage = mileage;
        if (fuel != null) changes.fuel = fuel;
        if (parking) changes.parking = parking;
        const state = await client.from('tt_vehicles').update(changes).eq('id', item.vehicle_id);
        if (state.error) showToast(`Fahrt beendet, aber der Stand des Fahrzeugs ließ sich nicht speichern: ${TerminCloud.germanError(state.error)}`, 'error');
        // Hinweis an die Person: als Nachricht (bleibt in der App stehen) und als Mitteilung aufs Handy.
        let sentText = '';
        if ($('officeReturnSend').checked && item.driver_id) {
            const body = $('officeReturnNote').value.trim() || `${vehicle?.plate || 'Dein Fahrzeug'} wurde von der Einsatzleitung als zurückgegeben eingetragen.`;
            const message = await client.from('tt_messages').insert({ sender_id: profile.id, sender_name: byName, audience: 'einzeln', recipient_ids: [item.driver_id], body });
            const push = message.error ? { ok: false } : await TerminCloud.callFunction({ action: 'notify', audience: 'einzeln', recipientIds: [item.driver_id], title: 'Fahrzeug zurückgenommen', body: body.slice(0, 300), page: 'nachrichten' });
            sentText = message.error ? ` Der Hinweis ließ sich nicht senden: ${TerminCloud.germanError(message.error)}` : push.ok && push.data?.sent ? ` Hinweis an ${item.driver_name} gesendet.` : ` Hinweis steht in der App von ${item.driver_name}${push.ok ? ' (Mitteilungen aufs Handy nicht eingeschaltet)' : ''}.`;
        }
        $('officeReturnSave').disabled = false;
        $('officeReturnDialog').close();
        showToast(`${vehicle?.plate || 'Fahrzeug'} ist zurück – Fahrt von ${item.driver_name} beendet (${stamp.slice(11, 16)} Uhr${mileage != null ? `, ${formatKm(mileage)}` : ''}).${sentText}`, 'success');
        await refresh();
    });

    function openMileage(item, isLatest) {
        mileageItem = item;
        $('mileageDialogInfo').textContent = `${formatDate(item.date)} · ${item.driver_name} · ${String(item.start_time).slice(0, 5)} – ${item.end_time ? String(item.end_time).slice(0, 5) : 'offen'}`;
        $('mileageStart').value = item.start_mileage ?? '';
        $('mileageEnd').value = item.end_mileage ?? '';
        $('mileageEnd').disabled = !item.end_time;
        $('mileageCurrentRow').hidden = !isLatest;
        $('mileageCurrent').checked = isLatest;
        $('mileageDialog').showModal();
    }
    $('mileageCancel').addEventListener('click', () => $('mileageDialog').close());

    $('mileageForm').addEventListener('submit', async event => {
        event.preventDefault();
        if (!mileageItem) return;
        const read = id => { const text = $(id).value.trim(); return text === '' ? null : Number(text); };
        const start = read('mileageStart');
        const end = $('mileageEnd').disabled ? mileageItem.end_mileage ?? null : read('mileageEnd');
        const bad = value => value != null && (!Number.isInteger(value) || value < 0);
        if (bad(start)) { window.jumpToProblem('#mileageStart'); showToast('Bitte nur ganze Kilometer eintragen.', 'error', { target: '#mileageStart' }); return; }
        if (bad(end)) { window.jumpToProblem('#mileageEnd'); showToast('Bitte nur ganze Kilometer eintragen.', 'error', { target: '#mileageEnd' }); return; }
        if (start != null && end != null && end < start) { window.jumpToProblem('#mileageEnd'); showToast('Der Stand bei Rückgabe ist kleiner als bei der Übernahme.', 'error', { target: '#mileageEnd' }); return; }
        const { error } = await client.from('tt_handovers').update({ start_mileage: start, end_mileage: end }).eq('id', mileageItem.id);
        if (error) { showToast(TerminCloud.germanError(error), 'error'); return; }
        // Die letzte Fahrt bestimmt den aktuellen Stand des Fahrzeugs.
        if (!$('mileageCurrentRow').hidden && $('mileageCurrent').checked && (end ?? start) != null) {
            const update = await client.from('tt_vehicles').update({ mileage: end ?? start, state_updated_at: new Date().toISOString(), state_updated_by: `${profile.full_name || 'Admin'} (Korrektur)` }).eq('id', mileageItem.vehicle_id);
            if (update.error) { showToast(TerminCloud.germanError(update.error), 'error'); return; }
        }
        $('mileageDialog').close();
        showToast('Kilometer korrigiert', 'success');
        await refresh();
    });

    $('fileReload').addEventListener('click', refresh);
    $('enableNotifications').addEventListener('click', async () => {
        const permission = await Notification.requestPermission();
        $('enableNotifications').hidden = permission !== 'default';
        showToast(permission === 'granted' ? 'Benachrichtigungen sind eingeschaltet, solange die App geöffnet ist.' : 'Benachrichtigungen wurden im Browser nicht erlaubt.', permission === 'granted' ? 'success' : 'error');
    });

    refresh();
})();
