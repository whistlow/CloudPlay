// CloudPlay for iPhone: stands in for the Android app's native bridge (window.CloudPlayNative),
// so cloudplay.js runs unchanged. Calls go to the app through a WebKit message handler.
// There is no native controller bridge on iPhone (no padVersion/padState), so cloudplay.js uses
// WebKit's own Gamepad API for controllers.
(function () {
  if (window.top !== window || window.CloudPlayNative) return;
  if (!/(^|\.)xbox\.com$/.test(location.hostname)) return;
  // Xbox only lets iPhones play from a Home Screen web app ("Add to Home Screen to play").
  // This app is the same kind of full-screen web view, so tell the page that's where it is.
  try { Object.defineProperty(window.navigator, 'standalone', { get: function () { return true; }, configurable: true }); } catch (e) {}
  try {
    var mm = window.matchMedia;
    if (mm) window.matchMedia = function (q) {
      var r = mm.call(window, q);
      var m = /display-mode\s*:\s*(standalone|browser)/i.exec(String(q));
      if (m) { try { Object.defineProperty(r, 'matches', { value: m[1].toLowerCase() === 'standalone', configurable: true }); } catch (e) {} }
      return r;
    };
  } catch (e) {}
  function post(m) {
    try { window.webkit.messageHandlers.cp.postMessage(m); } catch (e) {}
  }
  var api = {
    debug: function (tag, msg) { post({ k: 'log', t: String(tag), m: String(msg) }); },
    setPrefTyped: function (key, value, type) { post({ k: 'pref', key: String(key), value: String(value), type: String(type || 's') }); },
    setPref: function (key, value) { post({ k: 'pref', key: String(key), value: String(value), type: 's' }); },
    setClarity: function (preset) { post({ k: 'clarity', v: String(preset) }); },
    setRegions: function (json) { post({ k: 'regions', v: String(json) }); },
    saveTouchLayout: function (json) { post({ k: 'pref', key: 'touch_layout', value: String(json), type: 's' }); },
    setStreaming: function (on) { post({ k: 'streaming', v: !!on }); },
    setHeaderButton: function (present) { post({ k: 'header', v: !!present }); },
    openSettings: function () { post({ k: 'settings' }); },
    openDebug: function () { post({ k: 'debug' }); },
    openMenu: function () { post({ k: 'settings' }); },
    exitApp: function () { post({ k: 'exit' }); },
    pageReady: function () { post({ k: 'ready' }); },
    // Rumble isn't available to web pages on iPhone.
    rumble: function () {},
    stopRumble: function () {}
  };
  try { Object.defineProperty(window, 'CloudPlayNative', { value: api, configurable: false, writable: false }); } catch (e) { window.CloudPlayNative = api; }
})();
