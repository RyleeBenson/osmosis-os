// The app moved from solutions.serviceroad.ca to app.serviceroad.ca (2026-12-17). An old link or bookmark opened in a browser
// tab goes to the same page there. The Mac and Windows app, and a copy installed on a phone, stay where they are signed in.
const installed = '__SR_DESKTOP__' in window || '__TAURI_INTERNALS__' in window || matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true;
if (location.hostname === 'solutions.serviceroad.ca' && !installed) location.replace(`https://app.serviceroad.ca${location.pathname}${location.search}${location.hash}`);
export {};
