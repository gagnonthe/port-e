// Portée — dashboard : session, portée, accordeur, historique exportable
let socket;
let SERVER_URL;
let sessionCode = null;
let VF = null;
let simpleStaffMode = false;
let staffNotes = [];          // dernières notes affichées sur la portée
const MAX_NOTES_ON_STAFF = 8;
let history = [];             // { note, frequency, cents, at }
let lastTunerAt = 0;

document.addEventListener('DOMContentLoaded', () => {
    initSocket();
    initStaff();
    setupHistoryActions();
    document.getElementById('newSessionBtn').addEventListener('click', () => {
        sessionStorage.removeItem('PORTEE_CODE');
        socket.emit('create-session', { name: 'Dashboard' });
        showNotification('Nouveau code de session généré');
    });
});

function initSocket() {
    SERVER_URL = (window.PORTER_CONFIG && window.PORTER_CONFIG.SERVER_URL) || window.location.origin;
    socket = io(SERVER_URL, { transports: ['websocket', 'polling'] });

    socket.on('connect', () => {
        setStatus(true);
        socket.emit('create-session', { code: sessionStorage.getItem('PORTEE_CODE') || undefined, name: 'Dashboard' });
    });
    socket.on('disconnect', () => setStatus(false));

    socket.on('session-created', ({ code }) => {
        sessionCode = code;
        sessionStorage.setItem('PORTEE_CODE', code);
        document.getElementById('sessionCode').textContent = code;
        renderQr();
    });

    // Note attaquée : affichage + portée + historique
    socket.on('note-update', (data) => {
        if (!data || !data.note) return;
        updateNoteDisplay(data);
        staffNotes.push(data.note);
        if (staffNotes.length > MAX_NOTES_ON_STAFF) staffNotes.shift();
        renderStaff(staffNotes);
        history.push({ note: data.note, frequency: data.frequency, cents: data.cents, at: data.timestamp || new Date().toISOString() });
        renderHistory();
    });

    // Flux continu de l'accordeur (note tenue)
    socket.on('tuner-update', (data) => {
        lastTunerAt = Date.now();
        updateTuner(data);
    });

    socket.on('devices-update', renderDevices);
}

function setStatus(connected) {
    const badge = document.getElementById('device-status');
    badge.textContent = connected ? 'Connecté' : 'Déconnecté';
    badge.classList.toggle('online', connected);
    if (!connected) document.getElementById('tunerStatus').textContent = 'Connexion perdue';
}

function renderQr() {
    const url = SERVER_URL.replace(/\/$/, '') + '/monitor?code=' + encodeURIComponent(sessionCode);
    document.getElementById('monitorLink').textContent = url;
    const box = document.getElementById('qrCode');
    box.innerHTML = '';
    if (window.QRCode) {
        new QRCode(box, { text: url, width: 200, height: 200, colorDark: '#16130e', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M });
    } else {
        box.textContent = url;
    }
}

function fmtCents(cents) {
    return typeof cents === 'number' ? (cents > 0 ? '+' : '') + Math.round(cents) + ' cents' : '--';
}

function updateNoteDisplay(data) {
    document.getElementById('noteValue').textContent = data.note || '--';
    document.getElementById('freqValue').textContent = data.frequency ? data.frequency.toFixed(1) + ' Hz' : '--';
    document.getElementById('centsValue').textContent = fmtCents(data.cents);
    if (typeof data.confidence === 'number') {
        document.getElementById('confValue').textContent = Math.round(data.confidence * 100) + ' %';
    }
    moveNeedle(data.cents);
}

function updateTuner(data) {
    if (data.note) {
        document.getElementById('noteValue').textContent = data.note;
        document.getElementById('freqValue').textContent = data.frequency ? data.frequency.toFixed(1) + ' Hz' : '--';
        document.getElementById('centsValue').textContent = fmtCents(data.cents);
    }
    if (typeof data.confidence === 'number') {
        document.getElementById('confValue').textContent = Math.round(data.confidence * 100) + ' %';
    }
    if (typeof data.level === 'number') {
        const pct = Math.min(100, Math.round(data.level * 400));
        document.getElementById('levelFill').style.width = pct + '%';
        document.getElementById('levelValue').textContent = pct + ' %';
    }
    moveNeedle(data.cents);
}

function moveNeedle(cents) {
    const needle = document.getElementById('tunerNeedle');
    const status = document.getElementById('tunerStatus');
    const noteEl = document.getElementById('noteValue');
    if (typeof cents !== 'number' || !isFinite(cents)) {
        status.textContent = 'En attente d\'une note tenue';
        status.classList.remove('juste');
        needle.classList.remove('juste');
        noteEl.classList.remove('juste');
        return;
    }
    const clamped = Math.max(-50, Math.min(50, cents));
    needle.style.left = (50 + clamped) + '%';
    const juste = Math.abs(cents) <= 5;
    needle.classList.toggle('juste', juste);
    status.classList.toggle('juste', juste);
    noteEl.classList.toggle('juste', juste);
    status.textContent = juste ? 'Juste' : (cents < 0 ? 'Trop bas de ' + Math.abs(Math.round(cents)) + ' cents' : 'Trop haut de ' + Math.round(cents) + ' cents');
}

function renderDevices(devices) {
    const list = document.getElementById('devicesList');
    if (!devices || devices.length === 0) {
        list.innerHTML = '<p class="empty-state">Aucun appareil connecté</p>';
        return;
    }
    list.innerHTML = '';
    for (const device of devices) {
        const item = document.createElement('div');
        item.className = 'device-item';
        const name = document.createElement('span');
        name.textContent = device.name || 'Appareil';
        const type = document.createElement('span');
        type.className = 'device-type';
        type.textContent = device.type === 'monitor' ? 'Moniteur' : 'Dashboard';
        item.append(name, type);
        list.appendChild(item);
    }
}

// --- Historique exportable ---
function renderHistory() {
    const list = document.getElementById('historyList');
    document.getElementById('historyCount').textContent = history.length + (history.length > 1 ? ' notes' : ' note');
    if (history.length === 0) {
        list.innerHTML = '<p class="empty-state">Joue une note, elle apparaîtra ici.</p>';
        return;
    }
    list.innerHTML = '';
    for (const entry of history) {
        const chip = document.createElement('span');
        chip.className = 'history-note';
        chip.textContent = entry.note;
        chip.title = (entry.frequency ? entry.frequency.toFixed(1) + ' Hz, ' : '') + fmtCents(entry.cents);
        list.appendChild(chip);
    }
    list.lastChild.scrollIntoView({ block: 'nearest' });
}

function historyAsText() {
    const lines = history.map((e) => {
        const time = new Date(e.at).toLocaleTimeString('fr-FR');
        return `${time}\t${e.note}\t${e.frequency ? e.frequency.toFixed(1) + ' Hz' : ''}\t${fmtCents(e.cents)}`;
    });
    return 'Portée — notes jouées\n' + lines.join('\n') + '\n\nSuite : ' + history.map((e) => e.note).join(' ') + '\n';
}

function download(blob, filename) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

// MIDI format 0 minimal : une piste, notes de 480 ticks (noire à 120 bpm)
function historyAsMidi() {
    const bytes = [];
    const push = (...b) => bytes.push(...b);
    const pushStr = (s) => { for (const c of s) bytes.push(c.charCodeAt(0)); };
    const push32 = (n) => push((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
    const push16 = (n) => push((n >>> 8) & 255, n & 255);
    const vlq = (n) => {
        const parts = [n & 127];
        n >>= 7;
        while (n > 0) { parts.unshift((n & 127) | 128); n >>= 7; }
        return parts;
    };
    const track = [];
    const tpush = (...b) => track.push(...b);
    tpush(0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20); // tempo 500000 µs/noire
    for (const entry of history) {
        const midi = noteToMidi(entry.note);
        tpush(0x00, 0x90, midi, 0x64);              // note on
        tpush(...vlq(480), 0x80, midi, 0x40);       // note off après une noire
    }
    tpush(0x00, 0xff, 0x2f, 0x00);                  // fin de piste
    pushStr('MThd'); push32(6); push16(0); push16(1); push16(480);
    pushStr('MTrk'); push32(track.length); push(...track);
    return new Blob([new Uint8Array(bytes)], { type: 'audio/midi' });
}

function setupHistoryActions() {
    const guard = () => {
        if (history.length === 0) { showNotification('Aucune note à exporter pour l\'instant'); return false; }
        return true;
    };
    document.getElementById('copyHistoryBtn').addEventListener('click', async () => {
        if (!guard()) return;
        try {
            await navigator.clipboard.writeText(historyAsText());
            showNotification('Historique copié');
        } catch {
            showNotification('Copie impossible dans ce navigateur, utilise l\'export .txt');
        }
    });
    document.getElementById('exportTxtBtn').addEventListener('click', () => {
        if (guard()) download(new Blob([historyAsText()], { type: 'text/plain;charset=utf-8' }), 'portee-notes.txt');
    });
    document.getElementById('exportMidiBtn').addEventListener('click', () => {
        if (guard()) download(historyAsMidi(), 'portee-notes.mid');
    });
    document.getElementById('clearHistoryBtn').addEventListener('click', () => {
        history = [];
        staffNotes = [];
        renderHistory();
        renderStaff(staffNotes);
        showNotification('Historique effacé');
    });
}

// --- Portée (VexFlow, repli SVG maison) ---
function initStaff() {
    let tries = 0;
    const attempt = () => {
        if (window.Vex && window.Vex.Flow) {
            VF = window.Vex.Flow;
            renderStaff(staffNotes);
        } else if (++tries > 20) {
            simpleStaffMode = true;
            renderStaff(staffNotes);
        } else {
            setTimeout(attempt, 500);
        }
    };
    document.getElementById('staff').innerHTML = '<p class="empty-state">Chargement de la portée…</p>';
    attempt();
}

function renderStaff(notes) {
    if (simpleStaffMode || !VF) renderSimpleStaff(notes);
    else renderVexStaff(notes);
}

function noteToMidi(noteStr) {
    const m = /^([A-G])(#?)(-?\d+)$/.exec(noteStr || '');
    if (!m) return 60;
    const semis = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, A: 9, 'A#': 10, B: 11 };
    return 12 * (parseInt(m[3], 10) + 1) + (semis[m[1] + m[2]] ?? 0);
}
function chooseClef(noteStr) { return noteToMidi(noteStr) >= 60 ? 'treble' : 'bass'; }
function toVFKey(noteStr) {
    const m = /^([A-G])(#?)(-?\d+)$/.exec(noteStr || '');
    return m ? `${m[1].toLowerCase()}${m[2]}/${m[3]}` : 'c/4';
}

function renderVexStaff(notes) {
    const container = document.getElementById('staff');
    container.innerHTML = '';
    const width = 600, height = 220, padding = 20;
    const renderer = new VF.Renderer(container, VF.Renderer.Backends.SVG);
    renderer.resize(width, height);
    const context = renderer.getContext();
    const treble = new VF.Stave(padding, padding, width - padding * 2);
    treble.addClef('treble'); treble.setContext(context).draw();
    const bass = new VF.Stave(padding, padding + 90, width - padding * 2);
    bass.addClef('bass'); bass.setContext(context).draw();
    for (const type of [VF.StaveConnector.type.BRACE, VF.StaveConnector.type.SINGLE_LEFT, VF.StaveConnector.type.SINGLE_RIGHT]) {
        const c = new VF.StaveConnector(treble, bass);
        c.setType(type); c.setContext(context).draw();
    }
    const byClef = { treble: [], bass: [] };
    for (const noteStr of notes) {
        const clef = chooseClef(noteStr);
        const note = new VF.StaveNote({ clef, keys: [toVFKey(noteStr)], duration: 'q' });
        if (/#/.test(noteStr)) note.addAccidental(0, new VF.Accidental('#'));
        byClef[clef].push(note);
    }
    for (const [clef, stave] of [['treble', treble], ['bass', bass]]) {
        const list = byClef[clef];
        if (!list.length) continue;
        const voice = new VF.Voice({ num_beats: list.length, beat_value: 4 });
        voice.addTickables(list);
        new VF.Formatter().joinVoices([voice]).format([voice], width - padding * 2 - 60);
        voice.draw(context, stave);
    }
}

const SVG_NS = 'http://www.w3.org/2000/svg';
function svgLine(svg, x1, y1, x2, y2, w = 1) {
    const l = document.createElementNS(SVG_NS, 'line');
    l.setAttribute('x1', x1); l.setAttribute('y1', y1);
    l.setAttribute('x2', x2); l.setAttribute('y2', y2);
    l.setAttribute('stroke', '#16130e'); l.setAttribute('stroke-width', w);
    svg.appendChild(l);
}
function diatonicIndex(letter, octave) { return 7 * octave + { C: 0, D: 1, E: 2, F: 3, G: 4, A: 5, B: 6 }[letter]; }
function diatonicFromMidi(midi) {
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    return diatonicIndex(names[midi % 12].replace('#', ''), Math.floor(midi / 12) - 1);
}

function renderSimpleStaff(notes) {
    const container = document.getElementById('staff');
    container.innerHTML = '';
    const width = 600, height = 220, padding = 20, spacing = 12;
    const trebleTop = padding, bassTop = padding + 90;
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    for (const top of [trebleTop, bassTop]) {
        for (let i = 0; i < 5; i++) svgLine(svg, padding, top + i * spacing, width - padding, top + i * spacing);
        svgLine(svg, padding, top, padding, top + spacing * 4, 2);
        svgLine(svg, width - padding, top, width - padding, top + spacing * 4, 2);
    }
    svgLine(svg, padding - 6, trebleTop, padding - 6, bassTop + spacing * 4, 2);
    for (const [top, glyph, size] of [[trebleTop, '𝄞', 48], [bassTop, '𝄢', 36]]) {
        const t = document.createElementNS(SVG_NS, 'text');
        t.setAttribute('x', padding + 8); t.setAttribute('y', top + 40);
        t.setAttribute('font-size', size); t.setAttribute('fill', '#16130e');
        t.textContent = glyph;
        svg.appendChild(t);
    }
    const noteSpacing = Math.min(60, (width - padding * 2 - 80) / Math.max(1, notes.length));
    notes.forEach((noteStr, index) => {
        const clef = chooseClef(noteStr);
        const ref = clef === 'treble' ? diatonicIndex('E', 4) : diatonicIndex('G', 2);
        const step = diatonicFromMidi(noteToMidi(noteStr)) - ref;
        const bottomY = (clef === 'treble' ? trebleTop : bassTop) + spacing * 4;
        const cx = padding + 60 + index * noteSpacing;
        const cy = bottomY - step * (spacing / 2);
        for (let s = 10; s <= step; s += 2) svgLine(svg, cx - 12, bottomY - s * spacing / 2, cx + 12, bottomY - s * spacing / 2, 1.5);
        for (let s = -2; s >= step; s -= 2) svgLine(svg, cx - 12, bottomY - s * spacing / 2, cx + 12, bottomY - s * spacing / 2, 1.5);
        if (/#/.test(noteStr)) {
            const t = document.createElementNS(SVG_NS, 'text');
            t.setAttribute('x', cx - 18); t.setAttribute('y', cy + 5);
            t.setAttribute('font-size', 15); t.setAttribute('fill', '#16130e');
            t.textContent = '#';
            svg.appendChild(t);
        }
        const head = document.createElementNS(SVG_NS, 'ellipse');
        head.setAttribute('cx', cx); head.setAttribute('cy', cy);
        head.setAttribute('rx', 7); head.setAttribute('ry', 5);
        head.setAttribute('class', 'note-head note-anim');
        svg.appendChild(head);
        const stemUp = clef === 'bass' || step < 4;
        svgLine(svg, stemUp ? cx + 7 : cx - 7, cy, stemUp ? cx + 7 : cx - 7, stemUp ? cy - 30 : cy + 30, 2);
    });
    container.appendChild(svg);
}

let notificationTimer;
function showNotification(message) {
    const el = document.getElementById('notification');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(notificationTimer);
    notificationTimer = setTimeout(() => el.classList.remove('show'), 3000);
}
