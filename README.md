# Portée

Détecteur de notes de piano en deux écrans, en ligne sur https://port-e.onrender.com

- **Moniteur** (`/monitor`) : le téléphone posé près du piano écoute le micro, détecte la hauteur (YIN, autocorrélation en secours, validation des harmoniques, lissage médian) et envoie les notes en temps réel.
- **Dashboard** (`/`) : affiche la note en grand, la place sur la portée (clé de sol ou de fa), et sert d'accordeur sur note tenue.

## Fonctionnalités

- **Sessions avec code** : le dashboard crée un code, le QR code du moniteur le contient, les notes ne circulent que dans la session. Sans code, impossible de voir ou d'envoyer les notes des autres.
- **Mode accordeur** : détection continue sur note tenue, aiguille d'écart en cents, vert quand la note est juste (à 5 cents près), sur les deux écrans.
- **Retours micro honnêtes** : jauge de niveau d'entrée, indicateur de confiance, message clair si le micro est trop faible ou l'environnement trop bruyant.
- **Wake Lock et plein écran** sur le moniteur : l'écran du téléphone reste allumé pendant l'analyse.
- **Historique exportable** : les notes jouées en liste sur le dashboard, copie presse-papiers, export texte et export MIDI, bouton effacer.
- **Réglage du La de référence** (400–480 Hz, mémorisé sur le moniteur).
- **PWA** : installable, service worker réseau d'abord (les mises à jour arrivent sans réinstaller).

## Lancer en local

```bash
npm install
npm start
```

Puis ouvrir http://localhost:3000 (dashboard) et scanner le QR code avec le téléphone, ou ouvrir http://localhost:3000/monitor?code=XXXXXX avec le code affiché.

## Déploiement

Render, Web Service Node : build `npm install`, start `node server.js`, health check `/health`. Variable optionnelle `PUBLIC_SERVER_URL` (ex : `https://port-e.onrender.com`) pour forcer l'URL utilisée par les clients et le QR code ; sans elle, l'origine de la page est utilisée.

## Structure

```
server.js            Serveur Express + Socket.IO, sessions par code (rooms)
public/
  index.html         Dashboard
  monitor.html       Moniteur micro
  app.css            Style partagé « partition imprimée »
  js/dashboard.js    Portée VexFlow, accordeur, historique, exports
  js/monitor.js      Détection de hauteur, jauges, Wake Lock
  js/sw-register.js  Service worker et mise à jour forcée
  sw.js              Cache hors ligne, réseau d'abord
  manifest.json      PWA
  icons/             Icônes SVG (portée encre sur crème)
```

## Licence

MIT
