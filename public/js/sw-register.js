// Enregistrement du service worker + mise à jour forcée quand une
// nouvelle version prend le contrôle (rechargement unique).
if ('serviceWorker' in navigator) {
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloaded) return;
        reloaded = true;
        window.location.reload();
    });
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js')
            .then((registration) => registration.update())
            .catch((error) => console.log('Service worker non enregistré :', error));
    });
}
