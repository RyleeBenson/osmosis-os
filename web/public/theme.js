// v3 Carbon: Paper by default, Night if the person picked it in Settings. Runs before paint so there is no flash.
try { if (localStorage.getItem('theme') === 'night') { document.documentElement.dataset.theme = 'night'; var m = document.querySelector('meta[name=theme-color]'); if (m) m.content = '#090B1A'; } } catch (e) {}
// Glass off in Settings: solid surfaces, no blur (glass.css). Set before paint for the same reason.
try { if (localStorage.getItem('glass') === 'off') document.documentElement.dataset.glass = 'off'; } catch (e) {}
// The app's own files didn't arrive (a dropped connection, a new version going out): load once more, then say so. Never a blank window.
addEventListener('error', function (e) {
  var t = e.target, u = t && (t.src || t.href), root = document.getElementById('root');
  if (!u || !/\/assets\/[^?]+\.(js|css)/.test(u) || (root && root.childElementCount) || document.getElementById('sr-stuck')) return;
  var last = 0; try { last = +sessionStorage.getItem('sr-reloaded') || 0; sessionStorage.setItem('sr-reloaded', String(Date.now())); } catch (x) { last = Date.now(); }
  if (Date.now() - last > 60000) { location.reload(); return; }
  var show = function () {
    if (document.getElementById('sr-stuck')) return;
    var night = document.documentElement.dataset.theme === 'night', box = document.createElement('div'), p = document.createElement('p'), b = document.createElement('button');
    box.id = 'sr-stuck'; box.setAttribute('role', 'alert');
    box.style.cssText = 'position:fixed;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:16px;padding:24px;text-align:center;font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",system-ui,sans-serif;background:' + (night ? '#090B1A;color:#EEF0FA' : '#F1F3F8;color:#0C1238');
    p.style.margin = '0'; p.textContent = 'OSMOSIS didn’t finish loading. Check the connection and try again.';
    b.type = 'button'; b.textContent = 'Try again'; b.style.cssText = 'font:inherit;font-weight:600;border:0;border-radius:999px;padding:10px 20px;cursor:pointer;background:' + (night ? '#9DA9FF;color:#0C1238' : '#1B2FC4;color:#FFFFFF');
    b.onclick = function () { location.reload(); };
    box.append(p, b); document.body.append(box); b.focus();
  };
  if (document.body) show(); else addEventListener('DOMContentLoaded', show);
}, true);
