const express = require('express');
const http = require('http');
const socketIo = require('socket.io');
const path = require('path');
const crypto = require('crypto');

const app = express();
const server = http.createServer(app);
const io = socketIo(server);

const PORT = process.env.PORT || 3000;
const SESSION_TTL_MS = 2 * 60 * 60 * 1000; // une session vide vit 2 h max

app.use(express.static(path.join(__dirname, 'public')));

app.get('/config.js', (req, res) => {
    const config = { SERVER_URL: process.env.PUBLIC_SERVER_URL || '' };
    res.type('application/javascript').send(`window.PORTER_CONFIG = ${JSON.stringify(config)};`);
});

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));
app.get('/monitor', (req, res) => res.sendFile(path.join(__dirname, 'public', 'monitor.html')));
app.get('/health', (req, res) => res.status(200).json({ status: 'ok', uptime: process.uptime() }));

// --- Sessions ---
// Chaque dashboard crée une session avec un code court. Le moniteur rejoint
// avec ce code (QR). Les notes ne circulent que dans la room de la session :
// sans code valide, impossible de recevoir ou d'envoyer des notes.
const sessions = new Map(); // code -> { code, createdAt, lastSeen, devices: Map, currentNote }

function makeCode() {
    const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sans caractères ambigus
    let code;
    do {
        code = Array.from(crypto.randomBytes(6), (b) => alphabet[b % alphabet.length]).join('');
    } while (sessions.has(code));
    return code;
}

function getOrCreateSession(code) {
    const wanted = typeof code === 'string' ? code.trim().toUpperCase() : '';
    if (wanted && sessions.has(wanted)) return sessions.get(wanted);
    const fresh = makeCode();
    const session = { code: fresh, createdAt: Date.now(), lastSeen: Date.now(), devices: new Map(), currentNote: null };
    sessions.set(fresh, session);
    return session;
}

function roomOf(code) { return 'session:' + code; }

function devicesPayload(session) {
    return Array.from(session.devices.values());
}

function broadcastDevices(session) {
    io.to(roomOf(session.code)).emit('devices-update', devicesPayload(session));
}

// Nettoyage périodique des sessions vides et anciennes
setInterval(() => {
    const now = Date.now();
    for (const [code, session] of sessions) {
        if (session.devices.size === 0 && now - session.lastSeen > SESSION_TTL_MS) sessions.delete(code);
    }
}, 10 * 60 * 1000).unref();

io.on('connection', (socket) => {
    // Le dashboard crée (ou reprend) sa session
    socket.on('create-session', (data = {}) => {
        const session = getOrCreateSession(data.code);
        socket.data.code = session.code;
        socket.data.role = 'dashboard';
        socket.join(roomOf(session.code));
        session.devices.set(socket.id, { id: socket.id, type: 'dashboard', name: data.name || 'Dashboard', connectedAt: new Date() });
        session.lastSeen = Date.now();
        socket.emit('session-created', { code: session.code });
        if (session.currentNote) socket.emit('note-update', session.currentNote);
        broadcastDevices(session);
    });

    // Le moniteur rejoint avec le code du dashboard
    socket.on('join-session', (data = {}) => {
        const code = typeof data.code === 'string' ? data.code.trim().toUpperCase() : '';
        const session = sessions.get(code);
        if (!session) {
            socket.emit('session-error', { message: 'Code de session introuvable. Vérifie le code affiché sur le dashboard.' });
            return;
        }
        socket.data.code = code;
        socket.data.role = 'monitor';
        socket.join(roomOf(code));
        session.devices.set(socket.id, { id: socket.id, type: 'monitor', name: data.name || 'Moniteur', connectedAt: new Date() });
        session.lastSeen = Date.now();
        socket.emit('session-joined', { code });
        broadcastDevices(session);
    });

    function mySession() {
        return socket.data.code ? sessions.get(socket.data.code) : null;
    }

    // Note attaquée (historique + portée) : moniteurs de la session uniquement
    socket.on('note-data', (data = {}) => {
        const session = mySession();
        if (!session || socket.data.role !== 'monitor') return;
        session.currentNote = {
            note: data.note || null,
            frequency: typeof data.frequency === 'number' ? data.frequency : null,
            cents: typeof data.cents === 'number' ? data.cents : 0,
            confidence: typeof data.confidence === 'number' ? data.confidence : null,
            timestamp: new Date()
        };
        session.lastSeen = Date.now();
        io.to(roomOf(session.code)).emit('note-update', session.currentNote);
    });

    // Flux continu pour l'accordeur (note tenue) : même isolation
    socket.on('tuner-data', (data = {}) => {
        const session = mySession();
        if (!session || socket.data.role !== 'monitor') return;
        io.to(roomOf(session.code)).emit('tuner-update', {
            note: data.note || null,
            frequency: typeof data.frequency === 'number' ? data.frequency : null,
            cents: typeof data.cents === 'number' ? data.cents : null,
            confidence: typeof data.confidence === 'number' ? data.confidence : null,
            level: typeof data.level === 'number' ? data.level : null
        });
    });

    // Commande démarrer/arrêter : uniquement aux moniteurs de la session
    socket.on('control-monitoring', (command) => {
        const session = mySession();
        if (!session || socket.data.role !== 'dashboard') return;
        for (const device of session.devices.values()) {
            if (device.type === 'monitor') io.to(device.id).emit('monitoring-control', command);
        }
    });

    socket.on('disconnect', () => {
        const session = mySession();
        if (!session) return;
        session.devices.delete(socket.id);
        session.lastSeen = Date.now();
        broadcastDevices(session);
    });
});

server.listen(PORT, () => {
    console.log(`Portée démarré sur http://localhost:${PORT}`);
    console.log(`Dashboard : http://localhost:${PORT}/  Moniteur : http://localhost:${PORT}/monitor`);
});
