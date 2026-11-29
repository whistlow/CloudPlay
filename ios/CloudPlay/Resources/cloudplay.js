// CloudPlay page script. Runs at document start on xbox.com and applies the app's settings.
// window.__CP_CFG is prepended by the app.
// The app always loads Xbox fresh: the site's offline copy (a service worker) can get stuck and
// stop the page from starting on every launch after the first. Sites treat this as a browser
// without offline support, and any copy already saved is removed.
(function () {
  try {
    var sw = navigator.serviceWorker;
    if (!sw) return;
    delete Navigator.prototype.serviceWorker;
    sw.getRegistrations().then(function (list) {
      list.forEach(function (r) { r.unregister(); });
    }).catch(function () {});
  } catch (e) {}
})();
(function () {
  if (window.__cpInstalled || window.top !== window) return; // main page only
  if (!/(^|\.)xbox\.com$/.test(location.hostname)) return;
  window.__cpInstalled = true;

  var C = window.__CP_CFG || {};
  // Debug log. A tag starting with ! marks a problem. Private details are removed by the app.
  function cpLog(tag, msg) {
    try { var n = window.CloudPlayNative; if (n && n.debug) n.debug(String(tag), String(msg).slice(0, 300)); } catch (e) {}
  }
  window.addEventListener('error', function (e) {
    if (e.message) cpLog('!js', e.message + ' @ ' + String(e.filename || '').split('/').pop() + ':' + e.lineno);
  }, true);
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason; cpLog('js', 'unhandled: ' + ((r && r.message) || r));
  });
  // Every time the app starts (including the first start after installing), the quality settings
  // go to their maximum. Changes made afterwards last until the app is closed: the mark below is
  // kept while the app stays open, so reloading a page never undoes them.
  (function () {
    try {
      if (sessionStorage.getItem('cp.maxedLaunch')) return;
      sessionStorage.setItem('cp.maxedLaunch', '1');
    } catch (e) { return; }
    var MAX = [['resolution', 'resolution', '1080p_hq', 's'], ['codec', 'codec', 'h264_high', 's'], ['max_bitrate', 'maxBitrate', 0, 's'],
      ['latency_mode', 'latencyMode', 'balanced', 's'], ['low_latency', 'lowLatency', false, 'b'], ['frame_gen', 'frameGen', 'motion', 's'],
      ['clarity_preset', 'clarityPreset', 'high', 's'], ['remote_play_mode', 'remotePlayMode', 'auto', 's'], ['rp_resolution', 'rpResolution', '1080p_hq', 's'],
      ['rp_upscaler', 'rpUpscaler', 'fsr', 's'], ['rp_buffer', 'rpBuffer', 'slight', 's'], ['rp_sharpen', 'rpSharpen', 'high', 's'], ['max_refresh', null, true, 'b'], ['wifi_low_latency', null, true, 'b']];
    var n = window.CloudPlayNative;
    MAX.forEach(function (m) {
      if (m[1]) C[m[1]] = m[2];
      try { if (n && n.setPrefTyped) n.setPrefTyped(m[0], String(m[2]), m[3]); } catch (e) {}
    });
    // What the High clarity preset means, so the very first picture already uses it.
    C.clarityAlgo = 'sharpen'; C.sharpness = 7; C.saturation = 108; C.contrast = 108; C.brightness = 100;
    cpLog('app', 'settings set to maximum for this launch');
  })();
  // With the Better xCloud engine on, it handles stream quality, region, stats and its own
  // touch layouts, so CloudPlay leaves those alone and only adds rumble, clarity and overlays.
  var BX = C.engine === 'betterxcloud';
  // Remote Play: "standard" connects exactly like the Xbox website (works on any network);
  // "direct" adds the console's home addresses for a faster link on the same Wi-Fi.
  // Remote Play connection: "auto" (default) adds your console's direct addresses next to
  // Xbox's own routes, so it connects straight to the console when it can (home Wi-Fi, or
  // directly over the internet) and through Xbox's relay when it can't. "standard" leaves
  // the connection exactly as the Xbox website makes it. (Older "direct" = auto.)
  // If a console refuses the enhanced connection the app steps back by itself: 0 = as set in
  // Settings, 1 = standard 1080p instead of HQ, 2 = exactly what the Xbox website sends.
  // What worked is remembered for a week so later launches connect first time.
  var rpLevel = 0, rpConnected = false, rpFailing = false;
  (function () {
    try {
      var step = JSON.parse(sessionStorage.getItem('cp.rpStep') || 'null');
      var works = JSON.parse(localStorage.getItem('cp.rpWorks') || 'null');
      rpLevel = Math.max(step && Date.now() - step.t < 120000 ? step.level : 0,
        works && Date.now() - works.t < 604800000 ? works.level : 0);
    } catch (e) {}
  })();
  function rpMode() { return rpLevel >= 2 || C.remotePlayMode === 'standard' ? 'standard' : 'auto'; }
  function rpNotice(text, sticky) {
    var old = document.getElementById('cp-rp-notice'); if (old) old.remove();
    var n = document.createElement('div');
    n.id = 'cp-rp-notice'; n.textContent = text;
    n.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:2147483647;max-width:88vw;' +
      'padding:10px 16px;border-radius:12px;color:#fff;font:600 14px/1.4 system-ui,sans-serif;white-space:pre-line;text-align:center;' +
      'background:rgba(16,124,16,.94);box-shadow:0 6px 24px rgba(0,0,0,.45)';
    if (sticky) n.addEventListener('click', function () { n.remove(); });
    (document.documentElement || document).appendChild(n);
  }
  function rpWorked() {
    if (rpConnected) return;
    rpConnected = true;
    cpLog('rp', 'connected at step ' + rpLevel + ' of 2');
    try {
      sessionStorage.removeItem('cp.rpStep');
      sessionStorage.removeItem('cp.rpWake');
      if (rpLevel > 0) localStorage.setItem('cp.rpWorks', JSON.stringify({ level: rpLevel, t: Date.now() }));
      else localStorage.removeItem('cp.rpWorks');
    } catch (e) {}
  }
  function rpFailed(why) {
    if (rpConnected || rpFailing) return;
    rpFailing = true;
    cpLog('!rp', 'connection failed at step ' + rpLevel + ' of 2: ' + why);
    // Launch addresses reconnect by themselves after a reload; the newer Remote Play page
    // goes back to the console list, so there you pick the console again.
    var relaunches = location.pathname.indexOf('/launch/') >= 0;
    if (/^WNS/i.test(why)) {
      var wakes = 0;
      try { wakes = parseInt(sessionStorage.getItem('cp.rpWake'), 10) || 0; } catch (e) {}
      if (wakes < 2) {
        try { sessionStorage.setItem('cp.rpWake', String(wakes + 1)); } catch (e) { return; }
        cpLog('rp', 'Xbox could not reach the console, trying again (' + (wakes + 1) + ' of 2)');
        if (relaunches) {
          rpNotice('Waking your console\u2026');
          setTimeout(function () { location.reload(); }, 6000);
        } else rpNotice('Xbox couldn\u2019t reach your console yet.\nPress Back and select it again.', true);
        return;
      }
      try { sessionStorage.removeItem('cp.rpWake'); sessionStorage.removeItem('cp.rpStep'); } catch (e) {}
      rpNotice('Xbox can\u2019t reach your console to start it (code: ' + why + ').\nOn the Xbox: turn Remote features off and on, run Test remote play, ' +
        'then hold the power button for 10 seconds to restart it.', true);
      return;
    }
    if (rpLevel < 2) {
      try { sessionStorage.setItem('cp.rpStep', JSON.stringify({ level: rpLevel + 1, t: Date.now() })); } catch (e) { return; }
      if (relaunches) {
        rpNotice('Trying another way to reach your console\u2026');
        setTimeout(function () { location.reload(); }, 1200);
      } else {
        rpLevel++;
        rpNotice('That connection didn\u2019t work.\nPress Back and select your console again to try another way.', true);
      }
      return;
    }
    try { sessionStorage.removeItem('cp.rpStep'); localStorage.removeItem('cp.rpWorks'); } catch (e) {}
    if (!relaunches) rpLevel = 0;
    rpNotice('Your console didn\u2019t answer (code: ' + why + ').\nOn the Xbox, check Settings > Devices & connections > Remote features ' +
      'is on, and that the power mode is Sleep.', true);
  }
  function rpWatch(path, method, res) {
    if (/\/sessions\/home\/play$/.test(path) && method === 'POST' && !res.ok) { rpFailed('start-' + res.status); return; }
    if (/\/state$/.test(path) && res.ok) res.clone().json().then(function (j) {
      if (j && j.state === 'Failed') rpFailed(String((j.errorDetails && (j.errorDetails.code || j.errorDetails.message)) || 'failed'));
    }).catch(function () {});
  }
  // The site's own error message, for failures it doesn't report any other way.
  setInterval(function () {
    if (!window.__cpPureRemote || rpConnected || rpFailing || (!rpSession && location.pathname.indexOf('/launch/') < 0) || !document.body) return;
    if (/can.t connect to your console|try again in a while/i.test(document.body.innerText || '')) rpFailed('console-refused');
  }, 1000);
  // Error messages the Xbox site shows on screen.
  (function () {
    var last = '';
    setInterval(function () {
      var d = document.querySelector('[role="alertdialog"],[role="dialog"]');
      var t = d ? (d.innerText || '').replace(/\s+/g, ' ').trim() : '';
      // Menus and profile panels are dialogs too, so only short error messages are recorded.
      if (t && t !== last && t.length < 200 && /error|fail|unable|problem|sorry|unavailable|try again|can.t|couldn.t|cannot|disconnect/i.test(t)) cpLog('!site', 'message on screen: ' + t);
      last = t;
    }, 1500);
  })();
  var DIRECT_RP = false;
  window.__cpStockRemotePlay = true;
  // Standard Remote Play runs as the plain Xbox website: no enhancement engine and no
  // stream tweaks on /play/consoles pages, only controller input and rumble.
  var PURE_RP = !DIRECT_RP && /\/play\/consoles/.test(location.pathname);
  window.__cpPureRemote = PURE_RP;
  var ACTIVE = !PURE_RP;
  var RP_PAGE = PURE_RP, rpSession = false;
  function setRpSession(on) {
    if (rpSession === on) return;
    rpSession = on; PURE_RP = on; ACTIVE = !on; window.__cpPureRemote = on;
    if (typeof applyVideoStyle === 'function') applyVideoStyle();
  }
  if (PURE_RP) BX = false;
  cpLog('page', 'script started on ' + location.pathname + (PURE_RP ? ' (Remote Play page, connection step ' + rpLevel + ')' : ''));


  // The site switches pages without reloading; crossing into or out of Remote Play does a
  // full load so each side starts clean.
  if (!DIRECT_RP) (function () {
    function isRP(u) {
      if (rpSession) return PURE_RP;
      try { return /\/play\/consoles/.test(new URL(u, location.href).pathname); } catch (e) { return false; }
    }
    ['pushState', 'replaceState'].forEach(function (m) {
      var orig = history[m];
      history[m] = function (state, title, url) {
        if (url != null && isRP(url) !== PURE_RP) {
          location.assign(new URL(url, location.href).href);
          return;
        }
        return orig.apply(this, arguments);
      };
    });
    window.addEventListener('popstate', function () {
      if (isRP(location.href) !== PURE_RP) location.reload();
    });
    // The site can also change pages through the Navigation API or a router that doesn't go
    // through pushState, so watch the address itself as well.
    if (window.navigation && navigation.addEventListener) {
      navigation.addEventListener('navigatesuccess', function () {
        if (isRP(location.href) !== PURE_RP) location.reload();
      });
    }
    var lastPath = location.pathname;
    setInterval(function () {
      if (location.pathname === lastPath) return;
      lastPath = location.pathname;
      if (isRP(location.href) !== PURE_RP) location.reload();
    }, 300);
  })();
  var OS_NAMES = { '720p': 'android', '1080p': 'windows', '1080p_hq': 'tizen' };
  var H264_PROFILES = { h264_high: '64', h264_main: '4d', h264_baseline: '42' };

  function native() { return window.CloudPlayNative; }
  // Is the enhancement engine actually running (not just selected)? If it failed to start,
  // the app's own engine takes over everything it would have handled.
  function bxOn() { return BX && !!window.__bxMainOk; }

  // Location: the country Xbox sees when you sign in to cloud gaming. It decides which servers
  // are offered. Kept in the page's storage, so it lasts between launches.
  var LOCATIONS = { nz: { name: 'New Zealand', ip: '122.57.24.10' } };
  // Xbox now serves the site from both www.xbox.com and play.xbox.com, and each keeps its own
  // page storage, so settings that must follow you are also kept in a cookie both can read.
  function sharedGet(key) {
    try {
      var all = document.cookie, m = typeof all === 'string' ? all.match(new RegExp('(?:^|; )cp_' + key + '=([^;]*)')) : null;
      if (m) return decodeURIComponent(m[1]);
    } catch (e) {}
    try { return localStorage.getItem('cp.' + key); } catch (e) { return null; }
  }
  function sharedSet(key, value) {
    try { document.cookie = 'cp_' + key + '=' + encodeURIComponent(value) + '; domain=.xbox.com; path=/; max-age=31536000; secure; samesite=lax'; } catch (e) {}
    try { localStorage.setItem('cp.' + key, value); } catch (e) {}
  }
  (function () {
    var saved = sharedGet('location');
    if (saved) sharedSet('location', saved); // also carries over a choice made before this version
    C.location = saved && saved !== 'auto' ? saved : '';
  })();
  function locationName() { return LOCATIONS[C.location] ? LOCATIONS[C.location].name : 'Automatic'; }

  // Background play: the page always believes it's on screen, so the game isn't paused or
  // ended when you switch apps. The app mutes it while you're away (unless sound is allowed).
  if (C.keepAlive !== false) {
    try {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: function () { return 'visible'; } });
      Object.defineProperty(document, 'hidden', { configurable: true, get: function () { return false; } });
      ['visibilitychange', 'webkitvisibilitychange', 'pagehide', 'freeze'].forEach(function (t) {
        window.addEventListener(t, function (e) { e.stopImmediatePropagation(); }, true);
        document.addEventListener(t, function (e) { e.stopImmediatePropagation(); }, true);
      });
    } catch (e) {}
  }
  var bgMuted = [], bgAway = false, awayAt = 0, leftStreaming = false, returnTimer = 0;
  // After a settings restart: keep the last frame up, dimmed, until the stream plays again.
  (function () {
    var r = null;
    try { r = JSON.parse(sessionStorage.getItem('cp.resume') || 'null'); sessionStorage.removeItem('cp.resume'); } catch (e) {}
    if (!r || Date.now() - r.t > 20000) return;
    var ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:2147483646;background:#000 center/contain no-repeat;' +
      'display:flex;align-items:flex-end;justify-content:center;pointer-events:none;transition:opacity .3s';
    if (r.img) ov.style.backgroundImage = 'url(' + r.img + ')';
    var tag = document.createElement('div');
    tag.textContent = 'Applying your settings\u2026';
    tag.style.cssText = 'margin-bottom:6vh;padding:10px 18px;border-radius:14px;color:#fff;font:600 15px system-ui,sans-serif;' +
      'background:rgba(52,55,82,.72);-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);border:1px solid rgba(196,200,255,.35)';
    ov.appendChild(tag);
    var start = Date.now();
    (function attach() {
      if (!document.documentElement) return setTimeout(attach, 30);
      document.documentElement.appendChild(ov);
      var iv = setInterval(function () {
        var vs = document.querySelectorAll('video');
        var playing = Array.prototype.some.call(vs, function (v) { return v.videoWidth > 0 && !v.paused && v.currentTime > 0.3; });
        if (playing || Date.now() - start > 20000) {
          clearInterval(iv); ov.style.opacity = '0'; setTimeout(function () { ov.remove(); }, 350);
        }
      }, 200);
    })();
  })();


  // Settings changed in App settings arrive here and apply in place, without reloading.
  window.__cpApplyCfg = function (o) {
    try {
      var STREAM_KEYS = ['resolution', 'codec', 'maxBitrate', 'region', 'latencyMode', 'rpResolution', 'remotePlayMode'];
      var restart = STREAM_KEYS.some(function (k) { return o && k in o && String(o[k]) !== String(C[k]); });
      // The site reads the server list once per page load, so a new region needs a fresh load.
      var regionMoved = !!o && 'region' in o && String(o.region) !== String(C.region || 'auto');
      if (regionMoved && !lastStreaming) setTimeout(function () { location.reload(); }, 200);
      Object.keys(o || {}).forEach(function (k) { C[k] = o[k]; });
      if (restart && window.__cpReconnect) window.__cpReconnect();
      if (typeof applyVideoStyle === 'function') applyVideoStyle();
      if (typeof applyVolume === 'function') applyVolume();
    } catch (e) {}
  };
  // Back from another app: check the stream really survived. A connection can still report
  // "connected" while no video is arriving, which used to leave a black screen forever.
  function decodedFrames(pc) {
    return pc.getStats().then(function (st) {
      var n = -1;
      st.forEach(function (r) { if (r.type === 'inbound-rtp' && r.kind === 'video') n = r.framesDecoded || 0; });
      return n;
    }).catch(function () { return -1; });
  }
  function checkAfterReturn(awayFor) {
    clearTimeout(returnTimer);
    if (awayFor < 5000) return;
    returnTimer = setTimeout(async function () {
      if (bgAway || menuEl) return;
      var pc = pcs.filter(function (p) { return p.connectionState === 'connected'; }).pop();
      if (!pc) {
        if (leftStreaming || awayFor > 600000) reloadStuckPage();
        return;
      }
      var before = await decodedFrames(pc);
      await new Promise(function (r) { setTimeout(r, 5000); });
      if (bgAway || menuEl) return;
      var after = await decodedFrames(pc);
      if (before >= 0 && after <= before) { cpLog('!stream', 'no video arriving after coming back'); reloadStuckPage(); }
    }, 1500);
  }
  window.__cpBackground = function (away) {
    bgAway = away;
    cpLog('app', away ? 'went to the background' : 'back on screen');
    if (away) { awayAt = Date.now(); leftStreaming = !!lastStreaming; clearTimeout(returnTimer); }
    else {
      lastPaint = Date.now();
      if (gpu) { gpu.lastDraw = performance.now(); if (gpu.resume) gpu.resume(); }
      if (awayAt) { var awayFor = Date.now() - awayAt; awayAt = 0; checkAfterReturn(awayFor); }
    }
    if (C.bgAudio) return;
    try { if (boost.ctx) { if (away) boost.ctx.suspend(); else boost.ctx.resume(); } } catch (e) {}
    if (away) {
      bgMuted = [];
      document.querySelectorAll('video, audio').forEach(function (m) {
        if (!m.muted) { m.muted = true; bgMuted.push(m); }
      });
    } else {
      bgMuted.forEach(function (m) { m.muted = false; });
      bgMuted = [];
    }
  };

  // Keep the Xbox website looking exactly like Microsoft's: the advanced engine only adds
  // settings. Applied once per install (and to existing installs on update); everything
  // stays changeable in Settings afterwards.
  if (BX) {
    try {
      if (!localStorage.getItem('cp.stockUi.v1')) {
        var cur = JSON.parse(localStorage.getItem('BetterXcloud') || '{}');
        var stock = {
          'ui.layout': 'default',
          'ui.theme': 'default',
          'ui.hideSections': [],
          'ui.gameCard.waitTime.show': false,
          'ui.controllerStatus.show': false,
          'ui.hideScrollbar': false,
          'ui.reduceAnimations': false,
          'ui.splashVideo.skip': false,
          'ui.streamMenu.simplify': false,
          'loadingScreen.gameArt.show': false,
          'loadingScreen.waitTime.show': false,
          'loadingScreen.rocket': 'show'
        };
        Object.keys(stock).forEach(function (k) { cur[k] = stock[k]; });
        if (!('stream.video.resolution' in cur)) cur['stream.video.resolution'] = '1080p';
        if (!('block.tracking' in cur)) cur['block.tracking'] = true;
        localStorage.setItem('BetterXcloud', JSON.stringify(cur));
        localStorage.setItem('cp.stockUi.v1', '1');
      }
    } catch (e) {}
    // One-time: the engine forces the regular website layout (its "default" lets the site
    // pick the older TV layout on handhelds).
    try {
      if (!localStorage.getItem('cp.stockUi.v5')) {
        var g3 = JSON.parse(localStorage.getItem('BetterXcloud') || '{}');
        g3['ui.layout'] = 'default';
        localStorage.setItem('BetterXcloud', JSON.stringify(g3));
        localStorage.setItem('cp.stockUi.v5', '1');
      }
    } catch (e) {}
    // One-time: no engine touch overlay (the app has its own, shown only without a controller)
    // and no auto stats bar (Stream stats in Advanced settings controls one overlay).
    try {
      if (!localStorage.getItem('cp.stockUi.v2')) {
        var g2 = JSON.parse(localStorage.getItem('BetterXcloud') || '{}');
        g2['touchController.mode'] = 'off';
        localStorage.setItem('BetterXcloud', JSON.stringify(g2));
        var s2 = JSON.parse(localStorage.getItem('BetterXcloud.Stream') || '{}');
        s2['stats.showWhenPlaying'] = false;
        s2['stats.quickGlance.enabled'] = false;
        localStorage.setItem('BetterXcloud.Stream', JSON.stringify(s2));
        localStorage.setItem('cp.stockUi.v2', '1');
      }
    } catch (e) {}

    // Quality settings from App settings: copied over whenever they change there, so the
    // in-page Settings and App settings stay in step (the most recent change wins).
    try {
      var nat = {
        'stream.video.resolution': { auto: 'auto', '720p': '720p', '1080p': '1080p', '1080p_hq': '1080p-hq' }[C.resolution] || 'auto',
        'stream.video.codecProfile': { auto: 'default', h264_high: 'high', h264_main: 'normal', h264_baseline: 'low' }[C.codec] || 'default',
        'stream.video.maxBitrate': (function (kbps) {
          kbps = parseInt(kbps, 10) || 0;
          return (!kbps || kbps >= 15000) ? 0 : Math.round(kbps / 1000 * 1024 * 1000);
        })(C.maxBitrate),
        'server.region': (C.region && C.region !== 'auto') ? C.region : 'default'
      };
      var last = JSON.parse(localStorage.getItem('cp.nativeQuality') || 'null');
      var cur2 = JSON.parse(localStorage.getItem('BetterXcloud') || '{}');
      var changed = false;
      Object.keys(nat).forEach(function (k) {
        if (!last || last[k] !== nat[k]) { cur2[k] = nat[k]; changed = true; }
      });
      if (changed) localStorage.setItem('BetterXcloud', JSON.stringify(cur2));
      localStorage.setItem('cp.nativeQuality', JSON.stringify(nat));
    } catch (e) {}
    try {
      var locNow = LOCATIONS[C.location] ? C.location : '';
      if ((localStorage.getItem('cp.locationSynced') || '') !== locNow) {
        var gLoc = JSON.parse(localStorage.getItem('BetterXcloud') || '{}');
        gLoc['server.bypassRestriction'] = locNow || 'off';
        localStorage.setItem('BetterXcloud', JSON.stringify(gLoc));
        localStorage.setItem('cp.locationSynced', locNow);
      }
    } catch (e) {}

    // Clarity boost with the Advanced engine runs on the GPU (WebGL2 + AMD CAS sharpening),
    // which stays smooth at 1080p60. Off = the plain video player, the lightest option.
    // Written when the preset changes in the app; in-game tweaks stay until it changes again.
    try {
      var key = [C.clarityPreset, C.sharpness, C.saturation, C.contrast, C.brightness].join('|');
      if (localStorage.getItem('cp.lastClarity') !== key) {
        var st = JSON.parse(localStorage.getItem('BetterXcloud.Stream') || '{}');
        var clamp = function (v) { return Math.max(50, Math.min(150, parseInt(v, 10) || 100)); };
        var sharp = Math.max(0, Math.min(10, parseInt(C.sharpness, 10) || 0));
        var on = (C.clarityPreset || 'off') !== 'off';
        st['video.player.type'] = on && sharp > 0 ? 'webgl2' : 'default';
        st['video.player.powerPreference'] = 'high-performance';
        st['video.processing'] = 'cas';
        st['video.processing.mode'] = 'performance';
        st['video.processing.sharpness'] = on ? sharp : 0;
        st['video.saturation'] = on ? clamp(C.saturation) : 100;
        st['video.contrast'] = on ? clamp(C.contrast) : 100;
        st['video.brightness'] = on ? clamp(C.brightness) : 100;
        localStorage.setItem('BetterXcloud.Stream', JSON.stringify(st));
        localStorage.setItem('cp.lastClarity', key);
      }
    } catch (e) {}

    // Faster artwork: game tiles and backgrounds download as smaller images.
    try {
      var bxs = JSON.parse(localStorage.getItem('BetterXcloud') || '{}');
      var q = C.fastArt === false ? 90 : 70;
      if (bxs['ui.imageQuality'] !== q) {
        bxs['ui.imageQuality'] = q;
        localStorage.setItem('BetterXcloud', JSON.stringify(bxs));
      }
    } catch (e) {}
    // Settings dialog in the same purple frosted-glass style as the app's panels.
    onReady(function () {
      var g = document.createElement('style');
      g.textContent =
        '.bx-settings-tab-contents{background:linear-gradient(135deg,rgba(58,61,94,.86),rgba(44,46,72,.82))!important;' +
        '-webkit-backdrop-filter:blur(28px) saturate(150%);backdrop-filter:blur(28px) saturate(150%);' +
        'box-shadow:0 24px 80px rgba(0,0,0,.45)!important;border-left:1px solid rgba(255,255,255,.14)}' +
        '.bx-settings-tabs svg{background:rgba(44,46,72,.86)!important;border-left-color:transparent!important;' +
        '-webkit-backdrop-filter:blur(20px);backdrop-filter:blur(20px)}' +
        '.bx-settings-tabs svg.bx-active{background:rgba(196,200,255,.32)!important;border-left-color:#c4c8ff!important}' +
        '.bx-settings-tabs svg:not(.bx-active):hover{background:rgba(196,200,255,.18)!important}' +
        '.bx-settings-row{background:rgba(255,255,255,.06)!important;border-bottom:1px solid rgba(255,255,255,.07)!important}' +
        '.bx-settings-row:hover,.bx-settings-row:focus-within{background:rgba(196,200,255,.24)!important}' +
        '.bx-settings-tab-contents h2{background:transparent!important}' +
        '.bx-settings-dialog a{color:#c4c8ff!important}' +
        '#StreamHud button[title="Stream stats"],#StreamHud div:has(> button[title="Stream stats"]){display:none!important}';
      document.head.appendChild(g);
    });

    // Its own header buttons are replaced by the settings gear next to Search.
    onReady(function () {
      var st = document.createElement('style');
      st.textContent = '.bx-header-settings-button,.bx-header-remote-play-button{display:none !important}';
      document.head.appendChild(st);
    });
  }

  // Look like regular Chrome rather than an in-app WebView (some Xbox features check this).
  if (ACTIVE) try {
    var uad = navigator.userAgentData;
    if (uad && uad.brands && uad.brands.some(function (b) { return /webview/i.test(b.brand); })) {
      var ver = (navigator.userAgent.match(/Chrome\/(\d+)/) || [])[1] || '130';
      var brands = [{ brand: 'Chromium', version: ver }, { brand: 'Google Chrome', version: ver },
        { brand: 'Not?A_Brand', version: '99' }];
      var fake = {
        brands: brands, mobile: uad.mobile, platform: uad.platform,
        getHighEntropyValues: function (hints) {
          return uad.getHighEntropyValues(hints).then(function (r) {
            r.brands = brands;
            if (r.fullVersionList) {
              var full = (navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || ver;
              r.fullVersionList = brands.map(function (b) { return { brand: b.brand, version: b.brand.indexOf('Not') === 0 ? '99.0.0.0' : full }; });
            }
            return r;
          });
        },
        toJSON: function () { return { brands: brands, mobile: uad.mobile, platform: uad.platform }; }
      };
      Object.defineProperty(navigator, 'userAgentData', { configurable: true, get: function () { return fake; } });
    }
  } catch (e) {}
  // Open connections to the image and game servers right away instead of on first use.
  (function preconnect() {
    var hosts = ['https://store-images.s-microsoft.com', 'https://assets.xboxservices.com',
      'https://catalog.gamepass.com', 'https://xgpuweb.gssv-play-prod.xboxlive.com',
      'https://xgpuwebf2p.gssv-play-prod.xboxlive.com', 'https://emerald.xboxservices.com'];
    function add() {
      var head = document.head || document.documentElement;
      if (!head) return;
      hosts.forEach(function (h) {
        var l = document.createElement('link');
        l.rel = 'preconnect'; l.href = h; l.crossOrigin = 'anonymous';
        head.appendChild(l);
      });
    }
    if (document.documentElement) add(); else document.addEventListener('readystatechange', add, { once: true });
  })();

  function onReady(fn) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fn);
    else fn();
  }

  // ================================================================== fetch
  var rawFetch = window.fetch, netSeen = {}, leavingPage = false;
  window.addEventListener('beforeunload', function () { leavingPage = true; });
  function shortUrl(u) {
    try {
      var x = new URL(u, location.href);
      return x.host.replace('.gssv-play-prod.xboxlive.com', '') +
        x.pathname.replace(/\/[0-9a-fA-F-]{16,}(?=\/|$)/g, '/:id').replace(/\/[A-Za-z0-9_-]{24,}(?=\/|$)/g, '/:id');
    } catch (e) { return 'address'; }
  }
  // Records the outcome of Xbox streaming requests (never their contents).
  var origFetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (!/gssv-play|xhome\.|\/sessions\/|\/v2\/login\/user/.test(url)) return rawFetch.apply(window, arguments);
    var m = ((init && init.method) || (typeof input !== 'string' && input && input.method) || 'GET').toUpperCase();
    var key = m + ' ' + shortUrl(url), t0 = performance.now();
    return rawFetch.apply(window, arguments).then(function (res) {
      if (netSeen[key] !== res.status) {
        netSeen[key] = res.status;
        var line = key + ' -> ' + res.status + ' in ' + Math.round(performance.now() - t0) + ' ms';
        if (res.ok) cpLog('net', line);
        else res.clone().text().then(function (t) {
          // A keepalive sent before the stream is up is refused harmlessly.
          cpLog(/\/keepalive$/.test(key) && !rpConnected ? 'net' : '!net', line + ' ' + t.slice(0, 140));
        }).catch(function () { cpLog('!net', line); });
      }
      if (res.ok && /\/state$/.test(url.split('?')[0])) res.clone().json().then(function (j) {
        if (!j || !j.state) return;
        var d = j.errorDetails || {}, line = j.state + (d.code ? ' ' + d.code : '') + (d.message ? ' ' + d.message : '');
        if (netSeen.state !== line) { netSeen.state = line; cpLog(j.state === 'Failed' ? '!session' : 'session', line); }
      }).catch(function () {});
      return res;
    }, function (err) {
      if (!leavingPage && (!err || err.name !== 'AbortError')) cpLog('!net', key + ' failed: ' + (err && err.message));
      throw err;
    });
  };

  async function readBody(input, init) {
    if (init && init.body != null) return typeof init.body === 'string' ? init.body : null;
    if (typeof Request !== 'undefined' && input instanceof Request && input.method === 'POST') {
      try { return await input.clone().text(); } catch (e) {}
    }
    return null;
  }

  function withBody(input, init, body) {
    if (init && init.body != null) return [input, Object.assign({}, init, { body: body })];
    return [new Request(input, { body: body }), init];
  }

  // ------------------------------------------------------------ Remote Play
  // Console streaming ("xhome"). Approach adapted from Better xCloud (MIT, redphx):
  // report a desktop browser, and add the console's own addresses as ICE candidates
  // so the stream can connect directly to the Xbox.
  var consoleAddrs = {};

  function isXhome(url) {
    return url.indexOf('/sessions/home') >= 0 || url.indexOf('xhome.') >= 0 ||
      (location.pathname.indexOf('/play/consoles/launch/') >= 0 && /\/inputconfigs$/.test(url.split('?')[0]));
  }

  function deviceInfo(res) {
    var os = OS_NAMES[res || C.resolution] || 'windows';
    return JSON.stringify({
      appInfo: { env: { clientAppId: location.host, clientAppType: 'browser', clientAppVersion: '26.1.97',
        clientSdkVersion: '10.3.7', httpEnvironment: 'prod', sdkInstallId: '' } },
      dev: {
        os: { name: os, ver: '22631.2715', platform: 'desktop' },
        hw: { make: 'Microsoft', model: 'unknown', sdktype: 'web' },
        browser: { browserName: 'chrome', browserVersion: '140.0.3485.54' },
        displayInfo: { dimensions: { widthInPixels: 4096, heightInPixels: 2160 }, pixelDensity: { dpiX: 1, dpiY: 1 } }
      }
    });
  }

  function patchCandidates(list) {
    var re = /a=candidate:(\d+) (\d+) UDP (\d+) ([^\s]+) (\d+) (.*)/;
    var out = [], n = 1;
    function cand(c) { return { candidate: c, messageType: 'iceCandidate', sdpMLineIndex: '0', sdpMid: '0' }; }
    list.forEach(function (item) {
      var m = re.exec(item.candidate || '');
      if (!m) return;
      out.push(cand('a=candidate:' + n + ' 1 UDP ' + (n === 1 ? 2130706431 : 1) + ' ' + m[4] + ' ' + m[5] + ' ' + m[6]));
      n++;
    });
    Object.keys(consoleAddrs).forEach(function (ip) {
      consoleAddrs[ip].forEach(function (port) {
        out.push(cand('a=candidate:' + (out.length + 1) + ' 1 UDP 1 ' + ip + ' ' + port + ' typ host'));
      });
    });
    out.push(cand('a=end-of-candidates'));
    return out;
  }

  function jsonResponse(res, obj) {
    var h = new Headers(res.headers);
    h.delete('content-length');
    h.delete('content-encoding');
    return new Response(JSON.stringify(obj), { status: res.status, statusText: res.statusText, headers: h });
  }

  async function handleXhome(input, init, url, path) {
    var req = new Request(input, init);
    var headers = new Headers(req.headers);
    headers.set('x-ms-device-info', deviceInfo());
    var opts = { method: req.method, headers: headers };
    if (req.method !== 'GET' && req.method !== 'HEAD') opts.body = await req.clone().text();
    var res = await origFetch(new Request(url, opts));

    try {
      if (url.indexOf('/configuration') >= 0 && res.ok) {
        var cfg = await res.clone().json(), d = cfg.serverDetails || {};
        consoleAddrs = {};
        [['ipAddress', 'port'], ['ipV4Address', 'ipV4Port'], ['ipV6Address', 'ipV6Port']].forEach(function (p) {
          if (!d[p[0]]) return;
          var ports = [];
          if (d[p[1]]) ports.push(d[p[1]]);
          if (ports.indexOf(9002) < 0) ports.push(9002);
          consoleAddrs[d[p[0]]] = ports;
        });
      } else if (/\/ice$/.test(path) && req.method === 'GET' && res.ok) {
        var text = await res.clone().text();
        if (text.length) {
          var obj = JSON.parse(text);
          obj.exchangeResponse = JSON.stringify(patchCandidates(JSON.parse(obj.exchangeResponse)));
          return jsonResponse(res, obj);
        }
      }
    } catch (e) {}
    return res;
  }

  // Remote Play: optional resolution (tells Xbox which kind of device is connecting) and, in
  // Auto mode, extra direct routes to the console. Xbox's own routes are never changed or
  // removed, so it always works anywhere the website works.
  var rpConsole = [];

  function rpAddCandidates(list) {
    if (!rpConsole.length || !Array.isArray(list)) return list;
    var tmpl = list.filter(function (c) { return c && c.sdpMid != null; })[0] || {};
    var end = list.findIndex(function (c) { return /end-of-candidates/.test((c && c.candidate) || ''); });
    var extra = [];
    rpConsole.forEach(function (a, i) {
      var exists = list.some(function (c) { return ((c && c.candidate) || '').indexOf(' ' + a.ip + ' ' + a.port + ' ') >= 0; });
      if (exists) return;
      extra.push({
        candidate: 'a=candidate:' + (91 + i) + ' 1 UDP ' + (2130706431 - i) + ' ' + a.ip + ' ' + a.port + ' typ host',
        messageType: tmpl.messageType || 'iceCandidate',
        sdpMLineIndex: tmpl.sdpMLineIndex != null ? tmpl.sdpMLineIndex : '0',
        sdpMid: tmpl.sdpMid != null ? tmpl.sdpMid : '0'
      });
    });
    if (end < 0) end = list.length;
    return list.slice(0, end).concat(extra, list.slice(end));
  }

  // Remote Play resolution: its own setting if chosen; "Auto" follows the main stream
  // resolution (1080p if that's Auto too). Without this Xbox sees an Android handheld and
  // sends a lower-quality stream. Standard mode only sends it when picked explicitly.
  // Read on every request, so a changed setting is used the next time you connect, no reload.
  // Auto asks your console for its best stream: 1080p HQ (the higher-bitrate full HD profile).
  function rpStreamRes() {
    if (rpLevel >= 2) return null;
    if (rpLevel === 1) return '1080p';
    return OS_NAMES[C.rpResolution] ? C.rpResolution
      : rpMode() === 'standard' ? null
      : '1080p_hq';
  }
  var rpSizeSeen = false, rpMsgChannel = null;
  var RP_SIZE_PATH = '/streaming/characteristics/dimensionschanged';
  function rpFullSize(c) {
    c.horizontal = 1920; c.vertical = 1080; c.preferredWidth = 1920; c.preferredHeight = 1080;
    c.safeAreaLeft = 0; c.safeAreaTop = 0; c.safeAreaRight = 1920; c.safeAreaBottom = 1080;
    c.supportsCustomResolution = true;
    return c;
  }
  function rpWantsFull() { var r = rpStreamRes(); return r === '1080p' || r === '1080p_hq'; }
  function rpSizeText(text) {
    if (text.indexOf('dimensionschanged') < 0) return text;
    var m = JSON.parse(text);
    if (m.target !== RP_SIZE_PATH) return text;
    var c = JSON.parse(m.content || '{}');
    rpSizeSeen = true;
    cpLog('rp', 'picture size: page asked for ' + c.preferredWidth + 'x' + c.preferredHeight + (rpWantsFull() ? ', sent 1920x1080' : ''));
    if (!rpWantsFull()) return text;
    m.content = JSON.stringify(rpFullSize(c));
    return JSON.stringify(m);
  }
  if (window.RTCDataChannel) {
    var rawChannelSend = RTCDataChannel.prototype.send;
    RTCDataChannel.prototype.send = function (data) {
      var out = data;
      try {
        if (PURE_RP && this.label === 'message') {
          rpMsgChannel = this;
          if (typeof data === 'string') out = rpSizeText(data);
          else if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) {
            var text = new TextDecoder().decode(data), next = rpSizeText(text);
            if (next !== text) out = new TextEncoder().encode(next);
          }
        }
      } catch (e) { out = data; }
      return rawChannelSend.call(this, out);
    };
  }
  // Some versions of the page never report a size, so the app reports it once the stream is up.
  function rpSizeFallback() {
    setTimeout(function () {
      if (rpSizeSeen || !PURE_RP || !rpWantsFull() || !rpMsgChannel || rpMsgChannel.readyState !== 'open') return;
      rpSizeSeen = true;
      var id = 'cp-' + Date.now().toString(16) + '-' + Math.random().toString(16).slice(2);
      try {
        rawChannelSend.call(rpMsgChannel, JSON.stringify({ type: 'Message', content: JSON.stringify(rpFullSize({})), id: id, target: RP_SIZE_PATH, cv: '' }));
        cpLog('rp', 'picture size: page sent none, asked for 1920x1080');
      } catch (e) {}
    }, 8000);
  }
  async function rpFetch(input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    if (!isXhome(url)) return origFetch.call(this, input, init);
    var path = url.split('?')[0];
    if (!RP_PAGE && /\/sessions\/home\/play$/.test(path)) setRpSession(true);
    var method = ((init && init.method) || (typeof input !== 'string' && input && input.method) || 'GET').toUpperCase();

    var res;
    var RP_STREAM_RES = rpStreamRes();
    if (/\/sessions\/home\/play$/.test(path)) {
      rpFailing = false; rpConnected = false; rpSizeSeen = false; rpMsgChannel = null;
      var oldNotice = document.getElementById('cp-rp-notice'); if (oldNotice) oldNotice.remove();
    }
    if (/\/sessions\/home\/play$/.test(path)) cpLog('rp', 'starting session: step ' + rpLevel + ', quality ' + (RP_STREAM_RES || 'website default') + ', routes ' + rpMode());
    if (RP_STREAM_RES) {
      var req = new Request(input, init);
      var headers = new Headers(req.headers);
      headers.set('x-ms-device-info', deviceInfo(RP_STREAM_RES));
      var opts = { method: req.method, headers: headers };
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        var sentBody = await req.clone().text();
        if (sentBody) opts.body = sentBody;
        // The start request also names the device type in its body; the console picks the
        // stream quality from it, so it has to match the header or it stays at 720p.
        if (/\/sessions\/home\/play$/.test(path)) {
          try {
            var b = JSON.parse(opts.body);
            b.settings = b.settings || {};
            cpLog('rp', 'device type sent: ' + OS_NAMES[RP_STREAM_RES] + ' (site asked for ' + b.settings.osName + ')');
            b.settings.osName = OS_NAMES[RP_STREAM_RES];
            opts.body = JSON.stringify(b);
          } catch (e) {}
        }
      }
      res = await origFetch(new Request(req, opts));
    } else {
      res = await origFetch.call(this, input, init);
    }
    rpWatch(path, method, res);
    if (rpMode() !== 'auto' || !res.ok) return res;

    try {
      if (url.indexOf('/configuration') >= 0) {
        var d = (await res.clone().json()).serverDetails || {};
        rpConsole = [];
        [['ipAddress', 'port'], ['ipV4Address', 'ipV4Port'], ['ipV6Address', 'ipV6Port']].forEach(function (k) {
          var ip = d[k[0]];
          if (!ip) return;
          [d[k[1]], 9002].forEach(function (port) {
            if (port && !rpConsole.some(function (a) { return a.ip === ip && a.port === port; })) {
              rpConsole.push({ ip: ip, port: port });
            }
          });
        });
        cpLog('rp', 'console addresses found: ' + rpConsole.length);
      } else if (/\/ice$/.test(path) && method === 'GET') {
        var text = await res.clone().text();
        if (text) {
          var obj = JSON.parse(text);
          var fromXbox = JSON.parse(obj.exchangeResponse), withDirect = rpAddCandidates(fromXbox);
          cpLog('rp', 'routes from Xbox: ' + fromXbox.length + ', direct routes added: ' + (withDirect.length - fromXbox.length));
          obj.exchangeResponse = JSON.stringify(withDirect);
          return jsonResponse(res, obj);
        }
      }
    } catch (e) {}
    return res;
  }
  if (PURE_RP) window.fetch = rpFetch;

  if (ACTIVE) window.fetch = async function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || String(input);
    var path = url.split('?')[0];

    // With the Advanced engine, it handles requests itself; here we only read the server list.
    if (bxOn() && !/\/v2\/login\/user/.test(path)) return origFetch.call(this, input, init);

    if (/\/sessions\/cloud\/play$/.test(path)) setRpSession(false);
    if (!bxOn() && isXhome(url)) return rpFetch(input, init);

    if (/\/v2\/login\/user$/.test(path) && !isXhome(url) && LOCATIONS[C.location]) {
      var signIn = new Headers((init && init.headers) || (typeof input !== 'string' && input && input.headers) || undefined);
      signIn.set('X-Forwarded-For', LOCATIONS[C.location].ip);
      init = Object.assign({}, init, { headers: signIn });
    }

    // Stream resolution for cloud games and Remote Play: the server picks quality
    // from the client's reported OS.
    if (!bxOn() && /\/sessions\/cloud\/play$/.test(path) && OS_NAMES[C.resolution]) {
      try {
        var raw = await readBody(input, init);
        if (raw) {
          var b = JSON.parse(raw);
          b.settings = b.settings || {};
          b.settings.osName = OS_NAMES[C.resolution];
          var r = withBody(input, init, JSON.stringify(b));
          input = r[0]; init = r[1];
        }
      } catch (e) {}
    }

    var res = await origFetch.call(this, input, init);

    // Server regions: remember the list, and make the chosen one the default.
    if (/\/v2\/login\/user/.test(path)) {
      try {
        var j = await res.clone().json();
        var regions = j && j.offeringSettings && j.offeringSettings.regions;
        if (regions && regions.length) {
          try { native() && native().setRegions(JSON.stringify(regions.map(function (x) { return x.name; }))); } catch (e) {}
          C.regions = regions.map(function (x) { return x.name; }).sort(); // available in the menu right away
          if (LOCATIONS[C.location]) cpLog('region', locationName() + ': Xbox offered ' + C.regions.join(', '));
          if (!bxOn() && C.region && C.region !== 'auto' && regions.some(function (x) { return x.name === C.region; })) {
            regions.forEach(function (x) { x.isDefault = x.name === C.region; });
            var h = new Headers(res.headers);
            h.delete('content-length');
            h.delete('content-encoding');
            return new Response(JSON.stringify(j), { status: res.status, statusText: res.statusText, headers: h });
          }
        }
      } catch (e) {}
    }
    return res;
  };

  // ================================================================= WebRTC
  var pcs = [];
  var PC = window.RTCPeerConnection;

  function iceSummary(pc, label) {
    pc.getStats().then(function (st) {
      var byId = {}, pairs = {}, local = {}, remote = {}, sel = null;
      st.forEach(function (r) {
        byId[r.id] = r;
        if (r.type === 'candidate-pair') pairs[r.state] = (pairs[r.state] || 0) + 1;
        if (r.type === 'local-candidate') local[r.candidateType] = (local[r.candidateType] || 0) + 1;
        if (r.type === 'remote-candidate') remote[r.candidateType] = (remote[r.candidateType] || 0) + 1;
        if (r.type === 'transport' && r.selectedCandidatePairId) sel = r.selectedCandidatePairId;
      });
      var p = sel && byId[sel];
      cpLog('webrtc', label + ': route ' + (p ? (byId[p.localCandidateId] || {}).candidateType + ' to ' + (byId[p.remoteCandidateId] || {}).candidateType +
        ', ping ' + Math.round((p.currentRoundTripTime || 0) * 1000) + ' ms' : 'none') +
        ', pairs ' + JSON.stringify(pairs) + ', local ' + JSON.stringify(local) + ', remote ' + JSON.stringify(remote));
    }).catch(function () {});
  }
  function streaming() {
    return pcs.some(function (p) { return p.connectionState === 'connected'; });
  }

  function plainCodec() {
    if (rpLevel >= 2) return true;
    try { return sessionStorage.getItem('cp.rpPlainCodec') === '1'; } catch (e) { return false; }
  }
  function applyCodec(pc, codec) {
    var want = H264_PROFILES[codec || C.codec];
    if (!want || !window.RTCRtpReceiver || !RTCRtpReceiver.getCapabilities) return;
    var caps = RTCRtpReceiver.getCapabilities('video');
    if (!caps) return;
    // Best first. Consoles often offer Main rather than High, so the fallback order matters:
    // without it the stream could settle on Baseline, the softest profile.
    var ORDER = { '64': ['64', '4d', '42'], '4d': ['4d', '64', '42'], '42': ['42', '4d', '64'] }[want];
    function profile(c) {
      var m = /profile-level-id=([0-9a-f]{6})/.exec((c.sdpFmtpLine || '').toLowerCase());
      return m ? m[1] : '';
    }
    function score(c) {
      if (c.mimeType.toLowerCase() !== 'video/h264') return 0;
      var id = profile(c), i = ORDER.indexOf(id.slice(0, 2));
      return 1 + (i < 0 ? 0 : (ORDER.length - i) * 10) + (id.indexOf('42e') === 0 ? 2 : 0) +
        (/packetization-mode=1/.test(c.sdpFmtpLine || '') ? 1 : 0);
    }
    var codecs = caps.codecs.slice().sort(function (a, b) { return score(b) - score(a); });
    if (!score(codecs[0])) return; // no H.264 decoder
    // High falls back to the next best profile; Main and Baseline are exact requests.
    if (want !== '64' && profile(codecs[0]).slice(0, 2) !== want) return;
    pc.getTransceivers().forEach(function (t) {
      if (t.receiver && t.receiver.track && t.receiver.track.kind === 'video' && t.setCodecPreferences) {
        try { t.setCodecPreferences(codecs); } catch (e) {}
      }
    });
  }

  function limitBitrate(sdp) {
    var kbps = parseInt(C.maxBitrate, 10) || 0;
    if (!kbps) return sdp;
    var lines = sdp.split('\r\n'), out = [], inVideo = false;
    for (var i = 0; i < lines.length; i++) {
      var l = lines[i];
      if (l.indexOf('m=') === 0) inVideo = l.indexOf('m=video') === 0;
      if (inVideo && l.indexOf('b=AS:') === 0) continue;
      out.push(l);
      if (inVideo && l.indexOf('c=') === 0) out.push('b=AS:' + kbps);
    }
    return out.join('\r\n');
  }

  if (PC && PC.prototype.createOffer) {
    var origCreateOffer = PC.prototype.createOffer;
    PC.prototype.createOffer = async function () {
      pcs = pcs.filter(function (p) { return p.connectionState !== 'closed'; });
      if (pcs.indexOf(this) < 0) { // used to know when a stream is live
        pcs.push(this);
        this.addEventListener('iceconnectionstatechange', function () { cpLog('webrtc', 'ice: ' + this.iceConnectionState); });
        this.addEventListener('icecandidateerror', function (e) { cpLog('webrtc', 'ice server error ' + e.errorCode + ' ' + (e.errorText || '')); });
        this.addEventListener('connectionstatechange', function () {
          var cs = this.connectionState, self = this;
          cpLog(cs === 'failed' ? '!webrtc' : 'webrtc', 'connection: ' + cs);
          if (cs === 'failed') iceSummary(self, 'failed');
          if (cs === 'connected') setTimeout(function () { iceSummary(self, 'connected'); }, 2000);
          if (!PURE_RP) return;
          if (this.connectionState === 'connected') { rpWorked(); rpSizeFallback(); }
          else if (this.connectionState === 'failed') rpFailed('network');
        });
      }
      if (!bxOn() && ACTIVE) { try { applyCodec(this); } catch (e) {} }
      // Remote Play: prefer H.264 High profile (sharper at the same bitrate). Only a preference
      // order; if the console doesn't offer it, the stream uses what it does.
      else if (PURE_RP && rpMode() === 'auto' && !plainCodec()) {
        try { applyCodec(this, C.codec && C.codec !== 'auto' ? C.codec : 'h264_high'); } catch (e) {}
      }
      var offer = await origCreateOffer.apply(this, arguments);
      if (!bxOn() && ACTIVE) {
        try {
          if (offer && offer.sdp) offer = { type: offer.type, sdp: limitBitrate(offer.sdp) };
        } catch (e) {}
      }
      return offer;
    };
  }

  // ========================================================= clarity boost
  // Two algorithms: a 3x3 sharpen kernel, and an unsharp mask (blur + subtract).
  // Sharpening level for the GPU pass (0 = off). The enhancement engine does its own.
  function gpuLevel() {
    if (bxOn()) return 0;
    if (PURE_RP) return rpGpuMode() ? 1 : 0;
    return Math.max(0, Math.min(10, parseInt(C.sharpness, 10) || 0));
  }

  // Remote Play picture: upscaler (FSR 1.0 or sharpen only), sharpness and colour, all live.
  function rpUpscaler() { return C.rpUpscaler || 'fsr'; }
  function claritySharp() { return Math.min(1, (parseInt(C.sharpness, 10) || 0) / 10) * 0.9; }
  function rpSharpAmt() { return Math.max(({ off: 0, low: 0.35, medium: 0.6, high: 0.9 })[C.rpSharpen || 'medium'] || 0, claritySharp()); }
  function rpColor() {
    var b = ({ off: [1, 1, 1], light: [1.1, 1.03, 1], vivid: [1.22, 1.06, 1.02] })[C.rpColor || 'off'] || [1, 1, 1];
    return [b[0] * (C.saturation || 100) / 100, b[1] * (C.contrast || 100) / 100, b[2] * (C.brightness || 100) / 100];
  }
  function rpGpuMode() {
    var up = rpUpscaler(), col = rpColor();
    if (up === 'fsr') return 'fsr';
    if (rpSharpAmt() > 0 || col[0] !== 1 || col[1] !== 1 || col[2] !== 1) return 'rcas';
    return '';
  }

  // How the stream fills the screen. 'balanced' meets in the middle: half of the gap is closed by
  // zooming (edges cut a little) and half by stretching (shapes a little taller or wider).
  function fitBox(vw, vh, ew, eh) {
    var fit = C.videoFit || 'contain', cw = ew, ch = eh, crop = [0, 0, 1, 1];
    if (fit === 'contain') {
      var sc = Math.min(ew / vw, eh / vh); cw = vw * sc; ch = vh * sc;
    } else if (fit === 'cover') {
      var sv = Math.max(ew / vw, eh / vh), uw = ew / (vw * sv), uh = eh / (vh * sv);
      crop = [(1 - uw) / 2, (1 - uh) / 2, uw, uh];
    } else if (fit === 'balanced') {
      var E = ew / eh, V = vw / vh, A = Math.sqrt(E * V);
      if (V > E) { var kw = A / V; crop = [(1 - kw) / 2, 0, kw, 1]; }
      else { var kh = V / A; crop = [0, (1 - kh) / 2, 1, kh]; }
    }
    return { cw: cw, ch: ch, crop: crop };
  }
  // Without the graphics pass, 'balanced' is the stretched video zoomed along one side.
  function applyFitTransform() {
    var want = !bxOn() && (C.videoFit || 'contain') === 'balanced';
    document.querySelectorAll('video').forEach(function (v) {
      var t = '';
      if (want && v.srcObject && v.clientWidth && v.clientHeight) {
        var vw = v.videoWidth || 16, vh = v.videoHeight || 9;
        var E = v.clientWidth / v.clientHeight, V = vw / vh, A = Math.sqrt(E * V);
        t = V > E ? 'scaleX(' + (V / A).toFixed(4) + ')' : 'scaleY(' + (A / V).toFixed(4) + ')';
      }
      if (t) { if (v.style.getPropertyValue('transform') !== t) v.style.setProperty('transform', t, 'important'); v.dataset.cpFit = '1'; }
      else if (v.dataset.cpFit) { v.style.removeProperty('transform'); delete v.dataset.cpFit; }
    });
  }

  function applyVideoStyle() {
    var old = document.getElementById('cp-style'); if (old) old.remove();
    var oldSvg = document.getElementById('cp-svg'); if (oldSvg) oldSvg.remove();

    var gpuOn = gpuLevel() > 0 && gpuSupported();
    var filters = [];
    // Colour tweaks: done inside the GPU pass when it runs, otherwise as cheap CSS filters.
    if (!gpuOn && !bxOn()) {
      if (C.saturation && C.saturation !== 100) filters.push('saturate(' + C.saturation / 100 + ')');
      if (C.contrast && C.contrast !== 100) filters.push('contrast(' + C.contrast / 100 + ')');
      if (C.brightness && C.brightness !== 100) filters.push('brightness(' + C.brightness / 100 + ')');
    }
    var style = document.createElement('style');
    style.id = 'cp-style';
    var fit = C.videoFit || 'contain';
    style.textContent = 'video{' + (bxOn() ? '' : 'object-fit:' + (fit === 'balanced' ? 'fill' : fit) + ' !important;' +
        (fit !== 'contain' ? 'width:100% !important;height:100% !important;max-width:none !important;max-height:none !important;' : '')) +
      (filters.length ? 'filter:' + filters.join(' ') + ' !important;' : '') + '}' +
      'html,body{overscroll-behavior:none;}' +
      // the strip of Microsoft links at the bottom of pages (language, privacy, terms...)
      'footer,#uhf-footer{display:none !important}';
    (document.head || document.documentElement).appendChild(style);
    applyFitTransform();
    if (gpu) gpu.settingsChanged = true;
  }

  // ============================================================ GPU picture
  // Each video frame is drawn through a WebGL2 pass on the graphics chip: contrast-adaptive
  // sharpening (restores detail softened by video compression, without halos) plus the
  // saturation / contrast / brightness settings. Runs per decoded frame, so no added delay.
  var gpu = null, gpuOk = null;
  // Shows the enhanced picture only while it really contains an image. If this device can't
  // copy video frames to the graphics chip, the normal video simply stays on screen.
  function pictureGuard(gl, canvas) {
    var n = 0, shown = false, dark = 0, px = new Uint8Array(36), fence = null, pbo = gl.createBuffer();
    var SPOTS = [[0.5, 0.5], [0.25, 0.25], [0.75, 0.25], [0.25, 0.75], [0.75, 0.75], [0.5, 0.2], [0.5, 0.8], [0.15, 0.5], [0.85, 0.5]];
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 36, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    // The result comes back a moment later, so the page never waits for the graphics chip.
    function collect() {
      if (!fence || gl.isContextLost() || gl.clientWaitSync(fence, 0, 0) === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(fence); fence = null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, px);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      var lit = false;
      for (var i = 0; i < 36; i += 4) if (px[i] > 6 || px[i + 1] > 6 || px[i + 2] > 6) lit = true;
      // A night scene or fade isn't a fault: only step aside after several dark checks in a row.
      dark = lit ? 0 : dark + 1;
      var want = lit || (shown && dark < 3);
      if (want !== shown) { shown = want; canvas.style.visibility = want ? 'visible' : 'hidden'; }
    }
    function check() {
      collect();
      if (fence || ++n % (shown ? 90 : 5) !== 1) return;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbo);
      SPOTS.forEach(function (p, i) {
        gl.readPixels(Math.floor(canvas.width * p[0]), Math.floor(canvas.height * p[1]), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, i * 4);
      });
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
    }
    // Back from another app: keep the normal video up until a fresh picture has been drawn.
    check.reset = function () {
      if (fence) { try { gl.deleteSync(fence); } catch (e) {} fence = null; }
      n = 0; dark = 0; shown = false; canvas.style.visibility = 'hidden';
    };
    return check;
  }
  function gpuSupported() {
    if (gpuOk === null) {
      try { gpuOk = !!document.createElement('canvas').getContext('webgl2'); } catch (e) { gpuOk = false; }
    }
    return gpuOk;
  }

  var GPU_VS = '#version 300 es\nin vec2 p;out vec2 uv;uniform vec4 crop;' +
    'void main(){uv=crop.xy+(p*0.5+0.5)*crop.zw;uv.y=1.0-uv.y;gl_Position=vec4(p,0.0,1.0);}';
  var GPU_FS = '#version 300 es\nprecision highp float;in vec2 uv;out vec4 o;' +
    'uniform sampler2D t;uniform vec2 px;uniform float amt;uniform vec3 col;' +
    'void main(){' +
    'vec3 c=texture(t,uv).rgb;' +
    'vec3 n=texture(t,uv+vec2(0.0,-px.y)).rgb,w=texture(t,uv+vec2(-px.x,0.0)).rgb,' +
    'e=texture(t,uv+vec2(px.x,0.0)).rgb,s=texture(t,uv+vec2(0.0,px.y)).rgb;' +
    'vec3 mn=min(c,min(min(n,s),min(w,e)));vec3 mx=max(c,max(max(n,s),max(w,e)));' +
    // sharpen less where local contrast is already high (no halos / ringing)
    'vec3 k=sqrt(clamp(min(mn,1.0-mx)/max(mx,vec3(1e-4)),0.0,1.0));' +
    'vec3 wt=-k*amt;' +
    'vec3 r=clamp((c+(n+s+w+e)*wt)/(1.0+4.0*wt),0.0,1.0);' +
    'r*=col.z;r=(r-0.5)*col.y+0.5;float l=dot(r,vec3(0.2126,0.7152,0.0722));' +
    'r=mix(vec3(l),r,col.x);o=vec4(clamp(r,0.0,1.0),1.0);}';

  // AMD FidelityFX Super Resolution 1.0, written for WebGL2: EASU (edge-adaptive upscaling
  // to the screen's real pixel count) then RCAS (robust contrast-adaptive sharpening).
  var VS_PLAIN = '#version 300 es\nin vec2 p;out vec2 uv;void main(){uv=p*0.5+0.5;gl_Position=vec4(p,0.0,1.0);}';
  var EASU_FS = '#version 300 es\nprecision highp float;in vec2 uv;out vec4 o;uniform sampler2D t;uniform vec2 inSize;' +
    'float L(vec3 c){return c.g+0.5*(c.r+c.b);}' +
    'vec3 T(vec2 fp,vec2 d){return textureLod(t,(fp+d+0.5)/inSize,0.0).rgb;}' +
    'void setF(inout vec2 dir,inout float len,float w,float lA,float lB,float lC,float lD,float lE){' +
    'float lx=max(abs(lD-lC),abs(lC-lB));lx=lx>0.0?1.0/lx:0.0;float dx=lD-lB;dir.x+=dx*w;lx=clamp(abs(dx)*lx,0.0,1.0);len+=lx*lx*w;' +
    'float ly=max(abs(lE-lC),abs(lC-lA));ly=ly>0.0?1.0/ly:0.0;float dy=lE-lA;dir.y+=dy*w;ly=clamp(abs(dy)*ly,0.0,1.0);len+=ly*ly*w;}' +
    'void tap(inout vec3 aC,inout float aW,vec2 off,vec2 dir,vec2 len2,float lob,float clp,vec3 c){' +
    'vec2 v=vec2(dot(off,dir),dot(off,vec2(-dir.y,dir.x)))*len2;float d2=min(dot(v,v),clp);' +
    'float wB=0.4*d2-1.0;float wA=lob*d2-1.0;wB*=wB;wA*=wA;wB=1.5625*wB-0.5625;float w=wB*wA;aC+=c*w;aW+=w;}' +
    'void main(){vec2 pp=uv*inSize-0.5;vec2 fp=floor(pp);pp-=fp;' +
    'vec3 b=T(fp,vec2(0,-1)),c=T(fp,vec2(1,-1)),e=T(fp,vec2(-1,0)),f=T(fp,vec2(0,0)),g=T(fp,vec2(1,0)),h=T(fp,vec2(2,0)),' +
    'i=T(fp,vec2(-1,1)),j=T(fp,vec2(0,1)),k=T(fp,vec2(1,1)),l=T(fp,vec2(2,1)),n=T(fp,vec2(0,2)),q=T(fp,vec2(1,2));' +
    'float bL=L(b),cL=L(c),eL=L(e),fL=L(f),gL=L(g),hL=L(h),iL=L(i),jL=L(j),kL=L(k),lL=L(l),nL=L(n),qL=L(q);' +
    'vec2 dir=vec2(0.0);float len=0.0;' +
    'setF(dir,len,(1.0-pp.x)*(1.0-pp.y),bL,eL,fL,gL,jL);setF(dir,len,pp.x*(1.0-pp.y),cL,fL,gL,hL,kL);' +
    'setF(dir,len,(1.0-pp.x)*pp.y,fL,iL,jL,kL,nL);setF(dir,len,pp.x*pp.y,gL,jL,kL,lL,qL);' +
    'float dR=dot(dir,dir);bool z=dR<1.0/32768.0;dR=z?1.0:inversesqrt(dR);dir.x=z?1.0:dir.x;dir*=dR;' +
    'len*=0.5;len*=len;float st=dot(dir,dir)/max(abs(dir.x),abs(dir.y));' +
    'vec2 len2=vec2(1.0+(st-1.0)*len,1.0-0.5*len);float lob=0.5-0.29*len;float clp=1.0/lob;' +
    'vec3 aC=vec3(0.0);float aW=0.0;' +
    'tap(aC,aW,vec2(0,-1)-pp,dir,len2,lob,clp,b);tap(aC,aW,vec2(1,-1)-pp,dir,len2,lob,clp,c);' +
    'tap(aC,aW,vec2(-1,1)-pp,dir,len2,lob,clp,i);tap(aC,aW,vec2(0,1)-pp,dir,len2,lob,clp,j);' +
    'tap(aC,aW,vec2(0,0)-pp,dir,len2,lob,clp,f);tap(aC,aW,vec2(-1,0)-pp,dir,len2,lob,clp,e);' +
    'tap(aC,aW,vec2(1,1)-pp,dir,len2,lob,clp,k);tap(aC,aW,vec2(2,1)-pp,dir,len2,lob,clp,l);' +
    'tap(aC,aW,vec2(2,0)-pp,dir,len2,lob,clp,h);tap(aC,aW,vec2(1,0)-pp,dir,len2,lob,clp,g);' +
    'tap(aC,aW,vec2(1,2)-pp,dir,len2,lob,clp,q);tap(aC,aW,vec2(0,2)-pp,dir,len2,lob,clp,n);' +
    'vec3 mn=min(min(f,g),min(j,k)),mx=max(max(f,g),max(j,k));' +
    'o=vec4(clamp(aC/max(aW,1e-5),mn,mx),1.0);}';
  var RCAS_FS = '#version 300 es\nprecision highp float;in vec2 uv;out vec4 o;uniform sampler2D t;uniform vec2 px;' +
    'uniform float sharp;uniform vec3 col;' +
    'void main(){vec3 e=textureLod(t,uv,0.0).rgb;' +
    'vec3 b=textureLod(t,uv+vec2(0.0,-px.y),0.0).rgb,d=textureLod(t,uv+vec2(-px.x,0.0),0.0).rgb,' +
    'f=textureLod(t,uv+vec2(px.x,0.0),0.0).rgb,h=textureLod(t,uv+vec2(0.0,px.y),0.0).rgb;' +
    'vec3 mn4=min(min(b,d),min(f,h)),mx4=max(max(b,d),max(f,h));' +
    'vec3 hMin=min(mn4,e)/(4.0*mx4+1e-5);vec3 hMax=(1.0-max(mx4,e))/(4.0*mn4-4.0-1e-5);' +
    'vec3 lr=max(-hMin,hMax);float lobe=max(-0.1875,min(max(lr.r,max(lr.g,lr.b)),0.0))*sharp;' +
    'vec3 r=clamp((lobe*(b+d+f+h)+e)/(4.0*lobe+1.0),0.0,1.0);' +
    'r*=col.z;r=(r-0.5)*col.y+0.5;float lu=dot(r,vec3(0.2126,0.7152,0.0722));' +
    'r=mix(vec3(lu),r,col.x);o=vec4(clamp(r,0.0,1.0),1.0);}';

  // Remote Play picture pipeline. "fsr": video -> EASU at screen resolution -> RCAS + colour.
  // "rcas": video -> RCAS + colour at the stream's own resolution. Runs once per decoded frame.
  // Picture settings for the GPU pipeline: Remote Play has its own; cloud games use the
  // Clarity settings (sharpness, saturation, contrast, brightness).
  function picMode() {
    if (PURE_RP) return perfTier >= 1 ? 'rcas' : (rpGpuMode() || 'rcas');
    return 'rcas';
  }
  function picSharp() {
    if (PURE_RP) return rpSharpAmt();
    return Math.min(1, (parseInt(C.sharpness, 10) || 0) / 10) * 0.9;
  }
  function picColor() {
    if (PURE_RP) return rpColor();
    return [(C.saturation || 100) / 100, (C.contrast || 100) / 100, (C.brightness || 100) / 100];
  }
  // Frame generation: 'off', 'motion' (motion-compensated) or 'blend'.
  function frameGen() {
    if (bxOn()) return 'off';
    var v = C.frameGen || 'motion';
    return v === 'motion' || v === 'blend' ? v : 'off';
  }

  var MED_FS = '#version 300 es\nprecision highp float;precision highp sampler2D;out vec4 o;uniform sampler2D M;' +
    'float med(float v[5]){for(int i=0;i<4;i++)for(int j=0;j<4-i;j++)if(v[j]>v[j+1]){float x=v[j];v[j]=v[j+1];v[j+1]=x;}return v[2];}' +
    'void main(){ivec2 c=ivec2(gl_FragCoord.xy),m=textureSize(M,0)-1;' +
    'ivec2 d[5]=ivec2[5](ivec2(0,0),ivec2(1,0),ivec2(-1,0),ivec2(0,1),ivec2(0,-1));float x[5];float y[5];' +
    'for(int i=0;i<5;i++){vec2 e=texelFetch(M,clamp(c+d[i],ivec2(0),m),0).rg;x[i]=e.x;y[i]=e.y;}' +
    'o=vec4(med(x),med(y),0.0,1.0);}';
  var TINY_FS = '#version 300 es\nprecision mediump float;in vec2 uv;out vec4 o;uniform sampler2D t;' +
    'void main(){vec2 d=vec2(0.004,0.007);o=0.25*(textureLod(t,uv+d,0.0)+textureLod(t,uv-d,0.0)+' +
    'textureLod(t,uv+vec2(d.x,-d.y),0.0)+textureLod(t,uv+vec2(-d.x,d.y),0.0));}';
  // Frame generation shaders.
  // DIFF: how different the new frame is from the last new one (8x8 grid, read back).
  // Red is sensitive (spots repeated frames); green is coarse (spots scene cuts).
  var DIFF_FS = '#version 300 es\nprecision highp float;out vec4 o;uniform sampler2D A;uniform sampler2D B;' +
    'void main(){vec2 cell=floor(gl_FragCoord.xy);float s=0.0;' +
    'for(int i=0;i<4;i++)for(int j=0;j<4;j++){vec2 uv=(cell+(vec2(float(i),float(j))+0.5)/4.0)/8.0;' +
    's+=abs(dot(textureLod(A,uv,3.0).rgb-textureLod(B,uv,3.0).rgb,vec3(0.299,0.587,0.114)));}' +
    's/=16.0;o=vec4(clamp(s*32.0,0.0,1.0),clamp(s*4.0,0.0,1.0),0.0,1.0);}';
  // ME: block motion search from the previous frame P to the new frame N, coarse (1/16 size,
  // +/-64 px) then fine (1/4 size). Stored as pixels / 192 + 0.5.
  var ME_FS = '#version 300 es\nprecision highp float;in vec2 uv;out vec4 o;uniform sampler2D P;uniform sampler2D N;uniform vec2 inSize;uniform float ls;' +
    'float lum(sampler2D s,vec2 q,float l){return dot(textureLod(s,q,l+ls).rgb,vec3(0.299,0.587,0.114));}' +
    'void main(){vec2 c=uv;vec2 p4=16.0/inSize;vec2 p2=4.0/inSize;float a[9];float b[9];' +
    'for(int k=0;k<9;k++){vec2 t=vec2(float(k%3-1),float(k/3-1));a[k]=lum(P,c+t*p4,4.0);b[k]=lum(P,c+t*p2,2.0);}' +
    'float best=1e9;vec2 bd=vec2(0.0);' +
    'for(int y=-4;y<=4;y++)for(int x=-4;x<=4;x++){vec2 d=vec2(float(x),float(y));float s=0.004*length(d);' +
    'for(int k=0;k<9;k++){vec2 t=vec2(float(k%3-1),float(k/3-1));s+=abs(a[k]-lum(N,c+(t+d)*p4,4.0));}' +
    'if(s<best){best=s;bd=d;}}' +
    'vec2 base=bd*16.0,bb=base;float best2=1e9;vec2 bd2=vec2(0.0);' +
    'for(int bi=0;bi<2;bi++){vec2 bs=bi==0?base:vec2(0.0);if(bi==1&&length(base)<12.0)break;' +
    'for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){vec2 d=vec2(float(x),float(y));float s=0.002*length(d);' +
    'vec2 off=bs/inSize+d*p2;' +
    'for(int k=0;k<9;k++){vec2 t=vec2(float(k%3-1),float(k/3-1));s+=abs(b[k]-lum(N,c+t*p2+off,2.0));}' +
    'if(s<best2){best2=s;bd2=d;bb=bs;}}}' +
    'vec2 mv=bb+bd2*4.0;vec2 p1=2.0/inSize;float e[9];float best3=1e9;vec2 bd3=vec2(0.0);' +
    'for(int k=0;k<9;k++){vec2 t=vec2(float(k%3-1),float(k/3-1));e[k]=lum(P,c+t*p1,1.0);}' +
    'for(int y=-3;y<=3;y++)for(int x=-3;x<=3;x++){vec2 d=vec2(float(x),float(y));float s=0.001*length(d);' +
    'vec2 off=(mv+d)/inSize;' +
    'for(int k=0;k<9;k++){vec2 t=vec2(float(k%3-1),float(k/3-1));s+=abs(e[k]-lum(N,c+t*p1+off,1.0));}' +
    'if(s<best3){best3=s;bd3=d;}}' +
    'mv+=bd3;o=vec4(clamp(mv/192.0+128.0/255.0,0.0,1.0),0.0,1.0);}';
  // CHECK: how much of the picture the motion search could not follow (8x8 grid, read back).
  // The screen edges are left out because new scenery always enters there during a pan.
  var CHECK_FS = '#version 300 es\nprecision highp float;precision highp sampler2D;out vec4 o;uniform sampler2D P;uniform sampler2D N;uniform sampler2D R;uniform vec2 inSize;' +
    'float miss(vec2 uv,vec2 v){vec2 h=0.5*v/inSize;return length(textureLod(P,uv-h,2.0).rgb-textureLod(N,uv+h,2.0).rgb);}' +
    'void main(){vec2 cell=floor(gl_FragCoord.xy);float bad=0.0;' +
    'for(int i=0;i<4;i++)for(int j=0;j<4;j++){vec2 uv=0.08+0.84*(cell+(vec2(float(i),float(j))+0.5)/4.0)/8.0;' +
    'vec4 r=(texelFetch(R,ivec2(uv*vec2(textureSize(R,0))),0)-128.0/255.0)*192.0;' +
    'if(min(min(miss(uv,r.xy),miss(uv,r.zw)),miss(uv,vec2(0.0)))>0.16)bad+=1.0;}' +
    'o=vec4(bad/16.0,0.0,0.0,1.0);}';
  // RESOLVE: once per game frame, keeps the two best-fitting vectors for each small area so
  // the picture pass that runs on every refresh stays light. Last frame's motion is tried too,
  // which keeps camera moves steady, and the best vector is refined to a fraction of a pixel.
  var RESOLVE_FS = '#version 300 es\nprecision highp float;precision highp sampler2D;in vec2 uv;out vec4 o;uniform sampler2D P;uniform sampler2D N;' +
    'uniform sampler2D M;uniform sampler2D L;uniform float useL;uniform float ls;uniform vec2 inSize;vec2 dec(vec2 e){return (e-128.0/255.0)*192.0;}' +
    'float cost(vec2 v){vec2 h=0.5*v/inSize,d=2.5/inSize;float c=0.0;for(int i=0;i<4;i++){vec2 s=(vec2(float(i&1),float(i>>1))*2.0-1.0)*d;' +
    'c+=length(textureLod(P,uv+s-h,2.0).rgb-textureLod(N,uv+s+h,2.0).rgb);}return c*0.25;}' +
    'float lum(sampler2D s,vec2 q){return dot(textureLod(s,q,ls).rgb,vec3(0.299,0.587,0.114));}' +
    'vec2 refine(vec2 v0){vec2 v=v0,e=1.0/inSize;for(int it=0;it<2;it++){vec2 h=0.5*v/inSize;float a=2e-4,b=0.0,c=2e-4,f=0.0,g=0.0;' +
    'for(int k=0;k<5;k++){vec2 t=k==0?vec2(0.0):vec2(k==1?2.0:k==2?-2.0:0.0,k==3?2.0:k==4?-2.0:0.0);vec2 pa=uv+t*e-h,pb=uv+t*e+h;' +
    'float gx=0.25*(lum(P,pa+vec2(e.x,0.0))-lum(P,pa-vec2(e.x,0.0))+lum(N,pb+vec2(e.x,0.0))-lum(N,pb-vec2(e.x,0.0)));' +
    'float gy=0.25*(lum(P,pa+vec2(0.0,e.y))-lum(P,pa-vec2(0.0,e.y))+lum(N,pb+vec2(0.0,e.y))-lum(N,pb-vec2(0.0,e.y)));' +
    'float dt=lum(N,pb)-lum(P,pa);a+=gx*gx;b+=gx*gy;c+=gy*gy;f+=gx*dt;g+=gy*dt;}' +
    'float det=a*c-b*b;if(det<1e-9)break;v+=clamp(-vec2(c*f-b*g,a*g-b*f)/det,-1.0,1.0);}' +
    'return v0+clamp(v-v0,-1.5,1.5);}' +
    'void main(){vec2 ms=vec2(textureSize(M,0));vec2 q=(floor(uv*ms-0.5)+0.5)/ms,s=1.0/ms;' +
    'vec2 v1=vec2(0.0),v2=vec2(0.0);float b1=1e9,b2=1e9;' +
    'for(int i=0;i<5;i++){if(i==4&&useL<0.5)break;' +
    'vec2 d=i<4?dec(texture(M,q+vec2(float(i&1),float(i>>1))*s).rg):dec(texelFetch(L,ivec2(uv*vec2(textureSize(L,0))),0).rg);float c=cost(d);' +
    'if(c<b1){if(b1<1e9&&distance(d,v1)>0.5){v2=v1;b2=b1;}v1=d;b1=c;}else if(c<b2&&distance(d,v1)>0.5){v2=d;b2=c;}}' +
    'if(b2>=1e9)v2=v1;vec2 r=refine(v1);if(cost(r)<=b1+0.004)v1=r;o=clamp(vec4(v1,v2)/192.0+128.0/255.0,0.0,1.0);}';
  // INTERP: the in-between picture at time t (0 = previous frame, 1 = new frame). Each pixel
  // weighs a smooth motion field, the two local vectors and "no motion" by how well they fit,
  // so straight edges stay straight and overlays such as the HUD and subtitles stay still.
  var INTERP_FS = '#version 300 es\nprecision highp float;precision highp sampler2D;in vec2 uv;out vec4 o;uniform sampler2D P;uniform sampler2D N;' +
    'uniform sampler2D R;uniform float t;uniform float useM;uniform vec2 inSize;' +
    'vec2 dv(vec2 e){return (e-128.0/255.0)*192.0/inSize;}' +
    'float rc;' +
    'void add(vec2 v,float w,inout vec3 sa,inout vec3 sb,inout float sw,inout float bc){' +
    'vec3 a=textureLod(P,uv-t*v,0.0).rgb,b=textureLod(N,uv+(1.0-t)*v,0.0).rgb;float c=length(a-b);bc=min(bc,c);w/=0.0015+c*c;' +
    'rc=min(rc,length(textureLod(P,uv-t*v,2.5).rgb-textureLod(N,uv+(1.0-t)*v,2.5).rgb));' +
    'sa+=w*a;sb+=w*b;sw+=w;}' +
    'void main(){vec3 a=textureLod(P,uv,0.0).rgb,b=textureLod(N,uv,0.0).rgb,a0=a,b0=b;float bc=1.0;rc=9.0;' +
    'if(useM>0.5){vec4 r=texelFetch(R,ivec2(uv*vec2(textureSize(R,0))),0);vec3 sa=vec3(0.0),sb=vec3(0.0);float sw=0.0;' +
    'add(dv(textureLod(R,uv,0.0).rg),1.0,sa,sb,sw,bc);add(dv(r.xy),0.7,sa,sb,sw,bc);add(dv(r.zw),0.55,sa,sb,sw,bc);' +
    'float c0=length(a-b);bc=min(bc,c0);float w0=0.3/(0.0015+c0*c0);sa+=w0*a;sb+=w0*b;sw+=w0;a=sa/sw;b=sb/sw;' +
    'rc=min(rc,length(textureLod(P,uv,2.5).rgb-textureLod(N,uv,2.5).rgb));}' +
    'vec3 r=mix(a,b,t);' +
    // Where the two frames truly disagree, show one clean copy instead of a double image.
    'if(useM>0.5)r=mix(r,mix(a,b,smoothstep(0.3,0.7,t)),max(smoothstep(0.24,0.52,length(a-b)),smoothstep(0.2,0.45,bc)));' +
    // Something moved further than the motion search can follow (a sign or post flying past the
    // edge of the screen): nearby areas got very different motions and none of them fits. Pieced
    // together, that breaks the object into blocks, so the area is drawn as a soft blend of the
    // two real frames instead, which looks like motion blur.
    'if(useM>0.5&&rc>0.02){vec2 rs=vec2(textureSize(R,0)),c1=dv(textureLod(R,uv,0.0).rg)*inSize;float sp=0.0;' +
    'for(int k=0;k<8;k++){float an=float(k)*0.785398;vec2 d=vec2(cos(an),sin(an))*(k%2==0?3.0:4.0)/rs;sp=max(sp,length(dv(textureLod(R,uv+d,0.0).rg)*inSize-c1));}' +
    'float m=smoothstep(24.0,56.0,sp)*smoothstep(0.02,0.05,rc);' +
    'if(m>0.0)r=mix(r,mix(textureLod(P,uv,2.5).rgb,textureLod(N,uv,2.5).rgb,t),m);}' +
    // Steady HUD (adapted from SmoovPlay, MIT): map lines, icons and text that are the same in both
    // real frames keep their real pixels, so the motion behind them can't drag them along.
    'if(useM>0.5){vec3 q=abs(b0-a0);float still=max(q.r,max(q.g,q.b));if(still<0.03){vec2 e=1.0/vec2(textureSize(P,0));' +
    'for(int k=0;k<4;k++){vec2 s=vec2(k==0?3.0:k==1?-3.0:0.0,k==2?3.0:k==3?-3.0:0.0)*e;q=abs(textureLod(N,uv+s,0.0).rgb-textureLod(P,uv+s,0.0).rgb);still=max(still,max(q.r,max(q.g,q.b)));}}' +
    'if(still<0.03){vec2 e=1.0/vec2(textureSize(P,0));' +
    'vec3 gx=textureLod(P,uv+vec2(e.x,0.0),0.0).rgb-textureLod(P,uv-vec2(e.x,0.0),0.0).rgb,gy=textureLod(P,uv+vec2(0.0,e.y),0.0).rgb-textureLod(P,uv-vec2(0.0,e.y),0.0).rgb;' +
    'float edge=dot(abs(gx)+abs(gy),vec3(0.299,0.587,0.114));r=mix(r,mix(a0,b0,t),clamp((0.03-still)/0.015,0.0,1.0)*smoothstep(0.07,0.15,edge));}}' +
    'o=vec4(r,1.0);}';

  // Frame pacing. Game frames go on a steady timeline of their own and the screen is shown that
  // timeline a little behind the newest frame, so uneven network timing never reaches the
  // picture. The delay adjusts itself to the smallest amount this connection allows, by running
  // the timeline a few percent faster or slower, which is too little to see.
  function fgPacer(release) {
    var q = [], clock = 0, lastTick = 0, holdTo = 0, speed = 1, on = false, slacks = [], low = 0, lastMt = 0, step = 16.67, MARGIN = 4, st, oddRun = 0;
    // Rhythm lock: when the game's frames are a whole number of refreshes apart (30 fps on 60 Hz),
    // the timeline is pulled gently onto that grid, so real frames land exactly on refreshes and
    // the generated ones exactly between them. PULL is the most it moves per refresh (ms), SNAP
    // how close counts as on the grid.
    var PULL = 0.5, SNAP = 1.5;
    function clearStats() {
      st = { wait: 0, late: 0, lost: 0, odd: 0, over: 0, slackN: 0, slackSum: 0, slackMin: 1e9, delayN: 0, delaySum: 0, delayMax: 0, depth: 0, spMin: 9, spMax: 0, locked: 0 };
    }
    clearStats();
    function clockAt(now) {
      if (now < holdTo) return clock - (holdTo - now) * speed;
      return clock + (now - Math.max(lastTick, holdTo)) * speed;
    }
    function drop() { release(q.shift()); }
    return {
      isOn: function () { return on; },
      takeStats: function () { var s = st; clearStats(); return s; },
      newest: function () { return q[q.length - 1] || null; },
      before: function (e) { var i = q.indexOf(e); return i > 0 ? q[i - 1] : null; },
      // Game frames are evenly spaced even when their pictures don't arrive that way.
      stamp: function (raw, gap, trueTimes) {
        var mt = raw;
        if (lastMt && gap > 0 && Math.abs(raw - lastMt) < gap * 5) {
          var pred = lastMt + gap, err = raw - pred, skipped = Math.max(0, Math.floor(err / gap + 0.2)), rest = err - skipped * gap;
          if (err > gap * 1.5) st.lost += Math.round(err / gap);
          if (Math.abs(err) >= gap * 0.4) st.odd++;
          if (trueTimes) mt = raw;
          // One odd arrival is ignored. If the game's rhythm has really moved, the timeline
          // follows it within a few frames, so it can never drift away from the stream.
          else if (Math.abs(rest) < gap * 0.4) { oddRun = 0; mt = pred + skipped * gap + rest * 0.08; }
          else { oddRun++; mt = pred + skipped * gap + (oddRun >= 2 ? rest * 0.5 : 0); }
        }
        if (lastMt) mt = Math.max(mt, lastMt + 4);
        lastMt = mt;
        return mt;
      },
      push: function (e) {
        while (q.length >= 5) { st.over++; drop(); if (on) clock = Math.max(clock, q[0].mt); }
        q.push(e);
      },
      // The frame can be used from this moment: note how early that was, compared with when
      // the timeline needs it.
      ready: function (e, now, thisRefresh) {
        e.ready = true;
        var i = q.indexOf(e);
        if (!on || i < 1) return;
        // Pictures change on screen refreshes, so what counts is the first refresh after now.
        var use = !lastTick ? now : thisRefresh ? lastTick + step : lastTick + Math.max(0, Math.ceil((now - lastTick) / step)) * step;
        // It's only needed once the timeline has moved past the frame before it.
        var slack = q[i - 1].mt - clockAt(use) + step;
        st.slackN++; st.slackSum += slack; st.slackMin = Math.min(st.slackMin, slack);
        if (slack > -45) slacks.push(slack); // a one-off stall isn't worth extra delay all the time
        if (slacks.length > 150) slacks.shift();
        if (slacks.length) low = Math.min.apply(null, slacks);
      },
      trim: function () { while (q.length > 2) drop(); },
      remove: function (e) {
        var i = q.indexOf(e);
        if (i < 0) return;
        q.splice(i, 1); release(e);
        lastMt = q.length ? q[q.length - 1].mt : 0;
      },
      // Starts from the newest picture and waits one game frame, so motion never steps back.
      start: function (now, gap, every) {
        this.trim();
        var b = q[q.length - 1];
        on = true; speed = 1; slacks = []; lastTick = now; step = every;
        clock = b ? b.mt : 0; holdTo = now + Math.max(gap, 16) + every;
      },
      stop: function () { on = false; speed = 1; slacks = []; },
      reset: function () { while (q.length) drop(); on = false; speed = 1; slacks = []; lastMt = 0; oddRun = 0; clock = 0; lastTick = 0; holdTo = 0; },
      // Where the picture should be on this screen refresh.
      tick: function (now, every) {
        if (q.length < 2) return null;
        step = every;
        // Whole refreshes, so tiny differences in callback timing can't shake the motion.
        var n = Math.max(1, Math.round((lastTick ? now - lastTick : every) / every));
        lastTick = now;
        if (slacks.length >= 6) {
          // A backlog after a hiccup drains quickly instead of skipping frames.
          var err = low - MARGIN, want = Math.abs(err) < 2.5 ? 1 : 1 + Math.max(-0.03, Math.min(err > 40 ? 0.05 : 0.03, err * 0.003));
          if (q.length >= 4) want = Math.max(want, 1.05); // play off a backlog gently instead of dropping frames
          speed += (want - speed) * (want < speed ? 0.25 : 0.08);
        }
        if (now >= holdTo) clock += Math.min(n, 6) * every * speed;
        while (q.length > 2 && q[2].ready && clock >= q[1].mt) drop();
        var a = q[0], b = q[1], delay = q[q.length - 1].mt - clock;
        st.delayN++; st.delaySum += delay; st.delayMax = Math.max(st.delayMax, delay); st.depth += q.length;
        st.spMin = Math.min(st.spMin, speed); st.spMax = Math.max(st.spMax, speed);
        if (!b.ready) { st.wait++; clock = Math.min(clock, a.mt); return { a: a, b: a, t: 1 }; }
        if (clock > b.mt) { if (clock - b.mt > 3) st.late++; clock = b.mt; } // the next frame is late: wait for it where we are
        var span = Math.max(1, b.mt - a.mt), t = (clock - a.mt) / span, k = Math.round(span / every);
        if (k >= 2 && k <= 4 && Math.abs(span / every - k) < 0.12) {
          var cell = span / k, x = (clock - a.mt) / cell, L = Math.round(x), err = (x - L) * cell;
          // It holds firmly only while the timeline runs at normal speed, so catching up after late
          // frames isn't slowed down and adds no delay.
          var pm = Math.abs(speed - 1) < 0.015 ? PULL : PULL * 0.25, pull = Math.max(-pm, Math.min(pm, err * 0.5));
          clock -= pull; err -= pull;
          if (Math.abs(err) <= SNAP) { t = L / k; st.locked++; }
          else t = (clock - a.mt) / span;
        }
        return { a: a, b: b, t: Math.max(0, Math.min(1, t)) };
      }
    };
  }

  function rpGpuStart(video) {
    var canvas = document.createElement('canvas');
    canvas.className = 'cp-gpu';
    canvas.style.cssText = 'position:absolute;pointer-events:none;margin:0;padding:0;border:0;visibility:hidden;';
    var gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false,
      powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) return null;
    // If Android takes the graphics chip away, show the normal video until it's rebuilt.
    canvas.addEventListener('webglcontextlost', function () { canvas.style.visibility = 'hidden'; if (g.alive) cpLog('!video', 'graphics context lost'); });
    var parallel = gl.getExtension('KHR_parallel_shader_compile');
    function startProg(vs, fs) {
      function sh(type, src) {
        var o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o);
        return o;
      }
      var pr = gl.createProgram();
      gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs));
      gl.bindAttribLocation(pr, 0, 'p');
      gl.linkProgram(pr);
      return pr;
    }
    function finishProg(pr, names) {
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(pr) || 'a shader failed to link');
      var u = {}; names.forEach(function (n) { u[n] = gl.getUniformLocation(pr, n); });
      return { p: pr, u: u };
    }
    function prog(vs, fs, names) { return finishProg(startProg(vs, fs), names); }
    var pEasu = prog(GPU_VS, EASU_FS, ['crop', 'inSize']);
    var pRcasVid = prog(GPU_VS, RCAS_FS, ['crop', 'px', 'sharp', 'col']);
    var pRcasFbo = prog(VS_PLAIN, RCAS_FS, ['px', 'sharp', 'col']);
    var fgOk = true, pDiff, pMe, pInterp, pTiny, pMed, pResolve, fgBuilding = null;
    var pCheck = null, fgBuildAt = 0;
    function fgReady() {
      if (pInterp) return true;
      if (!fgOk) return false;
      try {
        if (!fgBuilding) fgBuildAt = performance.now();
        if (!fgBuilding) fgBuilding = [startProg(VS_PLAIN, DIFF_FS), startProg(VS_PLAIN, ME_FS), startProg(VS_PLAIN, INTERP_FS),
          startProg(VS_PLAIN, TINY_FS), startProg(VS_PLAIN, MED_FS), startProg(VS_PLAIN, RESOLVE_FS), startProg(VS_PLAIN, CHECK_FS)];
        if (parallel && !fgBuilding.every(function (pr) { return gl.getProgramParameter(pr, parallel.COMPLETION_STATUS_KHR); })) return false;
        pDiff = finishProg(fgBuilding[0], ['A', 'B']);
        pMe = finishProg(fgBuilding[1], ['P', 'N', 'inSize', 'ls']);
        pCheck = finishProg(fgBuilding[6], ['P', 'N', 'R', 'inSize']);
        pTiny = finishProg(fgBuilding[3], ['t']);
        pMed = finishProg(fgBuilding[4], ['M']);
        pResolve = finishProg(fgBuilding[5], ['P', 'N', 'M', 'L', 'useL', 'ls', 'inSize']);
        pInterp = finishProg(fgBuilding[2], ['P', 'N', 'R', 't', 'useM', 'inSize']);
        cpLog('fg', 'motion shaders ready in ' + Math.round(performance.now() - fgBuildAt) + ' ms' + (parallel ? '' : ' (page was busy while they built)'));
      } catch (e) { fgOk = false; pInterp = null; cpLog('!fg', 'could not start: ' + e.message); }
      return fgOk;
    }
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    function mkTex(mip) {
      var tx = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function (k) { gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); });
      return tx;
    }
    function mkTarget(tx, w, h, old) {
      if (old) gl.deleteFramebuffer(old);
      gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      var f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tx, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return f;
    }
    // Motion is kept at high precision where the graphics chip allows it, so slow camera moves
    // don't advance in visible little jumps.
    var floatOk = !!(gl.getExtension('EXT_color_buffer_float') || gl.getExtension('EXT_color_buffer_half_float'));
    function mkVec(tx, w, h, old) {
      if (!floatOk) return mkTarget(tx, w, h, old);
      if (old) gl.deleteFramebuffer(old);
      gl.bindTexture(gl.TEXTURE_2D, tx);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, w, h, 0, gl.RGBA, gl.HALF_FLOAT, null);
      var f = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tx, 0);
      var ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (ok) return f;
      floatOk = false; gl.deleteFramebuffer(f);
      return mkTarget(tx, w, h, null);
    }
    // Frames: a small pool of video textures (with mipmaps for the motion search).
    var POOL = 7, frames = [], free = [], mipKey = [], mipOk = [];
    for (var fi = 0; fi < POOL; fi++) { frames.push(mkTex(true)); free.push(fi); mipKey.push(''); mipOk.push(false); }
    var liveTex = mkTex(false); // the current frame when no motion analysis is needed
    var haveN = false;
    var upTex = mkTex(false), fbo = gl.createFramebuffer(), upW = 0, upH = 0;
    var midTex = mkTex(false), midFbo = null, motTex = mkTex(false), motFbo = null, medTex = mkTex(false), medFbo = null,
      resTex = [mkTex(false), mkTex(false), mkTex(false), mkTex(false), mkTex(false), mkTex(false)], resFbo = [null, null, null, null, null, null],
      resFree = [0, 1, 2, 3, 4, 5], fW = 0, fH = 0;
    var diffTex = mkTex(false), diffFbo = mkTarget(diffTex, 8, 8), diffPx = new Uint8Array(256);
    var tinyTex = [mkTex(false), mkTex(false)], tinyFbo = [mkTarget(tinyTex[0], 64, 36), mkTarget(tinyTex[1], 64, 36)];
    var tIn = 0, tN = 1, MOT = 16, RES = 4, vScale = 1;
    var checkBuf = gl.createBuffer(), checkPx = new Uint8Array(256), checkSync = null, fastGuard = false, calm = 0;
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, checkBuf);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, 256, gl.STREAM_READ);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    // The comparison result comes back without making the page wait for the graphics chip.
    var diffBufs = [gl.createBuffer(), gl.createBuffer(), gl.createBuffer()];
    diffBufs.forEach(function (b) {
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b);
      gl.bufferData(gl.PIXEL_PACK_BUFFER, 256, gl.STREAM_READ);
    });
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

    var guard = pictureGuard(gl, canvas);
    var g = { video: video, canvas: canvas, gl: gl, handle: 0, raf: 0, alive: true, settingsChanged: true, rp: true, fg: 'off' };
    video.insertAdjacentElement('afterend', canvas);
    var mode = '', outW = 0, outH = 0, crop = [0, 0, 1, 1], sharp = 0, col = [1, 1, 1], fg = 'off';

    function layout() {
      var vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) return;
      var ew = video.clientWidth, eh = video.clientHeight;
      var fb = fitBox(vw, vh, ew, eh), cw = fb.cw, ch = fb.ch;
      crop = fb.crop;
      var st = canvas.style;
      st.left = (video.offsetLeft + (ew - cw) / 2) + 'px';
      st.top = (video.offsetTop + (eh - ch) / 2) + 'px';
      st.width = cw + 'px'; st.height = ch + 'px';
      mode = picMode();
      sharp = picSharp(); col = picColor();
      var wasFg = fg;
      fg = frameGen() !== 'off' && fgReady() ? frameGen() : 'off';
      if (fg !== wasFg) restartTiming();
      var dpr = window.devicePixelRatio || 1;
      // Screen pixels, capped at 1440p. Only upscale when the screen has more pixels than the stream.
      var cap = Math.min(1, Math.sqrt(2560 * 1440 / Math.max(1, cw * dpr * ch * dpr)));
      var sw = Math.round(cw * dpr * cap), shh = Math.round(ch * dpr * cap);
      if (mode === 'fsr' && (sw <= vw * crop[2] * 1.05 || shh <= vh * crop[3] * 1.05)) mode = 'rcas';
      if (mode === 'fsr') { outW = sw; outH = shh; } else { outW = Math.round(vw * crop[2]); outH = Math.round(vh * crop[3]); }
      if (canvas.width !== outW || canvas.height !== outH) { canvas.width = outW; canvas.height = outH; }
      if (mode === 'fsr' && (upW !== outW || upH !== outH)) {
        upW = outW; upH = outH;
        gl.bindTexture(gl.TEXTURE_2D, upTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, upW, upH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, upTex, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      }
      if (fg !== 'off' && (fW !== vw || fH !== vh)) {
        if (fW) cpLog('fg', 'restarted: stream size is now ' + vw + 'x' + vh);
        restartTiming();
        fW = vw; fH = vh;
        vScale = vw >= 1400 ? 2 : 1; MOT = vScale > 1 ? 24 : 16; RES = vScale > 1 ? 6 : 4;
        var mw = Math.ceil(vw / MOT), mh = Math.ceil(vh / MOT);
        midFbo = mkTarget(midTex, vw, vh, midFbo);
        motFbo = mkVec(motTex, mw, mh, motFbo);
        medFbo = mkVec(medTex, mw, mh, medFbo);
        resTex.forEach(function (tx, i) { resFbo[i] = mkVec(tx, Math.ceil(vw / RES), Math.ceil(vh / RES), resFbo[i]); });
      }
      g.mode = mode; g.out = outW + 'x' + outH; g.fg = fg;
    }
    g.layout = layout;

    // Final stage: source texture (laid out like the video) -> [EASU] -> RCAS + colour -> screen.
    function present(src) {
      var vw = video.videoWidth, vh = video.videoHeight;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, src);
      if (mode === 'fsr' && (!engaged || fsrWithFg)) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, outW, outH);
        gl.useProgram(pEasu.p);
        gl.uniform4f(pEasu.u.crop, crop[0], crop[1], crop[2], crop[3]);
        gl.uniform2f(pEasu.u.inSize, vw, vh);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.bindTexture(gl.TEXTURE_2D, upTex);
        gl.viewport(0, 0, outW, outH);
        gl.useProgram(pRcasFbo.p);
        gl.uniform2f(pRcasFbo.u.px, 1 / outW, 1 / outH);
        gl.uniform1f(pRcasFbo.u.sharp, sharp);
        gl.uniform3f(pRcasFbo.u.col, col[0], col[1], col[2]);
      } else {
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.viewport(0, 0, outW, outH);
        gl.useProgram(pRcasVid.p);
        gl.uniform4f(pRcasVid.u.crop, crop[0], crop[1], crop[2], crop[3]);
        gl.uniform2f(pRcasVid.u.px, 1 / vw, 1 / vh);
        gl.uniform1f(pRcasVid.u.sharp, sharp);
        gl.uniform3f(pRcasVid.u.col, col[0], col[1], col[2]);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      g.lastDraw = performance.now();
      g.shown = (g.shown || 0) + 1; g.hz = refreshMs ? Math.round(1000 / refreshMs) : 0;
      guard();
    }
    function bind2(unit, tx) { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, tx); }

    // Frame generation state. Streams run at 60 fps even when the game runs at 30, so every
    // game frame arrives twice. New (different) frames are spotted, placed on the pacer's even
    // timeline, and each screen refresh shows the exact in-between moment that timeline asks for.
    // None of this depends on the game: it only ever looks at the video picture.
    var fsrWithFg = true, tNew = 0, gap = 0, rate = 0, lastIn = 0, engaged = false, streak = 0, frameNo = 0, hold = 0,
      vm = null, lastRtp = 0, rawT = 0, refreshMs = 0, rafAvg = 0, lastRaf = 0, slow = 0, pausedUntil = 0, strikes = 0, okSince = 0,
      sinceNew = 0, lowScore = 0, highScore = 0, gaps = [], wideAvg = 0, steady = 0, lastDt = 0,
      pendQ = [], pollT = 0, rhythm = null, calls = [], tickNo = 0, tickRtp = 0, lastTick60 = 0, paceLog = [], unevenGame = false, prevMissed = false, bandMid = 0, bandLow = 0, bandHigh = 0, earlyPlace = true, rafTurn = 0, fullRate = true, haveTiny = false, diffTurn = 0;
    var pacer = fgPacer(function (e) {
      e.dead = true; free.push(e.slot);
      if (e.res >= 0) { resFree.push(e.res); e.res = -1; }
    });

    // ---- Frame generation debug log. Counts what happens and writes a short report every 15
    // seconds: one line when all is well, and full detail whenever something went wrong.
    function newWindow() {
      return { raf: 0, dtSum: 0, dtMax: 0, long: 0, on: 0, shown: 0, gen: 0, real: 0, near: 0, nearCut: 0, nearGuard: 0, nearMotion: 0,
        vin: 0, fresh: 0, rep: 0, skip: 0, cuts: 0, early: 0, miss: 0, fN: 0, fSum: 0, fMax: 0, upN: 0, upSum: 0, upMax: 0, moN: 0, moSum: 0, moMax: 0,
        drN: 0, drSum: 0, drMax: 0, badN: 0, badSum: 0, badMax: 0, guardOn: 0, faults: 0, gl: 0, glCode: 0 };
    }
    var W = newWindow(), winAt = 0, okWindows = 0, reportDue = false, glCheck = false, faultCount = {}, offWhy = '', offWhyAt = 0, infoDone = false,
      T = { ms: 0, onMs: 0, gen: 0, shown: 0, holds: 0, faults: 0, issues: {}, worstHold: 0 };
    function addTime(prefix, ms) {
      W[prefix + 'N']++; W[prefix + 'Sum'] += ms; W[prefix + 'Max'] = Math.max(W[prefix + 'Max'], ms);
    }
    function fmt(v, d) { return isFinite(v) ? Number(v).toFixed(d == null ? 1 : d) : '-'; }
    function avg(sum, n) { return n ? sum / n : 0; }
    // Something broke inside the pipeline: the first few of each kind are written out in full.
    function fgFault(site, e) {
      W.faults++; T.faults++;
      var n = faultCount[site] = (faultCount[site] || 0) + 1;
      if (n > 3) return;
      var at = String((e && e.stack) || '').split('\n')[1] || '';
      cpLog('!fg-err', site + ' #' + n + ': ' + ((e && e.message) || e) + (at ? ' | ' + at.trim().slice(0, 110) : ''));
    }
    function fgInfo() {
      if (infoDone) return;
      infoDone = true;
      var name = '', ext = null;
      try { ext = gl.getExtension('WEBGL_debug_renderer_info'); name = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER)); } catch (e) {}
      cpLog('fg-help', 'report line: status, seconds, game fps, stream fps, screen Hz, shown/s, generated/s, real/s, fallback/s, hold % (refreshes that waited for a frame), buffer ms, timeline speed, % of time on');
      cpLog('fg-help', 'pace: wait/late=frame not ready, lost=game frames missing, odd=uneven arrival, slack=ms spare. gpu: fence=graphics chip wait, up/motion/draw=page ms, skip=copies dropped, long=slow refreshes');
      cpLog('fg-info', 'engine 7 | ' + name.slice(0, 90) + ' | motion data ' + (floatOk ? 'high precision' : '8-bit') + ' | stream ' + video.videoWidth + 'x' + video.videoHeight +
        ' | canvas ' + canvas.width + 'x' + canvas.height + ' | dpr ' + fmt(window.devicePixelRatio || 1, 2) + ' | ' + fg + ' | ' + mode);
    }
    // Why frame generation is standing by right now.
    function standbyReason(paused, still, known, now) {
      if (paused) return perfTier >= 2 ? 'video decoder is overloaded' : 'paused, device was overloaded';
      if (still) return 'picture is not moving';
      if (!known) return 'measuring the game';
      if (now < restUntil) return 'settling after switching off';
      if (gap <= 22) return 'game is above 45 fps, its real frames are smooth';
      if (gap >= 55) return 'game is below 18 fps';
      return '';
    }
    function fgReport(force) {
      reportDue = false;
      var clockNow = performance.now(), span = clockNow - winAt;
      if (!winAt) { winAt = clockNow; return; }
      if (span < (force ? 2000 : 14000) || fg === 'off') return;
      var w = W, s = pacer.takeStats();
      W = newWindow(); winAt = clockNow; glCheck = true;
      var perS = 1000 / span, hz = refreshMs ? 1000 / refreshMs : 0, shown = Math.max(1, w.shown), holds = s.wait + s.late, holdPct = 100 * holds / shown,
        onPct = w.raf ? 100 * w.on / w.raf : 0, fenceAvg = avg(w.fSum, w.fN), guardPct = 100 * w.guardOn / shown, nearPct = 100 * w.near / shown, issues = [];
      if (w.faults || w.gl) issues.push('errors');
      if (w.on) {
        if (holdPct > 1) issues.push(fenceAvg > refreshMs * 0.8 || w.skip > 3 ? 'late-frames-gpu' : 'late-frames-network');
        if (w.long > w.on * 0.02) issues.push('page-stutter');
        if (w.skip > 5) issues.push('gpu-behind');
        if (s.lost > Math.max(2, w.fresh * 0.02)) issues.push('lost-game-frames');
        if (guardPct > 15) issues.push('fast-motion-fallback');
        else if (nearPct > 15) issues.push('fallback-frames');
      }
      T.ms += span; T.onMs += span * onPct / 100; T.gen += w.gen; T.shown += w.shown; T.holds += holds; T.worstHold = Math.max(T.worstHold, holdPct);
      issues.forEach(function (k) { T.issues[k] = (T.issues[k] || 0) + 1; });
      var bad = issues.length > 0;
      if (!bad && ++okWindows % 4 !== 1) return;
      if (w.on) fgInfo();
      cpLog(bad ? '!fg' : 'fg', (bad ? issues.join(', ') : w.on ? 'ok' : 'standby' + (offWhy ? ' (' + offWhy + ')' : '')) + ' ' + Math.round(span / 1000) + 's game ' + (gap ? Math.round(1000 / gap) : 0) +
        ' stream ' + (rate ? Math.round(1000 / rate) : 0) + ' screen ' + Math.round(hz) + 'Hz shown ' + Math.round(w.shown * perS) + '/s gen ' + Math.round(w.gen * perS) + '/s real ' + Math.round(w.real * perS) +
        '/s fallback ' + Math.round(w.near * perS) + '/s hold ' + fmt(holdPct) + '% buffer ' + Math.round(avg(s.delaySum, s.delayN)) + 'ms speed ' + fmt(avg(s.spMin + s.spMax, 2), 3) + ' on ' + Math.round(onPct) + '%');
      if (!bad) return;
      cpLog('fg-pace', (unevenGame ? 'true-time ' : 'even-time ') + 'wait ' + s.wait + ' late ' + s.late + ' lost ' + s.lost + ' odd ' + s.odd + ' overflow ' + s.over + ' slack avg ' + fmt(avg(s.slackSum, s.slackN)) + ' min ' + (s.slackN ? fmt(s.slackMin) : '-') +
        ' buffer avg ' + Math.round(avg(s.delaySum, s.delayN)) + ' max ' + Math.round(s.delayMax) + ' queue ' + fmt(avg(s.depth, s.delayN)) + ' speed ' + (s.delayN ? fmt(s.spMin, 3) + '-' + fmt(s.spMax, 3) : '-') +
        ' in-step ' + (s.delayN ? Math.round(100 * s.locked / s.delayN) : 0) + '%');
      cpLog('fg-gpu', 'fence avg ' + fmt(fenceAvg) + ' max ' + fmt(w.fMax) + ' | up avg ' + fmt(avg(w.upSum, w.upN)) + ' max ' + fmt(w.upMax) + ' | motion avg ' + fmt(avg(w.moSum, w.moN)) + ' max ' + fmt(w.moMax) +
        ' | draw avg ' + fmt(avg(w.drSum, w.drN)) + ' max ' + fmt(w.drMax) + ' | skip ' + w.skip + ' | refresh avg ' + fmt(avg(w.dtSum, w.raf)) + ' max ' + fmt(w.dtMax) + ' long ' + w.long);
      cpLog('fg-pic', 'in ' + w.vin + ' new ' + w.fresh + ' repeat ' + w.rep + ' cuts ' + w.cuts + ' early ' + w.early + ' miss ' + w.miss + ' | fallback cut ' + w.nearCut + ' fast ' + w.nearGuard + ' no-motion ' + w.nearMotion + ' | fast-motion ' + Math.round(guardPct) +
        '% mismatch avg ' + fmt(100 * avg(w.badSum, w.badN), 0) + '% max ' + fmt(100 * w.badMax, 0) + '% | faults ' + w.faults + ' gl errors ' + w.gl + (w.glCode ? ' last 0x' + w.glCode.toString(16) : ''));
    }
    // Written when the Debug log is opened, so the newest numbers are always in the report.
    g.flushLog = function () {
      try {
        fgReport(true);
        if (!T.ms) return;
        var list = Object.keys(T.issues).map(function (k) { return k + ' x' + T.issues[k]; }).join(', ');
        cpLog('fg-sum', 'this session: ' + Math.round(T.ms / 1000) + 's watched, on ' + Math.round(100 * T.onMs / T.ms) + '%, generated ' + T.gen + ', shown ' + T.shown + ', holds ' + T.holds +
          ' (worst window ' + fmt(T.worstHold) + '%), faults ' + T.faults + (list ? ', issues: ' + list : ', no issues'));
      } catch (e) {}
    };

    var GUARD_ON = 0.14, GUARD_OFF = 0.07, restUntil = 0, stillOff = false, flipCount = 0, flipAt = 0, scoreLog = [];
    function dropPending() {
      pendQ.forEach(function (p) {
        if (p.sync) { try { gl.deleteSync(p.sync); } catch (e) {} }
        if (!p.entry) free.push(p.slot);
      });
      pendQ = [];
    }
    // Start timing from scratch (new resolution, back from another app, setting changed).
    function restartTiming() {
      dropPending(); pacer.reset();
      tNew = 0; lastRtp = 0; rawT = 0; haveN = false; haveTiny = false; engaged = false; hold = 0; sinceNew = 0; gaps = [];
      g.engaged = false; stillOff = false; fastGuard = false; calm = 0; scoreLog = []; rhythm = null; calls = []; tickRtp = 0; paceLog = []; unevenGame = false;
      if (checkSync) { try { gl.deleteSync(checkSync); } catch (e) {} checkSync = null; }
    }
    g.resume = function () { restartTiming(); lastRaf = 0; slow = 0; guard.reset(); };

    function noteArrival() {
      var now = performance.now();
      if (lastIn) { var di = now - lastIn; if (di < 100) rate = rate ? rate * 0.9 + di * 0.1 : di; }
      lastIn = now;
      return now;
    }
    // A game already running at full rate has nothing to generate. Check three frames in a
    // row out of every twelve so a drop to 30 fps is noticed within a fraction of a second.
    function lightFrame() {
      frameNo++;
      return !engaged && haveN && streak >= 120 && gap > 0 && gap < 21 && frameNo % 12 > 2;
    }
    function showLive() {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, liveTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      present(liveTex);
    }

    // Compressed video never repeats a picture exactly, so a repeat can look like a small change.
    // When recent pictures take turns between two clearly different sizes of change, the line
    // between those two groups tells new frames from repeats. Returns 0 when there's no such pattern.
    function scoreSplit(score) {
      scoreLog.push(score);
      if (scoreLog.length > 36) scoreLog.shift();
      if (scoreLog.length < 16) return 0;
      var s = scoreLog.map(function (v) { return Math.log(v + 0.5); }), o = s.slice().sort(function (a, b) { return a - b; });
      var n = o.length, total = 0, left = 0, best = -1, cut = 0, i;
      for (i = 0; i < n; i++) total += o[i];
      for (i = 0; i < n - 1; i++) {
        left += o[i];
        var a = i + 1, b = n - a, d = (total - left) / b - left / a, v = a * b * d * d;
        if (v > best) { best = v; cut = i; }
      }
      var lowN = cut + 1, highN = n - lowN;
      if (lowN < n * 0.2 || highN < n * 0.2) return 0;
      var lowSum = 0;
      for (i = 0; i < lowN; i++) lowSum += o[i];
      if ((total - lowSum) / highN - lowSum / lowN < 0.45) return 0;
      var mid = (o[cut] + o[cut + 1]) / 2, turns = 0;
      for (i = 1; i < n; i++) if ((s[i] > mid) !== (s[i - 1] > mid)) turns++;
      bandMid = mid; bandLow = lowSum / lowN; bandHigh = (total - lowSum) / highN;
      return turns >= n * 0.4 ? Math.exp(mid) - 0.5 : 0;
    }
    // Once a game has kept a steady rhythm (a new frame every 2nd or 3rd picture), close calls follow
    // it, and new frames can be expected before they are measured. A clear exception, such as a
    // hitch or a 60 fps menu, drops the rhythm until it is steady again. Adapted from SmoovPlay (MIT).
    function expected(tick) { return !!rhythm && (tick - rhythm.base) % rhythm.period === 0; }
    function keepRhythm(isNew, sure, tick) {
      if (rhythm) {
        var want = expected(tick);
        if (sure === null || (want !== isNew && sure >= 0.5)) { rhythm = null; calls = []; }
        else isNew = want;
      }
      calls.push({ tick: tick, isNew: isNew });
      if (calls.length > 24) calls.shift();
      if (!rhythm && sure !== null && calls.length === 24) {
        var first = calls.filter(function (c) { return c.isNew; })[0];
        if (first) [2, 3].forEach(function (period) {
          if (!rhythm && calls.every(function (c) { return c.isNew === ((c.tick - first.tick) % period === 0); })) rhythm = { period: period, base: first.tick };
        });
      }
      return isNew;
    }

    // Is this picture a new game frame or a repeat of the last one? The dividing line follows
    // the current scene, and the game's rhythm settles close calls, so slow scenes right after
    // fast action are never mistaken for repeats.
    function isNewFrame(score, tick) {
      if (!tNew) return true;
      var every = rate > 0 && gap > 0 ? Math.max(1, Math.round(gap / rate)) : 1;
      var line = scoreSplit(score);
      var fresh = line > 0 ? score > line : score > Math.max(2.5, Math.sqrt(Math.max(lowScore, 1) * Math.max(highScore, 2.5)));
      // Too soon and only a small change: the video encoder touching up the last picture.
      if (fresh && every >= 2 && sinceNew < every && score < highScore * 0.55) fresh = false;
      if (!fresh && score > 2.5 && (line > 0 ? sinceNew >= 4 : sinceNew > every || (sinceNew === every && score > highScore * 0.2))) fresh = true;
      var logScore = Math.log(score + 0.5), reach = logScore > bandMid ? bandHigh - bandMid : bandMid - bandLow;
      fresh = keepRhythm(fresh, line > 0 ? Math.min(1, Math.abs(logScore - bandMid) / Math.max(0.01, reach)) : null, tick);
      if (fresh) highScore = highScore ? highScore * 0.75 + score * 0.25 : score;
      else lowScore = lowScore * 0.8 + score * 0.2;
      return fresh;
    }
    // The game's frame time, ignoring the odd missed or doubled frame.
    function noteGap(dg) {
      gaps.push(dg);
      if (gaps.length > 24) gaps.shift();
      var s = gaps.slice().sort(function (a, b) { return a - b; });
      if (s.length >= 12) s = s.slice(2, -2);
      var m = s.reduce(function (a, b) { return a + b; }, 0) / s.length;
      gap = gap ? gap * 0.75 + m * 0.25 : m;
    }
    // Measures the motion between two game frames. Runs once per game frame.
    function analyse(prev, e) {
      var mw = Math.ceil(fW / MOT), mh = Math.ceil(fH / MOT), P = frames[prev.slot], N = frames[e.slot];
      gl.bindFramebuffer(gl.FRAMEBUFFER, motFbo);
      gl.viewport(0, 0, mw, mh);
      gl.useProgram(pMe.p);
      bind2(0, P); bind2(1, N);
      gl.uniform1i(pMe.u.P, 0); gl.uniform1i(pMe.u.N, 1);
      gl.uniform2f(pMe.u.inSize, fW / vScale, fH / vScale);
      gl.uniform1f(pMe.u.ls, vScale > 1 ? 1 : 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindFramebuffer(gl.FRAMEBUFFER, medFbo);
      gl.useProgram(pMed.p);
      bind2(0, motTex);
      gl.uniform1i(pMed.u.M, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindFramebuffer(gl.FRAMEBUFFER, resFbo[e.res]);
      gl.viewport(0, 0, Math.ceil(fW / RES), Math.ceil(fH / RES));
      gl.useProgram(pResolve.p);
      bind2(0, P); bind2(1, N); bind2(2, medTex); bind2(3, prev.res >= 0 ? resTex[prev.res] : medTex);
      gl.uniform1i(pResolve.u.P, 0); gl.uniform1i(pResolve.u.N, 1); gl.uniform1i(pResolve.u.M, 2); gl.uniform1i(pResolve.u.L, 3);
      gl.uniform1f(pResolve.u.useL, prev.res >= 0 ? 1 : 0);
      gl.uniform1f(pResolve.u.ls, vScale > 1 ? 1 : 0);
      gl.uniform2f(pResolve.u.inSize, fW / vScale, fH / vScale);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      if (!checkSync) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, diffFbo);
        gl.viewport(0, 0, 8, 8);
        gl.useProgram(pCheck.p);
        bind2(0, P); bind2(1, N); bind2(2, resTex[e.res]);
        gl.uniform1i(pCheck.u.P, 0); gl.uniform1i(pCheck.u.N, 1); gl.uniform1i(pCheck.u.R, 2);
        gl.uniform2f(pCheck.u.inSize, fW / vScale, fH / vScale);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, checkBuf);
        gl.readPixels(0, 0, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        checkSync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      }
      gl.flush();
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE0);
    }
    // The heavy motion work for one game frame. It runs as soon as the frame is recognised, in
    // the quiet time between two screen refreshes.
    function prepare(e) {
      var prev = pacer.before(e);
      bind2(0, frames[e.slot]); gl.generateMipmap(gl.TEXTURE_2D); mipOk[e.slot] = true;
      if (prev && !e.plain && mipOk[prev.slot] && resFree.length) { e.res = resFree.pop(); analyse(prev, e); e.motion = true; }
      gl.activeTexture(gl.TEXTURE0);
    }
    // When too much of the picture moved further than the search can follow, part of an
    // in-between picture would be right and part wrong, which looks like a tear. Those moments
    // show the real game frames instead.
    function readCheck() {
      if (!checkSync || gl.clientWaitSync(checkSync, 0, 0) === gl.TIMEOUT_EXPIRED) return;
      gl.deleteSync(checkSync); checkSync = null;
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, checkBuf);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, checkPx);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      var sum = 0;
      for (var i = 0; i < 64; i++) sum += checkPx[i * 4];
      var bad = sum / (64 * 255);
      g.badShare = bad; W.badN++; W.badSum += bad; W.badMax = Math.max(W.badMax, bad);
      if (bad > GUARD_ON) { calm = 0; if (!fastGuard) { fastGuard = true; g.guardHits = (g.guardHits || 0) + 1; } }
      else if (bad < GUARD_OFF && ++calm >= 4) fastGuard = false;
    }
    function commit(p, cut, early) {
      var now = p.at, wantMotion = fg === 'motion' && gap > 19.5 && gap < 60;
      // After a network hiccup the two pictures are too far apart to blend.
      var late = !!tNew && now - tNew > Math.max(gap * 2.5, 120);
      if (!early) sinceNew = 0;
      // The stream's own clock gives the game's exact frame timing, free of network wobble.
      var dg = tNew ? now - tNew : 0;
      if (haveN && tNew) {
        if (p.rtp && lastRtp) {
          var dr = ((p.rtp - lastRtp) >>> 0) / 90;
          if (dr > 4 && dr < 250) {
            // For an uneven game, the middle of the possible ticks keeps the error as small as it can
            // be. A steady game needs no guess: the even timeline already ignores the odd late picture.
            var startTick = p.at60;
            if (p.missed > 0 && unevenGame) startTick = Math.max(lastTick60 + 0.25, p.at60 - p.missed / 2);
            dg = (startTick - lastTick60) * (1000 / 60); p.at60 = startTick;
            // Is this game keeping an even beat, or do its frames really take different times?
            if (!p.missed && !prevMissed && gap > 0) {
              paceLog.push(Math.abs(dg - gap) > 6 ? 1 : 0);
              if (paceLog.length > 40) paceLog.shift();
              var share = paceLog.reduce(function (a, b) { return a + b; }, 0) / paceLog.length;
              if (paceLog.length >= 20) unevenGame = unevenGame ? share > 0.1 : share > 0.22;
            }
          }
        }
        if (dg > 4 && dg < 120) noteGap(dg);
      }
      lastRtp = p.rtp; lastTick60 = p.at60; prevMissed = p.missed > 0;
      rawT = rawT && dg > 0 ? rawT + dg : now;
      var e = { slot: p.slot, res: -1, mt: pacer.stamp(rawT, gap, unevenGame && gap >= 28), plain: cut || late || !haveN, motion: false, ready: false, dead: false };
      if (!pacer.isOn()) pacer.trim();
      pacer.push(e);
      if (wantMotion) {
        var moAt = performance.now();
        try { prepare(e); } catch (x) { fgFault('motion', x); }
        addTime('mo', performance.now() - moAt);
      }
      pacer.ready(e, performance.now(), early);
      tNew = now;
      haveN = true;
      return e;
    }
    function classify(p) {
      var isNew = true, cut = false, wide = 0;
      sinceNew++; W.vin++;
      if (p.compared) {
        var sum = 0, mx = 0;
        for (var i = 0; i < 64; i++) { var d = diffPx[i * 4]; sum += d; wide += diffPx[i * 4 + 1]; if (d > mx) mx = d; }
        // A camera cut changes the whole picture far more than the motion just before it:
        // show it cleanly instead of blending two unrelated pictures.
        wide /= 64;
        cut = wide > 110 && wide > wideAvg * 2.2;
        isNew = isNewFrame(sum / 64 + mx / 16, p.tick);
      }
      streak = isNew ? streak + 1 : 0;
      if (isNew) W.fresh++; else W.rep++;
      if (cut) W.cuts++;
      if (isNew) {
        if (p.compared) wideAvg = wideAvg ? wideAvg * 0.8 + wide * 0.2 : wide;
        if (p.entry) { sinceNew = 0; if (cut) p.entry.plain = true; }
        else if (pendQ.some(function (x) { return x.entry; })) free.push(p.slot); // a newer frame is already placed
        else commit(p, cut);
      } else if (p.entry) { W.miss++; pacer.remove(p.entry); } // expected a new frame, but it was a repeat
      else free.push(p.slot);
      // Generate only for low frame-rate games (about 20-40 fps), never over a still picture.
      var now = p.at, still = rate > 0 && sinceNew * rate > 250, paused = now < pausedUntil || perfTier >= 2;
      // The even timeline also smooths games with an uneven rate, up to about 50 fps. Above that
      // the real frames are already smooth. Two limits keep it from switching back and forth.
      var known = gaps.length >= 12;
      var inRange = !paused && !still && known && (engaged ? (gap > 19.5 && gap < 60) : (gap > 22 && gap < 55 && now >= restUntil));
      hold = inRange === engaged ? 0 : hold + 1;
      if (still && engaged) stillOff = true;
      if (hold >= (engaged ? (gap <= 19.5 ? 180 : 20) : stillOff ? 4 : 45) || paused || still) {
        if (engaged !== inRange && !still && !stillOff) cpLog('fg', inRange ? 'on, game running about ' + Math.round(1000 / gap) + ' fps' :
          'off, showing the game’s real frames: ' + (standbyReason(paused, still, known, now) || 'game frame rate changed') + ' (game ~' + (gap ? Math.round(1000 / gap) : 0) + ' fps)');
        // Stay settled for a few seconds so the picture doesn't keep switching back and forth.
        if (engaged && !inRange && !paused && !still) { flipCount = now - flipAt > 30000 ? 1 : flipCount + 1; flipAt = now; restUntil = now + Math.min(8000, 500 * Math.pow(2, flipCount)); }
        engaged = inRange; hold = 0;
        if (engaged) stillOff = false;
      }
      g.engaged = engaged; g.gapMs = gap; g.rateMs = rate; g.fgPaused = paused;
      var why = engaged || still ? '' : standbyReason(paused, still, known, now);
      if (why !== offWhy && now - offWhyAt > 5000) {
        offWhy = why; offWhyAt = now;
        if (why && why !== 'measuring the game') cpLog('fg', 'standing by: ' + why + ' (game ~' + (gap ? Math.round(1000 / gap) : 0) + ' fps, stream ~' + (rate ? Math.round(1000 / rate) : 0) + ' fps)');
      }
    }
    // Results are picked up as soon as they're ready. The page never waits for the graphics chip.
    function collect() {
      while (pendQ.length) {
        if (gl.isContextLost()) { pendQ = []; return; }
        var p = pendQ[0];
        if (p.sync) {
          if (gl.clientWaitSync(p.sync, 0, 0) === gl.TIMEOUT_EXPIRED) return;
          gl.deleteSync(p.sync); p.sync = null;
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, p.buf);
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, diffPx);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          addTime('f', performance.now() - p.sentAt);
          // Checked only here, just after the chip has caught up, so the page doesn't wait for it.
          if (glCheck) {
            glCheck = false;
            for (var ge = 0; ge < 4; ge++) {
              var code = gl.getError();
              if (!code || code === gl.CONTEXT_LOST_WEBGL) break;
              W.gl++; W.glCode = code; T.faults++;
              if ((faultCount.gl = (faultCount.gl || 0) + 1) <= 3) cpLog('!fg-err', 'graphics error 0x' + code.toString(16));
            }
          }
        }
        pendQ.shift();
        classify(p);
      }
    }
    function poll() {
      pollT = 0;
      if (!g.alive || !pendQ.length) return;
      try { collect(); } catch (e) { fgFault('collect', e); dropPending(); }
      if (pendQ.length) pollT = setTimeout(poll, 1);
    }
    function ingest() {
      try { collect(); } catch (e) { fgFault('collect', e); dropPending(); }
      var now = noteArrival();
      // The graphics chip is behind: skip this copy, each game frame arrives more than once.
      if (!free.length || pendQ.length >= diffBufs.length) { W.skip++; return -1; }
      var key = video.videoWidth + 'x' + video.videoHeight, slot = free.pop();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, frames[slot]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      mipOk[slot] = false;
      if (mipKey[slot] !== key) { gl.generateMipmap(gl.TEXTURE_2D); mipKey[slot] = key; }
      gl.bindFramebuffer(gl.FRAMEBUFFER, tinyFbo[tIn]);
      gl.viewport(0, 0, 64, 36);
      gl.useProgram(pTiny.p);
      gl.uniform1i(pTiny.u.t, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      var p = { slot: slot, at: now, rtp: vm && vm.rtpTimestamp ? vm.rtpTimestamp : 0, compared: haveTiny, sync: null, buf: null, sentAt: now, entry: null };
      // Pictures are counted by the stream's own clock, so one that never reached the screen doesn't shift the rhythm.
      var ticks = p.rtp && tickRtp ? Math.round(((p.rtp - tickRtp) >>> 0) / 1500) : 1;
      if (ticks < 1 || ticks > 6) { rhythm = null; calls = []; ticks = 1; }
      tickNo += ticks; tickRtp = p.rtp; p.at60 = tickNo; p.missed = ticks - 1;
      // The first copy of a new frame can miss the screen: the copy after it then carries that frame.
      p.tick = !expected(tickNo) && ticks >= 2 && expected(tickNo - 1) ? tickNo - 1 : tickNo;
      if (haveTiny) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, diffFbo);
        gl.viewport(0, 0, 8, 8);
        gl.useProgram(pDiff.p);
        bind2(0, tinyTex[tIn]); bind2(1, tinyTex[tN]);
        gl.uniform1i(pDiff.u.A, 0); gl.uniform1i(pDiff.u.B, 1);
        gl.drawArrays(gl.TRIANGLES, 0, 6);
        p.buf = diffBufs[diffTurn = (diffTurn + 1) % diffBufs.length];
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, p.buf);
        gl.readPixels(0, 0, 8, 8, gl.RGBA, gl.UNSIGNED_BYTE, 0);
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        p.sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        gl.flush();
      }
      var tt = tIn; tIn = tN; tN = tt; haveTiny = true;
      pendQ.push(p);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE0);
      // The rhythm says this is a new frame: use it for this very refresh, and check it afterwards.
      if (earlyPlace && engaged && fg === 'motion' && p.compared && expected(p.tick) && pendQ.length === 1) { W.early++; p.entry = commit(p, false, true); }
      if (!p.sync) { try { collect(); } catch (e) { fgFault('collect', e); dropPending(); } }
      else if (!pollT) pollT = setTimeout(poll, 1);
      return slot;
    }

    // Every refresh gets a picture up to 120 a second. Very fast screens, or a device that can't
    // keep that up, get an exact fraction of the screen's rate, so the spacing is always even.
    function refreshSkip() {
      if (!refreshMs) return 1;
      var capped = Math.max(1, Math.floor(16.67 / refreshMs + 0.25));
      return fullRate && refreshMs >= 8 ? 1 : capped;
    }
    function pictureFor(s) {
      if (fg === 'motion') readCheck();
      if (!s) { var last = pacer.newest(); return last ? frames[last.slot] : liveTex; }
      var a = s.a, b = s.b, t = s.t;
      if (fastGuard) W.guardOn++;
      if (t >= 0.999) { W.real++; return frames[b.slot]; }
      if (t <= 0.001) { W.real++; return frames[a.slot]; }
      // Whatever can't be generated still stays on the timeline, so motion never jumps.
      if (b.plain || fastGuard || (fg === 'motion' && !b.motion)) {
        W.near++;
        if (b.plain) W.nearCut++; else if (fastGuard) W.nearGuard++; else W.nearMotion++;
        return frames[t < 0.5 ? a.slot : b.slot];
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, midFbo);
      gl.viewport(0, 0, fW, fH);
      gl.useProgram(pInterp.p);
      bind2(0, frames[a.slot]); bind2(1, frames[b.slot]); bind2(2, resTex[Math.max(0, b.res)]);
      gl.uniform1i(pInterp.u.P, 0); gl.uniform1i(pInterp.u.N, 1); gl.uniform1i(pInterp.u.R, 2);
      gl.uniform1f(pInterp.u.t, t);
      gl.uniform1f(pInterp.u.useM, fg === 'motion' ? 1 : 0);
      gl.uniform2f(pInterp.u.inSize, fW / vScale, fH / vScale);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.activeTexture(gl.TEXTURE0);
      g.made = (g.made || 0) + 1; W.gen++;
      return midTex;
    }

    // Without frame generation: draw each video frame as it arrives (lowest delay).
    function onVideo(ts, meta) {
      if (!g.alive) return;
      vm = meta || null;
      if (video.readyState >= 2 && !gl.isContextLost()) {
        // Also re-fit straight away when the stream changes resolution.
        try {
          if (g.settingsChanged || video.videoWidth !== g.vw || video.videoHeight !== g.vh) {
            g.settingsChanged = false; g.vw = video.videoWidth; g.vh = video.videoHeight; layout();
          }
          if (fg === 'off') {
            showLive();
          } else if (lightFrame()) {
            collect(); noteArrival(); tNew = 0; lastRtp = 0; showLive();
          } else {
            var upAt = performance.now(), slot = ingest();
            addTime('up', performance.now() - upAt);
            if (!engaged) { if (slot >= 0) present(frames[slot]); else showLive(); } // nothing to generate: show it now
          }
        } catch (e) { fgFault('video', e); }
      }
      schedule();
    }
    // With frame generation: draw on every screen refresh.
    function onRefresh(now) {
      if (!g.alive) return;
      g.raf = requestAnimationFrame(onRefresh);
      if (gl.isContextLost()) return;
      try { collect(); } catch (e) { fgFault('collect', e); dropPending(); }
      var dt = lastRaf ? now - lastRaf : 0;
      lastRaf = now;
      if (dt > 0 && dt < 1000) {
        W.raf++; W.dtSum += dt; W.dtMax = Math.max(W.dtMax, dt);
        if (engaged) { W.on++; if (refreshMs && dt > refreshMs * 1.6) W.long++; }
      }
      if (!reportDue && fg !== 'off' && (!winAt || performance.now() - winAt >= 15000)) { reportDue = true; setTimeout(function () { if (g.alive) { try { fgReport(false); } catch (e) { fgFault('report', e); } } }, 0); }
      if (dt > 3.5 && dt < 40) {
        // Learn the screen's real refresh rate; one odd timing can't skew it, but a screen that
        // changes speed by itself (common on phones) is followed straight away.
        steady = Math.abs(dt - lastDt) < lastDt * 0.15 ? steady + 1 : 0;
        lastDt = dt;
        rafAvg = !rafAvg || steady >= 6 ? (steady >= 6 ? rafAvg * 0.7 + dt * 0.3 : dt) : !engaged || dt < rafAvg * 1.25 ? rafAvg * 0.97 + dt * 0.03 : rafAvg * 1.002;
        refreshMs = rafAvg;
      }
      if (engaged && refreshMs && dt > 0 && dt < 250) {
        // Uneven refreshes, or a screen that can't keep up at all, mean the device is overloaded.
        slow = slow * 0.95 + ((dt > refreshMs * 1.6 && steady < 6) || rafAvg > 24 ? 0.05 : 0);
        var clock = performance.now();
        if (slow > 0.3 && earlyPlace) {
          slow = 0; earlyPlace = false;
          cpLog('fg', 'using gentler timing to keep things smooth');
        } else if (slow > 0.3 && fsrWithFg && mode === 'fsr') {
          slow = 0; fsrWithFg = false;
          cpLog('fg', 'upscaler turned off during frame generation to keep things smooth');
        } else if (slow > 0.3 && fullRate && Math.floor(16.67 / refreshMs + 0.25) > 1) {
          slow = 0; fullRate = false;
          cpLog('fg', 'showing 60 pictures a second to keep things smooth');
        } else if (slow > 0.3) {
          // Too heavy for this device right now: step aside, for longer each time it happens.
          slow = 0; strikes++; okSince = 0; engaged = false; g.engaged = false;
          cpLog('!fg', 'paused because the device is overloaded (' + strikes + ')');
          pausedUntil = clock + Math.min(300000, 30000 * Math.pow(2, strikes - 1));
        } else if (!okSince) okSince = clock;
        else if (clock - okSince > 120000) { strikes = 0; okSince = clock; }
      }
      if (fg === 'off' || !haveN) return;
      var every = (refreshMs || 16.67) * refreshSkip();
      if (!engaged) { if (pacer.isOn()) pacer.stop(); return; }
      if (++rafTurn % refreshSkip() !== 0) return;
      if (!pacer.isOn()) pacer.start(now, gap, every);
      var drawAt = performance.now();
      try { present(pictureFor(pacer.tick(now, every))); W.shown++; } catch (e) { fgFault('draw', e); }
      addTime('dr', performance.now() - drawAt);
    }
    function schedule() {
      if (!g.alive) return;
      if (video.requestVideoFrameCallback) g.handle = video.requestVideoFrameCallback(onVideo);
      else g.handle = requestAnimationFrame(onVideo);
    }
    g.stop = function () {
      g.alive = false;
      clearTimeout(pollT);
      try { if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(g.handle); else cancelAnimationFrame(g.handle); } catch (e) {}
      try { cancelAnimationFrame(g.raf); } catch (e) {}
      canvas.remove();
      try { var ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch (e) {}
    };
    schedule();
    g.raf = requestAnimationFrame(onRefresh);
    return g;
  }

  function mainVideo() {
    var best = null, area = 0;
    document.querySelectorAll('video').forEach(function (v) {
      if (!v.srcObject) return; // the live stream, not the site's own background videos
      var r = v.getBoundingClientRect(), a = r.width * r.height;
      if (a > area) { area = a; best = v; }
    });
    return area > 20000 ? best : null;
  }

  function gpuStart(video) {
    var canvas = document.createElement('canvas');
    canvas.className = 'cp-gpu';
    canvas.style.cssText = 'position:absolute;pointer-events:none;margin:0;padding:0;border:0;visibility:hidden;';
    var gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false,
      powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) return null;
    function sh(type, src) {
      var o = gl.createShader(type); gl.shaderSource(o, src); gl.compileShader(o);
      if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o));
      return o;
    }
    var prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, GPU_VS));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, GPU_FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    gl.useProgram(prog);
    var buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER].forEach(function (k) { gl.texParameteri(gl.TEXTURE_2D, k, gl.LINEAR); });
    [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T].forEach(function (k) { gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE); });
    var U = {};
    ['crop', 'px', 'amt', 'col'].forEach(function (n) { U[n] = gl.getUniformLocation(prog, n); });

    var guard = pictureGuard(gl, canvas);
    var g = { video: video, canvas: canvas, gl: gl, prog: prog, U: U, handle: 0, alive: true, settingsChanged: true };
    canvas.addEventListener('webglcontextlost', function () { canvas.style.visibility = 'hidden'; if (g.alive) cpLog('!video', 'graphics context lost'); });
    g.resume = function () { guard.reset(); };
    video.insertAdjacentElement('afterend', canvas);

    function layout() {
      var vw = video.videoWidth, vh = video.videoHeight;
      if (!vw || !vh) return;
      var ew = video.clientWidth, eh = video.clientHeight;
      var fb = fitBox(vw, vh, ew, eh), cw = fb.cw, ch = fb.ch, crop = fb.crop;
      var st = canvas.style;
      st.left = (video.offsetLeft + (ew - cw) / 2) + 'px';
      st.top = (video.offsetTop + (eh - ch) / 2) + 'px';
      st.width = cw + 'px'; st.height = ch + 'px';
      if (canvas.width !== vw || canvas.height !== vh) { canvas.width = vw; canvas.height = vh; }
      gl.viewport(0, 0, vw, vh);
      gl.uniform4f(U.crop, crop[0], crop[1], crop[2], crop[3]);
      gl.uniform2f(U.px, 1 / vw, 1 / vh);
    }
    g.layout = layout;

    function draw() {
      if (!g.alive) return;
      if (video.readyState >= 2) {
        if (g.settingsChanged) {
          g.settingsChanged = false;
          var lvl = gpuLevel();
          // 0..10 -> 0..0.2 sharpening weight (0.2 is strong)
          gl.uniform1f(U.amt, lvl / 50);
          var sat = PURE_RP ? 1 : (C.saturation || 100) / 100;
          var con = PURE_RP ? 1 : (C.contrast || 100) / 100;
          var bri = PURE_RP ? 1 : (C.brightness || 100) / 100;
          gl.uniform3f(U.col, sat, con, bri);
          try { layout(); } catch (e) {}
        }
        try {
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
          gl.drawArrays(gl.TRIANGLES, 0, 6);
          g.lastDraw = performance.now();
          guard();
        } catch (e) {}
      }
      schedule();
    }
    function schedule() {
      if (!g.alive) return;
      if (video.requestVideoFrameCallback) g.handle = video.requestVideoFrameCallback(draw);
      else g.handle = requestAnimationFrame(draw);
    }
    g.stop = function () {
      g.alive = false;
      try { if (video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(g.handle); else cancelAnimationFrame(g.handle); } catch (e) {}
      canvas.remove();
      try { var ext = gl.getExtension('WEBGL_lose_context'); if (ext) ext.loseContext(); } catch (e) {}
    };
    schedule();
    return g;
  }

  // Attach to the playing stream (and re-attach when it changes); follow size changes.
  var gpuFails = 0, gpuFailAt = 0, fgWhyNot = '';
  function framesShown(v) {
    try { return v.getVideoPlaybackQuality().totalVideoFrames; } catch (e) { return -1; }
  }
  setInterval(function () {
    if (gpu && !bgAway && !gpu.video.paused) {
      // Only a stream that is really delivering pictures while nothing gets drawn is a fault;
      // a still image or a network pause is not.
      var shownNow = framesShown(gpu.video), clock = performance.now();
      var moving = gpu.lastShown !== undefined && (shownNow < 0 ? gpu.video.currentTime !== gpu.lastTime : shownNow !== gpu.lastShown);
      gpu.lastShown = shownNow; gpu.lastTime = gpu.video.currentTime;
      if (!gpu.lastDraw) gpu.lastDraw = clock;
      if (moving && clock - gpu.lastDraw > 2500) {
        if (clock - gpuFailAt > 120000) gpuFails = 0;
        gpuFailAt = clock; gpuFails++;
        cpLog('!video', 'enhanced picture stopped drawing, restart ' + gpuFails + ' of 3');
        gpu.stop(); gpu = null;
        if (gpuFails >= 3) gpuOk = false; // keeps failing: stay on the normal video
        applyVideoStyle();
        return;
      }
    }
    var fgOn = frameGen() !== 'off';
    var want = (gpuLevel() > 0 || fgOn) && gpuSupported() && !!lastStreaming;
    var v = want ? mainVideo() : null;
    var whyNot = !lastStreaming ? '' : !fgOn ? (bxOn() ? 'the Better xCloud engine is on' : 'switched off in settings') : !gpuSupported() ? 'this device has no WebGL2' : '';
    if (whyNot !== fgWhyNot) { fgWhyNot = whyNot; if (whyNot) cpLog('fg', 'not running: ' + whyNot); }
    var full = PURE_RP || fgOn; // the full pipeline (upscaler, frame generation)
    if (gpu && (!want || gpu.video !== v || !gpu.canvas.isConnected || !!gpu.rp !== full || gpu.gl.isContextLost())) { gpu.stop(); gpu = null; }
    if (!gpu && v) { try { gpu = full ? rpGpuStart(v) : gpuStart(v); } catch (e) { cpLog('!fg-err', 'picture pipeline could not start: ' + (e && e.message)); gpu = null; gpuOk = false; applyVideoStyle(); } }
    if (gpu) gpu.layout();
    applyFitTransform();
  }, 1000);
  window.addEventListener('resize', function () { if (gpu) gpu.settingsChanged = true; applyFitTransform(); });

  onReady(applyVideoStyle);

  // Called by the app to switch clarity presets live, without reloading.
  window.__cpSetVideo = function (v) {
    Object.assign(C, v || {});
    onReady(applyVideoStyle);
  };

  // ================================================================= rumble
  var rumbleOn = !!(C.rumble && C.rumble !== 'off');
  var actuator = {
    type: 'dual-rumble',
    effects: ['dual-rumble', 'trigger-rumble'],
    canPlayEffectType: function (t) { return t === 'dual-rumble' || t === 'trigger-rumble'; },
    playEffect: function (type, p) {
      p = p || {};
      var d = Math.max(0, p.duration || 0), delay = Math.max(0, p.startDelay || 0);
      var s = p.strongMagnitude || 0, w = p.weakMagnitude || 0;
      if (type === 'trigger-rumble') {
        s = Math.max(s, p.leftTrigger || 0);
        w = Math.max(w, p.rightTrigger || 0);
      }
      return new Promise(function (resolve) {
        setTimeout(function () {
          try { native() && native().rumble(Math.round(d), s, w); } catch (e) {}
          setTimeout(function () { resolve('complete'); }, d);
        }, delay);
      });
    },
    reset: function () {
      try { native() && native().stopRumble(); } catch (e) {}
      return Promise.resolve('complete');
    }
  };

  // ========================================================= touch controls
  var touchOn = C.touchMode === 'always' || (C.touchMode === 'auto' && !BX);
  var VPAD_ID = 'Touch Controller (STANDARD GAMEPAD Vendor: 045e Product: 02ea)';
  var vpad = {
    id: VPAD_ID, index: 0, connected: true, mapping: 'standard', timestamp: 0,
    axes: [0, 0, 0, 0], buttons: [], vibrationActuator: actuator, hapticActuators: []
  };
  for (var bi = 0; bi < 17; bi++) vpad.buttons.push({ pressed: false, touched: false, value: 0 });
  var vpadActive = false;

  function press(i, down) {
    var b = vpad.buttons[i];
    b.pressed = b.touched = down;
    b.value = down ? 1 : 0;
    vpad.timestamp = performance.now();
  }
  function setAxis(i, v) { vpad.axes[i] = v; vpad.timestamp = performance.now(); }
  function releaseAll() {
    for (var i = 0; i < vpad.buttons.length; i++) press(i, false);
    for (var a = 0; a < 4; a++) setAxis(a, 0);
  }

  // ======================================================= gamepad plumbing
  // Controllers come from two places: WebView's own Gamepad API (not on every device),
  // and the app's native bridge, which reads controllers straight from Android.
  var nav = navigator;
  var origGetGamepads = nav.getGamepads ? nav.getGamepads.bind(nav) : null;
  var inputMode = C.controllerInput || 'auto';

  function realPads() {
    var out = [];
    if (!origGetGamepads || inputMode === 'bridge') return out;
    try {
      var list = origGetGamepads() || [];
      for (var i = 0; i < list.length; i++) out.push(list[i] || null);
    } catch (e) {}
    return out;
  }

  // The app pushes controller changes here the moment they happen (window.__cpPads), so
  // reading the controller (up to 250 times a second in-game) never waits on the app.
  var bridgeVer = -1, bridgeObjs = {};
  function bridgePads() { return bridgeObjs; }

  function pullBridge() { // fallback/initial sync only
    var n = native();
    if (inputMode === 'webview' || !n || !n.padVersion) return;
    var v = n.padVersion();
    if (v === bridgeVer) return;
    try { applyBridge(v, JSON.parse(n.padState())); } catch (e) {}
  }

  window.__cpPads = function (v, arr) {
    if (inputMode === 'webview') return;
    applyBridge(v, arr);
  };

  function applyBridge(v, arr) {
    bridgeVer = v;
    var seen = {};
    arr.forEach(function (p) {
      var o = bridgeObjs[p.i], isNew = !o;
      if (!o) {
        o = bridgeObjs[p.i] = {
          id: p.id, index: p.i, connected: true, mapping: 'standard', timestamp: performance.now(),
          axes: [0, 0, 0, 0], buttons: [], vibrationActuator: actuator, hapticActuators: [], _t: -1
        };
        for (var k = 0; k < 17; k++) o.buttons.push({ pressed: false, touched: false, value: 0 });
      }
      if (o._t !== p.t) {
        o._t = p.t;
        o.timestamp = performance.now();
        var swap = C.buttonLayout === 'nintendo';
        for (var b = 0; b < 17; b++) {
          var srcB = swap ? ({ 0: 1, 1: 0, 2: 3, 3: 2 })[b] : undefined;
          var val = p.b[srcB != null ? srcB : b] || 0, btn = o.buttons[b];
          // Xbox button: passed on only in a game (it opens the in-game menu). On the website
          // pages it opened Xbox's Guide panel over the new layout, so it's ignored there.
          if (b === 16 && !lastStreaming) val = 0;
          btn.value = val;
          btn.pressed = btn.touched = val > 0.12;
        }
        var dz = Math.max(0, Math.min(0.3, (C.deadzone != null ? +C.deadzone : 5) / 100));
        for (var a = 0; a < 4; a++) {
          var av = p.a[a] || 0;
          var mag = Math.abs(av);
          av = mag <= dz ? 0 : Math.sign(av) * (mag - dz) / (1 - dz); // rescaled radial-ish deadzone
          if (a === 3 && C.invertY) av = -av;
          o.axes[a] = av;
        }
      }
      seen[p.i] = 1;
      if (isNew) {
        announce('gamepadconnected', o);
        cpLog('pad', 'controller connected: ' + padName(o) + ' (app bridge, slot ' + (p.i + 1) + ')');
      }
      if (!o._live && padMoved(o)) o._live = 1;
      if (lastStreaming) {
        var used = o._used || (o._used = {});
        for (var ub = 0; ub < 17; ub++) {
          if ((p.b[ub] || 0) > 0.3 && !used['b' + ub]) { used['b' + ub] = 1; usePending.push([o, BTN_NAMES[ub]]); }
        }
        if (!used.ls && (Math.abs(p.a[0] || 0) > 0.4 || Math.abs(p.a[1] || 0) > 0.4)) { used.ls = 1; usePending.push([o, 'left stick']); }
        if (!used.rs && (Math.abs(p.a[2] || 0) > 0.4 || Math.abs(p.a[3] || 0) > 0.4)) { used.rs = 1; usePending.push([o, 'right stick']); }
      }
      if (lastStreaming && !padInfo.firstInput[p.i]) {
        var moved = o.buttons.some(function (bt) { return bt.pressed; }) || o.axes.some(function (av) { return Math.abs(av) > 0.2; });
        if (moved) {
          padInfo.firstInput[p.i] = 1;
          cpLog('pad', 'in game: input from ' + padName(o) + ' (slot ' + (p.i + 1) + ') is reaching the game page');
        }
      }
    });
    Object.keys(bridgeObjs).forEach(function (k) {
      if (!seen[k]) {
        var o = bridgeObjs[k];
        o.connected = false;
        delete bridgeObjs[k];
        announce('gamepaddisconnected', o);
        cpLog('pad', 'controller disconnected: ' + padName(o));
      }
    });
  }

  function realPadConnected() {
    return Object.keys(bridgePads()).length > 0 || realPads().some(function (p) { return p && p.connected; });
  }

  Object.defineProperty(nav, 'getGamepads', {
    configurable: true,
    value: function () {
      padInfo.reads++;
      var list = [null, null, null, null];
      var bp = bridgePads(), bridged = Object.keys(bp);
      if (bridged.length) {
        bridged.forEach(function (k) { list[k] = bp[k]; });
        // A controller only WebView can see still counts (skipping copies of a bridged one).
        // A bridged entry that has never sent any input gives its slot to a WebView controller
        // that has (some handhelds list a dead extra device next to the real controls).
        realPads().forEach(function (gp) {
          if (!gp || !gp.connected || !(gp.index >= 0 && gp.index < 4)) return;
          var dup = bridged.some(function (k) { return samePad(bp[k], gp); });
          if (dup) return;
          if (!ownLive[gp.id] && padMoved(gp)) {
            ownLive[gp.id] = 1;
            cpLog('pad', 'input from ' + padName(gp) + ' arrives through WebView (slot ' + (gp.index + 1) + ')');
          }
          var cur = list[gp.index];
          if (cur && (cur._live || !ownLive[gp.id])) return;
          if (rumbleOn) {
            try { Object.defineProperty(gp, 'vibrationActuator', { configurable: true, value: actuator }); } catch (e) {}
          }
          list[gp.index] = gp;
        });
      } else {
        realPads().forEach(function (gp, i) {
          if (!gp) return;
          // Keep the real Gamepad object; only attach the app's rumble to it.
          if (rumbleOn) {
            try { Object.defineProperty(gp, 'vibrationActuator', { configurable: true, value: actuator }); } catch (e) {}
          }
          list[i] = gp;
        });
      }
      if (menuOpen) {
        return list.map(function (gp) { return gp ? neutral(gp) : null; });
      }
      if (vpadActive) {
        var slot = list.indexOf(null);
        if (slot < 0) slot = list.length;
        vpad.index = slot;
        list[slot] = vpad;
      }
      return list;
    }
  });

  var menuOpen = false, neutralCache = {};
  function neutral(gp) {
    var n = neutralCache[gp.index];
    if (!n) {
      n = neutralCache[gp.index] = { id: gp.id, index: gp.index, connected: true, mapping: 'standard',
        timestamp: performance.now(), axes: [0, 0, 0, 0], buttons: [], vibrationActuator: actuator, hapticActuators: [] };
      for (var k = 0; k < 17; k++) n.buttons.push({ pressed: false, touched: false, value: 0 });
    }
    return n;
  }
  // Raw controller state for the settings panel (bypasses the neutral copies above).
  function rawPads() {
    var bp = bridgePads(), keys = Object.keys(bp);
    if (keys.length) return keys.map(function (k) { return bp[k]; });
    return realPads().filter(function (p) { return p; });
  }

  var annSeq = 0;
  function announce(type, pad) {
    pad = pad || vpad;
    if (type === 'gamepadconnected') pad._cpSeq = ++annSeq;
    try {
      var ev = new Event(type);
      Object.defineProperty(ev, 'gamepad', { value: pad });
      window.dispatchEvent(ev);
    } catch (e) {}
  }

  // Controllers that were connected before a listener started (the built-in controls of a
  // handheld are connected from the moment the page opens, before Xbox's code runs). Each new
  // listener hears about those once, right after it starts, and nothing is sent twice.
  var padInfo = { listeners: 0, told: 0, reads: 0, firstInput: {}, streamAt: 0, summed: false };
  var liveListeners = new Map();
  function padsToTell(seq) {
    var out = [], bp = bridgePads();
    Object.keys(bp).forEach(function (k) { if (bp[k].connected && (bp[k]._cpSeq || 0) <= seq) out.push(bp[k]); });
    if (vpadActive && (vpad._cpSeq || 0) <= seq) out.push(vpad);
    return out;
  }
  function tellListener(fn, seq, still) {
    setTimeout(function () {
      padsToTell(seq).forEach(function (pad) {
        if (!still()) return;
        try {
          var ev = new Event('gamepadconnected');
          Object.defineProperty(ev, 'gamepad', { value: pad });
          if (typeof fn === 'function') fn.call(window, ev);
          else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(ev);
          padInfo.told++;
          if (!pad._cpTold) {
            pad._cpTold = 1;
            cpLog('pad', 'told the page about ' + padName(pad) + ' (connected before it started listening)');
          }
        } catch (e) {}
      });
    }, 0);
  }
  (function () {
    var origAdd = window.addEventListener, origRemove = window.removeEventListener;
    if (typeof origAdd !== 'function') return;
    window.addEventListener = function (type, fn, opts) {
      var self = this == null ? window : this;
      var r = origAdd.apply(self, arguments);
      if (self === window && type === 'gamepadconnected' && fn) {
        padInfo.listeners++;
        var key = { fn: fn };
        var list = liveListeners.get(fn) || [];
        list.push(key);
        liveListeners.set(fn, list);
        tellListener(fn, annSeq, function () {
          var l = liveListeners.get(fn);
          return !!(l && l.indexOf(key) >= 0);
        });
      }
      return r;
    };
    window.removeEventListener = function (type, fn) {
      var self = this == null ? window : this;
      if (self === window && type === 'gamepadconnected') liveListeners.delete(fn);
      return origRemove.apply(self, arguments);
    };
    try {
      var d = Object.getOwnPropertyDescriptor(window, 'ongamepadconnected');
      if (d && d.configurable && d.set && d.get) {
        Object.defineProperty(window, 'ongamepadconnected', {
          configurable: true, enumerable: d.enumerable,
          get: function () { return d.get.call(window); },
          set: function (fn) {
            d.set.call(window, fn);
            if (typeof fn === 'function') {
              padInfo.listeners++;
              tellListener(fn, annSeq, function () { return d.get.call(window) === fn; });
            }
          }
        });
      }
    } catch (e) {}
  })();

  var ownLive = {};
  function padMoved(gp) {
    try {
      for (var i = 0; i < gp.buttons.length; i++) if (gp.buttons[i] && gp.buttons[i].pressed) return true;
      for (var a = 0; a < gp.axes.length; a++) if (Math.abs(gp.axes[a]) > 0.2) return true;
    } catch (e) {}
    return false;
  }
  function padIds(pad) {
    var m = /Vendor:\s*([0-9a-f]{4})\s*Product:\s*([0-9a-f]{4})/i.exec(String((pad && pad.id) || ''));
    return m ? (m[1] + ':' + m[2]).toLowerCase() : '';
  }
  function padBase(pad) {
    return String((pad && pad.id) || '').replace(/\s*\((STANDARD GAMEPAD\s*)?Vendor:.*$/i, '').trim().toLowerCase();
  }
  function samePad(a, b) {
    var ia = padIds(a), ib = padIds(b);
    if (ia && ib && ia !== ib) return false;
    var na = padBase(a), nb = padBase(b);
    return na === nb || (na && nb && (na.indexOf(nb) >= 0 || nb.indexOf(na) >= 0));
  }
  function padName(pad) {
    var ids = padIds(pad);
    return (String((pad && pad.id) || 'controller').replace(/\s*\((STANDARD GAMEPAD\s*)?Vendor:.*$/i, '').slice(0, 60) || 'controller') + (ids ? ' [' + ids + ']' : '');
  }
  function padNameOld(pad) {
    return String((pad && pad.id) || 'controller').replace(/\s*\(STANDARD GAMEPAD.*$/, '').slice(0, 60) || 'controller';
  }

  // Initial sync, plus a slow safety net in case a push was missed.
  pullBridge();
  setInterval(pullBridge, 1000);

  // Button names in Xbox order, as the app bridge sends them (before any A/B swap setting).
  var BTN_NAMES = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'left stick click', 'right stick click',
    'd-pad up', 'd-pad down', 'd-pad left', 'd-pad right', 'Xbox button'];
  var usePending = [];
  setInterval(function () {
    if (!usePending.length) return;
    var by = new Map();
    usePending.forEach(function (u) { var l = by.get(u[0]) || []; l.push(u[1]); by.set(u[0], l); });
    usePending = [];
    by.forEach(function (names, pad) {
      cpLog('pad', 'in game: first use of ' + names.join(', ') + ' on ' + padName(pad) + (C.buttonLayout === 'nintendo' ? ' (A/B and X/Y swapped by setting)' : ''));
    });
  }, 3000);

  // What each route can see, at page start and whenever WebView's own list changes.
  var lastOwn = null;
  function ownPadNames() {
    if (!origGetGamepads) return 'no Gamepad API';
    var names = [];
    try {
      var l = origGetGamepads() || [];
      for (var i = 0; i < l.length; i++) if (l[i] && l[i].connected) names.push(padName(l[i]) + ' (slot ' + (i + 1) + ')');
    } catch (e) { return 'error'; }
    return names.length ? names.join(', ') : 'none';
  }
  setTimeout(function () {
    var n = native(), bp = bridgePads();
    var bridged = Object.keys(bp).map(function (k) { return padName(bp[k]) + ' (slot ' + (+k + 1) + ')'; });
    lastOwn = ownPadNames();
    cpLog('pad', 'controllers at page start: app bridge ' + (n && n.padVersion ? (bridged.length ? bridged.join(', ') : 'none') : 'not available') +
      ' | WebView ' + lastOwn + ' | input ' + inputMode);
  }, 2500);
  setInterval(function () {
    if (lastOwn === null) return;
    var now = ownPadNames();
    if (now !== lastOwn) { lastOwn = now; cpLog('pad', 'WebView now sees: ' + now); }
  }, 1500);
  // Buttons that arrive as keyboard keys during a game (names only; typed characters are never logged).
  var keysSeen = {}, keysLogged = 0;
  window.addEventListener('keydown', function (e) {
    if (!lastStreaming || keysLogged >= 8) return;
    var t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return;
    var k = String(e.key || '');
    var name = k.length === 1 ? 'a character key' : (k || 'no name');
    var ch = k.length === 1;
    var sig = ch ? 'char' : name + '|' + (e.code || '') + '|' + (e.keyCode || 0);
    if (keysSeen[sig]) return;
    keysSeen[sig] = 1; keysLogged++;
    cpLog('pad', 'in game: key event reached the page: ' + name + (ch ? '' : ', code ' + (e.code || 'none') + ', keyCode ' + (e.keyCode || 0)));
  }, true);

  // A few seconds into each game: which controllers the game page can see and whether it reads them.
  setInterval(function () {
    if (!lastStreaming) {
      if (padInfo.streamAt) { var bpx = bridgePads(); Object.keys(bpx).forEach(function (k) { bpx[k]._used = null; }); }
      padInfo.streamAt = 0; padInfo.summed = false; padInfo.firstInput = {}; return;
    }
    if (!padInfo.streamAt) { padInfo.streamAt = Date.now(); padInfo.reads = 0; return; }
    if (padInfo.summed || Date.now() - padInfo.streamAt < 8000) return;
    padInfo.summed = true;
    var secs = (Date.now() - padInfo.streamAt) / 1000;
    var bp = bridgePads(), bridged = Object.keys(bp).map(function (k) { return padName(bp[k]) + ' (slot ' + (+k + 1) + ')'; });
    var own = realPads().filter(function (p) { return p && p.connected; }).map(padName);
    cpLog('pad', 'in game: app bridge ' + (bridged.length ? bridged.join(', ') : 'none') +
      ' | WebView ' + (own.length ? own.join(', ') : 'none') + (vpadActive ? ' | touch controls on' : '') +
      ' | page listening ' + (padInfo.listeners ? 'yes' : 'no') + ', told about ' + padInfo.told +
      ' | page reads controllers ' + Math.round(padInfo.reads / secs) + '/s | input ' + inputMode + (menuOpen ? ' | menu open' : ''));
  }, 1000);

  // ========================================================== quick access
  // Tell the app when a game is streaming (it hides the floating gear then).
  var lastStreaming = null;
  setInterval(function () {
    var on = streaming() || location.pathname.indexOf('/launch/') >= 0;
    if (on !== lastStreaming) {
      lastStreaming = on;
      try { native() && native().setStreaming(on); } catch (e) {}
    }
  }, 700);

  // ================================================================ settings
  // A gear in the Xbox header (cloned from the site's own Search button so it matches),
  // opening a panel styled like the site's Settings screen.
  var GEAR_PATH = 'M19.14,12.94c0.04,-0.3 0.06,-0.61 0.06,-0.94c0,-0.32 -0.02,-0.64 -0.07,-0.94l2.03,-1.58c0.18,-0.14 0.23,-0.41 0.12,-0.61l-1.92,-3.32c-0.12,-0.22 -0.37,-0.29 -0.59,-0.22l-2.39,0.96c-0.5,-0.38 -1.03,-0.7 -1.62,-0.94L14.4,2.81c-0.04,-0.24 -0.24,-0.41 -0.48,-0.41h-3.84c-0.24,0 -0.43,0.17 -0.47,0.41L9.25,5.35C8.66,5.59 8.12,5.92 7.63,6.29L5.24,5.33c-0.22,-0.08 -0.47,0 -0.59,0.22L2.74,8.87C2.62,9.08 2.66,9.34 2.86,9.48l2.03,1.58C4.84,11.36 4.8,11.69 4.8,12s0.02,0.64 0.07,0.94l-2.03,1.58c-0.18,0.14 -0.23,0.41 -0.12,0.61l1.92,3.32c0.12,0.22 0.37,0.29 0.59,0.22l2.39,-0.96c0.5,0.38 1.03,0.7 1.62,0.94l0.36,2.54c0.05,0.24 0.24,0.41 0.48,0.41h3.84c0.24,0 0.44,-0.17 0.47,-0.41l0.36,-2.54c0.59,-0.24 1.13,-0.56 1.62,-0.94l2.39,0.96c0.22,0.08 0.47,0 0.59,-0.22l1.92,-3.32c0.12,-0.22 0.07,-0.47 -0.12,-0.61L19.14,12.94zM12,15.6c-1.98,0 -3.6,-1.62 -3.6,-3.6s1.62,-3.6 3.6,-3.6s3.6,1.62 3.6,3.6S13.98,15.6 12,15.6z';
  var SVGNS = 'http://www.w3.org/2000/svg';

  function gearSvg(like) {
    var svg = document.createElementNS(SVGNS, 'svg');
    if (like) {
      ['class', 'width', 'height', 'style', 'aria-hidden'].forEach(function (a) {
        var v = like.getAttribute(a); if (v != null) svg.setAttribute(a, v);
      });
    } else {
      svg.setAttribute('width', '24'); svg.setAttribute('height', '24');
    }
    svg.setAttribute('viewBox', '0 0 24 24');
    var path = document.createElementNS(SVGNS, 'path');
    path.setAttribute('d', GEAR_PATH);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.5');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    return svg;
  }

  // Icon-only buttons in the top bar (search, devices, controller...). The gear goes after
  // the right-most one, i.e. just left of the profile picture / Sign in.
  function topBar() {
    return document.querySelector('header, [role="banner"]') || document.body;
  }

  function isTopIcon(el) {
    if (el.classList.contains('cp-header-gear') || !el.querySelector('svg') || el.querySelector('img')) return null;
    if (el.closest('#StreamHud, .cp-hud-gear, .cpm-backdrop')) return null;
    var r = el.getBoundingClientRect();
    if (r.width === 0 || r.width > 90 || r.top > 140 || r.top < -10) return null;
    return r;
  }

  function rightmostTopIcon() {
    var best = null, bestR = null;
    // Whole page: on some pages the top bar sits over the hero art, outside any <header>.
    document.querySelectorAll('button, a').forEach(function (el) {
      var r = isTopIcon(el);
      if (r && (!bestR || r.right > bestR.right)) { best = el; bestR = r; }
    });
    return best;
  }

  function cleanClone(src) {
    var btn = src.cloneNode(true);
    var oldSvg = btn.querySelector('svg');
    // Drop everything that isn't on the path to the icon (tooltips, labels, badges).
    Array.prototype.slice.call(btn.querySelectorAll('*')).forEach(function (el) {
      if (!btn.contains(el) || el === oldSvg || oldSvg.contains(el) || el.contains(oldSvg)) return;
      el.remove();
    });
    Array.prototype.slice.call(btn.attributes).forEach(function (a) {
      if (/^(id|href|aria-|data-|title|target|rel)/.test(a.name)) btn.removeAttribute(a.name);
    });
    btn.querySelectorAll('[id],[aria-describedby]').forEach(function (el) {
      el.removeAttribute('id'); el.removeAttribute('aria-describedby');
    });
    oldSvg.parentNode.replaceChild(gearSvg(oldSvg), oldSvg);
    return btn;
  }

  var headerReported = null;
  function ensureHeaderGear() {
    if (lastStreaming || location.pathname.indexOf('/launch/') >= 0) { // in-game: no header gear
      var g0 = document.querySelector('.cp-header-gear');
      if (g0) g0.remove();
      return;
    }
    var existing = document.querySelector('.cp-header-gear');
    // Cheap check first: still attached next to the same kind of icon, and nothing to its right.
    var ok = existing && existing.isConnected && existing.previousElementSibling &&
      isTopIcon(existing.previousElementSibling) && !(existing.nextElementSibling && isTopIcon(existing.nextElementSibling));
    if (!ok) {
      var anchor = rightmostTopIcon();
      if (existing) existing.remove();
      existing = null;
      if (anchor) {
        var btn = cleanClone(anchor);
        btn.classList.add('cp-header-gear');
        btn.setAttribute('role', 'button');
        btn.setAttribute('tabindex', '0');
        btn.setAttribute('aria-label', 'Settings');
        btn.addEventListener('click', function (e) {
          e.preventDefault(); e.stopPropagation(); openSettingsUi();
        }, true);
        anchor.parentNode.insertBefore(btn, anchor.nextSibling);
        existing = btn;
      }
    }
    var present = !!existing;
    if (present !== headerReported) {
      headerReported = present;
      try { native() && native().setHeaderButton(present); } catch (e) {}
    }
  }
  onReady(function () { setInterval(ensureHeaderGear, 1000); ensureHeaderGear(); });

  var CHEVRON = '<svg width="16" height="16" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var CHECK = '<svg width="18" height="18" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var CLARITY = [['off', 'Off'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['vivid', 'Vivid'], ['custom', 'Custom']];

  function remotePlayUrl() {
    var m = location.pathname.match(/^\/([a-z]{2}-[a-z]{2})\//i);
    return 'https://www.xbox.com/' + (m ? m[1] : 'en-US') + '/play/consoles';
  }

  var menuEl = null, rows = [], focusIdx = 0, page = 'main', rootPage = 'main', padTimer = null;

  // Remote Play settings: picture options apply instantly (display only); resolution and
  // connection apply the next time you connect to your console.
  var FITS = [['contain', 'Fit'], ['balanced', 'Fill, less stretch'], ['cover', 'Zoom to fill'], ['fill', 'Stretch']];
  var RP_RES = [['auto', 'Auto (1080p HQ)'], ['720p', '720p'], ['1080p', '1080p'], ['1080p_hq', '1080p HQ']];
  function nextOf(list, cur) {
    var i = list.findIndex(function (x) { return x[0] === cur; });
    return list[(i + 1) % list.length];
  }
  function nameOf(list, cur) { return (list.filter(function (x) { return x[0] === cur; })[0] || list[0])[1]; }

  var FG_OPTS = [['motion', 'On (motion)'], ['blend', 'On (blend, lighter)'], ['off', 'Off']];
  var FG_SUB = 'Turns 30 fps games into smooth 60+ fps (adds a small delay)';
  var RP_UPS = [['fsr', 'FSR 1.0'], ['sharpen', 'Sharpen only'], ['off', 'Off']];
  var RP_SHARP = [['off', 'Off'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High']];
  var RP_SMOOTH = [['lowest', 'Lowest delay'], ['slight', 'Slight delay (smooth)'], ['smooth', 'Smoother'], ['extra', 'Smoothest'], ['auto', 'Website default']];
  var RP_COLOR = [['off', 'Off'], ['light', 'Light'], ['vivid', 'Vivid']];
  // Close app asks for a second press, so a stray tap can't end a game.
  var closeArmedAt = 0;
  function closeItem() {
    var armed = Date.now() - closeArmedAt < 4000;
    return { label: armed ? 'Press again to close' : 'Close app', sub: 'Ends the stream and fully closes the app', go: function () {
      if (Date.now() - closeArmedAt < 4000) { native() && native().exitApp(); return; }
      closeArmedAt = Date.now();
      render(page, focusIdx);
      setTimeout(function () { if (menuEl) render(page, focusIdx); }, 4100);
    } };
  }
  function remoteItems() {
    return [
      closeItem(),
      { label: 'Clarity boost', detail: clarityName(C.clarityPreset || 'off'), go: function () { render('clarity'); } },
      { label: 'Screen fit', detail: nameOf(FITS, C.videoFit || 'contain'), go: function () {
        var n = nextOf(FITS, C.videoFit || 'contain');
        C.videoFit = n[0]; savePref('video_fit', n[0]); applyVideoStyle(); render('remote', focusIdx);
      } },
      { label: 'Stream stats', detail: C.showStats ? 'On' : 'Off', go: function () {
        C.showStats = !C.showStats; savePref('show_stats', C.showStats, 'b'); render('remote', focusIdx);
      } },
      statsClearItem(),
      barOpacityItem(),
      { label: 'Frame generation', sub: FG_SUB,
        detail: nameOf(FG_OPTS, C.frameGen || 'motion'), go: function () {
        var n = nextOf(FG_OPTS, C.frameGen || 'motion');
        C.frameGen = n[0]; savePref('frame_gen', n[0]); applyVideoStyle(); render('remote', focusIdx);
      } },
      { label: 'Upscaler', sub: 'FSR 1.0 upscales to your screen\u2019s full resolution',
        detail: nameOf(RP_UPS, C.rpUpscaler || 'fsr'), go: function () {
        var n = nextOf(RP_UPS, C.rpUpscaler || 'fsr');
        C.rpUpscaler = n[0]; savePref('rp_upscaler', n[0]); applyVideoStyle(); render('remote', focusIdx);
      } },
      { label: 'Sharpness', sub: 'AMD RCAS sharpening, changes instantly',
        detail: nameOf(RP_SHARP, C.rpSharpen || 'medium'), go: function () {
        var n = nextOf(RP_SHARP, C.rpSharpen || 'medium');
        C.rpSharpen = n[0]; savePref('rp_sharpen', n[0]); applyVideoStyle(); render('remote', focusIdx);
      } },
      { label: 'Smoothness', sub: 'A small buffer keeps motion even on busy networks',
        detail: nameOf(RP_SMOOTH, C.rpBuffer || 'slight'), go: function () {
        var n = nextOf(RP_SMOOTH, C.rpBuffer || 'slight');
        C.rpBuffer = n[0]; savePref('rp_buffer', n[0]); applyVideoStyle(); render('remote', focusIdx);
      } },
      { label: 'Color boost', sub: 'Richer colour, changes instantly',
        detail: nameOf(RP_COLOR, C.rpColor || 'off'), go: function () {
        var n = nextOf(RP_COLOR, C.rpColor || 'off');
        C.rpColor = n[0]; savePref('rp_color', n[0]); applyVideoStyle(); render('remote', focusIdx);
      } },
      { label: 'Resolution', sub: 'Applies next time you connect', detail: nameOf(RP_RES, C.rpResolution || 'auto'), go: function () {
        var n = nextOf(RP_RES, C.rpResolution || 'auto');
        C.rpResolution = n[0]; savePref('rp_resolution', n[0]); render('remote', focusIdx);
      } },
      { label: 'Connection', sub: 'Applies next time you connect',
        detail: C.remotePlayMode === 'standard' ? 'Standard' : 'Auto (fastest)', go: function () {
        C.remotePlayMode = C.remotePlayMode === 'standard' ? 'auto' : 'standard';
        savePref('remote_play_mode', C.remotePlayMode); render('remote', focusIdx);
      } },
      { label: 'Touch controls', sub: 'Show or hide on-screen buttons', go: function () { close(); window.__cpTouch && __cpTouch.toggle(); } },
      { label: 'Debug log', sub: 'See what\u2019s failing and copy it to send', go: function () { if (gpu && gpu.flushLog) gpu.flushLog(); close(); native() && native().openDebug(); } },
      { label: 'App settings', go: function () { close(); native() && native().openSettings(); } },
    ];
  }

  // Gear in the in-game bar (next to the Xbox and controller buttons), cloned from the bar's
  // own button so it matches. Used wherever the enhancement engine isn't adding its own.
  function findHud() {
    return document.getElementById('StreamHud') ||
      document.querySelector('[id*="StreamHud" i], [class*="StreamHud" i], [data-testid*="stream-hud" i]');
  }

  function ensureHudGear() {
    var hud = findHud();
    if (!hud) return;
    // The engine's own button (titled "Settings") may come and go as Xbox redraws the bar;
    // whenever it's missing, ours is there instead, so a gear is always available.
    var engineBtn = hud.querySelector('button[title="Settings"]:not(.cp-hud-btn)');
    var mine = hud.querySelector('.cp-hud-gear');
    if (engineBtn) { if (mine) mine.remove(); return; }
    if (mine) return;
    var org = hud.querySelector('div[class^=HUDButton], div[class*="HUDButton"]');
    if (!org) { var anyBtn = hud.querySelector('button svg'); org = anyBtn && anyBtn.closest('button').parentElement; }
    var btnOrg = org && org.querySelector('button');
    var svgOrg = btnOrg && btnOrg.querySelector('svg');
    if (!svgOrg) return;
    var box = org.cloneNode(true);
    box.classList.add('cp-hud-gear');
    var b = box.querySelector('button');
    b.classList.add('cp-hud-btn');
    b.setAttribute('title', 'Settings');
    b.setAttribute('aria-label', 'Settings');
    b.removeAttribute('id');
    var svg = box.querySelector('svg');
    var g = gearSvg(svg);
    g.style.fill = 'none';
    svg.parentNode.replaceChild(g, svg);
    b.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      if (PURE_RP) window.__cpMenu.open(); else openSettingsUi();
    }, true);
    var parent = org.parentElement;
    parent.insertBefore(box, parent.lastElementChild);
  }
  onReady(function () {
    setInterval(function () { if (lastStreaming && !bgAway) ensureHudGear(); }, 2000);
    // React to the bar being redrawn right away, not just on the timer.
    var watched = null;
    setInterval(function () {
      var hud = findHud();
      if (!hud || hud === watched) return;
      watched = hud;
      var hudQueued = false;
      new MutationObserver(function () {
        if (hudQueued) return;
        hudQueued = true;
        requestAnimationFrame(function () { hudQueued = false; ensureHudGear(); });
      }).observe(hud, { childList: true, subtree: true });
    }, 1000);
  });

  function mainItems() {
    var preset = (CLARITY.filter(function (c) { return c[0] === (C.clarityPreset || 'off'); })[0] || CLARITY[0])[1];
    var items = [
      closeItem(),
      { label: 'Screen fit', sub: 'Tap to change: black bars, fill, zoom or stretch', detail: nameOf(FITS, C.videoFit || 'contain'), go: function () {
        var n = nextOf(FITS, C.videoFit || 'contain');
        C.videoFit = n[0]; savePref('video_fit', n[0]); applyVideoStyle(); render('main', focusIdx);
      } },
      { label: 'Advanced settings', sub: 'Stream quality, picture, audio, controller, touch', go: function () { render('advanced'); } },
      { label: 'Location', sub: 'The country Xbox sees when you sign in', detail: locationName(), go: function () { render('region'); } },
      { label: 'Server region', sub: 'Which Xbox data center runs your cloud games', detail: regionName(C.region), go: function () { render('region'); } },
      { label: 'Clarity boost', detail: preset, go: function () { render('clarity'); } },
      { label: 'Remote Play', sub: 'Play games installed on your Xbox console', go: function () { close(); location.href = remotePlayUrl(); } }
    ];
    if (bxOn()) items.push({ label: 'Better xCloud settings', sub: 'Upscaling, mouse & keyboard and more', go: function () {
      close(); setTimeout(function () { if (window.__cpOpenBx) __cpOpenBx(); }, 60);
    } });
    items.push(
      { label: 'Edit touch layout', go: function () { close(); window.__cpTouch && __cpTouch.edit(); } },
      { label: 'App settings', sub: 'Everything else, in the full settings screen', go: function () { close(); native() && native().openSettings(); } },
      { label: 'Debug log', sub: 'See what\u2019s failing and copy it to send', go: function () { if (gpu && gpu.flushLog) gpu.flushLog(); close(); native() && native().openDebug(); } },
      { label: 'Reload', go: function () { location.reload(); } }
    );
    return items;
  }

  // ---- Advanced settings: every option implemented by the app itself, so it works whether
  // or not the enhancement engine runs. Left/right (or tap) changes a value.
  function savePref(key, value, type) {
    try { native() && native().setPrefTyped(key, String(value), type || 's'); } catch (e) {}
  }
  function choice(label, key, cfgKey, opts, opt) {
    opt = opt || {};
    var cur = C[cfgKey] != null ? String(C[cfgKey]) : String(opts[0][0]);
    var idx = Math.max(0, opts.findIndex(function (o) { return String(o[0]) === cur; }));
    return { label: label, sub: opt.sub, detail: opts[idx][1], adjustable: true, adjust: function (d) {
      var n = opts[(idx + d + opts.length) % opts.length];
      C[cfgKey] = n[0]; savePref(key, n[0], opt.type || 's');
      if (opt.live) opt.live(n[0]);
      if (opt.reconnect) needReconnect();
    } };
  }
  function stepper(label, key, cfgKey, min, max, step, suffix, opt) {
    opt = opt || {};
    var cur = parseInt(C[cfgKey], 10); if (isNaN(cur)) cur = opt.def != null ? opt.def : min;
    var shown = opt.fmt ? opt.fmt(cur) : cur + (suffix || '');
    return { label: label, sub: opt.sub, detail: shown, adjustable: true, adjust: function (d) {
      var v = Math.max(min, Math.min(max, cur + d * step));
      C[cfgKey] = v; savePref(key, v, 'i');
      if (opt.live) opt.live(v);
    } };
  }
  function toggle(label, key, cfgKey, opt) {
    opt = opt || {};
    var on = !!C[cfgKey];
    return { label: label, sub: opt.sub, detail: on ? 'On' : 'Off', adjustable: true, adjust: function () {
      C[cfgKey] = !on; savePref(key, !on, 'b');
      if (opt.live) opt.live(!on);
    } };
  }
  function regionOpts() {
    var list = [['auto', 'Auto (closest)']];
    (C.regions || []).forEach(function (r) { list.push([r, r]); });
    return list;
  }
  // Stream settings (resolution, codec, bitrate, server) are fixed when a stream starts. Changed
  // mid-game, the stream reconnects as soon as the panel closes, so they apply right away.
  var pendingReconnect = false, regionChanged = false;
  function nextText() {
    return lastStreaming ? 'Applies when you close this menu (the stream restarts)' : 'Applies when the next game starts';
  }
  // Stream settings are fixed by the server when a stream starts, so a change mid-game
  // restarts the stream straight away (a moment after the last change, so you can step
  // through values). The last frame stays on screen until the new stream is playing.
  var reconnectTimer = null;
  function needReconnect() {
    if (!lastStreaming) return;
    if (menuEl) { pendingReconnect = true; return; } // waits until you close the menu
    clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(reconnectNow, 600);
  }
  function reconnectNow() {
    try {
      var v = mainVideo(), shot = '';
      if (v && v.videoWidth) {
        var w = 960, h = Math.round(w * v.videoHeight / v.videoWidth);
        var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
        cv.getContext('2d').drawImage(v, 0, 0, w, h);
        shot = cv.toDataURL('image/jpeg', 0.75);
      }
      sessionStorage.setItem('cp.resume', JSON.stringify({ t: Date.now(), img: shot }));
    } catch (e) {}
    setTimeout(function () { location.reload(); }, 250); // lets the app finish saving
  }
  window.__cpReconnect = needReconnect;
  function livePicture() { C.clarityPreset = 'custom'; savePref('clarity_preset', 'custom', 's'); applyVideoStyle(); }

  function advancedItems() {
    var NEXT = nextText();
    return [
      { header: 'Latency' },
      choice('Latency', 'latency_mode', 'latencyMode', [['balanced', 'Balanced'], ['lowest', 'Lowest']], {
        sub: 'Lowest: 720p and no video buffer for the quickest response',
        reconnect: true,
        live: function (v) {
          var low = v === 'lowest';
          C.resolution = low ? '720p' : '1080p'; savePref('resolution', C.resolution, 's');
          C.lowLatency = low; savePref('low_latency', low, 'b');
        }
      }),
      { header: 'Stream' },
      choice('Resolution', 'resolution', 'resolution', [['auto', 'Auto'], ['720p', '720p'], ['1080p', '1080p'], ['1080p_hq', '1080p HQ']], { sub: NEXT, reconnect: true }),
      choice('Video codec', 'codec', 'codec', [['auto', 'Auto'], ['h264_high', 'H.264 High'], ['h264_main', 'H.264 Main'], ['h264_baseline', 'H.264 Baseline']], { sub: NEXT, reconnect: true }),
      choice('Max bitrate', 'max_bitrate', 'maxBitrate', [[0, 'Unlimited'], [40000, '40 Mbps'], [30000, '30 Mbps'], [20000, '20 Mbps'], [15000, '15 Mbps'], [10000, '10 Mbps'], [8000, '8 Mbps'], [5000, '5 Mbps'], [3000, '3 Mbps']], { sub: NEXT, reconnect: true }),
      choice('Server region', 'region', 'region', regionOpts(), { sub: lastStreaming ? NEXT : 'Applies when you close this menu', reconnect: true, live: function () { regionChanged = true; } }),
      { header: 'Picture (changes instantly)' },
      choice('Frame generation', 'frame_gen', 'frameGen', FG_OPTS, { sub: FG_SUB, live: function () { applyVideoStyle(); } }),
      choice('Screen fit', 'video_fit', 'videoFit', FITS, { sub: 'Fill, less stretch: a little zoom and a little stretch instead of a lot of one', live: function () { applyVideoStyle(); } }),
      stepper('Sharpness', 'sharpness', 'sharpness', 0, 10, 1, '', { fmt: function (v) { return v ? String(v) : 'Off'; }, live: livePicture }),
      choice('Sharpen style', 'clarity_algo', 'clarityAlgo', [['sharpen', 'Crisp'], ['unsharp', 'Natural']], { live: livePicture }),
      stepper('Saturation', 'saturation', 'saturation', 50, 150, 5, '%', { def: 100, live: livePicture }),
      stepper('Contrast', 'contrast', 'contrast', 50, 150, 5, '%', { def: 100, live: livePicture }),
      stepper('Brightness', 'brightness', 'brightness', 50, 150, 5, '%', { def: 100, live: livePicture }),
      { header: 'Audio' },
      stepper('Game volume', 'volume', 'volume', 50, 300, 25, '%', { def: 100, live: function () { applyVolume(); } }),
      { header: 'Controller' },
      choice('Button layout', 'button_layout', 'buttonLayout', [['xbox', 'Xbox'], ['nintendo', 'Swap A/B and X/Y']], { sub: 'For handhelds with Nintendo-style button labels' }),
      stepper('Stick deadzone', 'deadzone', 'deadzone', 0, 30, 2, '%', { def: 5 }),
      toggle('Invert right stick Y', 'invert_y', 'invertY'),
      choice('Rumble', 'rumble', 'rumble', [['auto', 'Controller, else phone'], ['controller', 'Controller only'], ['phone', 'Phone only'], ['off', 'Off']], { sub: 'Applies after reload' }),
      stepper('Rumble strength', 'rumble_strength', 'rumbleStrength', 10, 100, 10, '%', { def: 100 }),
      { header: 'Touch controls' },
      choice('On-screen buttons', 'touch_mode', 'touchMode', [['auto', 'When no controller'], ['always', 'Always'], ['off', 'Off']], { sub: 'Applies after reload' }),
      stepper('Opacity', 'touch_opacity', 'touchOpacity', 10, 100, 10, '%', { def: 60 }),
      stepper('Size', 'touch_size', 'touchSize', 50, 150, 10, '%', { def: 100 }),
      { label: 'Edit touch layout', go: function () { close(); window.__cpTouch && __cpTouch.edit(); } },
      { header: 'Overlay & performance' },
      toggle('Stream stats', 'show_stats', 'showStats'),
      statsClearItem(),
      barOpacityItem(),
      toggle('Zero-buffer mode', 'low_latency', 'lowLatency', { sub: 'Quicker response, but glitches if packets drop' }),
      toggle('Keep running in background', 'keep_alive', 'keepAlive'),
      toggle('Sound in background', 'bg_audio', 'bgAudio'),
      toggle('Faster page loading', 'fast_art', 'fastArt'),
      { header: 'Remote Play' },
      choice('Connection', 'remote_play_mode', 'remotePlayMode', [['auto', 'Auto (fastest)'], ['standard', 'Standard']], { sub: NEXT, reconnect: true }),
      choice('Upscaler', 'rp_upscaler', 'rpUpscaler', RP_UPS, { sub: 'FSR 1.0 upscales to your screen\u2019s full resolution', live: function () { applyVideoStyle(); } }),
      choice('Sharpness', 'rp_sharpen', 'rpSharpen', RP_SHARP, { sub: 'AMD RCAS sharpening, changes instantly', live: function () { applyVideoStyle(); } }),
      choice('Smoothness', 'rp_buffer', 'rpBuffer', RP_SMOOTH, { sub: 'A small buffer keeps motion even, changes instantly' }),
      choice('Color boost', 'rp_color', 'rpColor', RP_COLOR, { live: function () { applyVideoStyle(); } }),
      choice('Resolution', 'rp_resolution', 'rpResolution', [['auto', 'Auto (1080p HQ)'], ['720p', '720p'], ['1080p', '1080p'], ['1080p_hq', '1080p HQ']], { sub: NEXT, reconnect: true })
    ];
  }

  function regionName(r) {
    if (!r || r === 'auto') return 'Auto';
    return String(r).replace(/([a-z])([A-Z0-9])/g, '$1 $2').replace(/([A-Z])(\d)/g, '$1 $2');
  }
  function setLocation(id) {
    if ((C.location || '') === id) return;
    C.location = id;
    try {
      sharedSet('location', id || 'auto');
    } catch (e) {}
    cpLog('region', 'location set to ' + locationName());
    regionChanged = true;
    needReconnect();
  }
  function locationItems() {
    var cur = LOCATIONS[C.location] ? C.location : '';
    var items = [{ header: 'Location' }, { label: 'Automatic', sub: 'Your real location', check: !cur, go: function () {
      setLocation(''); render('region', focusIdx);
    } }];
    Object.keys(LOCATIONS).forEach(function (id) {
      items.push({ label: LOCATIONS[id].name, sub: 'Applies when you close this menu', check: cur === id, go: function () {
        setLocation(id); render('region', focusIdx);
      } });
    });
    return items.concat([{ header: 'Server region' }]);
  }
  function regionItems() {
    var cur = C.region || 'auto';
    var items = regionOpts().map(function (o) {
      return { label: o[0] === 'auto' ? 'Auto (closest)' : regionName(o[0]), check: cur === o[0], go: function () {
        if (cur !== o[0]) {
          C.region = o[0]; savePref('region', o[0], 's'); regionChanged = true;
          needReconnect();
        }
        render('region', focusIdx);
      } };
    });
    if (items.length < 2) items.push({ header: 'Sign in and open the play page once to load the server list' });
    return locationItems().concat(items);
  }
  function clarityItems() {
    return CLARITY.map(function (c) {
      return { label: c[1], check: (C.clarityPreset || 'off') === c[0], go: function () {
        C.clarityPreset = c[0];
        try { native() && native().setClarity(c[0]); } catch (e) {}
        if (bxOn()) toast('Clarity boost applies when the next game starts');
        render('clarity', focusIdx);
      } };
    });
  }

  function injectMenuStyle() {
    if (document.getElementById('cpm-style')) return;
    var st = document.createElement('style');
    st.id = 'cpm-style';
    st.textContent =
      '.cpm-backdrop{position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;' +
      'background:rgba(0,0,0,.35);font-family:inherit;-webkit-font-smoothing:antialiased;animation:cpmFade .15s ease-out}' +
      '.cpm{width:min(92vw,1180px);height:min(88vh,680px);box-sizing:border-box;padding:3.2vh 3.4vw;color:#fff;' +
      'background:rgba(52,55,82,.78);-webkit-backdrop-filter:blur(28px) saturate(150%);backdrop-filter:blur(28px) saturate(150%);' +
      'border-radius:6px;box-shadow:0 24px 80px rgba(0,0,0,.45);display:flex;flex-direction:column;animation:cpmPop .18s ease-out}' +
      '.cpm-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:2.6vh}' +
      '.cpm-title{font-size:22px;font-weight:600;letter-spacing:.2px;display:flex;align-items:center;gap:14px}' +
      '.cpm-back,.cpm-close{background:none;border:0;color:#fff;padding:8px;border-radius:50%;cursor:pointer;display:flex}' +
      '.cpm-back:hover,.cpm-close:hover{background:rgba(255,255,255,.12)}' +
      '.cpm-list{overflow-y:auto;display:flex;flex-direction:column;gap:4px;padding:2px;scrollbar-width:none}' +
      '.cpm-row{display:flex;align-items:center;gap:16px;min-height:48px;padding:8px 18px;border-radius:6px;cursor:pointer;' +
      'font-size:16px;font-weight:500;transition:background .12s}' +
      '.cpm-row .cpm-txt{display:flex;flex-direction:column;gap:2px}' +
      '.cpm-row .cpm-sub{font-size:12.5px;font-weight:400;color:rgba(255,255,255,.68)}' +
      '.cpm-row .cpm-detail{margin-left:auto;font-size:14px;font-weight:400;color:rgba(255,255,255,.75)}' +
      '.cpm-row .cpm-end{margin-left:auto;display:flex;align-items:center;opacity:.9}' +
      '.cpm-row .cpm-detail + .cpm-end{margin-left:10px}' +
      '.cpm-row.cpm-focus,.cpm-row:hover{background:rgba(196,200,255,.30)}' +
      '.cpm-row.cpm-focus{box-shadow:0 0 0 2px rgba(255,255,255,.85) inset}' +
      '.cpm-section{font-size:12px;font-weight:600;letter-spacing:.8px;text-transform:uppercase;color:rgba(214,217,255,.75);margin:14px 6px 4px}' +
      '.cpm-adjust{margin-left:auto;display:flex;align-items:center;gap:10px;font-size:14px}' +
      '.cpm-val{min-width:120px;text-align:center;color:#fff}' +
      '.cpm-arrow{width:28px;height:28px;border-radius:50%;display:flex;align-items:center;justify-content:center;' +
      'background:rgba(255,255,255,.10);font-size:20px;line-height:1;cursor:pointer}' +
      '.cpm-row.cpm-focus .cpm-arrow{background:rgba(255,255,255,.22)}' +
      '.cpm-hint{margin-top:auto;padding-top:2vh;font-size:12.5px;color:rgba(255,255,255,.55)}' +
      '.cp-toast{position:fixed;left:50%;bottom:8vh;transform:translateX(-50%);z-index:2147483647;background:rgba(30,30,30,.92);' +
      'color:#fff;padding:10px 18px;border-radius:6px;font:14px system-ui,sans-serif}' +
      '@keyframes cpmFade{from{opacity:0}to{opacity:1}}@keyframes cpmPop{from{transform:scale(.98);opacity:.6}to{transform:none;opacity:1}}';
    document.head.appendChild(st);
  }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'cp-toast'; t.textContent = msg;
    document.documentElement.appendChild(t);
    setTimeout(function () { t.remove(); }, 2600);
  }

  function setFocus(i) {
    if (!rows.length) return;
    focusIdx = (i + rows.length) % rows.length;
    rows.forEach(function (r, k) { r.classList.toggle('cpm-focus', k === focusIdx); });
    rows[focusIdx].scrollIntoView({ block: 'nearest' });
  }

  function render(which, keepFocus) {
    page = which;
    var box = menuEl.querySelector('.cpm');
    box.innerHTML = '';
    var head = document.createElement('div'); head.className = 'cpm-head';
    var title = document.createElement('div'); title.className = 'cpm-title';
    if (which === 'clarity' || which === 'advanced' || which === 'region') {
      var back = document.createElement('button'); back.className = 'cpm-back'; back.setAttribute('aria-label', 'Back');
      back.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      back.onclick = function () { render(rootPage); };
      title.appendChild(back);
    }
    title.appendChild(document.createTextNode(
      which === 'main' ? 'Settings' : which === 'remote' ? 'Remote Play settings' :
      which === 'advanced' ? 'Advanced settings' : which === 'region' ? 'Location and server' : 'Clarity boost'));
    var x = document.createElement('button'); x.className = 'cpm-close'; x.setAttribute('aria-label', 'Close');
    x.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>';
    x.onclick = close;
    head.appendChild(title); head.appendChild(x); box.appendChild(head);

    var list = document.createElement('div'); list.className = 'cpm-list';
    var items = which === 'main' ? mainItems() : which === 'remote' ? remoteItems() :
      which === 'advanced' ? advancedItems() : which === 'region' ? regionItems() : clarityItems();
    rows = [];
    items.forEach(function (it) {
      if (it.header) {
        var h = document.createElement('div'); h.className = 'cpm-section'; h.textContent = it.header;
        list.appendChild(h);
        return;
      }
      var k = rows.length;
      var r = document.createElement('div'); r.className = 'cpm-row';
      var txt = document.createElement('div'); txt.className = 'cpm-txt';
      var l = document.createElement('div'); l.textContent = it.label; txt.appendChild(l);
      if (it.sub) { var sb = document.createElement('div'); sb.className = 'cpm-sub'; sb.textContent = it.sub; txt.appendChild(sb); }
      r.appendChild(txt);
      if (it.adjustable) {
        var adj = document.createElement('div'); adj.className = 'cpm-adjust';
        var lb = document.createElement('span'); lb.className = 'cpm-arrow'; lb.textContent = '\u2039';
        var val = document.createElement('span'); val.className = 'cpm-val'; val.textContent = it.detail;
        var rb = document.createElement('span'); rb.className = 'cpm-arrow'; rb.textContent = '\u203A';
        lb.addEventListener('click', function (e) { e.stopPropagation(); setFocus(k); doAdjust(-1); });
        rb.addEventListener('click', function (e) { e.stopPropagation(); setFocus(k); doAdjust(1); });
        adj.appendChild(lb); adj.appendChild(val); adj.appendChild(rb);
        r.appendChild(adj);
        r._adjust = it.adjust;
        r._go = function () { doAdjust(1); };
      } else {
        if (it.detail) { var d = document.createElement('div'); d.className = 'cpm-detail'; d.textContent = it.detail; r.appendChild(d); }
        var end = document.createElement('div'); end.className = 'cpm-end';
        end.innerHTML = it.check ? CHECK : (it.check === false ? '' : CHEVRON);
        r.appendChild(end);
        r._go = it.go;
      }
      r.addEventListener('click', function (e) { e.stopPropagation(); r._go(); });
      r.addEventListener('mouseenter', function () { setFocus(k); });
      if (it.check) r._checked = true;
      list.appendChild(r);
      rows.push(r);
    });
    box.appendChild(list);
    var hint = document.createElement('div'); hint.className = 'cpm-hint';
     hint.textContent = (which === 'advanced' ? '\u25C0\u25B6 Change    ' : '') +
      (which === rootPage ? '\u24B6 Select    \u24B7 Close' : '\u24B6 Select    \u24B7 Back');
    box.appendChild(hint);
    var checked = rows.findIndex(function (r) { return r._checked; });
    setFocus(keepFocus != null ? keepFocus : Math.max(0, checked));
  }

  function goBackOrClose() { if (page !== rootPage) render(rootPage); else close(); }

  function doAdjust(d) {
    var r = rows[focusIdx];
    if (!r || !r._adjust) return;
    var scroll = menuEl.querySelector('.cpm-list').scrollTop;
    r._adjust(d);
    render(page, focusIdx);
    menuEl.querySelector('.cpm-list').scrollTop = scroll;
  }

  // Controller navigation for the panel (D-pad / left stick, A, B), with key repeat.
  function startPadNav() {
    if (!menuEl || padTimer) return;
    var prev = {}, holdDir = 0, nextRepeat = 0;
    padTimer = setInterval(function () {
      var pads = rawPads(), b = {}, dir = 0;
      pads.forEach(function (p) {
        if (!p || !p.buttons) return;
        [0, 1, 12, 13, 14, 15].forEach(function (i) { if (p.buttons[i] && p.buttons[i].pressed) b[i] = true; });
        var ax = p.axes && p.axes[0] || 0, ay = p.axes && p.axes[1] || 0;
        if (ay < -0.6) b[12] = true; if (ay > 0.6) b[13] = true;
        if (ax < -0.6) b[14] = true; if (ax > 0.6) b[15] = true;
      });
      // up/down = move (-1/+1), left/right = change value (-2/+2)
      if (b[12]) dir = -1; else if (b[13]) dir = 1; else if (b[14]) dir = -2; else if (b[15]) dir = 2;
      var now = performance.now();
      if (dir && (dir !== holdDir || now >= nextRepeat)) {
        nextRepeat = now + (dir !== holdDir ? 380 : 120);
        if (Math.abs(dir) === 1) setFocus(focusIdx + dir); else doAdjust(dir / 2);
      }
      holdDir = dir;
      if (b[0] && !prev[0] && rows[focusIdx]) rows[focusIdx]._go();
      if (b[1] && !prev[1]) goBackOrClose();
      prev = b;
    }, 16);
  }

  function onKey(e) {
    if (!menuEl) return;
    var k = e.key;
    if (k === 'ArrowDown') setFocus(focusIdx + 1);
    else if (k === 'ArrowUp') setFocus(focusIdx - 1);
    else if (k === 'ArrowLeft') doAdjust(-1);
    else if (k === 'ArrowRight') doAdjust(1);
    else if (k === 'Enter' || k === ' ') { if (rows[focusIdx]) rows[focusIdx]._go(); }
    else if (k === 'Escape' || k === 'Backspace') goBackOrClose();
    else return;
    e.preventDefault(); e.stopPropagation();
  }

  function open() {
    if (menuEl) return;
    injectMenuStyle();
    menuOpen = true;
    menuEl = document.createElement('div'); menuEl.className = 'cpm-backdrop';
    var font = document.body ? getComputedStyle(document.body).fontFamily : '';
    menuEl.style.fontFamily = (font && !/^(serif|"?Times)/i.test(font) ? font + ',' : '') +
      '"Segoe UI","Segoe UI Variable",Roboto,system-ui,sans-serif';
    var box = document.createElement('div'); box.className = 'cpm';
    box.addEventListener('click', function (e) { e.stopPropagation(); });
    menuEl.appendChild(box);
    menuEl.addEventListener('click', close);
    document.documentElement.appendChild(menuEl);
    window.addEventListener('keydown', onKey, true);
    rootPage = PURE_RP ? 'remote' : 'main';
    render(rootPage);
    // Ignore the button press that opened the panel.
    setTimeout(startPadNav, 250);
  }

  function close() {
    if (!menuEl) return;
    if (pendingReconnect) { pendingReconnect = false; if (lastStreaming) setTimeout(reconnectNow, 150); }
    if (regionChanged) { regionChanged = false; if (!lastStreaming) setTimeout(function () { location.reload(); }, 250); }
    clearInterval(padTimer); padTimer = null;
    window.removeEventListener('keydown', onKey, true);
    menuEl.remove(); menuEl = null; rows = [];
    setTimeout(function () { if (!menuEl) menuOpen = false; }, 200); // let the B press finish first
  }

  window.__cpMenu = { open: open, close: close, toggle: function () { menuEl ? close() : openSettingsUi(); } };

  // App options at the top of the Settings dialog, so there is one Settings everywhere
  // (header gear, in-game gear, View/Back). Styled with the dialog's own button classes.
  function closeBxDialog() {
    var t = document.activeElement || document.body;
    t.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
  }

  function clarityName(v) {
    return (CLARITY.filter(function (c) { return c[0] === v; })[0] || CLARITY[0])[1];
  }

  function bxButton(label, onClick) {
    var b = document.createElement('button');
    b.className = 'bx-button bx-full-width bx-focusable cp-app-btn';
    b.tabIndex = 0;
    var span = document.createElement('span');
    span.textContent = label;
    b.appendChild(span);
    b.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation();
      onClick(span);
    });
    return b;
  }

  if (BX) onReady(function () {
    var st = document.createElement('style');
    st.textContent = '.cp-app-section{display:flex;flex-direction:column;gap:8px;margin-bottom:10px}' +
      '.cp-app-section .cp-app-title{font-size:13px;font-weight:600;text-transform:uppercase;letter-spacing:.6px;' +
      'opacity:.7;margin:4px 2px 2px}';
    document.head.appendChild(st);

    setInterval(function () {
      var top = document.querySelector('.bx-top-buttons');
      if (!top || top.querySelector('.cp-app-section')) return;
      var ad = top.querySelector('a[href*="better-xcloud.github.io/android"]');
      if (ad) ad.remove();

      var sec = document.createElement('div');
      sec.className = 'cp-app-section';
      var title = document.createElement('div');
      title.className = 'cp-app-title';
      title.textContent = 'App';
      sec.appendChild(title);
      sec.appendChild(bxButton('App settings', function () {
        closeBxDialog(); native() && native().openSettings();
      }));
      sec.appendChild(bxButton('Remote Play', function () {
        closeBxDialog(); location.href = remotePlayUrl();
      }));
      sec.appendChild(bxButton('Clarity boost: ' + clarityName(C.clarityPreset || 'off'), function (span) {
        var idx = CLARITY.findIndex(function (c) { return c[0] === (C.clarityPreset || 'off'); });
        var next = CLARITY[(idx + 1) % CLARITY.length][0];
        C.clarityPreset = next;
        try { native() && native().setClarity(next); } catch (e) {}
        span.textContent = 'Clarity boost: ' + clarityName(next);
        if (bxOn()) toast('Clarity boost applies when the next game starts');
      }));
      sec.appendChild(bxButton('Show / hide touch controls', function () {
        closeBxDialog(); window.__cpTouch && __cpTouch.toggle();
      }));
      sec.appendChild(bxButton('Edit touch layout', function () {
        closeBxDialog(); setTimeout(function () { window.__cpTouch && __cpTouch.edit(); }, 150);
      }));
      sec.appendChild(bxButton('Exit app', function () { native() && native().exitApp(); }));
      top.insertBefore(sec, top.firstChild);
    }, 300);
  });

  // One entry point for "open settings": the Settings dialog when available, else the panel.
  function openSettingsUi() { window.__cpMenu.open(); }

  // ============================================================== volume
  var boost = { ctx: null, gain: null, el: null };
  function streamMediaEl() {
    var els = document.querySelectorAll('video, audio');
    for (var i = 0; i < els.length; i++) {
      var so = els[i].srcObject;
      if (so && so.getAudioTracks && so.getAudioTracks().length) return els[i];
    }
    return null;
  }
  function applyVolume() {
    var v = Math.max(0.5, Math.min(3, (parseInt(C.volume, 10) || 100) / 100));
    var el = streamMediaEl();
    if (!el) return;
    if (v <= 1 && !boost.ctx) { el.volume = v; return; }
    try {
      if (!boost.ctx || boost.el !== el) {
        if (boost.ctx) { try { boost.ctx.close(); } catch (e) {} }
        var ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
        var src = ctx.createMediaStreamSource(el.srcObject);
        var gain = ctx.createGain();
        src.connect(gain); gain.connect(ctx.destination);
        el.muted = true; // the boosted copy plays instead
        boost = { ctx: ctx, gain: gain, el: el };
      }
      boost.gain.gain.value = v;
      if (boost.ctx.state === 'suspended' && !bgAway) boost.ctx.resume();
    } catch (e) { el.volume = Math.min(1, v); }
  }
  setInterval(function () { if (lastStreaming && (parseInt(C.volume, 10) || 100) !== 100) applyVolume(); }, 1500);

  // ======================================================== in-game gear
  // A small frosted gear during games, shown whenever no gear in the stream bar is visible
  // (the bar folds up, and Xbox changes its design), so settings are always one tap away.
  var floatGear = null;
  // Any gear already in the game's bar? (Checked by presence: the copied wrapper can report
  // zero size even while its icon shows.) The floating gear is only a backup for when there's none.
  // Is this gear really on screen? Measured on its icon (wrappers can report zero size) and
  // confirmed by what's actually at that spot, so hidden or clipped copies don't count.
  function reallyVisible(el) {
    var icon = el.querySelector('svg') || el;
    var r = icon.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) return false;
    var x = Math.min(innerWidth - 1, Math.max(0, r.left + r.width / 2));
    var y = Math.min(innerHeight - 1, Math.max(0, r.top + r.height / 2));
    var hit = document.elementFromPoint(x, y);
    return !!hit && (el === hit || el.contains(hit) || hit.contains(el));
  }
  function gearVisibleInHud() {
    var gs = document.querySelectorAll('.cp-hud-gear, .cp-bar-gear, #StreamHud button[title="Settings"]');
    for (var i = 0; i < gs.length; i++) if (reallyVisible(gs[i])) return true;
    return false;
  }

  // Xbox's newer in-game bar (Xbox logo + dots) isn't the old "StreamHud", so find it by
  // shape: a small fixed group of icon-only buttons. The gear is cloned from the bar's own
  // button so it looks native, and placed just before the dots.
  function isOurs(el) { return !!el.closest('.cp-bar-opacity, .cp-float-gear, .cpm-backdrop, .cp-touch, .cp-bar-gear, .cp-hud-gear, header, [role="banner"]'); }
  function iconButtons() {
    var out = [];
    document.querySelectorAll('button').forEach(function (b) {
      if (isOurs(b) || !b.querySelector('svg') || b.querySelector('img')) return;
      if ((b.textContent || '').trim().length > 2) return;
      var r = b.getBoundingClientRect();
      if (r.width < 16 || r.width > 96 || r.height < 16 || r.height > 96) return;
      out.push(b);
    });
    return out;
  }
  function inFixedLayer(el) {
    for (var n = el; n && n !== document.body; n = n.parentElement) {
      var pos = getComputedStyle(n).position;
      if (pos === 'fixed' || pos === 'absolute') return true;
    }
    return false;
  }
  function findStreamBar() {
    var btns = iconButtons(), best = null;
    btns.forEach(function (b) {
      // smallest ancestor (up to 4 levels) that holds 2-6 of these buttons
      var n = b.parentElement;
      for (var depth = 0; n && depth < 4; depth++, n = n.parentElement) {
        var inside = btns.filter(function (x) { return n.contains(x); });
        if (inside.length >= 2) {
          if (inside.length <= 6) {
            var r = n.getBoundingClientRect();
            var area = r.width * r.height;
            if (r.width < innerWidth * 0.6 && inFixedLayer(n) && (!best || area < best.area)) {
              best = { row: n, area: area, buttons: inside };
            }
          }
          break;
        }
      }
    });
    return best;
  }
  // Taps on the engine's own in-game gear open the same purple panel (its settings are
  // listed there), so every gear leads to one place.
  window.addEventListener('click', function (e) {
    if (!e.isTrusted) return;
    var t = e.target && e.target.closest && e.target.closest('button[title="Settings"]');
    if (!t || t.classList.contains('cp-hud-btn') || t.closest('.cp-bar-gear, .bx-settings-dialog, .cpm-backdrop')) return;
    if (!t.closest('#StreamHud, [class*="StreamHud"], [class*="HUD"]')) return;
    e.preventDefault(); e.stopImmediatePropagation();
    window.__cpMenu.open();
  }, true);

  function engineGearShowing() {
    var gs = document.querySelectorAll('button[title="Settings"]:not(.cp-hud-btn)');
    for (var i = 0; i < gs.length; i++) {
      if (!gs[i].closest('.cp-bar-gear, .bx-settings-dialog, .cpm-backdrop') && reallyVisible(gs[i])) return true;
    }
    return false;
  }

  // The stream menu moves focus itself with the controller and presses the focused item
  // through its own code, which our gear isn't part of; so A on the gear is caught here.
  var barOpenAt = 0;
  function openFromBar() {
    if (Date.now() - barOpenAt < 600) return;
    barOpenAt = Date.now();
    window.__cpMenu.open();
  }
  ['pointerup', 'touchend'].forEach(function (ev) {
    document.addEventListener(ev, function (e) {
      var t = e.target && e.target.closest && e.target.closest('.cp-bar-gear,.cp-hud-gear');
      if (t) { e.preventDefault(); e.stopPropagation(); openFromBar(); }
    }, true);
  });
  var barA = false;
  setInterval(function () {
    if (!lastStreaming || menuEl) { barA = false; return; }
    var pressed = false;
    try {
      var list = navigator.getGamepads ? navigator.getGamepads() : [];
      for (var i = 0; i < list.length; i++) if (list[i] && list[i].buttons[0] && list[i].buttons[0].pressed) pressed = true;
    } catch (e) {}
    if (pressed && !barA) {
      var a = document.activeElement;
      var focused = a && a.closest && a.closest('.cp-bar-gear,.cp-hud-gear');
      if (focused) openFromBar();
      else if (a && a.closest && a.closest('.cp-bar-opacity')) cycleBarOpacity();
    }
    barA = pressed;
  }, 40);

  function ensureBarGear() {
    if (engineGearShowing()) { // one gear is enough
      document.querySelectorAll('.cp-bar-gear').forEach(function (g) { g.remove(); });
      return;
    }
    if (menuOpen) return;
    var gears = document.querySelectorAll('.cp-bar-gear');
    for (var i = 0; i < gears.length; i++) if (reallyVisible(gears[i])) return; // one is showing
    var bar0 = findStreamBar();
    if (!bar0) return;
    // A gear already sitting in the visible bar (just clipped for a moment)? Keep it.
    for (var j = 0; j < gears.length; j++) if (gears[j].parentElement === bar0.row) return;
    if (findHud() && document.querySelector('.cp-hud-gear') && reallyVisible(document.querySelector('.cp-hud-gear'))) return;
    var bar = bar0;
    var row = bar.row;
    // the direct child of the row that holds each button ("unit": button or its wrapper)
    var units = bar.buttons.map(function (b) {
      var u = b; while (u.parentElement && u.parentElement !== row) u = u.parentElement;
      return u;
    });
    var first = units[0], last = units[units.length - 1];
    var g = cleanClone(first);
    g.classList.add('cp-bar-gear');
    var btn = g.tagName === 'BUTTON' ? g : (g.querySelector('button') || g);
    btn.setAttribute('aria-label', 'Settings');
    btn.setAttribute('title', 'Settings');
    var svg = g.querySelector('svg'); if (svg) svg.style.fill = 'none';
    btn.tabIndex = 0;
    g.addEventListener('click', function (e) {
      e.preventDefault(); e.stopPropagation(); openFromBar();
    }, true);
    g.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); openFromBar(); }
    }, true);
    row.insertBefore(g, last);
  }
  onReady(function () { setInterval(function () { if (lastStreaming && !bgAway) ensureBarGear(); }, 2000); });

  // In-game bar opacity: a button on the bar itself, and a setting in the menu.
  function barOpacity() {
    var v = NaN;
    try { v = parseInt(localStorage.getItem('cp.barOpacity'), 10); } catch (e) {}
    return isNaN(v) ? 100 : Math.max(10, Math.min(100, v));
  }
  function setBarOpacity(v) {
    try { localStorage.setItem('cp.barOpacity', String(v)); } catch (e) {}
    applyBarOpacity();
  }
  function applyBarOpacity() {
    var st = document.getElementById('cp-bar-style');
    if (!st) {
      st = document.createElement('style'); st.id = 'cp-bar-style';
      (document.head || document.documentElement).appendChild(st);
    }
    var v = barOpacity();
    // A filter works alongside the site's own show/hide animation instead of overriding it.
    st.textContent = v >= 100 ? '' : '#StreamHud,[data-cp-bar]{filter:opacity(' + v / 100 + ')}';
  }
  function cycleBarOpacity() {
    if (Date.now() - barOpenAt < 300) return;
    barOpenAt = Date.now();
    var cur = barOpacity(), next = cur > 75 ? 75 : cur > 50 ? 50 : cur > 25 ? 25 : 100;
    setBarOpacity(next);
    toast('Bar opacity: ' + next + '%');
  }
  // How see-through the stats bar at the top of the screen is. Kept between launches.
  function statsClear() {
    var v = NaN;
    v = parseInt(sharedGet('statsClear'), 10);
    return isNaN(v) ? 50 : Math.max(0, Math.min(100, v));
  }
  function applyStatsClear() {
    var bar = document.getElementById('cp-stats-bar');
    if (!bar) return;
    var t = statsClear() / 100;
    bar.style.backgroundColor = 'rgba(0,0,0,' + (1 - t).toFixed(2) + ')';
    bar.style.color = 'rgba(255,255,255,' + (1 - t * 0.3).toFixed(2) + ')'; // the numbers stay readable
  }
  function statsClearItem() {
    var v = statsClear();
    return { label: 'Stats bar transparency', sub: C.showStats ? 'How see-through the bar at the top of the screen is' : 'Turn on Stream stats to see the bar', detail: v + '%', adjustable: true, adjust: function (d) {
      sharedSet('statsClear', String(Math.max(0, Math.min(100, v + d * 10))));
      applyStatsClear();
    } };
  }
  function barOpacityItem() {
    var v = barOpacity();
    return { label: 'In-game bar opacity', sub: 'How see-through the bar with the Xbox button is', detail: v + '%', adjustable: true, adjust: function (d) {
      setBarOpacity(Math.max(10, Math.min(100, barOpacity() + d * 10)));
    } };
  }
  function syncBarOpacity() {
    var gear = document.querySelector('.cp-bar-gear, .cp-hud-gear');
    if (!gear || !gear.parentElement) return;
    var panel = gear.parentElement;
    for (var n = panel, i = 0; n && n !== document.body && i < 5; n = n.parentElement, i++) {
      var bg = getComputedStyle(n).backgroundColor;
      if (bg && bg !== 'transparent' && !/rgba\(\d+, \d+, \d+, 0\)/.test(bg)) { panel = n; break; }
    }
    if (!panel.hasAttribute('data-cp-bar')) panel.setAttribute('data-cp-bar', '');
    if (gear.parentElement.querySelector('.cp-bar-opacity')) return;
    var b = gear.cloneNode(true);
    b.classList.remove('cp-bar-gear', 'cp-hud-gear', 'cp-hud-btn');
    b.classList.add('cp-bar-opacity');
    var btn = b.tagName === 'BUTTON' ? b : (b.querySelector('button') || b);
    btn.classList.remove('cp-hud-btn');
    btn.setAttribute('title', 'Bar opacity');
    btn.setAttribute('aria-label', 'Bar opacity');
    var svg = b.querySelector('svg');
    if (svg) {
      while (svg.firstChild) svg.removeChild(svg.firstChild);
      [['M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18z', 'none'], ['M12 3a9 9 0 0 1 0 18z', 'currentColor']].forEach(function (p) {
        var el = document.createElementNS(SVGNS, 'path');
        el.setAttribute('d', p[0]); el.setAttribute('fill', p[1]);
        el.setAttribute('stroke', 'currentColor'); el.setAttribute('stroke-width', '1.5');
        svg.appendChild(el);
      });
    }
    ['pointerup', 'touchend', 'click'].forEach(function (ev) {
      b.addEventListener(ev, function (e) { e.preventDefault(); e.stopPropagation(); cycleBarOpacity(); }, true);
    });
    b.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); cycleBarOpacity(); }
    }, true);
    gear.parentElement.insertBefore(b, gear);
  }
  onReady(function () {
    applyBarOpacity();
    setInterval(function () { if (lastStreaming && !bgAway) syncBarOpacity(); }, 1000);
  });
  function ensureFloatGear() {
    var show = !!lastStreaming && !menuOpen && !gearVisibleInHud();
    if (!floatGear && show) {
      floatGear = document.createElement('button');
      floatGear.className = 'cp-float-gear';
      floatGear.setAttribute('aria-label', 'Settings');
      floatGear.appendChild(gearSvg(null));
      floatGear.style.cssText = 'position:fixed;left:12px;top:72px;z-index:2147483645;width:40px;height:40px;' +
        'border-radius:50%;border:1px solid rgba(255,255,255,.28);color:#fff;display:flex;align-items:center;' +
        'justify-content:center;padding:0;background:linear-gradient(135deg,rgba(58,61,94,.72),rgba(44,46,72,.66));' +
        '-webkit-backdrop-filter:blur(14px);backdrop-filter:blur(14px);opacity:.6;transition:opacity .15s;' +
        'box-shadow:0 4px 16px rgba(0,0,0,.35)';
      floatGear.querySelector('svg').setAttribute('width', '22');
      floatGear.querySelector('svg').setAttribute('height', '22');
      floatGear.addEventListener('pointerdown', function () { floatGear.style.opacity = '1'; });
      floatGear.addEventListener('click', function (e) {
        e.preventDefault(); e.stopPropagation(); floatGear.style.opacity = '.6'; window.__cpMenu.open();
      }, true);
      document.documentElement.appendChild(floatGear);
    }
    if (floatGear) floatGear.style.display = show ? 'flex' : 'none';
  }
  // The floating gear is off: settings live only in the in-game bar (open it with the dots).
  // ensureFloatGear stays available but isn't scheduled.

  // ================================================================ latency
  // Ask WebRTC for the smallest playout buffer: lower input-to-photon delay.
  // Off by default: a zero buffer leaves no time for lost video packets to be re-sent, which
  // shows up as blocky glitches. The stream's own adaptive buffer is the smooth choice.
  if (true) {
    setInterval(async function () {
      if (PURE_RP) return; // Remote Play has its own Smoothness setting
      if (C.lowLatency !== true) { // switched off: give receivers back their normal buffer once
        pcs.forEach(function (pc) {
          try { pc.getReceivers().forEach(function (r) { if ('jitterBufferTarget' in r && r.jitterBufferTarget === 0) r.jitterBufferTarget = null; }); } catch (e) {}
        });
        return;
      }
      // Remote Play: smallest buffer only on a direct home-network route; over the internet
      // the normal buffer keeps it smooth.
      var rp = location.pathname.indexOf('/play/consoles') >= 0;
      if (!rp && !ACTIVE) return;
      for (var i = 0; i < pcs.length; i++) {
        var pc = pcs[i];
        if (pc.connectionState === 'closed') continue;
        if (rp) {
          var route = await routeInfo(pc);
          if (!route || route.kind !== 'home') continue;
        }
        try {
          pc.getReceivers().forEach(function (r) {
            if ('jitterBufferTarget' in r) { if (r.jitterBufferTarget !== 0) r.jitterBufferTarget = 0; }
            else if ('playoutDelayHint' in r) { if (r.playoutDelayHint !== 0) r.playoutDelayHint = 0; }
          });
        } catch (e) {}
      }
    }, 1000);
  }

  // Remote Play smoothness: a small playout buffer on video and audio absorbs network
  // jitter so motion stays even. Changes apply live.
  var RP_BUF = { lowest: 0, slight: 30, smooth: 60, extra: 100, auto: null };
  setInterval(function () {
    if (!PURE_RP) return;
    var key = C.rpBuffer || 'slight';
    var want = key in RP_BUF ? RP_BUF[key] : 30;
    // Default setting: hold back only as much as the network's unevenness needs.
    if (key === 'slight') want = rpWant;
    pcs.forEach(function (pc) {
      if (pc.connectionState === 'closed') return;
      try {
        pc.getReceivers().forEach(function (r) {
          if ('jitterBufferTarget' in r) { if (r.jitterBufferTarget !== want) r.jitterBufferTarget = want; }
          else if ('playoutDelayHint' in r) { var s2 = want == null ? null : want / 1000; if (r.playoutDelayHint !== s2) r.playoutDelayHint = s2; }
        });
      } catch (e) {}
    });
  }, 1000);

  (function () {
    var stuck = 0;
    var iv = setInterval(async function () {
      if (!PURE_RP) return;
      if (plainCodec()) { clearInterval(iv); return; }
      var pc = pcs.filter(function (p) { return p.connectionState === 'connected'; }).pop();
      if (!pc) { stuck = 0; return; }
      var v = null;
      try {
        (await pc.getStats()).forEach(function (r) { if (r.type === 'inbound-rtp' && r.kind === 'video') v = r; });
      } catch (e) { return; }
      if (!v) return;
      if ((v.framesDecoded || 0) > 0) { clearInterval(iv); return; }
      if ((v.framesReceived || v.packetsReceived || 0) > 0) stuck++;
      if (stuck >= 8) {
        clearInterval(iv);
        try { sessionStorage.setItem('cp.rpPlainCodec', '1'); } catch (e) { return; }
        location.reload();
      }
    }, 1000);
  })();

  var perfTier = 0, rpRemote = false, rpWant = 30, rpLate = null, rpCalm = 0;
  (function () {
    var last = null, high = 0, statTick = 0, statPrev = null, statSize = '', shownPrev = null;
    setInterval(async function () {
      var pc = pcs.filter(function (p) { return p.connectionState === 'connected'; }).pop();
      if (!pc) { last = null; high = 0; return; }
      var v = null, au = null, codecNames = {};
      try {
        (await pc.getStats()).forEach(function (r) {
          if (r.type === 'inbound-rtp' && r.kind === 'video') v = r;
          if (r.type === 'inbound-rtp' && r.kind === 'audio') au = r;
          if (r.type === 'codec') codecNames[r.id] = String(r.mimeType || '').replace('video/', '');
        });
      } catch (e) { return; }
      if (PURE_RP) { var route = await routeInfo(pc); rpRemote = !!route && route.kind !== 'home'; }
      if (v) {
        var size = (v.frameWidth || '?') + 'x' + (v.frameHeight || '?');
        if (size !== statSize) { cpLog('stream', 'picture size ' + (statSize || 'starts at') + (statSize ? ' changed to ' : ' ') + size); statSize = size; }
        if (++statTick % 15 === 1) {
          var p = statPrev, frames = p ? v.framesDecoded - p.frames : 0;
          cpLog('stream', size + ' ' + Math.round(v.framesPerSecond || 0) + ' fps, ' + (codecNames[v.codecId] || 'codec ?') +
            (p && v.timestamp > p.ts && v.bytesReceived >= p.bytes ? ', ' + Math.round((v.bytesReceived - p.bytes) * 8 / (v.timestamp - p.ts)) + ' kbps' : '') +
            (frames > 0 && v.totalDecodeTime >= p.decode ? ', decode ' + Math.round((v.totalDecodeTime - p.decode) * 1000 / frames) + ' ms' : '') +
            (p && v.jitterBufferEmittedCount > p.emitted ? ', buffer ' + Math.round((v.jitterBufferDelay - p.held) * 1000 / (v.jitterBufferEmittedCount - p.emitted)) + ' ms' : '') +
            (PURE_RP ? ' (asked ' + (function () { var k = C.rpBuffer || 'slight', w = k === 'slight' ? rpWant : RP_BUF[k]; return w == null ? 'auto' : w + ' ms'; })() + ')' : '') +
            (au && p && au.jitterBufferEmittedCount > p.aEmitted ? ', audio buffer ' + Math.round((au.jitterBufferDelay - p.aHeld) * 1000 / (au.jitterBufferEmittedCount - p.aEmitted)) + ' ms' : '') +
            ', lost ' + (v.packetsLost || 0) + ', freezes ' + (v.freezeCount || 0));
          if (gpu && gpu.rp) {
            var at = performance.now(), sp = shownPrev;
            if (sp && at > sp.at && sp.g === gpu && (gpu.shown || 0) >= sp.shown) cpLog('screen', (gpu.hz || '?') + ' Hz, showing ' + Math.round(((gpu.shown || 0) - sp.shown) * 1000 / (at - sp.at)) +
              ' pictures/s, ' + Math.round(((gpu.made || 0) - sp.made) * 1000 / (at - sp.at)) + ' generated, fast-motion protection used ' + (gpu.guardHits || 0) + ' times');
            shownPrev = { at: at, shown: gpu.shown || 0, made: gpu.made || 0, g: gpu };
          }
          statPrev = { ts: v.timestamp, bytes: v.bytesReceived || 0, frames: v.framesDecoded || 0, decode: v.totalDecodeTime || 0,
            held: v.jitterBufferDelay || 0, emitted: v.jitterBufferEmittedCount || 0,
            aHeld: (au && au.jitterBufferDelay) || 0, aEmitted: (au && au.jitterBufferEmittedCount) || 0 };
        }
      }
      if (!v || !v.framesDecoded) return;
      var late = (v.packetsLost || 0) + (v.freezeCount || 0);
      var need = Math.max(5, Math.min(60, Math.round((v.jitter || 0) * 2000)));
      if (rpLate !== null && late > rpLate) { need = Math.min(60, rpWant + 15); rpCalm = 0; } // video arrived too late: add a little
      else rpCalm++;
      rpLate = late;
      rpWant = need > rpWant ? need : Math.max(need, rpWant - (rpCalm >= 5 ? 8 : 4)); // rises at once, eases back down
      if (last && v.framesDecoded > last.f) {
        var ms = (v.totalDecodeTime - last.d) * 1000 / (v.framesDecoded - last.f);
        high = ms > 28 ? high + 1 : 0;
        if (high >= 3 && perfTier < 2) { perfTier++; high = 0; if (gpu) gpu.settingsChanged = true; }
      }
      last = { f: v.framesDecoded, d: v.totalDecodeTime || 0 };
    }, 2000);
  })();

  // Which route the stream is using: home network (direct), internet (direct) or relay.
  function isPrivateIp(a) {
    return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|fe80:|f[cd][0-9a-f]{2}:)/i.test(a || '');
  }
  async function routeInfo(pc) {
    try {
      var stats = await pc.getStats(), pair = null, byId = {};
      stats.forEach(function (r) {
        byId[r.id] = r;
        if (r.type === 'transport' && r.selectedCandidatePairId) pair = r.selectedCandidatePairId;
      });
      pair = pair ? byId[pair] : null;
      if (!pair) stats.forEach(function (r) { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r; });
      if (!pair) return null;
      var rc = byId[pair.remoteCandidateId] || {}, lc = byId[pair.localCandidateId] || {};
      var addr = rc.address || rc.ip;
      var kind = rc.candidateType === 'relay' || lc.candidateType === 'relay' ? 'relay'
        : isPrivateIp(addr) ? 'home' : 'internet';
      return { kind: kind, address: addr };
    } catch (e) { return null; }
  }

  // ======================================================== touch overlay UI
  var DEFAULT_LAYOUT = {
    ls:   { x: 12, y: 66, s: 30 },
    dpad: { x: 29, y: 84, s: 22 },
    rs:   { x: 72, y: 82, s: 24 },
    abxy: { x: 88, y: 62, s: 32 },
    lt:   { x: 7,  y: 11, s: 10 },
    lb:   { x: 7,  y: 27, s: 10 },
    rt:   { x: 93, y: 11, s: 10 },
    rb:   { x: 93, y: 27, s: 10 },
    view: { x: 42, y: 9,  s: 8 },
    menu: { x: 58, y: 9,  s: 8 },
    l3:   { x: 25, y: 52, s: 8 },
    r3:   { x: 60, y: 70, s: 8 }
  };
  var BUTTONS = {
    lt: [6, 'LT'], lb: [4, 'LB'], rt: [7, 'RT'], rb: [5, 'RB'],
    view: [8, '⧉'], menu: [9, '≡'], l3: [10, 'LS'], r3: [11, 'RS']
  };

  function loadLayout() {
    var l = JSON.parse(JSON.stringify(DEFAULT_LAYOUT));
    try {
      var saved = C.touchLayout ? JSON.parse(C.touchLayout) : null;
      if (saved) Object.keys(l).forEach(function (k) { if (saved[k]) l[k] = saved[k]; });
    } catch (e) {}
    return l;
  }

  var layout = loadLayout();
  var root = null, els = {}, editing = false, forceShow = null, selected = null, toolbar = null;
  var scale = (C.touchSize || 100) / 100;

  function css(el, s) { el.style.cssText = s; return el; }
  function div(cls, text) {
    var d = document.createElement('div');
    if (cls) d.className = cls;
    if (text != null) d.textContent = text;
    return d;
  }

  function placeAll() {
    Object.keys(els).forEach(function (k) {
      var L = layout[k], el = els[k], size = L.s * scale;
      el.style.left = L.x + 'vw';
      el.style.top = L.y + 'vh';
      el.style.width = el.style.height = size + 'vh';
      el.style.fontSize = (size * 0.32) + 'vh';
      el.classList.toggle('cp-sel', editing && selected === k);
    });
  }

  function buildOverlay() {
    root = div('cp-touch');
    var st = document.createElement('style');
    st.textContent =
      '.cp-touch{position:fixed;inset:0;z-index:2147483646;pointer-events:none;touch-action:none;' +
      'user-select:none;-webkit-user-select:none;opacity:' + ((C.touchOpacity || 60) / 100) + ';display:none}' +
      '.cp-touch.cp-edit{opacity:1;background:rgba(0,0,0,.35)}' +
      '.cp-c{position:absolute;transform:translate(-50%,-50%);pointer-events:auto;touch-action:none;' +
      'font-family:system-ui,sans-serif;font-weight:700;color:#fff}' +
      '.cp-btn{border-radius:50%;border:2px solid rgba(255,255,255,.75);background:rgba(20,20,20,.45);' +
      'display:flex;align-items:center;justify-content:center}' +
      '.cp-btn.cp-on,.cp-face.cp-on{background:rgba(255,255,255,.55)}' +
      '.cp-stick{border-radius:50%;border:2px solid rgba(255,255,255,.6);background:rgba(20,20,20,.35)}' +
      '.cp-knob{position:absolute;left:50%;top:50%;width:44%;height:44%;margin:-22% 0 0 -22%;border-radius:50%;' +
      'background:rgba(255,255,255,.6)}' +
      '.cp-face{position:absolute;width:34%;height:34%;border-radius:50%;border:2px solid currentColor;' +
      'background:rgba(20,20,20,.45);display:flex;align-items:center;justify-content:center;transform:translate(-50%,-50%)}' +
      '.cp-dpad{background:none}' +
      '.cp-arm{position:absolute;background:rgba(20,20,20,.5);border:2px solid rgba(255,255,255,.7);border-radius:6px}' +
      '.cp-arm.cp-on{background:rgba(255,255,255,.55)}' +
      '.cp-sel{outline:3px dashed #16c60c;outline-offset:4px}' +
      '.cp-bar{position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;gap:8px;' +
      'align-items:center;background:rgba(0,0,0,.85);color:#fff;padding:8px 12px;border-radius:10px;' +
      'font:14px system-ui,sans-serif;pointer-events:auto}' +
      '.cp-bar button{font:inherit;color:#fff;background:#107c10;border:0;border-radius:6px;padding:6px 12px}';
    root.appendChild(st);

    // Sticks
    ['ls', 'rs'].forEach(function (k) {
      var el = div('cp-c cp-stick'), knob = div('cp-knob');
      el.appendChild(knob);
      var ax = k === 'ls' ? 0 : 2;
      stickHandler(el, knob, ax);
      els[k] = el;
    });

    // D-pad: four arms
    var dp = div('cp-c cp-dpad'), arms = {};
    [['up', 12, 'left:33%;top:0;width:34%;height:40%'], ['down', 13, 'left:33%;bottom:0;width:34%;height:40%'],
     ['left', 14, 'left:0;top:33%;width:40%;height:34%'], ['right', 15, 'right:0;top:33%;width:40%;height:34%']]
      .forEach(function (a) { var arm = css(div('cp-arm'), a[2]); arm.dataset.i = a[1]; arms[a[1]] = arm; dp.appendChild(arm); });
    dpadHandler(dp, arms);
    els.dpad = dp;

    // Face buttons
    var face = div('cp-c');
    [['Y', 3, '50%', '17%', '#f5c400'], ['X', 2, '17%', '50%', '#2f8cff'],
     ['B', 1, '83%', '50%', '#ff4d4d'], ['A', 0, '50%', '83%', '#3ad03a']].forEach(function (f) {
      var b = css(div('cp-face', f[0]), 'left:' + f[2] + ';top:' + f[3] + ';color:' + f[4]);
      buttonHandler(b, f[1]);
      face.appendChild(b);
    });
    els.abxy = face;

    // Shoulders, triggers, View/Menu, stick clicks
    Object.keys(BUTTONS).forEach(function (k) {
      var b = div('cp-c cp-btn', BUTTONS[k][1]);
      buttonHandler(b, BUTTONS[k][0]);
      els[k] = b;
    });

    Object.keys(els).forEach(function (k) { els[k].dataset.key = k; editHandler(els[k], k); root.appendChild(els[k]); });
    document.documentElement.appendChild(root);
    placeAll();
  }

  function buttonHandler(el, idx) {
    el.addEventListener('pointerdown', function (e) {
      if (editing) return;
      e.preventDefault(); e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch (x) {}
      press(idx, true); el.classList.add('cp-on');
    });
    var up = function (e) { if (editing) return; press(idx, false); el.classList.remove('cp-on'); };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  function stickHandler(el, knob, ax) {
    var id = null;
    function move(e) {
      var r = el.getBoundingClientRect(), rad = r.width / 2;
      var dx = (e.clientX - (r.left + rad)) / rad, dy = (e.clientY - (r.top + rad)) / rad;
      var len = Math.sqrt(dx * dx + dy * dy);
      if (len > 1) { dx /= len; dy /= len; }
      setAxis(ax, dx); setAxis(ax + 1, dy);
      knob.style.transform = 'translate(' + (dx * 70) + '%,' + (dy * 70) + '%)';
    }
    el.addEventListener('pointerdown', function (e) {
      if (editing) return;
      e.preventDefault(); e.stopPropagation();
      id = e.pointerId;
      try { el.setPointerCapture(id); } catch (x) {}
      move(e);
    });
    el.addEventListener('pointermove', function (e) { if (!editing && e.pointerId === id) move(e); });
    var up = function (e) {
      if (e.pointerId !== id) return;
      id = null; setAxis(ax, 0); setAxis(ax + 1, 0); knob.style.transform = '';
    };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  function dpadHandler(el, arms) {
    var id = null;
    function set(dirs) {
      [12, 13, 14, 15].forEach(function (i) {
        var on = dirs.indexOf(i) >= 0;
        if (vpad.buttons[i].pressed !== on) press(i, on);
        arms[i].classList.toggle('cp-on', on);
      });
    }
    function move(e) {
      var r = el.getBoundingClientRect(), rad = r.width / 2;
      var dx = (e.clientX - (r.left + rad)) / rad, dy = (e.clientY - (r.top + rad)) / rad, t = 0.3, d = [];
      if (dy < -t) d.push(12); if (dy > t) d.push(13);
      if (dx < -t) d.push(14); if (dx > t) d.push(15);
      set(d);
    }
    el.addEventListener('pointerdown', function (e) {
      if (editing) return;
      e.preventDefault(); e.stopPropagation();
      id = e.pointerId;
      try { el.setPointerCapture(id); } catch (x) {}
      move(e);
    });
    el.addEventListener('pointermove', function (e) { if (!editing && e.pointerId === id) move(e); });
    var up = function (e) { if (e.pointerId === id) { id = null; set([]); } };
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  }

  function editHandler(el, k) {
    var start = null;
    el.addEventListener('pointerdown', function (e) {
      if (!editing) return;
      e.preventDefault(); e.stopPropagation();
      try { el.setPointerCapture(e.pointerId); } catch (x) {}
      selected = k;
      start = { px: e.clientX, py: e.clientY, x: layout[k].x, y: layout[k].y };
      placeAll();
    }, true);
    el.addEventListener('pointermove', function (e) {
      if (!editing || !start) return;
      layout[k].x = Math.max(0, Math.min(100, start.x + (e.clientX - start.px) * 100 / innerWidth));
      layout[k].y = Math.max(0, Math.min(100, start.y + (e.clientY - start.py) * 100 / innerHeight));
      placeAll();
    }, true);
    var up = function () { start = null; };
    el.addEventListener('pointerup', up, true);
    el.addEventListener('pointercancel', up, true);
  }

  function showToolbar() {
    toolbar = div('cp-bar');
    var label = div(null, 'Drag to move. Tap a control, then resize:');
    function btn(text, fn) {
      var b = document.createElement('button');
      b.textContent = text;
      b.addEventListener('click', function (e) { e.stopPropagation(); fn(); });
      toolbar.appendChild(b);
    }
    toolbar.appendChild(label);
    btn('−', function () { if (selected) { layout[selected].s = Math.max(4, layout[selected].s * 0.9); placeAll(); } });
    btn('+', function () { if (selected) { layout[selected].s = Math.min(60, layout[selected].s * 1.1); placeAll(); } });
    btn('Reset', function () { layout = JSON.parse(JSON.stringify(DEFAULT_LAYOUT)); placeAll(); });
    btn('Done', function () { window.__cpTouch.editDone(); });
    document.documentElement.appendChild(toolbar);
  }

  function computeVisible() {
    if (editing) return true;
    if (forceShow !== null) return forceShow && streaming();
    if (!touchOn || !streaming()) return false;
    if (C.touchMode === 'always') return true;
    return !realPadConnected();
  }

  function tick() {
    if (!root) {
      if (!(touchOn && streaming()) && forceShow === null && !editing) return;
      buildOverlay();
    }
    var vis = computeVisible();
    root.style.display = vis ? 'block' : 'none';
    var active = vis && !editing;
    if (active !== vpadActive) {
      vpadActive = active;
      if (!active) releaseAll();
      announce(active ? 'gamepadconnected' : 'gamepaddisconnected');
    }
  }

  // Opens Better xCloud's own settings dialog (via its header button).
  window.__cpOpenBx = function () {
    if (typeof window.__bxShowSettings === 'function') {
      try { window.__bxShowSettings(); return 'ok'; } catch (e) {}
    }
    var b = document.querySelector('.bx-header-settings-button');
    if (b) { b.click(); return 'ok'; }
    return 'missing';
  };

  window.__cpTouch = {
    toggle: function () { if (!root) buildOverlay(); forceShow = !computeVisible(); tick(); },
    edit: function () {
      if (!root) buildOverlay();
      editing = true; selected = null;
      root.classList.add('cp-edit');
      releaseAll();
      showToolbar();
      placeAll(); tick();
    },
    editDone: function () {
      editing = false; selected = null;
      root.classList.remove('cp-edit');
      if (toolbar) { toolbar.remove(); toolbar = null; }
      placeAll(); tick();
      try { native() && native().saveTouchLayout(JSON.stringify(layout)); } catch (e) {}
    }
  };

  onReady(function () { setInterval(tick, 400); });

  // Lets the app notice when the page has stopped drawing, so it can restart the browser.
  var lastPaint = Date.now();
  (function beat() { lastPaint = Date.now(); requestAnimationFrame(beat); })();
  window.__cpStalled = function () {
    // Still loading, or not on screen: nothing has stopped. Restarting here would throw the
    // load away and start over, forever on a slow connection.
    if (bgAway || !performance.getEntriesByType('paint').length) return false;
    return Date.now() - lastPaint > 12000;
  };

  // A page still showing only blank loading cards after 12 seconds is stuck: reload it,
  // at most three times in three minutes so a real outage can't cause a reload loop.
  function pageLooksEmpty() {
    if (!document.body) return false;
    if ((document.body.innerText || '').replace(/\s/g, '').length >= 30) return false;
    if (document.querySelector('video')) return false;
    return !Array.prototype.some.call(document.images, function (im) {
      return im.complete && im.naturalWidth >= 64 && im.getBoundingClientRect().width >= 40;
    });
  }
  function reloadStuckPage() {
    var log = { n: 0, t: Date.now() };
    try { log = JSON.parse(sessionStorage.getItem('cp.stuck') || 'null') || log; } catch (e) {}
    if (Date.now() - log.t > 180000) log = { n: 0, t: Date.now() };
    if (log.n >= 3) return;
    log.n++;
    cpLog('!page', 'page looked stuck, reloading (' + log.n + ' of 3)');
    try { sessionStorage.setItem('cp.stuck', JSON.stringify(log)); } catch (e) { return; }
    location.reload();
  }
  (function () {
    var emptyFor = 0;
    setInterval(function () {
      if (document.readyState !== 'complete' || lastStreaming || menuEl || bgAway || !pageLooksEmpty()) { emptyFor = 0; return; }
      emptyFor += 3;
      if (emptyFor < 12) return;
      emptyFor = 0;
      reloadStuckPage();
    }, 3000);
  })();
  // Tells the app the page has real content, so its loading screen can step aside.
  (function () {
    var iv = setInterval(function () {
      if (!document.body || pageLooksEmpty()) return;
      clearInterval(iv);
      try { native() && native().pageReady(); } catch (e) {}
    }, 300);
  })();

  // ============================================================ stats panel
  if (true) {
    var el = null, prev = {};
    // One line across the top of the screen. Each item is [text, keep]: when the screen is too
    // narrow for everything, the items with the lowest "keep" number leave first.
    function showStatsBar(items) {
      el.textContent = '';
      el.style.display = 'flex';
      var spans = items.map(function (it) {
        var s = document.createElement('span');
        s.textContent = it[0]; s._keep = it[1];
        s.style.cssText = 'flex:none;padding:0 9px';
        el.appendChild(s);
        return s;
      });
      var cs = getComputedStyle(el), room = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      var used = spans.reduce(function (n, s) { return n + s.offsetWidth; }, 0);
      spans.slice().sort(function (a, b) { return a._keep - b._keep; }).forEach(function (s) {
        if (used <= room || s._keep >= 9) return;
        used -= s.offsetWidth; s.remove();
      });
      Array.prototype.forEach.call(el.children, function (s, i) {
        s.style.borderLeft = i ? '1px solid rgba(255,255,255,.24)' : '0';
      });
    }
    setInterval(async function () {
      var pc = pcs.filter(function (p) { return p.connectionState === 'connected'; }).pop();
      if (!pc || !C.showStats) { if (el) el.style.display = 'none'; prev = {}; return; }
      if (!el) {
        el = document.createElement('div');
        el.id = 'cp-stats-bar';
        el.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483647;box-sizing:border-box;display:flex;justify-content:center;align-items:center;' +
          'padding:env(safe-area-inset-top,0px) max(6px,env(safe-area-inset-right,0px)) 0 max(6px,env(safe-area-inset-left,0px));' +
          'font:600 clamp(11px,1.45vw,13px)/26px system-ui,-apple-system,Roboto,sans-serif;font-variant-numeric:tabular-nums;' +
          'white-space:nowrap;overflow:hidden;pointer-events:none;contain:layout paint;text-shadow:0 1px 2px rgba(0,0,0,.9)';
        document.documentElement.appendChild(el);
        applyStatsClear();
      }
      var stats = await pc.getStats(), v = null, pair = null, codecs = {}, selected = null;
      stats.forEach(function (r) {
        if (r.type === 'inbound-rtp' && r.kind === 'video') v = r;
        if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') pair = r;
        if (r.type === 'transport' && r.selectedCandidatePairId) selected = r.selectedCandidatePairId;
        if (r.type === 'codec') codecs[r.id] = r;
      });
      if (selected && stats.get(selected)) pair = stats.get(selected);
      if (!v) return;
      var mbps = '-', loss = '-', dec = '-', held = '-';
      if (prev.ts) {
        mbps = ((v.bytesReceived - prev.bytes) * 8 / ((v.timestamp - prev.ts) / 1000) / 1e6).toFixed(1);
        var lost = (v.packetsLost || 0) - prev.lost, got = v.packetsReceived - prev.recv;
        loss = lost + got > 0 ? (Math.max(lost, 0) * 100 / (lost + got)).toFixed(1) : '0.0';
        if (v.framesDecoded > prev.frames) {
          dec = ((v.totalDecodeTime - prev.decode) * 1000 / (v.framesDecoded - prev.frames)).toFixed(1);
        }
      }
      if (prev.ts && v.jitterBufferEmittedCount > prev.emitted) {
        held = Math.round((v.jitterBufferDelay - prev.held) * 1000 / (v.jitterBufferEmittedCount - prev.emitted));
      }
      prev = { held: v.jitterBufferDelay || 0, emitted: v.jitterBufferEmittedCount || 0, ts: v.timestamp, bytes: v.bytesReceived, lost: v.packetsLost || 0, recv: v.packetsReceived,
        frames: v.framesDecoded || 0, decode: v.totalDecodeTime || 0 };
      var codec = v.codecId && codecs[v.codecId] ? codecs[v.codecId].mimeType.replace('video/', '') : '';
      var ping = pair && pair.currentRoundTripTime != null ? Math.round(pair.currentRoundTripTime * 1000) + ' ms' : '-';
      var route = PURE_RP ? await routeInfo(pc) : null;
      var fgText = !gpu ? (frameGen() !== 'off' ? 'getting ready' : 'off') : gpu.fg && gpu.fg !== 'off' ?
        (gpu.fgPaused ? 'paused' : gpu.engaged ? 'on \u00b7 ' + Math.round(1000 / (gpu.gapMs || 33)) + ' fps game' : 'standby') : frameGen() !== 'off' ? 'getting ready' : 'off';
      var bar = [[(v.frameWidth || '?') + '\u00d7' + (v.frameHeight || '?') + (codec ? ' ' + codec : ''), 5], [Math.round(v.framesPerSecond || 0) + ' fps', 9], ['Ping ' + ping, 9],
        [mbps + ' Mbps', 6], ['Loss ' + loss + '%', 3], ['Decode ' + dec + ' ms', 1], ['Buffer ' + held + ' ms', 2]];
      if (route) bar.push([({ home: 'Home network', internet: 'Internet', relay: 'Xbox relay' })[route.kind] || 'Route unknown', 4]);
      bar.push(['Frame gen: ' + fgText, 9]);
      if (perfTier) bar.push(['Picture lightened', 7]);
      showStatsBar(bar);
    }, 1000);
  }
})();
