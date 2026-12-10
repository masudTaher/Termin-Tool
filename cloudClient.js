// Online-Anbindung für Team-Seite, Dolmetscher-Portal und den Fuhrpark-Abgleich.
// Ohne Internet oder ohne Anmeldung arbeitet die App unverändert lokal weiter.
const TerminCloud = (() => {
    const config = window.TERMIN_CLOUD_CONFIG;
    const client = config?.url && config?.publishableKey && window.supabase?.createClient
        ? window.supabase.createClient(config.url, config.publishableKey)
        : null;
    let cachedProfile = null;

    const germanError = error => {
        const message = String(error?.message || error || '');
        if (/invalid login credentials/i.test(message)) return 'E-Mail oder Passwort stimmt nicht.';
        if (/already registered|already been registered/i.test(message)) return 'Mit dieser E-Mail gibt es schon ein Konto.';
        if (/password should be at least/i.test(message)) return 'Das Passwort ist zu kurz (mindestens 8 Zeichen).';
        if (/email not confirmed/i.test(message)) return 'Die E-Mail-Adresse ist noch nicht bestätigt.';
        if (/failed to fetch|networkerror|load failed/i.test(message)) return 'Keine Verbindung zur Datenbank. Prüfe das Internet.';
        if (/same password|different from the old/i.test(message)) return 'Das neue Passwort muss sich vom alten unterscheiden.';
        if (/relation .* does not exist|could not find the (table|function)|schema cache/i.test(message)) return 'Diese Funktion ist in der Datenbank noch nicht eingerichtet (ein Datenbank-Update fehlt).';
        if (/row-level security/i.test(message)) return 'Das ist für dein Konto nicht erlaubt.';
        return message || 'Unbekannter Fehler.';
    };

    async function getSession() {
        if (!client) return null;
        const { data } = await client.auth.getSession();
        return data?.session || null;
    }

    async function getProfile(force = false) {
        const session = await getSession();
        if (!session) { cachedProfile = null; return null; }
        if (cachedProfile && cachedProfile.id === session.user.id && !force) return cachedProfile;
        const { data, error } = await client.from('tt_profiles').select('*').eq('id', session.user.id).maybeSingle();
        if (error) throw new Error(germanError(error));
        cachedProfile = data ? { ...data, email: session.user.email } : null;
        return cachedProfile;
    }

    // Einsatzleitung und Sekretariat dürfen alles sehen und bearbeiten; Konten verwaltet nur der Admin.
    const isStaff = profile => Boolean(profile?.active && ['admin', 'sekretariat'].includes(profile.role));
    const isAdmin = profile => Boolean(profile?.active && profile.role === 'admin');

    async function signIn(email, password) {
        const { error } = await client.auth.signInWithPassword({ email, password });
        if (error) throw new Error(germanError(error));
        return getProfile(true);
    }

    async function signUp(email, password, fullName, phone, employment, gender) {
        const { data, error } = await client.auth.signUp({
            email, password, options: { data: { full_name: fullName, phone: phone || '', employment: employment === 'fest' ? 'fest' : 'temporär',
                gender: ['weiblich', 'männlich'].includes(gender) ? gender : '' } }
        });
        if (error) throw new Error(germanError(error));
        // Ohne Sitzung verlangt das Projekt noch eine Bestätigungs-E-Mail.
        return { needsEmailConfirmation: !data?.session };
    }

    async function signOut() {
        cachedProfile = null;
        if (client) await client.auth.signOut();
    }

    // Handyfotos sind oft 5–10 MB groß; verkleinert reichen wenige hundert KB.
    function shrinkPhoto(file, maxSize = 1600) {
        return new Promise(resolve => {
            const image = new Image();
            const url = URL.createObjectURL(file);
            image.onload = () => {
                const scale = Math.min(1, maxSize / Math.max(image.width, image.height));
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(image.width * scale);
                canvas.height = Math.round(image.height * scale);
                canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
                URL.revokeObjectURL(url);
                canvas.toBlob(blob => resolve(blob || file), 'image/jpeg', 0.82);
            };
            image.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
            image.src = url;
        });
    }

    async function uploadPhoto(file, userId) {
        const blob = await shrinkPhoto(file);
        const path = `${userId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
        const { error } = await client.storage.from('schaeden').upload(path, blob, { contentType: 'image/jpeg' });
        if (error) throw error;
        return path;
    }

    async function photoUrl(path) {
        const { data, error } = await client.storage.from('schaeden').createSignedUrl(path, 600);
        return error ? '' : (data?.signedUrl || '');
    }

    // Was braucht gerade Aufmerksamkeit? (für das Zählerschild in der Seitenleiste)
    async function inboxCounts() {
        const profile = await getProfile().catch(() => null);
        if (!isStaff(profile)) return null;
        const [notes, damages, alerts, accounts] = await Promise.all([
            client.from('tt_handovers').select('id, start_note').eq('note_seen', false),
            client.from('tt_damages').select('id').eq('status', 'offen'),
            client.from('tt_alerts').select('id').eq('status', 'offen'),
            client.from('tt_profiles').select('*').eq('active', false)
        ]);
        if (damages.error || alerts.error || accounts.error) return null;
        const [newReceipts, objections] = await Promise.all([
            client.from('tt_receipts').select('id').eq('status', 'eingereicht'),
            client.from('tt_statements').select('month').eq('response', 'einwand')
        ]);
        // Belege und Überstunden der Festangestellten haben eine eigene Seite.
        const [staffList, overtime, resets] = await Promise.all([
            client.from('tt_profiles').select('id, employment'),
            client.from('tt_overtime').select('id').eq('status', 'eingereicht'),
            client.from('tt_reset_requests').select('id').is('done_at', null)
        ]);
        const festIds = new Set((staffList.data || []).filter(item => item.employment === 'fest').map(item => item.id));
        const openReceipts = newReceipts.error ? [] : newReceipts.data;
        const festReceipts = openReceipts.filter(item => festIds.has(item.profile_id)).length;
        // Neue Unterlagen und Berichte der Dolmetscher (Seite „Patienten“). Fehlt die Tabelle noch, zählt es als 0.
        const newDocuments = await client.from('tt_documents').select('id, kind').eq('status', 'neu');
        // Aufgeteilt für das Menü: „Neue Berichte“ (Dolmetscher- und Arztberichte) und „Neue Rezepte“ (Rezepte, Überweisungen, Sonstiges).
        const newReports = newDocuments.error ? 0 : newDocuments.data.filter(item => ['Dolmetscherbericht', 'Arztbericht'].includes(item.kind)).length;
        // R101: Korrekturanfragen – Dolmetscher möchten eine Unterlage/einen Bericht älter als 14 Tage bearbeiten (Update 61). Ohne Update: leer.
        const editAsks = await client.from('tt_documents').select('id, kind, patient_name, uploader_id, uploader_name, edit_request_note, edit_requested_at, date').not('edit_requested_at', 'is', null).eq('edit_decision', '');
        const editRequests = editAsks.error ? [] : editAsks.data.map(item => ({ id: item.id, kind: item.kind || 'Unterlage', name: item.uploader_name || 'Dolmetscher', uploaderId: item.uploader_id, patient: item.patient_name || '', note: String(item.edit_request_note || '').slice(0, 160), at: item.edit_requested_at, date: item.date }));
        // Auf Bitte neu geschickte Fotos (Schaden oder Meldung), die noch niemand angesehen hat. Fehlt die Tabelle noch, zählt es als 0.
        const newPhotos = await client.from('tt_requests').select('id, kind').eq('status', 'erledigt').is('seen_at', null);
        // Urlaubsanträge und neue Krankmeldungen/Notfälle der Festangestellten. Fehlt die Tabelle noch, zählt es als 0.
        const waitingAbsences = await client.from('tt_absences').select('id').eq('status', 'beantragt');
        const absences = waitingAbsences.error ? 0 : waitingAbsences.data.length;
        // Neue Termine, die Dolmetscher gemeldet haben (Seite „Neue Termine“). Fehlt die Tabelle noch, zählt es als 0.
        const newAppointments = await client.from('tt_new_appointments').select('id').eq('status', 'neu');
        // Ungelesene Chat-Nachrichten der Dolmetscher (Seite „Nachrichten“). Fehlt die Tabelle noch, zählt es als 0.
        let unreadChat = await client.from('tt_chat').select('id, urgent, kind, sender_name, thread_id, body, created_at, ref_id').eq('from_staff', false).is('read_at', null);
        if (unreadChat.error && /ref_id/i.test(unreadChat.error.message || '')) unreadChat = await client.from('tt_chat').select('id, urgent, kind, sender_name, thread_id, body, created_at').eq('from_staff', false).is('read_at', null);
        // R104: Autos, die gerade draußen sind (offene Übergaben) – für die Auto-Glocke ab 14:30 Uhr.
        const [openHandovers, vehicleRows] = await Promise.all([
            client.from('tt_handovers').select('id, vehicle_id, driver_id, driver_name, date, start_time, keep_until, keep_reason, emergency').is('end_time', null),
            client.from('tt_vehicles').select('id, plate, type, brand, station')
        ]);
        const carsOut = openHandovers.error ? [] : openHandovers.data.map(item => {
            const vehicle = (vehicleRows.data || []).find(row => row.id === item.vehicle_id) || {};
            return { id: item.id, name: item.driver_name || 'Fahrer', driverId: item.driver_id || null, plate: vehicle.plate || '?', type: vehicle.type === 'Mietwagen' ? 'Mietwagen' : 'Diplomatisch', brand: vehicle.brand || '',
                since: String(item.start_time || '').slice(0, 5), date: item.date, keep: keepsOvernight(item) || Boolean(item.emergency), reason: item.emergency ? 'Notdienst' : item.keep_until ? 'über Nacht erlaubt' : '' };
        }).sort((left, right) => Number(left.keep) - Number(right.keep) || String(left.name).localeCompare(String(right.name), 'de'));
        // R106: Tankkarten, die gerade nicht im Büro sind (bei einer Person oder an einem Standort) – für die Tankkarten-Glocke.
        // R147: dauerhaft vergebene Karten (permanent) zählen nicht – die Person hat sie immer dabei.
        const fuelRows = await client.from('tt_fuel_cards').select('*').eq('active', true);
        const fuelOut = fuelRows.error ? [] : fuelRows.data.filter(item => (item.holder_id || String(item.holder_name || '').trim()) && !item.permanent)
            .map(item => ({ id: item.id, number: item.number || '', note: item.note || '', name: item.holder_name || 'Unbekannt', holderId: item.holder_id || null, place: !item.holder_id, since: item.assigned_at }))
            .sort((left, right) => Number(left.place) - Number(right.place) || String(left.name).localeCompare(String(right.name), 'de'));
        // R103: Problemmeldungen aus der App (Update 63) – offene zählen fürs Menü, ungesehene fürs Pop-up / die Glocke. Fehlt die Tabelle: leer.
        const feedbackRows = await client.from('tt_feedback').select('id, profile_name, area, text, status, seen_at, created_at').neq('status', 'erledigt').order('created_at', { ascending: false }).limit(50);
        const feedbackOpen = feedbackRows.error ? [] : feedbackRows.data;
        // Korrekturen der Dolmetscher (zurückgenommen, geändert, gelöscht), die noch niemand gesehen hat (Update 37). Fehlt die Tabelle: 0.
        const corrections = await client.from('tt_corrections').select('id').is('seen_at', null);
        // Meldungen über einen Vorfahrer (Fahrerakte) und Meldungen des Arztes an die Einsatzleitung (Update 42). Fehlt die Tabelle: 0.
        let [driverNotes, doctorNotes, extraDays] = await Promise.all([
            client.from('tt_driver_notes').select('id, handover_id, reply_at, decision, driver_name, plate, kind').is('office_seen_at', null),
            client.from('tt_doctor_feedback').select('id').is('seen_at', null),
            client.from('tt_extra_days').select('id').eq('status', 'gemeldet')     // gemeldete Arbeitstage (Update 43)
        ]);
        // Ohne Update 58 fehlen reply_at/decision – dann ohne diese Spalten.
        if (driverNotes.error && /reply_at|decision|driver_name/i.test(driverNotes.error.message || '')) driverNotes = await client.from('tt_driver_notes').select('id, handover_id').is('office_seen_at', null);
        const openDriverNotes = driverNotes.error ? 0 : driverNotes.data.length;
        // R97: Was beim Start als Pop-up erscheint – Stellungnahmen der Fahrer und Tankkarten-Rückmeldungen, jeweils anklickbar.
        const replies = driverNotes.error ? [] : driverNotes.data.filter(item => item.reply_at && !item.decision).map(item => ({ id: item.id, name: item.driver_name || 'Fahrer', plate: item.plate || '', kind: item.kind || '' }));
        const fuelReturns = unreadChat.error ? [] : unreadChat.data.filter(item => item.kind === 'tankkarte' || /^TANKKARTE\b/.test(String(item.body || ''))).map(item => ({ id: item.id, threadId: item.thread_id, name: item.sender_name || 'Dolmetscher', text: String(item.body || '').slice(0, 200), at: item.created_at, refId: item.ref_id || null }));
        // Ein Übernahme-Hinweis, der schon als Meldung an den Vorfahrer ging, zählt nur einmal.
        const notedHandovers = new Set(driverNotes.error ? [] : driverNotes.data.map(item => item.handover_id));
        // Auf die Freischaltung warten nur Konten, die noch nie freigeschaltet waren – gesperrte Konten zählen nicht.
        const waitingAccounts = accounts.data.filter(item => !item.approved_at).length;
        const openNotes = notes.error ? 0 : notes.data.filter(item => item.start_note && !notedHandovers.has(item.id)).length;
        return { damages: damages.data.length, alerts: alerts.data.length + openNotes + openDriverNotes, driverNotes: openDriverNotes, doctor: doctorNotes.error ? 0 : doctorNotes.data.length, documents: newDocuments.error ? 0 : newDocuments.data.length, reports: newReports, prescriptions: newDocuments.error ? 0 : newDocuments.data.length - newReports,
            requests: newPhotos.error ? 0 : newPhotos.data.filter(item => item.kind === 'schaden' || item.kind === 'meldung').length,
            accounts: isAdmin(profile) ? waitingAccounts + (resets.error ? 0 : resets.data.length) : 0,
            payroll: (openReceipts.length - festReceipts) + (objections.error ? 0 : objections.data.length) + (extraDays.error ? 0 : extraDays.data.length), extraDays: extraDays.error ? 0 : extraDays.data.length,
            fest: festReceipts + (overtime.error ? 0 : overtime.data.length) + absences, absences,
            appointments: newAppointments.error ? 0 : newAppointments.data.length,
            chat: unreadChat.error ? 0 : unreadChat.data.length,
            // Eilmeldungen (Update 49): ungelesene Hilfe-/Korrektur-Anfragen – rotes Band in allen Büro-Seiten
            urgent: unreadChat.error ? [] : unreadChat.data.filter(item => item.urgent).map(item => ({ id: item.id, kind: item.kind || '', name: item.sender_name || 'Dolmetscher', threadId: item.thread_id, text: String(item.body || '').split('\n')[0].slice(0, 160), at: item.created_at })),
            // R102: alle ungelesenen Nachrichten mit Text – für die Mitteilung von der Seite (Name, Text, Uhrzeit, ein Tipp öffnet das Gespräch)
            chatNew: unreadChat.error ? [] : unreadChat.data.map(item => ({ id: item.id, kind: item.kind || '', urgent: Boolean(item.urgent), name: item.sender_name || 'Dolmetscher', threadId: item.thread_id, text: String(item.body || '').replace(/\s+/g, ' ').trim().slice(0, 220), at: item.created_at })),
            corrections: corrections.error ? 0 : corrections.data.length, replies, fuelReturns, editRequests,
            carsOut, fuelOut, feedback: feedbackOpen.length, feedbackUnseen: feedbackOpen.filter(item => !item.seen_at).length,
            feedbackNew: feedbackOpen.filter(item => !item.seen_at).map(item => ({ id: item.id, name: item.profile_name || 'Dolmetscher', area: item.area, text: String(item.text || '').slice(0, 160), at: item.created_at })) };
    }

    // ---------- Server-Funktion (Mitteilungen aufs Handy, Passwort neu vergeben) ----------
    async function callFunction(body) {
        if (!client?.functions) return { ok: false, reason: 'nicht eingerichtet' };
        try {
            // Die Anmeldung reist in einem eigenen Kopf mit. So arbeitet die Funktion,
            // egal ob in Supabase der Schalter „Verify JWT“ an oder aus ist.
            const session = await getSession();
            const headers = session?.access_token
                ? { Authorization: `Bearer ${config.publishableKey}`, 'x-tt-auth': session.access_token }
                : undefined;
            const { data, error } = await client.functions.invoke(config.pushFunction || 'tt-push', { body, headers });
            if (error) {
                let detail = '';
                try { detail = (await error.context?.json?.())?.error || ''; } catch (parseError) { /* keine lesbare Antwort */ }
                return { ok: false, reason: detail || 'Die Server-Funktion ist noch nicht eingerichtet.' };
            }
            if (data?.error) return { ok: false, reason: data.error };
            return { ok: true, data };
        } catch (error) {
            return { ok: false, reason: germanError(error) };
        }
    }

    // ---------- Mitteilungen aufs Handy (Web-Push) ----------
    const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
    const keyToBytes = key => {
        const padded = (key + '='.repeat((4 - key.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
        return Uint8Array.from(atob(padded), character => character.charCodeAt(0));
    };

    // 'unsupported' | 'blocked' | 'on' | 'off'
    async function pushState() {
        if (!pushSupported()) return 'unsupported';
        if (Notification.permission === 'denied') return 'blocked';
        try {
            const registration = await navigator.serviceWorker.getRegistration();
            const subscription = await registration?.pushManager.getSubscription();
            return subscription && Notification.permission === 'granted' ? 'on' : 'off';
        } catch (error) {
            return 'off';
        }
    }

    async function enablePush() {
        if (!pushSupported()) throw new Error('Dieses Handy unterstützt Mitteilungen nur, wenn das Portal als App installiert ist.');
        const profile = await getProfile();
        if (!profile) throw new Error('Bitte zuerst anmelden.');
        const permission = await Notification.requestPermission();
        if (permission !== 'granted') throw new Error('Mitteilungen wurden nicht erlaubt. Du kannst das in den Einstellungen des Handys ändern.');
        const key = await callFunction({ action: 'publicKey' });
        if (!key.ok || !key.data?.publicKey) throw new Error('Mitteilungen sind noch nicht eingerichtet. Bitte sag der Einsatzleitung Bescheid.');
        // Ohne laufenden Service Worker würde hier ewig gewartet – nach 10 Sekunden lieber eine klare Auskunft.
        const registration = await Promise.race([
            navigator.serviceWorker.ready,
            new Promise(resolve => setTimeout(() => resolve(null), 10000))
        ]);
        if (!registration) throw new Error('Mitteilungen konnten auf diesem Gerät nicht eingerichtet werden. Bitte die Seite neu laden und noch einmal versuchen.');
        let subscription = await registration.pushManager.getSubscription();
        if (!subscription) subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(key.data.publicKey) });
        const raw = subscription.toJSON();
        const { error } = await client.from('tt_push_subscriptions').upsert({
            endpoint: raw.endpoint, profile_id: profile.id, p256dh: raw.keys?.p256dh || '', auth: raw.keys?.auth || '',
            user_agent: navigator.userAgent.slice(0, 200)
        }, { onConflict: 'endpoint' });
        if (error) throw new Error(germanError(error));
        return true;
    }

    async function disablePush() {
        const registration = await navigator.serviceWorker.getRegistration();
        const subscription = await registration?.pushManager.getSubscription();
        if (!subscription) return;
        await client.from('tt_push_subscriptions').delete().eq('endpoint', subscription.endpoint);
        await subscription.unsubscribe();
    }

    // ---------- Speicherplatz ----------
    async function usage() {
        const profile = await getProfile().catch(() => null);
        if (!isStaff(profile)) return null;
        const { data, error } = await client.rpc('tt_usage');
        if (error || !data) return null;
        const limits = config.storageLimits || { databaseMb: 500, photosMb: 1024 };
        const mb = bytes => Math.round(Number(bytes || 0) / 1048576 * 10) / 10;
        return { databaseMb: mb(data.database_bytes), photosMb: mb(data.storage_bytes), photos: Number(data.photos || 0), documents: Number(data.documents || 0),
            databaseLimitMb: limits.databaseMb, photosLimitMb: limits.photosMb };
    }

    const todayIso = () => {
        const now = new Date();
        return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    };
    const plateKey = plate => String(plate || '').replace(/[\s-]/g, '').toLocaleUpperCase('de-DE');
    const isUuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
    const sameName = (left, right) => String(left || '').trim().toLocaleLowerCase('de') === String(right || '').trim().toLocaleLowerCase('de');

    // Gleicht den lokalen Fuhrpark (Fahrzeuge + heutige Übergaben) mit der Datenbank ab.
    // Nur für angemeldete Admins; alle anderen Fälle liefern { ok: false } ohne Fehler.
    async function syncFleet() {
        if (!client || typeof readFleetList !== 'function') return { ok: false, reason: 'offline' };
        let profile;
        try { profile = await getProfile(); } catch (error) { return { ok: false, reason: error.message }; }
        if (!isStaff(profile)) return { ok: false, reason: 'not-admin' };

        // --- Fahrzeuge: Die Datenbank ist die Vorlage für alle Geräte. ---
        // Hochgeladen wird nur, was auf DIESEM Gerät neu angelegt oder geändert wurde (Merker „dirty“). Was in der
        // Datenbank entfernt wurde, verschwindet auch hier – sonst käme es von einem anderen Gerät immer wieder zurück.
        // „cloudKey“ merkt sich, unter welchem Kennzeichen ein Fahrzeug in der Datenbank steht.
        const before = readFleetList(FLEET_VEHICLES_KEY);
        const loadCloud = () => client.from('tt_vehicles').select('*');
        let { data: cloudVehicles, error: vehicleError } = await loadCloud();
        if (vehicleError) return { ok: false, reason: germanError(vehicleError) };
        const removedResult = await client.from('tt_vehicle_removed').select('plate_key, removed_at');
        const removedAt = new Map((removedResult.error ? [] : removedResult.data).map(item => [item.plate_key, item.removed_at]));
        let cloudByKey = new Map(cloudVehicles.map(cloud => [cloud.plate_key, cloud]));
        const vehicleFields = vehicle => ({
            plate: vehicle.plate, plate_key: plateKey(vehicle.plate), brand: vehicle.brand || '', body: vehicle.body || '',
            type: vehicle.type || '', label: vehicle.label || '', active: vehicle.active !== false
        });
        const vehicleProblems = [];
        const kept = [];
        let uploaded = false;
        for (const item of before) {
            const vehicle = { ...item };
            const key = plateKey(vehicle.plate);
            if (!key) continue;
            if (vehicle.cloudKey && !cloudByKey.has(vehicle.cloudKey)) continue;          // in der Datenbank gelöscht
            if (!vehicle.cloudKey && !cloudByKey.has(key)) {
                // Auf diesem Gerät neu – außer das Kennzeichen wurde inzwischen zentral gelöscht.
                const removed = removedAt.get(key);
                if (removed && !(vehicle.createdAt && vehicle.createdAt > removed)) continue;
                const { error } = await client.from('tt_vehicles').insert(vehicleFields(vehicle));
                if (error) vehicleProblems.push(`${vehicle.plate}: ${germanError(error)}`);
                else { vehicle.cloudKey = key; delete vehicle.dirty; uploaded = true; }
                kept.push(vehicle);
                continue;
            }
            if (!vehicle.cloudKey) vehicle.cloudKey = key;                                 // gab es online schon unter diesem Kennzeichen
            if (vehicle.dirty) {
                const { error } = await client.from('tt_vehicles').update(vehicleFields(vehicle)).eq('id', cloudByKey.get(vehicle.cloudKey).id);
                if (error) vehicleProblems.push(`${vehicle.plate}: ${/duplicate|unique/i.test(error.message || '') ? 'Dieses Kennzeichen gibt es schon.' : germanError(error)}`);
                else { vehicle.cloudKey = key; delete vehicle.dirty; uploaded = true; }
            }
            kept.push(vehicle);
        }
        if (uploaded) {
            ({ data: cloudVehicles, error: vehicleError } = await loadCloud());
            if (vehicleError) return { ok: false, reason: germanError(vehicleError) };
            cloudByKey = new Map(cloudVehicles.map(cloud => [cloud.plate_key, cloud]));
        }
        // Fester Fahrer aus der Datenbank – dient im Live-Tracking als Vorschlag.
        const { data: profiles } = await client.from('tt_profiles').select('id, full_name');
        const keptByCloudKey = new Map(kept.filter(vehicle => vehicle.cloudKey).map(vehicle => [vehicle.cloudKey, vehicle]));
        const localVehicles = cloudVehicles.map(cloud => {
            const local = keptByCloudKey.get(cloud.plate_key);
            // Mit Konto (assigned_to) oder als selbst eingetragener Name ohne Konto (driver_note, Update 47).
            const assignedName = (profiles || []).find(item => item.id === cloud.assigned_to)?.full_name || (!['Heidelberg', 'Düsseldorf'].includes(cloud.station) ? String(cloud.driver_note || '').trim() : '');
            // Eine Änderung von hier, die noch nicht hochgeladen werden konnte, bleibt stehen (nächster Versuch beim nächsten Abgleich).
            if (local?.dirty) return { ...local, assignedName, service: cloud.service_status || '' };
            return {
                ...(local || {}), id: local?.id || cloud.id, plate: cloud.plate, brand: cloud.brand, body: cloud.body, type: cloud.type, label: cloud.label,
                active: cloud.active, createdAt: local?.createdAt || cloud.created_at, cloudKey: cloud.plate_key, assignedName, service: cloud.service_status || ''
            };
        }).concat(kept.filter(vehicle => !vehicle.cloudKey));
        const vehiclesChanged = JSON.stringify(localVehicles) !== JSON.stringify(before);
        if (vehiclesChanged) saveFleetList(FLEET_VEHICLES_KEY, localVehicles);
        const localByKey = new Map(localVehicles.map(vehicle => [vehicle.cloudKey || plateKey(vehicle.plate), vehicle]));
        const cloudIdByKey = new Map(cloudVehicles.map(cloud => [cloud.plate_key, cloud.id]));
        const cloudVehicleById = new Map(cloudVehicles.map(cloud => [cloud.id, cloud]));
        const localVehicleById = new Map(localVehicles.map(vehicle => [vehicle.id, vehicle]));

        // --- Übergaben von heute in beide Richtungen ---
        const today = todayIso();
        const { data: cloudHandovers, error: handoverError } = await client.from('tt_handovers').select('*').eq('date', today);
        if (handoverError) return { ok: false, reason: germanError(handoverError) };
        // Offene Übernahmen aus der Dolmetscher-App (auch von früheren Tagen, z. B. Notdienst): Die App ist die Wahrheit – eine
        // Zuweisung aus dem Live-Tracking darf daneben keine zweite offene Übernahme anlegen (Update 48).
        const openCloud = await client.from('tt_handovers').select('id, vehicle_id, driver_id, date').is('end_time', null).then(result => (result.error ? [] : result.data || []), () => []);
        const notes = [];
        const profileIdByName = name => (profiles || []).find(item => sameName(item.full_name, name))?.id || null;

        const allLocal = readFleetList(FLEET_HANDOVERS_KEY);
        let handoversChanged = false;
        allLocal.forEach(item => {
            if (normalizeFleetDate(item.date) === today && !isUuid(item.id)) { item.id = crypto.randomUUID(); handoversChanged = true; }
        });
        const localToday = allLocal.filter(item => normalizeFleetDate(item.date) === today);
        const cloudById = new Map(cloudHandovers.map(item => [item.id, item]));
        const localById = new Map(localToday.map(item => [item.id, item]));
        const toPush = [];

        localToday.forEach(item => {
            const cloud = cloudById.get(item.id);
            const vehicle = localVehicleById.get(item.vehicleId);
            const cloudVehicleId = cloudIdByKey.get(vehicle?.cloudKey || plateKey(vehicle?.plate || item.vehiclePlate));
            if (!cloudVehicleId) return;
            const row = {
                id: item.id, vehicle_id: cloudVehicleId, driver_id: cloud?.driver_id || profileIdByName(item.driver), driver_name: item.driver,
                date: today, start_time: item.startTime, end_time: item.endTime || null,
                start_mileage: item.startMileage === '' || item.startMileage == null ? null : Number(item.startMileage),
                end_mileage: item.endMileage === '' || item.endMileage == null ? null : Number(item.endMileage),
                note: item.note || ''
            };
            if (!cloud) {
                const openOfDriver = row.driver_id ? openCloud.find(other => other.driver_id === row.driver_id) : null;
                if (openOfDriver && openOfDriver.vehicle_id === cloudVehicleId && cloudById.has(openOfDriver.id)) {
                    // Dieselbe Fahrt wurde in der App schon übernommen: lokal unter der Online-Kennung weiterführen.
                    item.id = openOfDriver.id; handoversChanged = true;
                } else if (openOfDriver) {
                    const plate = cloudVehicleById.get(openOfDriver.vehicle_id)?.plate || 'einem Fahrzeug';
                    if (openOfDriver.vehicle_id !== cloudVehicleId) notes.push(`${item.driver} hat laut App noch ${plate} – ${vehicle?.plate || item.vehiclePlate} wurde deshalb nicht als Übernahme eingetragen (Vorschlag bleibt im Tracking)`);
                } else toPush.push(row);
            }
            else if (item.endTime && !cloud.end_time) {                                  // lokal beendet
                // Von der Zuweisung im Live-Tracking beendet, online aber eine echte Übernahme aus der App (mit Kilometerstand):
                // Die App ist die Wahrheit – die Übernahme bleibt offen, lokal wird das Ende zurückgenommen (Update 48).
                if (item.endedBy === 'tracking' && cloud.start_mileage != null) { item.endTime = ''; delete item.endedBy; handoversChanged = true; }
                else toPush.push(row);
            }
            else if (cloud.end_time && !item.endTime) {                                  // online beendet (z. B. im Portal)
                item.endTime = String(cloud.end_time).slice(0, 5);
                if (cloud.end_mileage != null) item.endMileage = cloud.end_mileage;
                handoversChanged = true;
            }
        });
        cloudHandovers.forEach(cloud => {
            if (localById.has(cloud.id)) return;
            const cloudVehicle = cloudVehicleById.get(cloud.vehicle_id);
            const vehicle = cloudVehicle ? localByKey.get(cloudVehicle.plate_key) : null;
            if (!vehicle) return;
            allLocal.push({
                id: cloud.id, vehicleId: vehicle.id, vehiclePlate: vehicle.plate, vehicleType: vehicle.type || '',
                driver: cloud.driver_name, date: today, startTime: String(cloud.start_time).slice(0, 5),
                endTime: cloud.end_time ? String(cloud.end_time).slice(0, 5) : '',
                startMileage: cloud.start_mileage ?? '', endMileage: cloud.end_mileage ?? '', note: cloud.note || '',
                createdAt: cloud.created_at
            });
            handoversChanged = true;
        });
        if (toPush.length) {
            const { error } = await client.from('tt_handovers').upsert(toPush, { onConflict: 'id' });
            if (error) return { ok: false, reason: germanError(error) };
        }
        if (handoversChanged) saveFleetList(FLEET_HANDOVERS_KEY, allLocal);
        return { ok: true, changed: vehiclesChanged || handoversChanged, pushed: toPush.length, problems: vehicleProblems, notes };
    }

    // Chat: Die Einsatzleitung schreibt in das Gespräch einer Person (dort kann sie antworten). Mit options.title geht die
    // Mitteilung aufs Handy mit diesem Titel hinaus (z. B. „Erinnerung …“), sonst als „Nachricht von …“.
    // Ergebnis: { ok, id, pushed } oder { ok: false, missing, message } – missing: die Tabelle fehlt noch (Update 21).
    async function sendChat(threadId, body, options = {}) {
        const profile = await getProfile().catch(() => null);
        if (!isStaff(profile)) return { ok: false, message: 'Bitte zuerst als Einsatzleitung anmelden.' };
        const { data, error } = await client.from('tt_chat').insert({ thread_id: threadId, sender_id: profile.id, sender_name: profile.full_name || 'Einsatzleitung', from_staff: true, body: String(body).slice(0, 2000) }).select('id').single();
        if (error) {
            const missing = /tt_chat|schema cache|does not exist|could not find/i.test(error.message || '');
            return { ok: false, missing, message: missing ? 'Der Chat ist in der Datenbank noch nicht eingerichtet. Bitte supabase/update-21.sql im SQL Editor ausführen.' : germanError(error) };
        }
        const push = await (options.title
            ? callFunction({ action: 'notify', audience: 'einzeln', recipientIds: [threadId], title: options.title, body: String(options.pushBody || body).slice(0, 300) })
            : callFunction({ action: 'chat', chatId: data.id })).catch(() => ({ ok: false }));
        return { ok: true, id: data.id, pushed: Boolean(push?.ok && push.data?.sent) };
    }

    // „Auto über Nacht behalten – früher Termin“: gilt bis zum Tag keep_until, an dem Tag selbst noch bis 16 Uhr.
    // (Notdienst steht getrennt in handover.emergency und gilt bis zur Rückgabe.)
    const keepsOvernight = handover => {
        if (!handover?.keep_until) return false;
        const today = todayIso();
        return today < handover.keep_until || (today === handover.keep_until && new Date().getHours() < 16);
    };

    return { client, available: Boolean(client), isStaff, isAdmin, germanError, getSession, getProfile, signIn, signUp, signOut, syncFleet, uploadPhoto, photoUrl, inboxCounts, todayIso, plateKey, keepsOvernight, sendChat,
        callFunction, pushSupported, pushState, enablePush, disablePush, usage };
})();
