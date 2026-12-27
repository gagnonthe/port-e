// Portée — moniteur : micro, détection YIN + autocorrélation, accordeur continu
let socket;
let SERVER_URL;
let sessionCode = null;
let audioContext, analyser, microphone, stream, dataArray;
let isMonitoring = false;
let animationId, pitchInterval;
let wakeLock = null;
let freqHistory = [];
const FREQ_HISTORY_SIZE = 5;
let lastEnergy = 0;
let lastAttackAt = 0;
let noisySince = 0;
const PIANO_MIN_FREQ = 27.5;  // La0
const PIANO_MAX_FREQ = 4186;  // Do8

document.addEventListener('DOMContentLoaded', () => {
    initSocket();
    initVisualizer();
    initA4Controls();
    document.getElementById('monitorButton').addEventListener('click', toggleMonitoring);
    document.getElementById('joinBtn').addEventListener('click', joinFromInput);
    document.getElementById('fullscreenBtn').addEventListener('click', toggleFullscreen);
    const codeParam = new URLSearchParams(location.search).get('code');
    if (codeParam) document.getElementById('codeInput').value = codeParam.toUpperCase();
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && isMonitoring) requestWakeLock();
    });
});

function initSocket() {
    SERVER_URL = (window.PORTER_CONFIG && window.PORTER_CONFIG.SERVER_URL) || window.location.origin;
    socket = io(SERVER_URL, { transports: ['websocket', 'polling'] });

    socket.on('connect', () => {
        setStatus(true);
        const code = document.getElementById('codeInput').value.trim().toUpperCase();
        if (code) socket.emit('join-session', { code, name: 'Moniteur' });
    });
    socket.on('disconnect', () => {
        setStatus(false);
        showNotification('Connexion perdue');
    });
    socket.on('session-joined', ({ code }) => {
        sessionCode = code;
        document.getElementById('joinText').textContent = 'Session ' + code + ' rejointe. Les notes partent vers ce dashboard uniquement.';
        showNotification('Session ' + code + ' rejointe');
    });
    socket.on('session-error', ({ message }) => {
        sessionCode = null;
        document.getElementById('joinText').textContent = message;
        showNotification(message);
    });
    socket.on('monitoring-control', (command) => {
        if (command === 'start' && !isMonitoring) startMonitoring();
        else if (command === 'stop' && isMonitoring) stopMonitoring();
    });
}

function joinFromInput() {
    const code = document.getElementById('codeInput').value.trim().toUpperCase();
    if (code.length < 4) { showNotification('Entre le code affiché sur le dashboard'); return; }
    socket.emit('join-session', { code, name: 'Moniteur' });
}

function setStatus(connected) {
    const badge = document.getElementById('monitorStatus');
    if (isMonitoring) return;
    badge.textContent = connected ? 'Connecté' : 'Déconnecté';
    badge.classList.toggle('online', connected);
}

function initVisualizer() {
    const visualizer = document.getElementById('audioVisualizer');
    for (let i = 0; i < 32; i++) {
        const bar = document.createElement('div');
        bar.className = 'visualizer-bar';
        visualizer.appendChild(bar);
    }
}

function initA4Controls() {
    const render = () => { document.getElementById('a4Value').textContent = getA4Freq(); };
    render();
    const step = (delta) => {
        const next = Math.max(400, Math.min(480, Math.round(getA4Freq() + delta)));
        localStorage.setItem('A4_TUNING', String(next));
        render();
    };
    document.getElementById('a4Down').addEventListener('click', () => step(-1));
    document.getElementById('a4Up').addEventListener('click', () => step(1));
}

function getA4Freq() {
    const v = Number(localStorage.getItem('A4_TUNING'));
    return v && isFinite(v) && v > 400 && v < 480 ? v : 440;
}

async function toggleFullscreen() {
    try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
    } catch {
        showNotification('Plein écran non disponible sur cet appareil');
    }
}

async function requestWakeLock() {
    try {
        if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
    } catch { /* refusé ou non supporté : l'analyse continue quand même */ }
}

async function releaseWakeLock() {
    try { if (wakeLock) await wakeLock.release(); } catch { /* déjà libéré */ }
    wakeLock = null;
}

function toggleMonitoring() {
    if (isMonitoring) stopMonitoring();
    else startMonitoring();
}

async function startMonitoring() {
    try {
        stream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 }
        });
        audioContext = new (window.AudioContext || window.webkitAudioContext)();
        analyser = audioContext.createAnalyser();
        analyser.fftSize = 4096;
        microphone = audioContext.createMediaStreamSource(stream);

        const highpass = audioContext.createBiquadFilter();
        highpass.type = 'highpass'; highpass.frequency.value = 20;
        const notch50 = audioContext.createBiquadFilter();
        notch50.type = 'notch'; notch50.frequency.value = 50; notch50.Q.value = 30;
        const pianoBand = audioContext.createBiquadFilter();
        pianoBand.type = 'bandpass'; pianoBand.frequency.value = 2000; pianoBand.Q.value = 0.3;
        const lowpass = audioContext.createBiquadFilter();
        lowpass.type = 'lowpass'; lowpass.frequency.value = 4200;

        microphone.connect(highpass);
        highpass.connect(notch50);
        notch50.connect(pianoBand);
        pianoBand.connect(lowpass);
        lowpass.connect(analyser);

        dataArray = new Uint8Array(analyser.frequencyBinCount);
        lastEnergy = 0;
        freqHistory = [];
        isMonitoring = true;
        updateMonitorUI(true);
        requestWakeLock();
        startPitchDetection();
        visualize();
        setMicMessage('Analyse en cours. Joue une note, puis tiens-la pour accorder.', true);
        if (!sessionCode) showNotification('Sans code de session, les notes restent sur cet écran');
    } catch (error) {
        console.error('Accès micro refusé', error);
        document.getElementById('permissionNotice').classList.remove('hidden');
        showNotification('Accès au microphone refusé');
    }
}

function stopMonitoring() {
    isMonitoring = false;
    if (pitchInterval) clearInterval(pitchInterval);
    if (animationId) cancelAnimationFrame(animationId);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    if (audioContext) audioContext.close();
    releaseWakeLock();
    updateMonitorUI(false);
    setGauges(0, null);
    setMicMessage('Analyse arrêtée.', true);
}

function updateMonitorUI(active) {
    const button = document.getElementById('monitorButton');
    const badge = document.getElementById('monitorStatus');
    button.textContent = active ? 'Arrêter' : 'Démarrer';
    button.classList.toggle('stop', active);
    document.getElementById('controlLabel').textContent = active
        ? 'L\'écran reste allumé pendant l\'analyse.'
        : 'Pose le téléphone près du piano, dans une pièce calme.';
    document.getElementById('visualizerSection').classList.toggle('hidden', !active);
    badge.textContent = active ? 'En cours' : (socket && socket.connected ? 'Connecté' : 'Déconnecté');
    badge.classList.toggle('recording', active);
    badge.classList.toggle('online', !active && !!(socket && socket.connected));
}

function setGauges(level, confidence) {
    const pct = Math.min(100, Math.round((level || 0) * 400));
    document.getElementById('levelFill').style.width = pct + '%';
    document.getElementById('levelValue').textContent = pct + ' %';
    if (typeof confidence === 'number') {
        const c = Math.round(confidence * 100);
        document.getElementById('confFill').style.width = c + '%';
        document.getElementById('confValue').textContent = c + ' %';
    }
}

function setMicMessage(text, ok) {
    const el = document.getElementById('micMessage');
    el.textContent = text;
    el.classList.toggle('ok', !!ok);
}

// Détection continue : l'attaque envoie la note (historique/portée),
// le flux continu alimente l'accordeur sur note tenue.
function startPitchDetection() {
    const timeBuffer = new Float32Array(analyser.fftSize);
    const freqBuffer = new Uint8Array(analyser.frequencyBinCount);

    pitchInterval = setInterval(() => {
        if (!isMonitoring) return;
        analyser.getFloatTimeDomainData(timeBuffer);
        analyser.getByteFrequencyData(freqBuffer);

        let energy = 0;
        for (let i = 0; i < timeBuffer.length; i++) energy += timeBuffer[i] * timeBuffer[i];
        energy = Math.sqrt(energy / timeBuffer.length);
        const isAttack = energy - lastEnergy > 0.02 && energy > 0.02;
        lastEnergy = energy;

        let result = detectPitchYIN(timeBuffer, audioContext.sampleRate);
        let freq = result && result.freq;
        let prob = result && result.probability;
        if ((!freq || !isFinite(freq))) {
            const ac = detectPitchAutocorr(timeBuffer, audioContext.sampleRate);
            if (ac && ac.freq) { freq = ac.freq; prob = Math.max(prob || 0, ac.probability || 0.6); }
        }

        const inRange = freq && isFinite(freq) && freq >= PIANO_MIN_FREQ && freq <= PIANO_MAX_FREQ;
        const confident = inRange && (prob || 0) >= 0.65 && validatePianoHarmonics(freq, freqBuffer, audioContext.sampleRate);

        setGauges(energy, inRange ? (prob || 0) : 0);
        updateMicAdvice(energy, confident);

        if (!confident) {
            if (sessionCode) socket.emit('tuner-data', { note: null, cents: null, confidence: inRange ? prob : 0, level: energy });
            moveNeedle(null);
            return;
        }

        freqHistory.push(freq);
        if (freqHistory.length > FREQ_HISTORY_SIZE) freqHistory.shift();
        const noteInfo = frequencyToNote(median(freqHistory));
        noteInfo.confidence = prob;

        updateNoteLocal(noteInfo);
        moveNeedle(noteInfo.cents);
        if (sessionCode) {
            socket.emit('tuner-data', { ...noteInfo, level: energy });
            const now = Date.now();
            if (isAttack && now - lastAttackAt > 250) {
                lastAttackAt = now;
                socket.emit('note-data', noteInfo);
                addNoteToLog(noteInfo);
            }
        } else if (isAttack) {
            addNoteToLog(noteInfo);
        }
    }, 130);
}

function updateMicAdvice(energy, confident) {
    const now = Date.now();
    if (confident) {
        noisySince = 0;
        setMicMessage('Note détectée. Tiens-la pour vérifier l\'accord.', true);
    } else if (energy < 0.008) {
        noisySince = 0;
        setMicMessage('Micro très faible : rapproche le téléphone du piano ou joue plus fort.', false);
    } else if (energy > 0.03) {
        if (!noisySince) noisySince = now;
        if (now - noisySince > 2500) {
            setMicMessage('Beaucoup de son mais aucune note claire : environnement trop bruyant, ou plusieurs notes à la fois. Essaie une seule note, pièce calme.', false);
        }
    } else {
        noisySince = 0;
        setMicMessage('En écoute… joue une note.', true);
    }
}

function moveNeedle(cents) {
    const needle = document.getElementById('tunerNeedle');
    const status = document.getElementById('tunerStatus');
    const noteEl = document.getElementById('currentNote');
    if (typeof cents !== 'number' || !isFinite(cents)) {
        status.textContent = 'Tiens une note pour accorder';
        status.classList.remove('juste');
        needle.classList.remove('juste');
        noteEl.classList.remove('juste');
        return;
    }
    needle.style.left = (50 + Math.max(-50, Math.min(50, cents))) + '%';
    const juste = Math.abs(cents) <= 5;
    needle.classList.toggle('juste', juste);
    status.classList.toggle('juste', juste);
    noteEl.classList.toggle('juste', juste);
    status.textContent = juste ? 'Juste' : (cents < 0 ? 'Trop bas de ' + Math.abs(Math.round(cents)) + ' cents' : 'Trop haut de ' + Math.round(cents) + ' cents');
}

// --- Détection de hauteur (inchangée dans son principe) ---
function detectPitchYIN(timeDomain, sampleRate) {
    const bufferSize = timeDomain.length;
    const yinBuffer = new Float32Array(bufferSize / 2);
    for (let tau = 1; tau < yinBuffer.length; tau++) {
        let sum = 0;
        for (let i = 0; i < yinBuffer.length; i++) {
            const delta = timeDomain[i] - timeDomain[i + tau];
            sum += delta * delta;
        }
        yinBuffer[tau] = sum;
    }
    yinBuffer[0] = 1;
    let runningSum = 0;
    for (let tau = 1; tau < yinBuffer.length; tau++) {
        runningSum += yinBuffer[tau];
        yinBuffer[tau] = yinBuffer[tau] * tau / runningSum;
    }
    const threshold = 0.15;
    let tauEstimate = -1;
    for (let tau = 2; tau < yinBuffer.length; tau++) {
        if (yinBuffer[tau] < threshold) {
            while (tau + 1 < yinBuffer.length && yinBuffer[tau + 1] < yinBuffer[tau]) tau++;
            tauEstimate = tau;
            break;
        }
    }
    if (tauEstimate === -1) return { freq: null, probability: 0 };
    const x0 = yinBuffer[tauEstimate - 1], x1 = yinBuffer[tauEstimate], x2 = yinBuffer[tauEstimate + 1];
    const betterTau = tauEstimate + (x2 - x0) / (2 * (2 * x1 - x2 - x0));
    let rms = 0;
    for (let i = 0; i < bufferSize; i++) rms += timeDomain[i] * timeDomain[i];
    rms = Math.sqrt(rms / bufferSize);
    if (rms < 0.005) return { freq: null, probability: 0 };
    return { freq: sampleRate / betterTau, probability: 1 - x1 };
}

function detectPitchAutocorr(buffer, sampleRate) {
    const size = buffer.length;
    let rms = 0;
    for (let i = 0; i < size; i++) rms += buffer[i] * buffer[i];
    rms = Math.sqrt(rms / size);
    if (rms < 0.005) return { freq: null, probability: 0 };
    const autocorr = new Float32Array(size);
    for (let lag = 0; lag < size; lag++) {
        let sum = 0;
        for (let i = 0; i < size - lag; i++) sum += buffer[i] * buffer[i + lag];
        autocorr[lag] = sum;
    }
    let d = 0;
    while (d < size - 1 && autocorr[d] > autocorr[d + 1]) d++;
    let maxPos = d, maxVal = -Infinity;
    for (let i = d; i < size; i++) {
        if (autocorr[i] > maxVal) { maxVal = autocorr[i]; maxPos = i; }
    }
    if (!isFinite(maxPos) || maxPos <= 1) return { freq: null, probability: 0 };
    const x0 = autocorr[maxPos - 1] || 0, x1 = autocorr[maxPos], x2 = autocorr[maxPos + 1] || 0;
    const shift = (x2 - x0) / (2 * (2 * x1 - x2 - x0));
    const freq = sampleRate / (maxPos + shift);
    if (!isFinite(freq)) return { freq: null, probability: 0 };
    return { freq, probability: 0.6 };
}

function validatePianoHarmonics(freq, frequencyData, sampleRate) {
    const binCount = frequencyData.length;
    const binWidth = sampleRate / (2 * binCount);
    const at = (f) => {
        const bin = Math.round(f / binWidth);
        return bin >= 0 && bin < binCount ? frequencyData[bin] : 0;
    };
    const fundamental = at(freq);
    return fundamental > 30 && (at(freq * 2) > fundamental * 0.3 || at(freq * 3) > fundamental * 0.2);
}

function frequencyToNote(frequency) {
    const noteNumber = 12 * Math.log2(frequency / getA4Freq()) + 69;
    const nearest = Math.round(noteNumber);
    const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
    return {
        note: names[(nearest + 1200) % 12] + (Math.floor(nearest / 12) - 1),
        frequency,
        cents: 100 * (noteNumber - nearest)
    };
}

function median(arr) {
    const a = [...arr].sort((x, y) => x - y);
    const mid = Math.floor(a.length / 2);
    return a.length % 2 ? a[mid] : (a[mid - 1] + a[mid]) / 2;
}

function visualize() {
    if (!isMonitoring) return;
    animationId = requestAnimationFrame(visualize);
    analyser.getByteFrequencyData(dataArray);
    const bars = document.querySelectorAll('.visualizer-bar');
    const step = Math.floor(dataArray.length / bars.length);
    bars.forEach((bar, index) => {
        bar.style.height = Math.max(2, (dataArray[index * step] / 255) * 100) + '%';
    });
}

function updateNoteLocal(noteInfo) {
    document.getElementById('currentNote').textContent = noteInfo.note || '--';
    document.getElementById('currentFreq').textContent = noteInfo.frequency ? noteInfo.frequency.toFixed(1) + ' Hz' : '--';
    document.getElementById('currentCents').textContent = typeof noteInfo.cents === 'number'
        ? (noteInfo.cents > 0 ? '+' : '') + Math.round(noteInfo.cents) + ' cents' : '--';
}

function addNoteToLog(noteInfo) {
    const log = document.getElementById('analysisLog');
    if (log.querySelector('.empty-state')) log.innerHTML = '';
    const entry = document.createElement('div');
    entry.className = 'log-entry';
    entry.textContent = `${new Date().toLocaleTimeString('fr-FR')} — ${noteInfo.note} (${noteInfo.frequency.toFixed(1)} Hz, ${noteInfo.cents > 0 ? '+' : ''}${Math.round(noteInfo.cents)} cents)`;
    log.insertBefore(entry, log.firstChild);
    while (log.children.length > 12) log.removeChild(log.lastChild);
}

let notificationTimer;
function showNotification(message) {
    const el = document.getElementById('notification');
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(notificationTimer);
    notificationTimer = setTimeout(() => el.classList.remove('show'), 3500);
}
