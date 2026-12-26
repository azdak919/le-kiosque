/*
 * LE KIOSQUE — JavaScript du site publié (progressive enhancement).
 *
 * Thème clair/sombre (système + choix), mât (shuffle, météo), suite du fil
 * (« Plus d’articles »), défilement des titres, barre radio. Le site reste
 * lisible si ce fichier ne se charge jamais.
 */
(function () {
  'use strict';

  // ── Thème ────────────────────────────────────────────────────────────────
  // Le choix explicite l'emporte sur la préférence système ; sans choix, on
  // suit le système (géré en CSS, pas ici).
  var STORAGE_KEY = 'kiosque-theme';
  var root = document.documentElement;

  function currentTheme() {
    var stored = null;
    try { stored = localStorage.getItem(STORAGE_KEY); } catch (_) {}
    if (stored === 'light' || stored === 'dark') return stored;
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark' : 'light';
  }

  function applyTheme(theme, persist) {
    var isDark = theme === 'dark';
    // Attribut explicite (comme LE-RADAR) pour que le CSS dark/light soit déterministe.
    root.setAttribute('data-theme', theme);
    if (persist !== false) {
      try { localStorage.setItem(STORAGE_KEY, theme); } catch (_) {}
    }
    var btn = document.getElementById('theme-toggle');
    if (btn) {
      // Icône = action au clic, pas l’état courant (LE-RADAR app.js applyTheme) :
      // mode sombre → soleil (passer en clair) ; mode clair → lune (passer en sombre).
      var sun = btn.querySelector('.ico-sun');
      var moon = btn.querySelector('.ico-moon');
      if (sun) sun.classList.toggle('hidden', !isDark);
      if (moon) moon.classList.toggle('hidden', isDark);
      var label = isDark ? 'Passer en mode clair' : 'Passer en mode sombre';
      btn.setAttribute('aria-label', label);
      btn.setAttribute('title', label);
      btn.removeAttribute('aria-pressed');
    }
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isDark ? '#0e0f12' : '#ffffff');
  }

  function releaseToolButton(btn) {
    // Évite l’état « engagé » (focus clavier / :active sticky sur mobile).
    if (!btn) return;
    try {
      requestAnimationFrame(function () {
        if (document.activeElement === btn) btn.blur();
      });
    } catch (_) {
      try { btn.blur(); } catch (__) {}
    }
  }

  /** Comme LE-RADAR initMastheadActions : blur après tap/clic sur les outils du mât. */
  function initMastheadToolRelease() {
    document.querySelectorAll('.masthead-tools .masthead-tool').forEach(function (el) {
      var release = function () { releaseToolButton(el); };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('click', release);
      // Liens (accueil, RSS…) : évite le style :hover « collé » après un tap tactile.
      el.addEventListener('touchend', function () {
        window.setTimeout(function () { releaseToolButton(el); }, 50);
      }, { passive: true });
    });
  }

  // ── Mât : heure, photos locales et météo facultative ───────────────────
  /** Typographie QC : « 15 h 03 » (parité LE-RADAR). */
  function formatMastheadClock(now) {
    var raw = new Intl.DateTimeFormat('fr-CA', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
    return String(raw)
      .replace(/(\d{1,2})\s*[:.]\s*(\d{2})/, '$1 h $2')
      .replace(/\s*h\s*/i, ' h ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function initMastheadClock() {
    var date = document.querySelector('[data-masthead-date]');
    var time = document.querySelector('[data-masthead-time]');
    if (!date || !time) return;
    function refresh() {
      var now = new Date();
      var mm = function (q) { return window.matchMedia && window.matchMedia(q).matches; };
      var court = mm('(max-width: 1100px)');
      /* Mobile : « 27 oct. » seulement, pour tenir même avec des polices larges. */
      var mini = mm('(max-width: 480px)');
      date.textContent = new Intl.DateTimeFormat('fr-CA', mini
        ? { day: 'numeric', month: 'short' }
        : court
        ? { weekday: 'short', day: 'numeric', month: 'short' }
        : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(now);
      time.textContent = formatMastheadClock(now);
      time.dateTime = now.toTimeString().slice(0, 5);
    }
    refresh();
    setInterval(refresh, 30000);
    window.addEventListener('resize', refresh);
  }

  /** Date visible seulement après 1ʳᵉ photo mât (évite flash style nu). */
  function markMastheadPhotoReady() {
    var masthead = liveMasthead();
    if (masthead) masthead.classList.add('masthead--photo-ready');
  }

  /**
   * Cadrage vertical auto pour object-fit:cover — port simplifié de
   * LE-RADAR (quebec-backgrounds.js#computeBestFocalY, mode campus).
   * Retourne focalY ∈ [0,1] (0 = haut de l’image, 1 = bas) pour
   * object-position: 50% {focalY*100}%.
   */
  function computeMastheadFocalY(img, mastheadAr) {
    var w = img.naturalWidth || 0;
    var h = img.naturalHeight || 0;
    if (w < 32 || h < 32) return 0.5;
    var ar = w / h;
    var visibleFrac = ar / Math.max(mastheadAr || 3.55, 1.5);
    if (visibleFrac >= 0.98) return 0.5;
    visibleFrac = Math.min(0.95, Math.max(0.12, visibleFrac));

    var sampleW = 160;
    var sampleH = Math.max(48, Math.round(sampleW / ar));
    var canvas = document.createElement('canvas');
    canvas.width = sampleW;
    canvas.height = sampleH;
    var ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return 0.5;
    try { ctx.drawImage(img, 0, 0, sampleW, sampleH); }
    catch (_) { return 0.5; }
    var data;
    try { data = ctx.getImageData(0, 0, sampleW, sampleH).data; }
    catch (_) { return 0.5; }

    var rowEdge = new Float32Array(sampleH);
    var rowMean = new Float32Array(sampleH);
    var rowSky = new Float32Array(sampleH);
    var rowBuild = new Float32Array(sampleH);
    for (var y = 0; y < sampleH; y++) {
      var edge = 0, mean = 0, sky = 0, build = 0;
      for (var x = 0; x < sampleW; x++) {
        var i = (y * sampleW + x) * 4;
        var r = data[i], g = data[i + 1], b = data[i + 2];
        var L = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        mean += L;
        // Ciel approximatif : bleu-gris clair, saturation faible.
        if (L > 0.55 && b >= g * 0.9 && b >= r * 0.95) sky += 1;
        // Masse bâtie : brique/béton/vitrage (pas trop saturé, bords).
        if (L > 0.18 && L < 0.72) {
          var mx = Math.max(r, g, b) / 255;
          var mn = Math.min(r, g, b) / 255;
          var sat = (mx - mn) / (mx + 1e-6);
          if (sat < 0.35) build += 1;
        }
        if (x > 0) {
          var j = (y * sampleW + x - 1) * 4;
          var L0 = (0.2126 * data[j] + 0.7152 * data[j + 1] + 0.0722 * data[j + 2]) / 255;
          edge += Math.abs(L - L0);
        }
        if (y > 0) {
          var k = ((y - 1) * sampleW + x) * 4;
          var L1 = (0.2126 * data[k] + 0.7152 * data[k + 1] + 0.0722 * data[k + 2]) / 255;
          edge += Math.abs(L - L1);
        }
      }
      rowEdge[y] = edge / sampleW;
      rowMean[y] = mean / sampleW;
      rowSky[y] = sky / sampleW;
      rowBuild[y] = build / sampleW;
    }

    var win = Math.max(4, Math.round(sampleH * visibleFrac));
    var bestY0 = 0;
    var bestScore = -1e9;
    var maxY0 = Math.max(0, sampleH - win);
    for (var y0 = 0; y0 <= maxY0; y0++) {
      var e = 0, sk = 0, bd = 0, m = 0;
      for (var yy = y0; yy < y0 + win; yy++) {
        e += rowEdge[yy];
        sk += rowSky[yy];
        bd += rowBuild[yy];
        m += rowMean[yy];
      }
      e /= win; sk /= win; bd /= win; m /= win;
      // Campus : structure + un peu de ciel en tête, éviter parking/vase bas.
      var score = e * 1.35 + bd * 1.1 - Math.max(0, sk - 0.42) * 0.9;
      // Pénaliser une fenêtre trop basse (souvent parking / herbe).
      var bottomBias = y0 / Math.max(1, maxY0);
      score -= Math.max(0, bottomBias - 0.55) * 0.45;
      // Un peu de ciel en haut de bande est bienvenu.
      var topSky = 0;
      for (var t = y0; t < y0 + Math.max(2, Math.round(win * 0.22)); t++) topSky += rowSky[t];
      topSky /= Math.max(1, Math.round(win * 0.22));
      if (topSky > 0.12 && topSky < 0.7) score += 0.25;
      if (score > bestScore) { bestScore = score; bestY0 = y0; }
    }

    // topFrac = (1 − visibleFrac) · focalY  ⇒  focalY = topFrac / (1 − visibleFrac)
    var topFrac = bestY0 / sampleH;
    var denom = 1 - visibleFrac;
    if (denom < 1e-6) return 0.5;
    return Math.min(1, Math.max(0, topFrac / denom));
  }

  function mastheadAspectRatio(masthead) {
    if (masthead && masthead.clientWidth > 40 && masthead.clientHeight > 20) {
      return Math.max(2.5, masthead.clientWidth / masthead.clientHeight);
    }
    return 3.55;
  }

  function parseAuthoredFocalY(position) {
    // "50% 48%" → 0.48 ; null si absent ou purement horizontal.
    if (!position || typeof position !== 'string') return null;
    var parts = position.trim().split(/\s+/);
    if (parts.length < 2) return null;
    var m = /^([\d.]+)%$/.exec(parts[1]);
    if (!m) return null;
    var y = Number(m[1]) / 100;
    return Number.isFinite(y) ? Math.min(1, Math.max(0, y)) : null;
  }

  /**
   * Mât illustré — lit toujours le DOM courant.
   * Important : applyBranding (démo) remplace img + #masthead-backgrounds ;
   * on ne doit jamais garder de références mortes (sinon shuffle « mort »).
   */
  var mastheadBgState = {
    index: 0,
    hasShown: false,
    shuffleBusy: false,
    activeTransition: null,
    bound: false,
    resizeBound: false,
  };


  function applyMastheadSrc(img, item) {
    if (!img || !item) return;
    if (item.srcset) img.setAttribute('srcset', item.srcset);
    else img.removeAttribute('srcset');
    if (item.sizes) img.setAttribute('sizes', item.sizes);
    else if (item.srcset) img.setAttribute('sizes', '100vw');
    else img.removeAttribute('sizes');
    img.src = resolveAssetUrl(item.src);
  }

  function resolveAssetUrl(src) {
    if (!src) return '';
    try { return new URL(src, window.location.href).href; }
    catch (_) { return String(src); }
  }

  function sameSrc(a, b) {
    if (!a || !b) return false;
    try {
      var ua = new URL(a, window.location.href);
      var ub = new URL(b, window.location.href);
      return ua.pathname === ub.pathname;
    } catch (_) {
      return String(a) === String(b);
    }
  }

  function readMastheadPayload() {
    var data = document.getElementById('masthead-backgrounds');
    if (!data) return { randomOrder: true, images: [] };
    var parsed;
    try { parsed = JSON.parse(data.textContent || '[]'); } catch (_) { parsed = []; }
    if (Array.isArray(parsed)) return { randomOrder: true, images: parsed };
    var images = Array.isArray(parsed && parsed.images) ? parsed.images : [];
    return { randomOrder: parsed.randomOrder !== false, images: images };
  }

  function readMastheadImages() {
    return readMastheadPayload().images.filter(function (item) { return item && item.src; }).map(function (item) {
      return Object.assign({}, item, { src: resolveAssetUrl(item.src) });
    });
  }

  function mastheadRandomOrder() {
    return readMastheadPayload().randomOrder !== false;
  }

  function mastheadRandInt(n) {
    if (n <= 1) return 0;
    try {
      if (window.BgRotation && typeof window.BgRotation.randInt === 'function') {
        return window.BgRotation.randInt(n);
      }
    } catch (_) {}
    try {
      if (window.crypto && crypto.getRandomValues) {
        var buf = new Uint32Array(1);
        var max = 0x100000000;
        var limit = max - (max % n);
        var x;
        do { crypto.getRandomValues(buf); x = buf[0]; } while (x >= limit);
        return x % n;
      }
    } catch (_) {}
    return Math.floor(Math.random() * n);
  }

  function preloadMastheadIndex(index) {
    var images = readMastheadImages();
    var item = images[index];
    if (!item || !item.src) return;
    try {
      var preload = new Image();
      preload.decoding = 'async';
      if (item.srcset) preload.srcset = item.srcset;
      preload.src = item.src;
    } catch (_) {}
  }

  function liveMastheadImage() {
    return document.querySelector('[data-masthead-background]');
  }

  function liveMasthead() {
    var image = liveMastheadImage();
    return image ? image.closest('.masthead') : document.querySelector('.masthead');
  }

  function cancelMastheadTransition() {
    if (mastheadBgState.activeTransition && typeof mastheadBgState.activeTransition.cancel === 'function') {
      mastheadBgState.activeTransition.cancel();
    }
    mastheadBgState.activeTransition = null;
    var masthead = liveMasthead();
    masthead?.querySelectorAll('.masthead-background-transition').forEach(function (node) {
      node.remove();
    });
  }

  function computeObjectPosition(item, imgEl, masthead) {
    var authored = parseAuthoredFocalY(item.backgroundPosition);
    var ar = mastheadAspectRatio(masthead);
    var focalY = 0.5;
    try {
      if (authored != null && (authored < 0.42 || authored > 0.58)) {
        focalY = authored;
      } else if (imgEl && imgEl.naturalWidth > 32) {
        focalY = computeMastheadFocalY(imgEl, ar);
        if (authored != null) focalY = authored * 0.25 + focalY * 0.75;
      } else if (authored != null) {
        focalY = authored;
      }
    } catch (_) {
      focalY = authored != null ? authored : 0.5;
    }
    var pct = Math.round(focalY * 1000) / 10;
    return '50% ' + pct + '%';
  }

  function updateMastheadCredit(item) {
    var credit = document.querySelector('[data-masthead-credit]');
    if (!credit) return;
    credit.replaceChildren();
    if (!item || !item.credit) return;
    var label = 'Photo : ' + item.credit + (item.license ? ' (' + item.license + ')' : '');
    if (item.creditUrl && /^https:\/\//i.test(item.creditUrl)) {
      var link = document.createElement('a');
      link.href = item.creditUrl;
      link.rel = 'noopener';
      link.textContent = label;
      credit.appendChild(link);
    } else {
      credit.textContent = label;
    }
  }

  function commitMastheadImage(item, options) {
    options = options || {};
    var image = liveMastheadImage();
    var masthead = liveMasthead();
    if (!image || !item) return;
    masthead?.classList.remove('masthead--image-error');
    var nextSrc = resolveAssetUrl(item.src);
    var current = image.currentSrc || image.getAttribute('src') || '';
    if (!sameSrc(current, nextSrc) || item.srcset) applyMastheadSrc(image, item);
    function place() {
      masthead?.classList.remove('masthead--image-error');
      image.style.objectPosition = computeObjectPosition(item, image, masthead);
    }
    if (options.preservePosition) {
      var existing = (image.style && image.style.objectPosition) || '';
      if (!existing) {
        if (image.complete && image.naturalWidth > 0) place();
        else image.addEventListener('load', place, { once: true });
      }
    } else {
      if (image.complete && image.naturalWidth > 0) place();
      else image.addEventListener('load', place, { once: true });
    }
    updateMastheadCredit(item);
    mastheadBgState.hasShown = true;
    markMastheadPhotoReady();
    var images = readMastheadImages();
    var nextIndex = mastheadRandomOrder()
      ? pickNextMastheadIndex()
      : (mastheadBgState.index + 1) % Math.max(1, images.length);
    preloadMastheadIndex(nextIndex);
  }

  function showMastheadIndex(next, options) {
    options = options || {};
    var images = readMastheadImages();
    var image = liveMastheadImage();
    var masthead = liveMasthead();
    if (!images.length || !image) {
      mastheadBgState.shuffleBusy = false;
      return;
    }
    mastheadBgState.index = ((next % images.length) + images.length) % images.length;
    var item = images[mastheadBgState.index];
    var reduceMotion = false;
    try {
      reduceMotion = !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {}

    var currentSrc = image.currentSrc || image.getAttribute('src') || '';
    var nextSrc = resolveAssetUrl(item.src);
    var shouldCrossfade =
      options.animate !== false &&
      mastheadBgState.hasShown &&
      currentSrc &&
      !sameSrc(currentSrc, nextSrc) &&
      !reduceMotion &&
      image.isConnected;

    if (!shouldCrossfade) {
      cancelMastheadTransition();
      commitMastheadImage(item, { preservePosition: options.preservePosition === true });
      mastheadBgState.shuffleBusy = false;
      return;
    }

    cancelMastheadTransition();
    var incoming = document.createElement('img');
    incoming.className = 'masthead-background masthead-background-transition';
    incoming.alt = '';
    incoming.setAttribute('aria-hidden', 'true');
    incoming.decoding = 'async';
    if (image.parentNode) {
      if (image.nextSibling) image.parentNode.insertBefore(incoming, image.nextSibling);
      else image.parentNode.appendChild(incoming);
    }

    var settled = false;
    var fadeStarted = false;
    var timer = 0;

    function settle() {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      commitMastheadImage(item);
      mastheadBgState.shuffleBusy = false;
      try { incoming.remove(); } catch (_) {}
      if (mastheadBgState.activeTransition && mastheadBgState.activeTransition.incoming === incoming) {
        mastheadBgState.activeTransition = null;
      }
    }

    mastheadBgState.activeTransition = {
      incoming: incoming,
      cancel: function () {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        mastheadBgState.shuffleBusy = false;
        try { incoming.remove(); } catch (_) {}
        if (mastheadBgState.activeTransition && mastheadBgState.activeTransition.incoming === incoming) {
          mastheadBgState.activeTransition = null;
        }
      },
    };

    function startFade() {
      if (settled || fadeStarted) return;
      fadeStarted = true;
      masthead?.classList.remove('masthead--image-error');
      var position;
      try {
        position = computeObjectPosition(item, incoming, masthead);
      } catch (_) {
        position = item.backgroundPosition || '50% 50%';
      }
      incoming.style.objectPosition = position;
      if (!sameSrc(image.currentSrc || image.getAttribute('src') || '', nextSrc) || item.srcset) {
        applyMastheadSrc(image, item);
      }
      image.style.objectPosition = position;
      updateMastheadCredit(item);
      mastheadBgState.hasShown = true;
      incoming.addEventListener('transitionend', function (event) {
        if (event.propertyName === 'opacity') settle();
      }, { once: true });
      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          if (!settled) incoming.classList.add('is-visible');
        });
      });
      timer = window.setTimeout(settle, 560);
    }

    incoming.addEventListener('error', function () {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      try { incoming.remove(); } catch (_) {}
      mastheadBgState.activeTransition = null;
      commitMastheadImage(item);
      mastheadBgState.shuffleBusy = false;
    }, { once: true });
    incoming.addEventListener('load', startFade, { once: true });
    incoming.src = nextSrc;
    if (incoming.complete && incoming.naturalWidth > 0) startFade();
  }

  function pickNextMastheadIndex() {
    var images = readMastheadImages();
    if (images.length < 2) return 0;
    var image = liveMastheadImage();
    var current = resolveAssetUrl(
      (image && (image.currentSrc || image.getAttribute('src'))) ||
      (images[mastheadBgState.index] && images[mastheadBgState.index].src) ||
      '',
    );
    var candidates = [];
    for (var i = 0; i < images.length; i++) {
      if (!sameSrc(images[i].src, current)) candidates.push(i);
    }
    if (!candidates.length) return (mastheadBgState.index + 1) % images.length;
    if (!mastheadRandomOrder()) return (mastheadBgState.index + 1) % images.length;
    return candidates[mastheadRandInt(candidates.length)];
  }

  function rebindMastheadBackgrounds() {
    var images = readMastheadImages();
    var image = liveMastheadImage();
    if (!images.length || !image) return;
    // Resync l’index sur la photo actuellement peinte (après applyBranding).
    var paintedSrc = image.getAttribute('src') || image.currentSrc || '';
    var startAttr = image.getAttribute('data-masthead-start');
    mastheadBgState.index = 0;
    var found = false;
    if (startAttr != null && startAttr !== '') {
      var start = Number(startAttr);
      if (isFinite(start) && start >= 0 && start < images.length) {
        mastheadBgState.index = start;
        found = true;
      }
    }
    if (!found) {
      for (var i = 0; i < images.length; i++) {
        if (sameSrc(images[i].src, paintedSrc)) {
          mastheadBgState.index = i;
          found = true;
          break;
        }
      }
    }
    if (!found && mastheadRandomOrder() && images.length > 1 && !mastheadBgState.hasShown) {
      mastheadBgState.index = mastheadRandInt(images.length);
      showMastheadIndex(mastheadBgState.index, { animate: false, preservePosition: true });
    }
    // Ne pas recharger si c’est déjà la bonne photo ; marquer hasShown pour le prochain shuffle.
    mastheadBgState.hasShown = true;
    markMastheadPhotoReady();
    var nextIndex = mastheadRandomOrder()
      ? pickNextMastheadIndex()
      : (mastheadBgState.index + 1) % images.length;
    preloadMastheadIndex(nextIndex);
    cancelMastheadTransition();
    if (!image.dataset.errorBound) {
      image.dataset.errorBound = '1';
      image.addEventListener('error', function () {
        liveMasthead()?.classList.add('masthead--image-error');
        markMastheadPhotoReady(); /* date visible même sans image */
      });
    }
    var shuffleBtn = document.getElementById('masthead-shuffle');
    if (shuffleBtn) {
      shuffleBtn.type = 'button';
      shuffleBtn.removeAttribute('disabled');
      shuffleBtn.hidden = images.length < 2;
    }
  }

  function initMastheadBackgrounds() {
    rebindMastheadBackgrounds();
    if (mastheadBgState.bound) return;
    mastheadBgState.bound = true;

    document.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest
        ? event.target.closest('#masthead-shuffle, .masthead-shuffle')
        : null;
      if (!btn) return;
      event.preventDefault();
      if (mastheadBgState.shuffleBusy) return;
      if (readMastheadImages().length < 2) return;
      mastheadBgState.shuffleBusy = true;
      showMastheadIndex(pickNextMastheadIndex(), { animate: true });
      releaseToolButton(btn);
      window.setTimeout(function () { mastheadBgState.shuffleBusy = false; }, 900);
    });

    if (!mastheadBgState.resizeBound) {
      mastheadBgState.resizeBound = true;
      var resizeTimer;
      window.addEventListener('resize', function () {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(function () {
          var images = readMastheadImages();
          var image = liveMastheadImage();
          var item = images[mastheadBgState.index];
          if (item && image) {
            image.style.objectPosition = computeObjectPosition(item, image, liveMasthead());
          }
        }, 160);
      }, { passive: true });
    }
  }

  window.KiosqueRefreshMastheadBackgrounds = rebindMastheadBackgrounds;

  /** Mêmes libellés de fichier que LE-RADAR (assets/meteocons/animated). */
  function weatherIconName(code, isDay) {
    var day = isDay !== 0;
    if (code === 0) return day ? 'clear-day' : 'clear-night';
    if (code === 1 || code === 2) return day ? 'partly-cloudy-day' : 'partly-cloudy-night';
    if (code === 3) return day ? 'overcast-day' : 'overcast-night';
    if (code === 45 || code === 48) return day ? 'fog-day' : 'fog-night';
    if ([51, 53, 55, 56, 57].indexOf(code) !== -1) return 'drizzle';
    if ([61, 63, 65, 66, 67, 80, 81, 82].indexOf(code) !== -1) return 'rain';
    if ([71, 73, 75, 77, 85, 86].indexOf(code) !== -1) return 'snow';
    if ([95, 96, 99].indexOf(code) !== -1) return day ? 'thunderstorms-day' : 'thunderstorms-night';
    return day ? 'overcast-day' : 'overcast-night';
  }

  function weatherTone(code) {
    if (code === 0 || code === 1 || code === 2) return '#f0b429';
    if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].indexOf(code) !== -1) return '#5b9fd4';
    if ([71, 73, 75, 77, 85, 86].indexOf(code) !== -1) return '#a8c5d4';
    if ([95, 96, 99].indexOf(code) !== -1) return '#8b7ec8';
    return '#8fa3b0';
  }

  /** Clé sémantique pour data-weather-tone (sun|cloud|rain|snow|storm). */
  function weatherToneName(code) {
    if (code === 0 || code === 1) return 'sun';
    if (code === 2 || code === 3 || code === 45 || code === 48) return 'cloud';
    if ([51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82].indexOf(code) !== -1) return 'rain';
    if ([71, 73, 75, 77, 85, 86].indexOf(code) !== -1) return 'snow';
    if ([95, 96, 99].indexOf(code) !== -1) return 'storm';
    return 'cloud';
  }

  /**
   * Normalise une localité YAML (string ou objet CMS).
   * Coords optionnelles = OpenStreetMap / Open-Meteo ; slugs optionnels = liens officiels.
   */
  function normalizeWeatherLocality(raw) {
    if (typeof raw === 'string') return { name: raw.trim() };
    if (!raw || typeof raw !== 'object') return null;
    var name = String(raw.name || '').trim();
    if (!name) return null;
    var lat = Number(raw.latitude);
    var lon = Number(raw.longitude);
    return {
      name: name,
      latitude: Number.isFinite(lat) ? lat : undefined,
      longitude: Number.isFinite(lon) ? lon : undefined,
      meteomediaSlug: raw.meteomediaSlug ? String(raw.meteomediaSlug).trim() : '',
      envcanUrl: raw.envcanUrl ? String(raw.envcanUrl).trim() : '',
      osmId: raw.osmId != null && raw.osmId !== '' ? String(raw.osmId) : '',
    };
  }

  /** Slug MétéoMédia (même algorithme que LE-RADAR weatherLocationSlug). */
  function weatherLocationSlug(name, override) {
    if (override) return String(override).replace(/^\/+|\/+$/g, '');
    return String(name || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[\u2019\u0027`]/g, '')
      .replace(/[–—]/g, '-')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .split('-')
      .filter(Boolean)
      .join('-');
  }

  function meteomediaUrl(name, slugOverride) {
    var slug = weatherLocationSlug(name, slugOverride);
    if (!slug) return '';
    return 'https://www.meteomedia.com/fr/ville/ca/quebec/' + slug + '/actuelle';
  }

  /** Page ville Environnement Canada (coords WGS84 — API location). */
  function envcanUrl(lat, lon, override) {
    if (override && /^https:\/\//i.test(override)) return override;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return '';
    return 'https://weather.gc.ca/fr/location/index.html?coords='
      + encodeURIComponent(Number(lat).toFixed(4) + ',' + Number(lon).toFixed(4));
  }

  var weatherDocked = false;
  var weatherHomeParent = null;
  var weatherHomeNext = null;
  var weatherDockMeasure = 0;
  /*
   * Sous 1100 px la colonne reste à 800 px (--maxw). La puce élargie
   * (ville, température, max/min, demain) n’y tient pas à côté de la date
   * et des boutons. LE-RADAR décroche à 1024 px parce que son mât est
   * pleine largeur ; ici le palier utile est celui où la colonne passe
   * à 1180 px. Au-dessus, la même puce reste dans la rangée du mât.
   */
  var WEATHER_DOCK_MQ = typeof window.matchMedia === 'function'
    ? window.matchMedia('(max-width: 1099.98px)')
    : null;

  /**
   * Dock mobile : on déplace seulement la météo (.masthead-status) sous le
   * tuner. Les cartes sports restent dans #masthead-sports-strip, sous la
   * radio (et sous le dock), hors du mât — parité LE-RADAR PR 394.
   */
  function mastheadStatusHost() {
    return document.querySelector('[data-masthead-status]')
      || document.querySelector('.masthead-weather[data-weather-localities]');
  }

  function syncSportsStripVisibility(host, hasItems) {
    if (!host) return;
    if (hasItems) {
      host.classList.remove('is-empty');
      host.hidden = false;
    } else {
      host.classList.add('is-empty');
      host.hidden = true;
      host.textContent = '';
    }
  }

  function setMastheadWeatherDocked(docked) {
    var host = mastheadStatusHost();
    var dock = document.getElementById('masthead-weather-dock');
    if (!host || !dock) return;
    if (!weatherHomeParent) {
      weatherHomeParent = host.parentNode;
      weatherHomeNext = host.nextSibling;
    }
    if (docked === weatherDocked) return;
    weatherDocked = docked;
    host.classList.toggle('masthead-weather--docked', docked);
    host.classList.toggle('masthead-status--docked', docked);
    if (docked) {
      dock.hidden = false;
      dock.appendChild(host);
    } else if (weatherHomeParent) {
      weatherHomeParent.insertBefore(host, weatherHomeNext);
      if (!dock.childNodes.length) dock.hidden = true;
    }
    /* Après dock : recalcul marquee (largeur disponible change). */
    window.requestAnimationFrame(function () {
      var chip = host.querySelector('.sports-chip');
      var line = chip && chip.querySelector('.sports-chip__line');
      if (line && typeof applySportsLineMarquee === 'function') {
        try { applySportsLineMarquee(line); } catch (_) { /* ignore */ }
      }
    });
  }

  /* La puce mord les boutons, sort de l’écran, ou son toponyme est coupé. */
  function weatherCrowdsToolbar() {
    var host = mastheadStatusHost();
    if (!host || host.closest('#masthead-weather-dock')) return false;
    var tools = document.querySelector('.masthead-utility .masthead-tools');
    if (!tools) return false;
    var toolsBox = tools.getBoundingClientRect();
    if (toolsBox.width < 1) return false;
    var chips = host.querySelectorAll('.weather-chip, .masthead-weather__city');
    if (!chips.length) return false;
    for (var i = 0; i < chips.length; i++) {
      var box = chips[i].getBoundingClientRect();
      if (box.width < 1) continue;
      if (box.right > toolsBox.left - 8 || box.right > window.innerWidth - 1) return true;
      var name = chips[i].querySelector('.weather-chip__name, .masthead-weather__name');
      if (name && name.scrollWidth > name.clientWidth + 1) return true;
    }
    return false;
  }

  function syncMastheadWeatherDock() {
    /* Téléphone et tablette : sous la radio, entre le syntoniseur et les
       cartes sports. Bureau : dans le mât, à côté de la date. Un seul nœud
       est déplacé — jamais deux puces visibles. */
    var dock = document.getElementById('masthead-weather-dock');
    var host = mastheadStatusHost();
    if (!dock || !host) return;
    var narrow = Boolean(WEATHER_DOCK_MQ && WEATHER_DOCK_MQ.matches);
    if (narrow) {
      weatherDockMeasure += 1;
      setMastheadWeatherDocked(true);
      return;
    }
    setMastheadWeatherDocked(false);
    var token = weatherDockMeasure += 1;
    window.requestAnimationFrame(function () {
      if (token !== weatherDockMeasure) return;
      if (WEATHER_DOCK_MQ && WEATHER_DOCK_MQ.matches) return;
      /* La puce élargie ne serre pas les boutons : elle redescend. */
      if (weatherCrowdsToolbar()) setMastheadWeatherDocked(true);
    });
  }

  /* Rotation scoreboard — ordre récent→prochain, leave puis arrive (LE-RADAR).
   * 2 lignes lecture : pas de marquee score ; dwell lecture ~9–12 s. */
  var SPORTS_ROTATE_MIN_MS = 5600;
  /* Vitesse marquee (repli legacy si un jour réactivé). */
  var SPORTS_MARQUEE_PX_PER_S = 20;
  var SPORTS_MARQUEE_MIN_SEC = 7;
  var SPORTS_ARRIVE_MS = 640;
  var SPORTS_CHIP_LEAVE_MS = 420;
  /* Palette par sport (import LE-RADAR) — évite le tout-rouge des prochains matchs. */
  var SPORTS_SPORT_TONES = {
    football: '#c45c2a',
    basketball: '#d88a0a',
    soccer: '#3d9a6a',
    volleyball: '#3b82c4',
    hockey: '#5498bb',
    default: '#66839e',
  };
  /** Bureau mât : noms d’équipes + institutions (carte plus large). */
  var SPORTS_DESKTOP_MQ = '(min-width: 721px)';
  var sportsPayloadCache = null;
  var sportsSlides = [];
  var sportsDeck = [];
  var sportsTimer = null;
  var sportsReducedMotion = false;
  try {
    sportsReducedMotion = !!(window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch (_) {}
  var sportsLaneTimers = { result: null, next: null, live: null };
  var sportsVisible = [];
  var sportsSlotTimers = [];
  var sportsWaveTimer = 0;
  var sportsNextCursor = 0;
  var SPORTS_CASCADE_STEP_MS = (window.KiosqueSportsBoard && window.KiosqueSportsBoard.SPORTS_CASCADE_STEP_MS) || 440;
  var SPORTS_BOARD_HOLD_MIN_MS = (window.KiosqueSportsBoard && window.KiosqueSportsBoard.SPORTS_BOARD_HOLD_MIN_MS) || 9000;
  var SPORTS_BOARD_HOLD_MAX_MS = (window.KiosqueSportsBoard && window.KiosqueSportsBoard.SPORTS_BOARD_HOLD_MAX_MS) || 12000;

  var SPORTS_SUB_MARQUEE_PX_PER_S = 16;
  var SPORTS_SUB_MARQUEE_MIN_SEC = 8;

  /* Repris de LE-RADAR genderMark (magazine-front-page-lib.js) : (F)/(H), rien si mixte. */
  function sportsSexKey(sex) {
    var s = String(sex || '').trim().toLowerCase();
    if (['f', 'w', 'women', 'woman', 'femmes', 'féminin', 'feminin', 'female'].indexOf(s) !== -1) return 'F';
    if (['m', 'h', 'men', 'man', 'hommes', 'masculin', 'male'].indexOf(s) !== -1) return 'M';
    if (['x', 'mixte', 'mixed', 'coed', 'co-ed', 'open', 'ouvert'].indexOf(s) !== -1) return 'X';
    return '';
  }
  function genderMark(sex) {
    var key = sportsSexKey(sex);
    if (key === 'F') return '(F)';
    if (key === 'M') return '(H)';
    return '';
  }
  function parseSportsTimeMinutes(time) {
    var raw = String(time || '').trim();
    var m = raw.match(/^(\d{1,2})\s*[:hH.]\s*(\d{2})/);
    if (!m) return Number.POSITIVE_INFINITY;
    var hours = Number(m[1]);
    var mins = Number(m[2]);
    if (!isFinite(hours) || !isFinite(mins) || hours > 23 || mins > 59) return Number.POSITIVE_INFINITY;
    return hours * 60 + mins;
  }
  function sportsPublicationTimeZone() {
    return (sportsPayloadCache && sportsPayloadCache.timeZone) || 'America/Toronto';
  }
  function sportsRelativeDayLabel(iso, now) {
    var day = String(iso || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return '';
    try {
      var parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: sportsPublicationTimeZone(),
        year: 'numeric', month: '2-digit', day: '2-digit',
      }).formatToParts(now || new Date());
      var y = (parts.find(function (p) { return p.type === 'year'; }) || {}).value;
      var m = (parts.find(function (p) { return p.type === 'month'; }) || {}).value;
      var d = (parts.find(function (p) { return p.type === 'day'; }) || {}).value;
      var todayKey = y && m && d ? y + '-' + m + '-' + d : '';
      if (!todayKey) return '';
      if (day === todayKey) return 'Aujourd’hui';
      var shift = function (delta) {
        var noon = new Date(todayKey + 'T12:00:00');
        noon.setDate(noon.getDate() + delta);
        return noon.getFullYear() + '-' + String(noon.getMonth() + 1).padStart(2, '0') + '-' + String(noon.getDate()).padStart(2, '0');
      };
      if (day === shift(1)) return 'Demain';
      if (day === shift(-1)) return 'Hier';
      return '';
    } catch (_) { return ''; }
  }
  function sportsSlideIsLive(slide) {
    return !!(slide && (slide.mode === 'live' || (slide.game && slide.game.live)));
  }
  function sportsSlideSportKey(slide) {
    return String((slide && slide.game && slide.game.sport) || (slide && slide.team && slide.team.sport) || '').toLowerCase();
  }
  function sportsInterleaveBySport(items, compare) {
    var sorted = items.slice().sort(compare);
    var buckets = {};
    var order = [];
    sorted.forEach(function (slide) {
      var key = sportsSlideSportKey(slide) || '_';
      if (!buckets[key]) { buckets[key] = []; order.push(key); }
      buckets[key].push(slide);
    });
    var out = [];
    var added = true;
    while (added) {
      added = false;
      order.forEach(function (key) {
        if (buckets[key].length) { out.push(buckets[key].shift()); added = true; }
      });
    }
    return out;
  }

  function clearSportsRotateTimer() {
    if (sportsTimer) {
      window.clearTimeout(sportsTimer);
      sportsTimer = null;
    }
  }

  function scheduleSportsRotate(delayMs) {
    clearSportsRotateTimer();
    if (sportsSlides.length < 2 || sportsReducedMotion) return;
    var wait = Math.max(SPORTS_ROTATE_MIN_MS, delayMs | 0);
    sportsTimer = window.setTimeout(function () {
      sportsTimer = null;
      rotateSportsChip();
    }, wait);
  }

  function sportsResultTone(result) {
    if (result === 'W') return '#3d9a6a';
    if (result === 'L') return '#c45c5c';
    if (result === 'D' || result === 'T') return '#8fa3b0';
    return SPORTS_SPORT_TONES.default;
  }

  function sportsSportTone(sport) {
    var s = String(sport || '').toLowerCase();
    if (s.indexOf('basket') !== -1) return SPORTS_SPORT_TONES.basketball;
    if (s.indexOf('hockey') !== -1) return SPORTS_SPORT_TONES.hockey;
    if (s.indexOf('soccer') !== -1) return SPORTS_SPORT_TONES.soccer;
    if (s.indexOf('volley') !== -1) return SPORTS_SPORT_TONES.volleyball;
    if (s.indexOf('football') !== -1 || s.indexOf('flag') !== -1) return SPORTS_SPORT_TONES.football;
    return SPORTS_SPORT_TONES.default;
  }

  function sportsSlideTone(display) {
    if (!display) return SPORTS_SPORT_TONES.default;
    if (display.mode === 'result' && display.game && display.game.result) {
      return sportsResultTone(display.game.result);
    }
    return sportsSportTone((display.game && display.game.sport) || (display.team && display.team.sport));
  }

  /** Mobile : codes institution. Bureau (≥721 px) : noms + institutions. */
  function sportsIsDesktopLabel() {
    try {
      return !!(window.matchMedia && window.matchMedia(SPORTS_DESKTOP_MQ).matches);
    } catch (_) {
      return false;
    }
  }

  /** « Les Touladis » → « Touladis » pour la puce (place limitée). */
  function sportsShortTeamName(name) {
    var n = String(name || '').trim();
    return n.replace(/^(Les|Le|La|L’|L')\s+/i, '') || n;
  }

  function sportsShortInstitution(inst) {
    var s = String(inst || '').trim();
    if (!s) return '';
    return s
      .replace(/^Cégep\s+(de\s+|du\s+|d’|d')?/i, '')
      .replace(/^Collège\s+/i, '')
      .replace(/^Champlain\s+College\s+/i, 'Champlain ')
      .replace(/^Université\s+(de\s+|du\s+|d’|d')?/i, '');
  }

  /**
   * Bureau : équipe maison = surnom seul (le journal est déjà celui du campus).
   * Adversaire = surnom (institution) — focus-group le-kiosque-team-nickname.
   */
  function sportsHomeRichLabel(team) {
    return sportsShortTeamName(team && team.name) || String((team && team.code) || 'EQ').toUpperCase().slice(0, 4);
  }

  function sportsOppRichLabel(name, institution) {
    var short = sportsShortTeamName(name) || String(name || '').trim();
    var inst = sportsShortInstitution(institution);
    return short + (inst ? ' (' + inst + ')' : '');
  }

  function sportsGlyph(sport) {
    var s = String(sport || '').toLowerCase();
    if (s.indexOf('basket') !== -1) return '🏀';
    if (s.indexOf('hockey') !== -1) return '🏒';
    if (s.indexOf('soccer') !== -1 || (s.indexOf('foot') !== -1 && s.indexOf('flag') === -1)) return '⚽';
    if (s.indexOf('flag') !== -1 || s.indexOf('football') !== -1) return '🏈';
    if (s.indexOf('volley') !== -1) return '🏐';
    if (s.indexOf('cross') !== -1 || s.indexOf('athl') !== -1) return '🏃';
    return '🏅';
  }

  /**
   * Ordre d’affichage scoreboard (parité LE-RADAR) :
   * résultats les plus récents d’abord, puis prochains les plus proches.
   * Plus de brassage total (ressenti « aléatoire »).
   */
  function sportsCompareDateTime(a, b, newestFirst) {
    var da = String((a && a.game && a.game.date) || '');
    var db = String((b && b.game && b.game.date) || '');
    if (da !== db) return newestFirst ? db.localeCompare(da) : da.localeCompare(db);
    var ta = parseSportsTimeMinutes(a && a.game && a.game.time);
    var tb = parseSportsTimeMinutes(b && b.game && b.game.time);
    if (ta !== tb) return newestFirst ? tb - ta : ta - tb;
    return 0;
  }

  /**
   * Alternance par sport (PR 381 du Radar), tri horaire numérique (PR 364),
   * directs d’abord. Les scores et les à-venir s’intercalent.
   */
  function orderSportsDeck(items) {
    var lives = items.filter(sportsSlideIsLive);
    var results = items.filter(function (s) { return s && s.mode === 'result' && !sportsSlideIsLive(s); });
    var nexts = items.filter(function (s) { return s && s.mode !== 'result' && !sportsSlideIsLive(s); });
    var left = sportsInterleaveBySport(results, function (a, b) { return sportsCompareDateTime(a, b, true); });
    var right = sportsInterleaveBySport(nexts, function (a, b) { return sportsCompareDateTime(a, b, false); });
    var mixed = [];
    var max = Math.max(left.length, right.length);
    var i;
    for (i = 0; i < max; i += 1) {
      if (left[i]) mixed.push(left[i]);
      if (right[i]) mixed.push(right[i]);
    }
    return lives.concat(mixed);
  }

  function sportsTeamList(payload) {
    if (Array.isArray(payload.teams) && payload.teams.length) return payload.teams;
    if (payload.team) return [payload.team];
    return [];
  }

  function buildSportsSlides(payload) {
    var teams = sportsTeamList(payload);
    if (!teams.length) return [];
    var byId = {};
    teams.forEach(function (t) { byId[t.id] = t; });
    var slides = [];
    var globalResults = Array.isArray(payload.results) ? payload.results : [];

    teams.forEach(function (team) {
      var nested = Array.isArray(team.results) ? team.results : [];
      var fromGlobal = globalResults.filter(function (g) {
        return !g.teamId || g.teamId === team.id;
      });
      var merged = nested.concat(fromGlobal).slice().sort(function (a, b) {
        return String(b.date || '').localeCompare(String(a.date || ''));
      });
      /* Jusqu’à 2 résultats récents par équipe pour la variance du deck. */
      merged.slice(0, 2).forEach(function (game) {
        var slide = {
          mode: 'result',
          team: team,
          game: game,
          key: 'r:' + team.id + ':' + game.date + ':' + (game.opponentCode || game.opponent),
        };
        slide.tone = sportsSlideTone(slide);
        slides.push(slide);
      });
      var next = team.nextGame || null;
      if (!next && payload.nextGame && (!payload.nextGame.teamId || payload.nextGame.teamId === team.id)) {
        next = payload.nextGame;
      }
      if (!next && Array.isArray(payload.nextGames)) {
        next = payload.nextGames.find(function (n) {
          return !n.teamId || n.teamId === team.id;
        }) || null;
      }
      if (next) {
        var nextSlide = {
          mode: next.live ? 'live' : 'next',
          team: team,
          game: next,
          key: 'n:' + team.id + ':' + next.date + ':' + (next.opponentCode || next.opponent),
        };
        nextSlide.tone = sportsSlideTone(nextSlide);
        slides.push(nextSlide);
      }
    });
    return slides;
  }

  function refillSportsDeck(preferNotKey) {
    var pool = sportsSlides.slice();
    if (pool.length <= 1) {
      sportsDeck = pool.slice();
      return;
    }
    sportsDeck = orderSportsDeck(pool);
    /* Cycle : après la carte courante, reprendre la suite (pas un shuffle). */
    if (preferNotKey && sportsDeck.length > 1) {
      var idx = -1;
      for (var i = 0; i < sportsDeck.length; i += 1) {
        if (sportsDeck[i].key === preferNotKey) { idx = i; break; }
      }
      if (idx >= 0) {
        sportsDeck = sportsDeck.slice(idx + 1).concat(sportsDeck.slice(0, idx + 1));
      }
    }
  }

  function formatSportsChipClock(time) {
    if (!time) return '';
    return String(time).replace(/(\d{1,2})\s*[:.]\s*(\d{2})/, '$1 h $2').replace(/:/g, ' h ');
  }

  function formatSportsChipWhen(iso, time) {
    if (!iso) return formatSportsChipClock(time);
    var clock = formatSportsChipClock(time);
    var rel = sportsRelativeDayLabel(iso);
    if (rel) return [rel, clock].filter(Boolean).join(' · ');
    var label = '';
    try {
      label = new Intl.DateTimeFormat('fr-CA', {
        day: 'numeric',
        month: 'short',
      }).format(new Date(iso + 'T12:00:00'));
    } catch (_) {
      label = iso;
    }
    return [label, clock].filter(Boolean).join(' · ');
  }

  /** Domicile « reçoit », extérieur « à » (ton presse LE-RADAR). */
  function sportsMatchVerb(game) {
    if (game && game.home === false) return 'à';
    return 'reçoit';
  }

  /**
   * Sous-ligne 2e ligne de la puce (parité LE-RADAR sportsMatchSubLine) :
   * date · heure · sport [sexe] · [compétition].
   */
  function sportsMatchSubLine(display) {
    var g = (display && display.game) || {};
    var team = (display && display.team) || {};
    var when = sportsSlideIsLive(display)
      ? ['En cours', formatSportsChipClock(g.time)].filter(Boolean).join(' · ')
      : formatSportsChipWhen(g.date, g.time);
    var sportLabel = team.sportLabel || g.sport || '';
    var sport = [sportLabel, genderMark(team.sex)].filter(Boolean).join(' ');
    var competition = String(g.competition || '').trim();
    return [when, sport, competition].filter(Boolean).join(' · ');
  }

  /**
   * Marquee type bandeau météo LE-RADAR / RDS :
   * pauses aux extrémités dans les keyframes ; dwell = 1 aller-retour complet.
   */
  function applySportsSubMarquee(chip) {
    var view = chip && chip.querySelector('.sports-chip__sub');
    var inner = chip && chip.querySelector('.sports-chip__sub-text');
    if (!view || !inner) return 0;
    chip.classList.remove('is-sub-overflowing');
    inner.classList.remove('is-sports-sub-marquee');
    var clone = inner.querySelector('.sports-chip__loop');
    if (clone) clone.remove();
    inner.style.removeProperty('--sports-scroll-duration-sub');
    if (sportsReducedMotion) return 0;
    var overflow = Math.ceil(inner.scrollWidth - view.clientWidth) + 2;
    if (overflow <= 4) return 0;
    var durationSec = Math.max(
      SPORTS_SUB_MARQUEE_MIN_SEC,
      overflow / SPORTS_SUB_MARQUEE_PX_PER_S,
    );
    var loop = inner.cloneNode(true);
    loop.className = 'sports-chip__loop';
    loop.setAttribute('aria-hidden', 'true');
    inner.appendChild(loop);
    inner.classList.add('is-sports-sub-marquee');
    chip.classList.add('is-sub-overflowing');
    inner.style.setProperty('--sports-scroll-duration-sub', durationSec.toFixed(1) + 's');
    return Math.round(durationSec * 1000);
  }

  function applySportsLineMarquee(viewport, onReady) {
    if (!viewport) {
      if (onReady) onReady(SPORTS_ROTATE_MIN_MS);
      return;
    }
    var inner = viewport.querySelector('.sports-chip__line-inner') || viewport.firstElementChild;
    if (!inner) {
      if (onReady) onReady(SPORTS_ROTATE_MIN_MS);
      return;
    }
    var chip = viewport.closest('.sports-chip');
    viewport.classList.remove('is-sports-marquee');
    viewport.style.removeProperty('--sports-marquee-shift');
    viewport.style.removeProperty('--sports-marquee-duration');
    if (chip) {
      chip.classList.remove('is-sub-overflowing');
      var subInner = chip.querySelector('.sports-chip__sub-text');
      if (subInner) {
        subInner.classList.remove('is-sports-sub-marquee');
        var oldLoop = subInner.querySelector('.sports-chip__loop');
        if (oldLoop) oldLoop.remove();
        subInner.style.removeProperty('--sports-scroll-duration-sub');
      }
    }
    if (sportsReducedMotion) {
      if (onReady) onReady(SPORTS_ROTATE_MIN_MS);
      return;
    }
    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        /* +2 px : fin de course = dernier glyphe entièrement dans le viewport
         * (évite une carte qui semble encore coupée à droite en fin de défilement). */
        var overflow = Math.ceil(inner.scrollWidth - viewport.clientWidth) + 2;
        var dwellMs = SPORTS_ROTATE_MIN_MS;
        if (overflow > 4) {
          /* Une direction = pauses (keyframes ~20 %+20 %) + déplacement.
           * durationSec = un sens ; ×2 = aller + retour (animation alternate). */
          var durationSec = Math.max(
            SPORTS_MARQUEE_MIN_SEC,
            overflow / SPORTS_MARQUEE_PX_PER_S,
          );
          viewport.classList.add('is-sports-marquee');
          viewport.style.setProperty('--sports-marquee-shift', '-' + Math.round(overflow) + 'px');
          viewport.style.setProperty('--sports-marquee-duration', durationSec.toFixed(1) + 's');
          /* 2 sens + petite marge pour finir le hold de fin de cycle. */
          dwellMs = Math.round(durationSec * 1000) * 2 + 400;
        }
        var subMs = applySportsSubMarquee(chip);
        if (onReady) onReady(Math.max(SPORTS_ROTATE_MIN_MS, dwellMs, subMs));
      });
    });
  }

  function sportsEl(tag, className, text) {
    var el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null && text !== '') el.textContent = text;
    return el;
  }

  /**
   * Format scoreboard (parité LE-RADAR / RDS) :
   *   mobile  — codes institution :  🏐 V  SLHH  3–1  GAR
   *   bureau  —  🏐 V  Touladis  3–1  Boomerang (Garneau)
   *             (maison = surnom seul ; adversaire = surnom + institution)
   * Détail long toujours dans title/aria.
   */
  /**
   * Deep-link Au tableau — parité LE-RADAR sportsBoardHref :
   * /sports/?team=<id>&sport=<sport> → scroll + pulse de la carte formation.
   */
  function sportsBoardHref(display) {
    var base = (sportsPayloadCache && sportsPayloadCache.href) || '/sports/';
    try {
      var u = new URL(base, window.location.href);
      var teamId = display && display.team && display.team.id
        ? String(display.team.id).trim()
        : '';
      var sport = '';
      if (display && display.game && display.game.sport) sport = String(display.game.sport).toLowerCase();
      else if (display && display.team && display.team.sport) sport = String(display.team.sport).toLowerCase();
      if (sport) u.searchParams.set('sport', sport);
      if (teamId) u.searchParams.set('team', teamId);
      return u.pathname + u.search;
    } catch (_) {
      return base;
    }
  }

  /**
   * Puce 2 lignes (parité LE-RADAR sports-chip--match) :
   *   haut — noms + score / « reçoit »|« à »
   *   bas  — date · sport (jamais de marquee sur le score ; lecture + rotation)
   */
  function paintSportsChip(host, display, animate, opts) {
    if (!host || !display) return;
    opts = opts || {};
    if (!opts.append) host.textContent = '';
    var team = display.team;
    var code = String(team.code || 'EQ').toUpperCase().slice(0, 4);
    var sport = display.game.sport || team.sport || '';
    var sportLabel = team.sportLabel || sport || '';
    var tone = display.tone || sportsSlideTone(display);
    var desktop = sportsIsDesktopLabel();
    var href = sportsBoardHref(display);
    var chip = document.createElement(href ? 'a' : 'span');
    chip.className = 'sports-chip masthead-sports__chip sports-chip--match';
    if (desktop) chip.classList.add('sports-chip--rich');
    if (display.mode === 'result') chip.classList.add('sports-chip--result');
    else if (sportsSlideIsLive(display)) chip.classList.add('sports-chip--live');
    else chip.classList.add('sports-chip--next');
    if (animate && !sportsReducedMotion) chip.classList.add('is-arriving');
    chip.style.setProperty('--sports-tone', tone);
    if (team.colors && team.colors.primary) {
      chip.style.setProperty('--sports-brand', team.colors.primary);
    }
    if (chip.tagName === 'A') {
      chip.href = href;
      chip.setAttribute('data-editorial-link', '');
    }
    if (team && team.id) chip.dataset.sportsTeam = String(team.id);

    var glyph = sportsEl('span', 'sports-chip__glyph', sportsGlyph(sport));
    glyph.setAttribute('aria-hidden', 'true');

    var body = sportsEl('span', 'sports-chip__body');
    var line = sportsEl('span', 'sports-chip__line');
    var inner = sportsEl('span', 'sports-chip__line-inner');
    var sub = sportsEl('span', 'sports-chip__sub');
    var subText = sportsEl('span', 'sports-chip__sub-text');

    var homeCode = code;
    var homeRich = sportsHomeRichLabel(team);
    /* 2 lignes : toujours le surnom lisible (codes trop cryptiques hors mobile dense). */
    var homeLabel = desktop ? homeRich : (homeRich || homeCode);
    var titleParts = [];
    var aria = '';
    var subLine = sportsMatchSubLine(display);

    if (display.mode === 'result') {
      var g = display.game;
      var score = g.scoreFor + '–' + g.scoreAgainst;
      var badge = g.result === 'W' ? 'V' : g.result === 'L' ? 'D' : 'N';
      var badgeMod = g.result === 'W' ? 'w' : g.result === 'L' ? 'l' : 'd';
      var issue = g.result === 'W' ? 'Victoire' : g.result === 'L' ? 'Défaite' : 'Match nul';
      var oppCode = String(g.opponentCode || '').toUpperCase().slice(0, 4);
      var oppName = g.opponent || oppCode || 'Adversaire';
      var oppCompact = oppCode || String(oppName).slice(0, 8);
      var oppRich = sportsOppRichLabel(oppName, g.opponentInstitution);
      var oppLabel = desktop ? oppRich : (sportsShortTeamName(oppName) || oppCompact);

      var badgeEl = sportsEl('span', 'sports-chip__badge sports-chip__badge--' + badgeMod, badge);
      badgeEl.setAttribute('aria-hidden', 'true');
      chip.appendChild(glyph);
      chip.appendChild(badgeEl);

      inner.appendChild(sportsEl('span', 'sports-chip__name', homeLabel));
      inner.appendChild(document.createTextNode(' '));
      inner.appendChild(sportsEl('span', 'sports-chip__score', score));
      inner.appendChild(document.createTextNode(' '));
      inner.appendChild(sportsEl('span', 'sports-chip__name sports-chip__opp', oppLabel));
      chip._abreger = [
        ['.sports-chip__opp', sportsShortTeamName(oppName) || oppCompact],
        ['.sports-chip__opp', oppCompact],
        ['.sports-chip__name:not(.sports-chip__opp)', homeCode],
      ];

      subText.textContent = subLine;
      titleParts = [issue, sportLabel, homeCode + ' ' + score + ' ' + oppCompact];
      if (g.date) titleParts.push(formatSportsChipWhen(g.date, g.time));
      aria = titleParts.join(' · ') + '. Ouvrir le tableau des scores.';
    } else {
      var n = display.game;
      var nextCode = String(n.opponentCode || '').toUpperCase().slice(0, 4);
      var nextName = n.opponent || nextCode || 'Adversaire';
      var nextCompact = nextCode || String(nextName).slice(0, 8);
      var nextRich = sportsOppRichLabel(nextName, n.opponentInstitution);
      var nextLabel = desktop ? nextRich : (sportsShortTeamName(nextName) || nextCompact);
      var verb = sportsMatchVerb(n);

      chip.appendChild(glyph);

      inner.appendChild(sportsEl('span', 'sports-chip__name', homeLabel));
      inner.appendChild(document.createTextNode(' '));
      inner.appendChild(sportsEl('span', 'sports-chip__vs', verb));
      inner.appendChild(document.createTextNode(' '));
      inner.appendChild(sportsEl('span', 'sports-chip__name sports-chip__opp', nextLabel));
      chip._abreger = [
        ['.sports-chip__opp', sportsShortTeamName(nextName) || nextCompact],
        ['.sports-chip__opp', nextCompact],
        ['.sports-chip__name:not(.sports-chip__opp)', homeCode],
      ];

      subText.textContent = subLine;
      titleParts = [sportsSlideIsLive(display) ? 'En cours' : 'Prochain match', sportLabel, homeCode + ' ' + verb + ' ' + nextCompact];
      if (subLine) titleParts.push(subLine);
      if (n.home === true) titleParts.push('Domicile');
      else if (n.home === false) titleParts.push('Extérieur');
      aria = titleParts.filter(Boolean).join(' · ') + '. Ouvrir le tableau des scores.';
    }

    line.appendChild(inner);
    sub.appendChild(subText);
    body.appendChild(line);
    body.appendChild(sub);
    chip.appendChild(body);

    chip.title = titleParts.filter(Boolean).join(' · ');
    chip.setAttribute('aria-label', aria);
    chip.dataset.sportsKey = display.key || '';
    chip.dataset.sportsMode = display.mode || '';
    chip.dataset.sportsSport = sport || '';
    chip.dataset.sportsDensity = desktop ? 'rich' : 'compact';

    if (opts.before && opts.before.parentNode === host) host.insertBefore(chip, opts.before);
    else host.appendChild(chip);
    host.hidden = false;
    /* Au bureau aussi : « Boomerang (François-Xavier-Garneau) » dépasse la
       puce et le débordement caché coupe le mot. On passe au surnom, puis
       au sigle, avant tout défilement. */
    sportsAbregerSiTropLong(chip);

    /* Titre : aller-retour si débordement. Sous-ligne : boucle lente (PR 404/408). */
    var readDwell = SPORTS_ROTATE_MIN_MS + 3500;
    applySportsLineMarquee(line, function (dwell) {
      readDwell = Math.max(readDwell, dwell);
      if (opts.split) return;
      if (animate && !sportsReducedMotion) {
        window.setTimeout(function () {
          if (!chip.isConnected) return;
          chip.classList.remove('is-arriving');
          scheduleSportsRotate(readDwell);
        }, SPORTS_ARRIVE_MS);
      } else {
        scheduleSportsRotate(readDwell);
      }
    });
    if (opts.split && animate && !sportsReducedMotion) {
      window.setTimeout(function () {
        if (chip.isConnected) chip.classList.remove('is-arriving');
      }, SPORTS_ARRIVE_MS);
    }
    return chip;
  }

  /**
   * Pastille sur une seule ligne (même hauteur que les autres) : si le texte
   * ne tient pas, on abrège proprement (surnom, puis sigle) au lieu de couper.
   */
  function sportsAbregerSiTropLong(chip) {
    var line = chip.querySelector('.sports-chip__line');
    if (!line || !chip._abreger) return;
    var status = chip.closest('.masthead-status');
    var trop = function () {
      var inner = line.querySelector('.sports-chip__line-inner') || line;
      var body = chip.querySelector('.sports-chip__body') || line;
      return line.scrollWidth > line.clientWidth + 1 ||
        inner.scrollWidth > body.clientWidth + 1 ||
        chip.scrollWidth > chip.clientWidth + 1 ||
        (status && status.scrollWidth > status.clientWidth + 1);
    };
    if (!chip._origine) {
      chip._origine = chip._abreger.map(function (a) { var e = chip.querySelector(a[0]); return e ? e.textContent : ''; });
      if (window.ResizeObserver) {
        new ResizeObserver(function () { sportsAbregerSiTropLong(chip); }).observe(chip.parentNode || chip);
      }
    }
    chip._abreger.forEach(function (a, j) { var e = chip.querySelector(a[0]); if (e && chip._origine[j]) e.textContent = chip._origine[j]; });
    for (var i = 0; i < chip._abreger.length && trop(); i++) {
      var el = chip.querySelector(chip._abreger[i][0]);
      if (el && chip._abreger[i][1]) el.textContent = chip._abreger[i][1];
    }
    chip.classList.toggle('is-abrege', i > 0);
  }

  function sportsBoardLib() {
    return window.KiosqueSportsBoard || null;
  }

  function sportsSlideToBoardItem(slide) {
    if (!slide) return null;
    return {
      key: slide.key,
      mode: sportsSlideIsLive(slide) ? 'live' : slide.mode,
      live: sportsSlideIsLive(slide),
      sport: sportsSlideSportKey(slide),
      slide: slide,
    };
  }

  function sportsBoardPool() {
    return sportsSlides.map(sportsSlideToBoardItem).filter(Boolean);
  }

  function sportsStripAvailWidth(host) {
    if (!host) return 0;
    var w = host.clientWidth;
    if (w > 0) return w;
    var parent = host.parentNode;
    if (parent && parent.clientWidth) return parent.clientWidth;
    return window.innerWidth || 0;
  }

  function sportsBoardCount(host) {
    var lib = sportsBoardLib();
    var avail = sportsStripAvailWidth(host);
    if (lib && typeof lib.sportsBoardCountFromWidth === 'function') {
      return lib.sportsBoardCountFromWidth(avail, { desktop: sportsIsDesktopLabel() });
    }
    if (!sportsIsDesktopLabel()) return 1;
    var minSlot = 240, gap = 6, maxN = avail >= 900 ? 3 : 2;
    var n = 1;
    for (var tryN = maxN; tryN >= 2; tryN -= 1) {
      if (avail >= tryN * minSlot + gap * (tryN - 1)) { n = tryN; break; }
    }
    return n;
  }

  function sportsUseSplitLanes(host) {
    var count = sportsBoardCount(host || document.querySelector('.masthead-sports[data-sports-payload]'));
    return count >= 2 && sportsSlides.length >= 2;
  }

  function sportsPickVisible(host) {
    var lib = sportsBoardLib();
    var n = sportsBoardCount(host);
    var pool = sportsBoardPool();
    var picked;
    if (lib && typeof lib.sportsSplitVisible === 'function') {
      picked = lib.sportsSplitVisible(pool, n);
    } else {
      picked = pool.slice(0, n);
    }
    return picked.map(function (item) { return item.slide || sportsSlides.find(function (s) { return s.key === item.key; }); }).filter(Boolean);
  }

  function sportsLanePool(lane) {
    if (lane === 'live') return sportsSlides.filter(sportsSlideIsLive);
    if (lane === 'result') return sportsInterleaveBySport(
      sportsSlides.filter(function (s) { return s.mode === 'result' && !sportsSlideIsLive(s); }),
      function (a, b) { return sportsCompareDateTime(a, b, true); },
    );
    return sportsInterleaveBySport(
      sportsSlides.filter(function (s) { return s.mode !== 'result' && !sportsSlideIsLive(s); }),
      function (a, b) { return sportsCompareDateTime(a, b, false); },
    );
  }

  function clearSportsLaneTimers() {
    Object.keys(sportsLaneTimers).forEach(function (lane) {
      if (sportsLaneTimers[lane]) {
        window.clearTimeout(sportsLaneTimers[lane]);
        sportsLaneTimers[lane] = null;
      }
    });
    clearSportsWave();
    clearSportsSlotTimers();
  }

  function clearSportsSlotTimers() {
    sportsSlotTimers.forEach(function (id) { if (id) window.clearTimeout(id); });
    sportsSlotTimers = [];
  }

  function clearSportsWave() {
    if (sportsWaveTimer) {
      window.clearTimeout(sportsWaveTimer);
      sportsWaveTimer = 0;
    }
  }

  function sportsBoardHoldMs() {
    var n = Math.max(1, sportsVisible.length);
    var hold = Math.max(SPORTS_BOARD_HOLD_MIN_MS, 1400 * n);
    return Math.min(SPORTS_BOARD_HOLD_MAX_MS, hold);
  }

  function sportsVisibleOccupyKeys(exceptSlot) {
    var used = new Set();
    sportsVisible.forEach(function (slide, i) {
      if (i === exceptSlot || !slide || !slide.key) return;
      used.add(slide.key);
    });
    return used;
  }

  function rotateSportsSlot(host, slot) {
    if (!host || !host.isConnected || slot < 0 || slot >= sportsVisible.length) return 80;
    var chips = host.querySelectorAll('.sports-chip');
    var oldChip = chips[slot];
    if (oldChip && document.activeElement && oldChip.contains(document.activeElement)) return 0;
    var lib = sportsBoardLib();
    var pool = sportsBoardPool();
    var visibleItems = sportsVisible.map(sportsSlideToBoardItem);
    var nextItem = lib && typeof lib.sportsNextForSlot === 'function'
      ? lib.sportsNextForSlot(pool, visibleItems, slot, sportsNextCursor++)
      : null;
    var next = nextItem && (nextItem.slide || sportsSlides.find(function (s) { return s.key === nextItem.key; }));
    if (!next || (sportsVisible[slot] && sportsVisible[slot].key === next.key)) return 80;
    sportsVisible[slot] = next;
    var replace = function () {
      if (!host.isConnected) return;
      var painted = paintSportsChip(host, next, true, { append: true, split: true, before: oldChip && oldChip.nextSibling });
      if (oldChip && oldChip.parentNode) oldChip.parentNode.removeChild(oldChip);
      if (painted) painted.dataset.sportsSlot = String(slot);
      syncMastheadWeatherDock();
    };
    if (oldChip && !sportsReducedMotion) {
      oldChip.classList.remove('is-arriving');
      oldChip.classList.add('is-leaving');
      oldChip.style.pointerEvents = 'none';
      window.setTimeout(replace, SPORTS_CHIP_LEAVE_MS);
      return SPORTS_CHIP_LEAVE_MS + SPORTS_ARRIVE_MS;
    }
    replace();
    return 80;
  }

  function scheduleSportsWave(host, opts) {
    opts = opts || {};
    clearSportsSlotTimers();
    clearSportsWave();
    if (!host || !host.isConnected) return;
    var n = sportsVisible.length;
    if (n < 1 || sportsSlides.length < 2) return;
    var fromSlot = opts.fromSlot | 0;
    var firstWait = opts.firstWait !== false;
    var stepMs = sportsReducedMotion ? 80 : SPORTS_CASCADE_STEP_MS;
    var lib = sportsBoardLib();
    var plan = lib && typeof lib.sportsWaveSchedule === 'function'
      ? lib.sportsWaveSchedule(n, { stepMs: stepMs, holdMs: sportsBoardHoldMs(), firstWait: firstWait, fromSlot: fromSlot })
      : null;
    var step = function (index) {
      if (!host.isConnected) return;
      var liveN = sportsVisible.length;
      if (liveN < 1) return;
      if (index >= liveN) {
        sportsWaveTimer = window.setTimeout(function () {
          sportsWaveTimer = 0;
          scheduleSportsWave(host, { fromSlot: 0, firstWait: false });
        }, sportsBoardHoldMs());
        return;
      }
      rotateSportsSlot(host, index);
      sportsWaveTimer = window.setTimeout(function () { step(index + 1); }, stepMs);
    };
    if (firstWait) {
      var wait = plan && plan[0] ? plan[0].at : sportsBoardHoldMs();
      sportsWaveTimer = window.setTimeout(function () {
        sportsWaveTimer = 0;
        step(fromSlot);
      }, wait);
      return;
    }
    step(fromSlot);
  }

  function paintSportsSplit(host, animate) {
    clearSportsRotateTimer();
    clearSportsLaneTimers();
    host.textContent = '';
    host.classList.add('masthead-sports--split');
    var slides = sportsPickVisible(host);
    if (!slides.length) {
      host.classList.remove('masthead-sports--split');
      var fallback = orderSportsDeck(sportsSlides.slice())[0] || sportsSlides[0];
      sportsVisible = fallback ? [fallback] : [];
      if (fallback) paintSportsChip(host, fallback, animate);
      return;
    }
    if (slides.length === 1) {
      host.classList.remove('masthead-sports--split');
      sportsVisible = [slides[0]];
      paintSportsChip(host, slides[0], animate);
      scheduleSportsWave(host, { firstWait: true });
      return;
    }
    sportsVisible = slides.slice();
    sportsVisible.forEach(function (slide, index) {
      var painted = paintSportsChip(host, slide, animate, { append: true, split: true });
      if (painted) painted.dataset.sportsSlot = String(index);
    });
    syncMastheadWeatherDock();
    scheduleSportsWave(host, { fromSlot: 0, firstWait: true });
  }

  function renderMastheadSports(host, animate) {
    if (sportsUseSplitLanes(host)) paintSportsSplit(host, animate);
    else {
      clearSportsLaneTimers();
      host.classList.remove('masthead-sports--split');
      refillSportsDeck(null);
      var first = sportsDeck.shift() || sportsSlides[0];
      sportsVisible = first ? [first] : [];
      paintSportsChip(host, first, animate);
      if (sportsSlides.length >= 2) scheduleSportsRotate(SPORTS_ROTATE_MIN_MS + 3500);
    }
  }

  function rotateSportsChip() {
    var host = document.querySelector('.masthead-sports[data-sports-payload]');
    if (!host || sportsSlides.length < 2) return;
    if (sportsUseSplitLanes()) {
      renderMastheadSports(host, true);
      return;
    }
    if (!sportsDeck.length) {
      var current = host.querySelector('.sports-chip');
      refillSportsDeck(current && current.dataset.sportsKey);
    }
    var next = sportsDeck.shift();
    if (!next) return;
    var oldChip = host.querySelector('.sports-chip');
    /* Sortie douce puis entrée (parité LE-RADAR is-leaving → is-arriving). */
    if (oldChip && !sportsReducedMotion) {
      oldChip.classList.remove('is-arriving');
      oldChip.classList.add('is-leaving');
      oldChip.style.pointerEvents = 'none';
      window.setTimeout(function () {
        if (!host.isConnected) return;
        paintSportsChip(host, next, true);
        syncMastheadWeatherDock();
      }, SPORTS_CHIP_LEAVE_MS);
      return;
    }
    paintSportsChip(host, next, true);
    syncMastheadWeatherDock();
  }

  /**
   * Le HTML fige le direct à l’heure du build. On repart de `demoSource`
   * (ancre et heures d’origine) et on refait en cours / terminé / à venir
   * avec l’horloge du visiteur. Sans le module, le HTML bâti reste affiché.
   */
  function alignVisitorDemoSports(payload) {
    if (!payload || payload.demoLive !== true) return payload;
    var align = window.KiosqueAlignDemoSports;
    if (typeof align !== 'function') return payload;
    var source = payload.demoSource && payload.demoSource.demoLive === true
      ? payload.demoSource
      : payload;
    var next;
    try { next = align(source, new Date()); } catch (_) { return payload; }
    if (!next || typeof next !== 'object') return payload;
    var merged = {};
    var key;
    for (key in payload) {
      if (Object.prototype.hasOwnProperty.call(payload, key)) merged[key] = payload[key];
    }
    for (key in next) {
      if (Object.prototype.hasOwnProperty.call(next, key)) merged[key] = next[key];
    }
    if (payload.demoSource) merged.demoSource = payload.demoSource;
    if (merged.teams && merged.teams.length) merged.team = merged.teams[0];
    return merged;
  }

  function initMastheadSports() {
    clearSportsRotateTimer();
    var host = document.querySelector('.masthead-sports[data-sports-payload]');
    if (!host) return;
    var payload;
    try {
      payload = JSON.parse(host.getAttribute('data-sports-payload') || host.dataset.sportsPayload || 'null');
    } catch (_) {
      payload = null;
    }
    payload = alignVisitorDemoSports(payload);
    if (payload && payload.demoLive === true) {
      try { host.setAttribute('data-sports-payload', JSON.stringify(payload)); } catch (_) {}
    }
    if (!payload) {
      syncSportsStripVisibility(host, false);
      return;
    }
    sportsPayloadCache = payload;
    sportsSlides = buildSportsSlides(payload);
    if (!sportsSlides.length) {
      syncSportsStripVisibility(host, false);
      sportsPayloadCache = null;
      return;
    }
    /* Départ : deux voies sur ordinateur, une puce sur mobile. */
    syncSportsStripVisibility(host, true);
    renderMastheadSports(host, false);
    syncMastheadWeatherDock();
    /* Re-peindre codes ↔ noms+institutions au passage mobile/bureau. */
    if (!initMastheadSports._densityBound) {
      initMastheadSports._densityBound = true;
      var mq;
      try { mq = window.matchMedia(SPORTS_DESKTOP_MQ); } catch (_) { mq = null; }
      function onDensityChange() {
        var h = document.querySelector('.masthead-sports[data-sports-payload]');
        if (!h || !sportsSlides.length) return;
        renderMastheadSports(h, false);
        syncMastheadWeatherDock();
      }
      if (mq) {
        if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onDensityChange);
        else if (typeof mq.addListener === 'function') mq.addListener(onDensityChange);
      }
      if (!initMastheadSports._resizeBound) {
        initMastheadSports._resizeBound = true;
        var resizeTimer = 0;
        window.addEventListener('resize', function () {
          window.clearTimeout(resizeTimer);
          resizeTimer = window.setTimeout(onDensityChange, 180);
        }, { passive: true });
        document.addEventListener('visibilitychange', function () {
          if (document.visibilityState === 'visible') onDensityChange();
        });
      }
    }
  }

  /** Appelé après applyBranding (front éditorial) pour peindre sports et météo. */
  function refreshMastheadStatus() {
    initMastheadSports();
    initMastheadWeather();
    syncMastheadWeatherDock();
  }
  try {
    window.KiosqueRefreshMasthead = refreshMastheadStatus;
  } catch (_) {}

  var weatherPaintGen = 0;

  /* Abréger proprement plutôt que « Saint-L… » : St-, Ste-, puis premier mot.
     Sert aux vraies puces et aux puces d'attente. */
  var WEATHER_ABREGER = [
    function (n) { return n.replace(/\bSainte-/g, 'Ste-').replace(/\bSaint-/g, 'St-'); },
    function (n) { return n.split(/-(?:du|de|des|la|le|sur)-|\s/)[0]; },
  ];
  function fitWeatherName(nameEl, full, status) {
    nameEl.textContent = full;
    /* Téléphone : le nom peut rétrécir (flex) et se faire couper net
       (« St-Lou ») quand les températures négatives et une police large
       prennent la place. Après les abréviations, on resserre la puce, puis
       on masque visuellement « Demain » (l’icône et la température restent,
       le mot reste lu par les lecteurs d’écran). */
    var chip = nameEl.closest('.weather-chip');
    if (chip) chip.classList.remove('weather-chip--serre', 'weather-chip--sans-demain');
    var trop = function () {
      return nameEl.scrollWidth > nameEl.clientWidth + 1 ||
        (status && status.scrollWidth > status.clientWidth + 1);
    };
    for (var k = 0; k < WEATHER_ABREGER.length && trop(); k++) {
      nameEl.textContent = WEATHER_ABREGER[k](nameEl.textContent);
    }
    if (!chip || !chip.closest('.masthead-weather-dock')) return;
    if (trop()) chip.classList.add('weather-chip--serre');
    if (trop()) chip.classList.add('weather-chip--sans-demain');
  }

  /* Jour i des prévisions quotidiennes Open-Meteo (0 = aujourd’hui, 1 = demain). */
  function dailyAt(daily, i) {
    if (!daily || !Array.isArray(daily.temperature_2m_max)) return null;
    var max = Number(daily.temperature_2m_max[i]);
    var min = Number(daily.temperature_2m_min && daily.temperature_2m_min[i]);
    if (!Number.isFinite(max) || !Number.isFinite(min)) return null;
    return { max: Math.round(max), min: Math.round(min), code: Number(daily.weather_code && daily.weather_code[i]) };
  }

  function weatherExtrasTitle(value) {
    var parts = [];
    if (value.today) parts.push('aujourd’hui max ' + value.today.max + '°, min ' + value.today.min + '°');
    if (value.tomorrow) parts.push('demain max ' + value.tomorrow.max + '°, min ' + value.tomorrow.min + '°');
    return parts.length ? ' · ' + parts.join(' · ') : '';
  }

  /* Maximum et minimum du jour, puis « Demain » avec icône et température.
     Visibles dans le dock (sous 1100 px) et dans le mât au bureau (CSS).
     value null = puce d’attente (tirets, rond à la place de l’icône), même gabarit. */
  function appendWeatherExtras(chip, value, meteoBase) {
    if (value && !value.today && !value.tomorrow) return;
    var span = function (cls, text) {
      var el = document.createElement('span');
      el.className = cls;
      if (text != null) el.textContent = text;
      return el;
    };
    var today = span('weather-chip__today');
    var max = span('weather-chip__max');
    max.appendChild(span('weather-chip__label', 'Max '));
    max.appendChild(document.createTextNode(value && value.today ? value.today.max + '°' : '–°'));
    var min = span('weather-chip__min');
    min.appendChild(span('weather-chip__label', 'Min '));
    min.appendChild(document.createTextNode(value && value.today ? value.today.min + '°' : '–°'));
    today.appendChild(max);
    today.appendChild(min);
    if (!value || value.today) chip.appendChild(today);
    if (value && !value.tomorrow) return;
    var next = span('weather-chip__tomorrow');
    next.appendChild(span('weather-chip__label', 'Demain'));
    var icon;
    if (value) {
      icon = document.createElement('img');
      icon.className = 'weather-icon-meteocon weather-chip__tomorrow-icon';
      icon.src = meteoBase + weatherIconName(value.tomorrow.code, 1) + '.svg';
      icon.alt = '';
      icon.setAttribute('aria-hidden', 'true');
      icon.width = 18;
      icon.height = 18;
    } else {
      icon = span('weather-icon-meteocon weather-icon-attente weather-chip__tomorrow-icon');
    }
    next.appendChild(icon);
    next.appendChild(span('weather-chip__tomorrow-temp', value ? value.tomorrow.max + '°' : '–°'));
    chip.appendChild(next);
  }

  /* Open-Meteo sans réponse : on abandonne après 10 s, la puce d’attente se
     retire (au lieu de rester « –° » indéfiniment). */
  function weatherFetch(url) {
    if (typeof AbortController !== 'function') return fetch(url);
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 10000);
    return fetch(url, { signal: ctrl.signal }).finally(function () { clearTimeout(timer); });
  }

  function preloadWeatherIcons(urls) {
    var each = urls.map(function (url) {
      return new Promise(function (resolve) {
        var img = new Image();
        img.onload = img.onerror = function () { resolve(); };
        img.src = url;
        if (typeof img.decode === 'function') img.decode().then(resolve, resolve);
      });
    });
    return Promise.race([
      Promise.all(each),
      new Promise(function (resolve) { setTimeout(resolve, 1500); }),
    ]);
  }

  function initMastheadWeather() {
    var host = document.querySelector('[data-weather-localities]');
    if (!host || typeof fetch !== 'function') return;
    var localities = [];
    try {
      localities = JSON.parse(host.dataset.weatherLocalities || '[]')
        .map(normalizeWeatherLocality)
        .filter(Boolean)
        .slice(0, 4);
    } catch (_) {}
    if (!localities.length) return;
    /* En mode socle-vivant, applyBranding pose les localités après le premier
       init : KiosqueRefreshMasthead doit pouvoir relancer le fetch. Déjà
       peint pour les mêmes localités → ne pas empiler les puces. */
    var key = localities.map(function (loc) { return loc.name; }).join('|');
    if (host.dataset.weatherReady === key && host.querySelector('.weather-chip, .masthead-weather__city')) return;
    var gen = ++weatherPaintGen;
    host.dataset.weatherReady = key;
    var meteoBase = host.dataset.meteoconsBase || '';
    if (!meteoBase) {
      var tokens = document.querySelector('link[href*="tokens.css"]');
      if (tokens) meteoBase = tokens.href.replace(/tokens\.css.*$/, 'meteocons/animated/');
      else meteoBase = 'assets/meteocons/animated/';
    }

    /* Dock immédiat sur téléphone (même avant le fetch) pour éviter un flash dans le mât. */
    syncMastheadWeatherDock();

    /* Place réservée : une puce d'attente par localité (nom, rond à la place
       de l'icône) pendant la requête, pour que le mât ne bouge pas quand la
       vraie puce arrive. */
    if (!host.querySelector('.weather-chip, .masthead-weather__city')) {
      localities.forEach(function (loc) {
        var wait = document.createElement('span');
        wait.className = 'weather-chip masthead-weather__city weather-chip--attente';
        wait.setAttribute('aria-hidden', 'true');
        var dot = document.createElement('span');
        dot.className = 'weather-icon-meteocon weather-icon-attente';
        var waitName = document.createElement('span');
        waitName.className = 'weather-chip__name masthead-weather__name';
        waitName.textContent = loc.name;
        var waitTemp = document.createElement('span');
        waitTemp.className = 'weather-chip__temp masthead-weather__temp';
        waitTemp.textContent = '–°';
        wait.appendChild(dot);
        wait.appendChild(waitName);
        wait.appendChild(waitTemp);
        appendWeatherExtras(wait, null, '');
        host.appendChild(wait);
        fitWeatherName(waitName, loc.name, host.closest('.masthead-status'));
      });
      syncMastheadWeatherDock();
    }

    Promise.all(localities.map(async function (loc) {
      var cacheKey = 'kiosque-weather:v3:' + loc.name.toLowerCase();
      try {
        var cached = JSON.parse(localStorage.getItem(cacheKey) || 'null');
        if (cached && Date.now() - cached.savedAt < 30 * 60 * 1000) return cached.value;
      } catch (_) {}

      var lat = loc.latitude;
      var lon = loc.longitude;
      var displayName = loc.name;
      // Géocodage Open-Meteo (données OpenStreetMap) si le CMS n’a pas posé de coords.
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
        var geocode = await weatherFetch(
          'https://geocoding-api.open-meteo.com/v1/search?count=1&language=fr&countryCode=CA&name='
            + encodeURIComponent(loc.name),
        ).then(function (r) { if (!r.ok) throw new Error('geocoding'); return r.json(); });
        var place = geocode.results && geocode.results[0];
        if (!place) throw new Error('locality');
        lat = place.latitude;
        lon = place.longitude;
        displayName = place.name || loc.name;
      }

      var forecast = await weatherFetch(
        // Même appel : conditions actuelles + maximum/minimum du jour et de demain (puce mobile).
        'https://api.open-meteo.com/v1/forecast?current=temperature_2m,weather_code,is_day'
          + '&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=2&timezone=auto&latitude='
          + encodeURIComponent(lat) + '&longitude=' + encodeURIComponent(lon),
      ).then(function (r) { if (!r.ok) throw new Error('forecast'); return r.json(); });

      var value = {
        name: displayName,
        temperature: Math.round(forecast.current.temperature_2m),
        today: dailyAt(forecast.daily, 0),
        tomorrow: dailyAt(forecast.daily, 1),
        code: Number(forecast.current.weather_code),
        isDay: Number(forecast.current.is_day),
        latitude: lat,
        longitude: lon,
        envcan: envcanUrl(lat, lon, loc.envcanUrl),
        meteomedia: meteomediaUrl(displayName, loc.meteomediaSlug),
        osmId: loc.osmId || '',
      };
      try { localStorage.setItem(cacheKey, JSON.stringify({ savedAt: Date.now(), value: value })); } catch (_) {}
      return value;
    })).then(function (values) {
      /* Icônes chargées avant la pose : plus de puce sans icône pendant une
         seconde (au pire 1,5 s d'attente, puis on pose quand même). */
      var icons = [];
      values.forEach(function (value) {
        icons.push(meteoBase + weatherIconName(value.code, value.isDay) + '.svg');
        if (value.tomorrow) icons.push(meteoBase + weatherIconName(value.tomorrow.code, 1) + '.svg');
      });
      return preloadWeatherIcons(icons).then(function () { return values; });
    }).then(function (values) {
      if (gen !== weatherPaintGen) return;
      host.querySelectorAll('.weather-chip, .masthead-weather__city').forEach(function (node) { node.remove(); });
      values.forEach(function (value) {
        // Lien principal = Environnement Canada ; MétéoMédia associé (title + data-).
        var href = value.envcan || value.meteomedia || '#';
        var chip = document.createElement(href !== '#' ? 'a' : 'span');
        chip.className = 'weather-chip masthead-weather__city';
        chip.style.setProperty('--weather-tone', weatherTone(value.code));
        chip.dataset.weatherTone = weatherToneName(value.code);
        if (chip.tagName === 'A') {
          chip.href = href;
          chip.target = '_blank';
          chip.rel = 'noopener noreferrer';
          var titleParts = ['Prévisions Environnement Canada — ' + value.name];
          if (value.meteomedia) titleParts.push('MétéoMédia : ' + value.meteomedia);
          chip.title = titleParts.join(' · ');
          chip.setAttribute('aria-label', 'Météo à ' + value.name + ', ' + value.temperature + '°' + weatherExtrasTitle(value) + ' — ouvrir Environnement Canada');
          if (value.meteomedia) chip.dataset.meteomedia = value.meteomedia;
          if (value.envcan) chip.dataset.envcan = value.envcan;
          if (Number.isFinite(value.latitude) && Number.isFinite(value.longitude)) {
            chip.dataset.lat = String(value.latitude);
            chip.dataset.lon = String(value.longitude);
          }
          if (value.osmId) chip.dataset.osmId = value.osmId;
        }
        var img = document.createElement('img');
        img.className = 'weather-icon-meteocon';
        img.src = meteoBase + weatherIconName(value.code, value.isDay) + '.svg';
        img.alt = '';
        img.setAttribute('aria-hidden', 'true');
        img.width = 22;
        img.height = 22;
        var nameEl = document.createElement('span');
        nameEl.className = 'weather-chip__name masthead-weather__name';
        nameEl.textContent = value.name;
        var temp = document.createElement('span');
        temp.className = 'weather-chip__temp masthead-weather__temp';
        temp.textContent = value.temperature + '°';
        chip.appendChild(img);
        chip.appendChild(nameEl);
        chip.appendChild(temp);
        appendWeatherExtras(chip, value, meteoBase);
        host.appendChild(chip);
        chip.title = value.name + ' · ' + value.temperature + '°' + weatherExtrasTitle(value);
        var status = host.closest('.masthead-status');
        var ajuster = function () { fitWeatherName(nameEl, value.name, status); };
        ajuster();
        if (window.ResizeObserver && status) new ResizeObserver(ajuster).observe(status);
      });
      syncMastheadWeatherDock();
    }).catch(function () {
      if (gen !== weatherPaintGen) return;
      delete host.dataset.weatherReady;
      host.remove();
      var dock = document.getElementById('masthead-weather-dock');
      if (dock && !dock.childNodes.length) dock.hidden = true;
    });
  }

  // ── Nav mobile : 1 rangée + peek flouté + « Toutes les rubriques » ──
  function initNavCollapse() {
    var shell = document.querySelector('[data-nav-shell]');
    if (!shell) return;
    var nav = shell.querySelector('.nav');
    var btn = shell.querySelector('[data-nav-toggle]');
    if (!nav || !btn) return;

    var expanded = false;

    function sync() {
      /* Téléphone : toutes les rubriques restent visibles, en ligne de
         liens à points (parité LE-RADAR). Le bouton d’expansion n’a plus
         lieu d’être. Ordinateur : inchangé, menu toujours déployé. */
      shell.classList.remove('has-overflow', 'is-expanded');
      btn.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      expanded = false;
    }

    btn.addEventListener('click', function () {
      expanded = !expanded;
      shell.classList.toggle('is-expanded', expanded);
      btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
      btn.textContent = expanded ? 'Réduire le menu' : 'Toutes les rubriques';
      releaseToolButton(btn);
    });
    btn.addEventListener('pointerup', function () { releaseToolButton(btn); });
    btn.addEventListener('touchend', function () {
      window.setTimeout(function () { releaseToolButton(btn); }, 50);
    }, { passive: true });

    sync();
    var pending;
    window.addEventListener('resize', function () {
      clearTimeout(pending);
      pending = setTimeout(sync, 120);
    }, { passive: true });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(sync).catch(function () {});
    }
  }

  function initTheme() {
    var initial = currentTheme();
    // Si un choix est stocké, on le persiste ; sinon on applique le système sans
    // écrire localStorage (pour continuer à suivre prefers-color-scheme).
    var hasStored = false;
    try { hasStored = !!localStorage.getItem(STORAGE_KEY); } catch (_) {}
    applyTheme(initial, hasStored);

    var btn = document.getElementById('theme-toggle');
    if (btn) {
      btn.hidden = false;
      btn.addEventListener('click', function () {
        var next = root.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        applyTheme(next, true);
        releaseToolButton(btn);
      });
    }
    // Suivre le système tant qu'aucun choix explicite n'est stocké (LE-RADAR).
    if (window.matchMedia) {
      try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', function () {
          try {
            if (localStorage.getItem(STORAGE_KEY)) return;
          } catch (_) { return; }
          applyTheme(currentTheme(), false);
        });
      } catch (_) {}
    }
  }

  // ── Défilement des textes qui débordent ──────────────────────────────────
  /*
   * Un titre trop long défile doucement plutôt que d'être coupé par une ellipse.
   * L'animation ne se déclenche qu'au-delà de 2 px de débordement : en deçà,
   * c'est du bruit de mesure et le mouvement serait perçu comme un tremblement.
   * Le décalage est arrondi au pixel entier — un décalage fractionnaire rend le
   * texte flou pendant tout le trajet.
   */
  function applyMarquee(el) {
    var span = el.firstElementChild;
    if (!span) return;
    var overflow = span.scrollWidth - el.clientWidth;
    if (overflow <= 2) {
      el.classList.remove('is-marquee');
      el.style.removeProperty('--marquee-shift');
      el.style.removeProperty('--marquee-duration');
      return;
    }
    el.classList.add('is-marquee');
    el.style.setProperty('--marquee-shift', '-' + Math.round(overflow) + 'px');
    // Vitesse constante (~28 px/s) : un titre deux fois plus long met deux fois
    // plus de temps, au lieu de défiler deux fois plus vite.
    el.style.setProperty('--marquee-duration', Math.max(6, overflow / 28).toFixed(1) + 's');
  }

  function initMarquees() {
    var targets = document.querySelectorAll('[data-marquee]');
    if (!targets.length) return;

    function refresh() {
      for (var i = 0; i < targets.length; i++) applyMarquee(targets[i]);
    }

    // Les polices web changent la largeur du texte après le premier rendu :
    // mesurer avant leur chargement donnerait un débordement faux.
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(refresh).catch(refresh);
    } else {
      refresh();
    }

    var pending;
    window.addEventListener('resize', function () {
      clearTimeout(pending);
      pending = setTimeout(refresh, 120);
    }, { passive: true });
  }

  // ── Équité magazine (parité LE-RADAR balanceMagazineColumns — TRIM) ──
  // ≥1100 px : En bref ne doit pas dépasser la colonne une + vedettes.
  // Tolérance < ½ carte compacte pour éviter « 1 article de trop ».
  var MAGAZINE_BALANCE_MQ = '(min-width: 1100px)';
  var MAGAZINE_HEIGHT_TOL = 40;
  var MAGAZINE_BRIEF_HARD_MIN = 2;
  var magazineBalanceTimer = 0;

  function canBalanceMagazineColumns() {
    try {
      return !!(window.matchMedia && window.matchMedia(MAGAZINE_BALANCE_MQ).matches);
    } catch (_) {
      return false;
    }
  }

  function magazineColumnContentHeight(col) {
    if (!col) return 0;
    var h = 0;
    var children = col.children;
    for (var i = 0; i < children.length; i += 1) {
      var child = children[i];
      if (child.classList && (
        child.classList.contains('news-hero-spacer')
        || child.classList.contains('brief-rail-spacer')
      )) continue;
      var style = window.getComputedStyle(child);
      var mt = parseFloat(style.marginTop) || 0;
      var mb = parseFloat(style.marginBottom) || 0;
      h += child.offsetHeight + mt + mb;
    }
    var cs = window.getComputedStyle(col);
    h += (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
    return h;
  }

  function ensureNewsTailSection(layout) {
    var tail = layout.querySelector('.news-tail');
    if (tail) return tail;
    tail = document.createElement('section');
    tail.className = 'news-tail';
    tail.setAttribute('data-tail-visible', '10');
    tail.innerHTML = '<h2 class="news-tail-title">Suite du fil</h2><div class="news-tail-body news-tail-grid"></div>';
    layout.appendChild(tail);
    return tail;
  }

  /**
   * Déplace la dernière carte En bref vers la suite du fil (équité).
   * Rôle compact → tail (classes + structure déjà en DOM).
   */
  function demoteLastBriefToTail(layout, brief) {
    var cards = brief.querySelectorAll(':scope > .article');
    if (!cards.length) return false;
    var card = cards[cards.length - 1];
    if (!card) return false;
    card.remove();
    /* Gabarit suite : rôle tail, vignette conservée s’il y a une photo
       (parité LE-RADAR et source-view / imageRoles). */
    card.classList.remove('article--compact', 'article--brief');
    card.classList.add('article--tail');
    if (!card.querySelector('.article-media')) {
      card.classList.remove('article--thumb', 'has-image');
    }
    var tail = ensureNewsTailSection(layout);
    var body = tail.querySelector('.news-tail-body') || tail;
    /* En tête de suite (plus frais que le bas du fil historique). */
    if (body.firstChild) body.insertBefore(card, body.firstChild);
    else body.appendChild(card);
    if (!brief.querySelector(':scope > .article')) {
      brief.remove();
    }
    return true;
  }

  function balanceMagazineColumns() {
    if (!canBalanceMagazineColumns()) return;
    var layout = document.querySelector('.magazine-layout:not(.magazine-layout--article):not(.magazine-layout--team)');
    if (!layout) return;
    var hero = layout.querySelector('.news-hero');
    var brief = layout.querySelector('.brief-rail');
    if (!hero || !brief) return;

    var guard = 0;
    while (guard < 20) {
      guard += 1;
      var hH = magazineColumnContentHeight(hero);
      var bH = magazineColumnContentHeight(brief);
      if (bH <= hH + MAGAZINE_HEIGHT_TOL) break;
      var n = brief.querySelectorAll(':scope > .article').length;
      if (n <= MAGAZINE_BRIEF_HARD_MIN) break;
      if (!demoteLastBriefToTail(layout, brief)) break;
      brief = layout.querySelector('.brief-rail');
      if (!brief) break;
    }
    /* Replier la suite après un trim (peut avoir créé / enrichi .news-tail). */
    if (typeof syncNewsTailCollapse === 'function') {
      try { syncNewsTailCollapse(); } catch (_) { /* init order */ }
    }
  }

  function scheduleMagazineColumnBalance() {
    window.clearTimeout(magazineBalanceTimer);
    magazineBalanceTimer = window.setTimeout(function () {
      balanceMagazineColumns();
      /* 2e / 3e passes : images une/vedettes/En bref souvent plus lentes. */
      window.setTimeout(balanceMagazineColumns, 450);
      window.setTimeout(balanceMagazineColumns, 1200);
      /* Après trim éventuel : le bouton « Plus d'articles » doit réapparaître. */
      window.setTimeout(function () {
        try { syncNewsTailCollapse(); } catch (_) { /* init order */ }
      }, 1300);
    }, 80);
  }

  function initMagazineColumnBalance() {
    scheduleMagazineColumnBalance();
    try {
      var mq = window.matchMedia(MAGAZINE_BALANCE_MQ);
      var onChange = function () { scheduleMagazineColumnBalance(); };
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onChange);
    } catch (_) { /* ignore */ }
    document.querySelectorAll('.magazine-layout .news-hero img, .magazine-layout .brief-rail img').forEach(function (img) {
      if (img.dataset.magazineBalanceBound) return;
      img.dataset.magazineBalanceBound = '1';
      if (!img.complete) {
        img.addEventListener('load', scheduleMagazineColumnBalance, { once: true });
        img.addEventListener('error', scheduleMagazineColumnBalance, { once: true });
      }
    });
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(scheduleMagazineColumnBalance).catch(function () {});
    }
  }

  // ── Suite du fil : « Plus d'articles » (repli initial, dépliage manuel) ──
  // 10 cartes = 5 rangées en 2 colonnes ; peek 6e rangée = titre + auteurs floutés.
  // Une fois déplié : tout le fil reste ouvert, sans bouton « Réduire ».
  var NEWS_TAIL_VISIBLE = 10;
  /** Plancher peek (rubrique + titre + auteurs) ; affiné par mesure DOM. */
  var NEWS_TAIL_PEEK_MIN_PX = 72;
  var NEWS_TAIL_PEEK_MAX_PX = 130;
  var newsTailExpanded = false;
  var newsTailBound = false;

  function newsTailBody(tail) {
    if (!tail) return null;
    var body = tail.querySelector('.news-tail-body') || tail.querySelector('.news-tail-grid');
    if (body && !body.classList.contains('news-tail-body')) body.classList.add('news-tail-body');
    return body;
  }

  function getNewsTailCards(tail) {
    var body = newsTailBody(tail);
    if (!body) return [];
    // Enfants directs seulement (évite de compter des .article imbriqués).
    return Array.prototype.filter.call(body.children, function (el) {
      return el.classList && el.classList.contains('article');
    });
  }

  /**
   * Hauteur de la zone peek = bas du byline (ou titre) de la 6e rangée.
   * Inclut la rubrique (meta) ; extrait et date restent masqués en CSS.
   */
  function measureNewsTailPeekPx(cards, visibleCount) {
    var peekCards = cards.slice(visibleCount, visibleCount + 2);
    var peek = NEWS_TAIL_PEEK_MIN_PX;
    for (var i = 0; i < peekCards.length; i++) {
      var card = peekCards[i];
      var end = card.querySelector('.article-byline')
        || card.querySelector('.article-title')
        || card.querySelector('.article-meta');
      if (!end) continue;
      var cardTop = card.getBoundingClientRect().top;
      var endBottom = end.getBoundingClientRect().bottom;
      peek = Math.max(peek, Math.ceil(endBottom - cardTop + 8));
    }
    return Math.min(NEWS_TAIL_PEEK_MAX_PX, Math.max(NEWS_TAIL_PEEK_MIN_PX, peek));
  }

  function measureNewsTailCollapsedHeight(body, cards, visibleCount, peekPx) {
    if (!body || !cards.length) return 0;
    var lastIdx = Math.min(visibleCount, cards.length) - 1;
    var last = cards[lastIdx];
    if (!last) return 0;
    // Forcer un reflow propre avant mesure (grille 1/2 col + polices + peek CSS).
    void body.offsetHeight;
    var bodyTop = body.getBoundingClientRect().top;
    var lastBottom = last.getBoundingClientRect().bottom;
    var h = lastBottom - bodyTop + peekPx;
    return Math.max(120, Math.ceil(h));
  }

  function applyNewsTailCollapsedHeight(tail) {
    var body = newsTailBody(tail);
    if (!body) return;
    if (!tail.classList.contains('has-overflow') || tail.classList.contains('is-expanded')) {
      body.style.removeProperty('--news-tail-collapsed-h');
      body.style.removeProperty('--news-tail-peek');
      body.style.removeProperty('max-height');
      return;
    }
    var cards = getNewsTailCards(tail);
    var peekPx = measureNewsTailPeekPx(cards, NEWS_TAIL_VISIBLE);
    tail.style.setProperty('--news-tail-peek', peekPx + 'px');
    body.style.setProperty('--news-tail-peek', peekPx + 'px');
    var h = measureNewsTailCollapsedHeight(body, cards, NEWS_TAIL_VISIBLE, peekPx);
    if (h > 0) {
      body.style.setProperty('--news-tail-collapsed-h', h + 'px');
      body.style.maxHeight = h + 'px';
    }
  }

  function syncNewsTailCollapse() {
    var tail = document.querySelector('.news-tail');
    if (!tail) return;
    var body = newsTailBody(tail);
    if (!body) return;

    var cards = getNewsTailCards(tail);
    var overflow = cards.length > NEWS_TAIL_VISIBLE;

    cards.forEach(function (el, i) {
      var pastFull = overflow && !newsTailExpanded && i >= NEWS_TAIL_VISIBLE;
      el.classList.toggle('is-tail-overflow', pastFull);
    });

    if (!overflow) {
      tail.classList.remove('has-overflow', 'is-expanded');
      body.style.maxHeight = 'none';
      body.style.removeProperty('--news-tail-collapsed-h');
      body.style.removeProperty('--news-tail-peek');
      tail.style.removeProperty('--news-tail-peek');
      var stale = tail.querySelector('.news-tail-toggle');
      if (stale) stale.remove();
      newsTailExpanded = false;
      return;
    }

    tail.classList.add('has-overflow');
    tail.classList.toggle('is-expanded', newsTailExpanded);
    tail.dataset.tailVisible = String(NEWS_TAIL_VISIBLE);

    var toggle = tail.querySelector('.news-tail-toggle');
    var hidden = cards.length - NEWS_TAIL_VISIBLE;

    if (newsTailExpanded) {
      /* Déplié : retirer le bouton (pas de « Réduire » en bas du fil). */
      if (toggle) toggle.remove();
      void body.offsetHeight;
      var fullH = Math.max(body.scrollHeight, body.offsetHeight);
      body.style.maxHeight = fullH + 'px';
      body.style.removeProperty('--news-tail-collapsed-h');
      body.style.removeProperty('--news-tail-peek');
      tail.style.removeProperty('--news-tail-peek');
      requestAnimationFrame(function () {
        body.style.maxHeight = 'none';
      });
      return;
    }

    /* Replié : bouton « Plus d'articles » uniquement (jamais auto-déplié). */
    if (!toggle) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'news-tail-toggle';
      toggle.innerHTML = '<span class="news-tail-toggle__label">Plus d\'articles</span>';
      toggle.setAttribute('aria-expanded', 'false');
    }
    if (toggle.parentNode !== tail || tail.lastElementChild !== toggle) {
      tail.appendChild(toggle);
    }
    var label = toggle.querySelector('.news-tail-toggle__label');
    if (label) label.textContent = 'Plus d\'articles (' + hidden + ')';
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Plus d\'articles, ' + hidden + ' restants');

    requestAnimationFrame(function () {
      requestAnimationFrame(function () {
        applyNewsTailCollapsedHeight(tail);
      });
    });
  }

  function bindNewsTailCollapseOnce() {
    if (newsTailBound) return;
    newsTailBound = true;
    // Délégation document : survit aux re-renders et à une suite créée plus tard
    // (ex. demote En bref → ensureNewsTailSection).
    document.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest
        ? event.target.closest('.news-tail-toggle')
        : null;
      if (!btn) return;
      event.preventDefault();
      event.stopPropagation();
      var section = btn.closest('.news-tail');
      if (!section) return;
      /* Une seule action : déplier. Pas de repli / pas de « Réduire ». */
      if (newsTailExpanded) return;

      var yBefore = window.scrollY || window.pageYOffset || 0;
      newsTailExpanded = true;
      syncNewsTailCollapse();
      releaseToolButton(btn);

      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          // Contenu s’ouvre vers le bas : ne pas suivre le bouton.
          window.scrollTo({ top: yBefore, left: 0, behavior: 'auto' });
        });
      });
    });

    var resizeTimer;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        if (!newsTailExpanded) syncNewsTailCollapse();
      }, 120);
    }, { passive: true });
  }

  function initNewsTailCollapse() {
    bindNewsTailCollapseOnce();

    /* Toujours replié au chargement — jamais de dépliage automatique. */
    newsTailExpanded = false;
    syncNewsTailCollapse();

    // Remesure après polices (titres/auteurs changent la hauteur des cartes).
    function remeasure() {
      if (!newsTailExpanded) syncNewsTailCollapse();
    }
    if (document.fonts && document.fonts.ready) {
      document.fonts.ready.then(remeasure).catch(remeasure);
    }
    window.setTimeout(remeasure, 300);
    window.setTimeout(remeasure, 900);
  }

  // ── Au tableau : « Plus de matchs » (1 rangée de cartes, puis tout) ──
  var sportsBoardExpanded = false;
  var sportsBoardBound = false;

  function measureSportsBoardRowHeight(board) {
    if (!board) return 0;
    var panels = board.querySelectorAll('.sports-panel');
    if (!panels.length) return 0;
    void board.offsetHeight;
    var boardTop = board.getBoundingClientRect().top;
    var firstBottom = panels[0].getBoundingClientRect().bottom;
    var rowBottom = firstBottom;
    var firstTop = panels[0].getBoundingClientRect().top;
    for (var i = 1; i < panels.length; i++) {
      var r = panels[i].getBoundingClientRect();
      /* Même rangée ≈ même top (tolérance 12 px). */
      if (Math.abs(r.top - firstTop) < 12) {
        rowBottom = Math.max(rowBottom, r.bottom);
      } else {
        break;
      }
    }
    return Math.max(160, Math.ceil(rowBottom - boardTop + 8));
  }

  function syncSportsBoardCollapse() {
    var wrap = document.querySelector('[data-sports-board-wrap]');
    if (!wrap) return;
    var scroll = wrap.querySelector('.sports-board-scroll');
    var board = wrap.querySelector('.sports-board');
    var toggle = wrap.querySelector('[data-sports-board-toggle]') || wrap.querySelector('.sports-board-toggle');
    if (!scroll || !board) return;

    var panels = board.querySelectorAll('.sports-panel');
    /* Mesure fiabilité : forcer layout puis hauteur 1ʳᵉ rangée. */
    scroll.style.maxHeight = 'none';
    void board.offsetHeight;
    var rowH = measureSportsBoardRowHeight(board);
    var fullH = board.scrollHeight;
    /* Overflow si >1 rangée OU >3 cartes (même rangée étroite). */
    var overflow = panels.length > 3 || (panels.length > 1 && fullH > rowH + 24);

    if (!overflow) {
      wrap.classList.remove('has-overflow', 'is-expanded');
      scroll.style.removeProperty('max-height');
      scroll.style.removeProperty('--sports-board-collapsed-h');
      if (toggle) {
        toggle.hidden = true;
        toggle.setAttribute('hidden', '');
      }
      sportsBoardExpanded = false;
      return;
    }

    wrap.classList.add('has-overflow');
    wrap.classList.toggle('is-expanded', sportsBoardExpanded);

    if (!toggle) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'sports-board-toggle';
      toggle.setAttribute('data-sports-board-toggle', '');
      toggle.innerHTML = '<span class="sports-board-toggle__label">Plus de matchs</span>';
      wrap.appendChild(toggle);
    }
    toggle.hidden = false;
    toggle.removeAttribute('hidden');

    var perRow = Math.max(1, Math.round(board.getBoundingClientRect().width / 280));
    var extra = Math.max(0, panels.length - perRow);
    var label = toggle.querySelector('.sports-board-toggle__label');

    if (sportsBoardExpanded) {
      if (label) label.textContent = 'Moins de matchs';
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', 'Moins de matchs — réduire le tableau');
      scroll.style.maxHeight = 'none';
      scroll.style.removeProperty('--sports-board-collapsed-h');
      return;
    }

    if (label) {
      label.textContent = extra > 0
        ? 'Plus de matchs (' + extra + ' équipes)'
        : 'Plus de matchs';
    }
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', 'Plus de matchs — afficher toutes les équipes');
    wrap.style.setProperty('--sports-board-collapsed-h', rowH + 'px');
    scroll.style.setProperty('--sports-board-collapsed-h', rowH + 'px');
    scroll.style.maxHeight = rowH + 'px';
  }

  function bindSportsBoardCollapseOnce() {
    if (sportsBoardBound) return;
    sportsBoardBound = true;
    document.addEventListener('click', function (event) {
      var btn = event.target && event.target.closest
        ? event.target.closest('[data-sports-board-toggle], .sports-board-toggle')
        : null;
      if (!btn) return;
      event.preventDefault();
      var yBefore = window.scrollY || window.pageYOffset || 0;
      sportsBoardExpanded = !sportsBoardExpanded;
      syncSportsBoardCollapse();
      requestAnimationFrame(function () {
        window.scrollTo({ top: yBefore, left: 0, behavior: 'auto' });
      });
    });
    var resizeTimer;
    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        syncSportsBoardCollapse();
      }, 120);
    }, { passive: true });
  }

  function initSportsBoardCollapse() {
    bindSportsBoardCollapseOnce();
    sportsBoardExpanded = false;
    requestAnimationFrame(function () {
      requestAnimationFrame(syncSportsBoardCollapse);
    });
    window.setTimeout(syncSportsBoardCollapse, 200);
    window.setTimeout(syncSportsBoardCollapse, 700);
  }

  window.KiosqueRefreshSportsBoard = function () {
    sportsBoardExpanded = false;
    syncSportsBoardCollapse();
    focusSportsTeamFromUrl();
  };

  /**
   * Deep-link ?team=… (puce mât) : ouvrir le tableau si replié, scroller
   * jusqu’à la carte formation et pulser le contour (parité LE-RADAR).
   */
  function clearSportsTeamSpotlight() {
    document.querySelectorAll('.sports-panel.is-spotlight').forEach(function (p) {
      p.classList.remove('is-spotlight');
    });
  }

  function focusSportsTeam(teamId) {
    clearSportsTeamSpotlight();
    if (!teamId) return null;
    var panel = null;
    try {
      if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
        panel = document.querySelector('.sports-panel[data-team="' + CSS.escape(teamId) + '"]');
      }
    } catch (_) { panel = null; }
    if (!panel) {
      var all = document.querySelectorAll('.sports-panel[data-team]');
      for (var i = 0; i < all.length; i++) {
        if (all[i].getAttribute('data-team') === teamId) {
          panel = all[i];
          break;
        }
      }
    }
    if (!panel) return null;

    /* Déplier « Plus de matchs » pour que la carte ne soit pas hors vue. */
    sportsBoardExpanded = true;
    try { syncSportsBoardCollapse(); } catch (_) { /* ignore */ }

    panel.classList.add('is-spotlight');
    window.requestAnimationFrame(function () {
      window.requestAnimationFrame(function () {
        try {
          panel.scrollIntoView({ behavior: 'smooth', block: 'center' });
        } catch (_) {
          try { panel.scrollIntoView(true); } catch (__) { /* ignore */ }
        }
      });
    });
    return panel;
  }

  function focusSportsTeamFromUrl() {
    var teamId = '';
    try {
      teamId = new URLSearchParams(window.location.search).get('team') || '';
    } catch (_) {
      teamId = '';
    }
    teamId = String(teamId || '').trim();
    if (!teamId) {
      clearSportsTeamSpotlight();
      return;
    }
    /* Laisser le layout (repli board) se mesurer avant le scroll. */
    window.requestAnimationFrame(function () {
      focusSportsTeam(teamId);
    });
    window.setTimeout(function () { focusSportsTeam(teamId); }, 200);
    window.setTimeout(function () { focusSportsTeam(teamId); }, 700);
  }

  window.KiosqueFocusSportsTeam = focusSportsTeamFromUrl;

  function initMastheadStatusDock() {
    syncMastheadWeatherDock();
    var onChange = function () { syncMastheadWeatherDock(); };
    if (WEATHER_DOCK_MQ) {
      if (typeof WEATHER_DOCK_MQ.addEventListener === 'function') {
        WEATHER_DOCK_MQ.addEventListener('change', onChange);
      } else if (typeof WEATHER_DOCK_MQ.addListener === 'function') {
        WEATHER_DOCK_MQ.addListener(onChange);
      }
    }
    /* Le palier 1100 px ne suffit pas : une fenêtre bureau étroite, ou
       plusieurs localités, peut encore manger les boutons. */
    if (!initMastheadStatusDock._resize) {
      initMastheadStatusDock._resize = true;
      var timer = 0;
      window.addEventListener('resize', function () {
        window.clearTimeout(timer);
        timer = window.setTimeout(onChange, 120);
      }, { passive: true });
    }
  }

  // ── Haut de page + loupe (recherche locale dans le DOM) ────────────────
  function normalizeSearchText(str) {
    return String(str || '')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(/[^\p{L}\p{N}\s-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function searchTokens(query) {
    var q = normalizeSearchText(query);
    if (!q) return [];
    return q.split(' ').filter(function (t) { return t.length >= 1; });
  }

  /**
   * Hauteur réelle du bandeau démo → offset sticky de .radar-tuner.
   * Sur mobile le bandeau fait 2 lignes : une valeur fixe 2rem laissait
   * l’iframe radio glisser / cliper sous le rouge au scroll.
   */
  function syncDemoBannerStickyOffset() {
    var banner = document.querySelector('.demo-banner');
    var root = document.documentElement;
    if (!banner) {
      root.style.removeProperty('--demo-banner-sticky-h');
      if (document.body) document.body.style.removeProperty('--demo-banner-sticky-h');
    } else {
      var h = Math.ceil(banner.getBoundingClientRect().height);
      if (h > 0) {
        /* Sur :root ET body : un jeton posé seulement sur html était
           écrasé par le fallback 2.85rem déclaré sur body (mobile). */
        root.style.setProperty('--demo-banner-sticky-h', h + 'px');
        if (document.body) document.body.style.setProperty('--demo-banner-sticky-h', h + 'px');
      }
    }
    syncRadioStickyOffset();
  }

  /** Hauteur réelle de la barre radio → scroll-margin des ancres. */
  function syncRadioStickyOffset() {
    var root = document.documentElement;
    var slot = document.querySelector('.radar-radio-slot:not([data-radar-radio="off"])');
    if (!slot || !document.body.classList.contains('with-radio')) {
      root.style.removeProperty('--radio-sticky-h');
      return;
    }
    var h = Math.ceil(slot.getBoundingClientRect().height);
    if (h > 0) root.style.setProperty('--radio-sticky-h', h + 'px');
  }

  function initDemoBannerStickyOffset() {
    syncDemoBannerStickyOffset();
    if (initDemoBannerStickyOffset._bound) return;
    initDemoBannerStickyOffset._bound = true;
    window.addEventListener('resize', syncDemoBannerStickyOffset, { passive: true });
    if (typeof ResizeObserver === 'function') {
      try {
        var ro = new ResizeObserver(function () { syncDemoBannerStickyOffset(); });
        var banner = document.querySelector('.demo-banner');
        if (banner) ro.observe(banner);
        var slot = document.querySelector('.radar-radio-slot');
        if (slot) ro.observe(slot);
      } catch (_) { /* ignore */ }
    }
  }

  function initPageScrollTop() {
    var btn = document.getElementById('page-scroll-top');
    if (!btn || btn.dataset.bound === '1') return;
    btn.dataset.bound = '1';
    var SHOW_PX = 360;
    function sync() {
      var y = window.scrollY || document.documentElement.scrollTop || 0;
      var show = y > SHOW_PX;
      btn.hidden = !show;
      btn.setAttribute('aria-hidden', show ? 'false' : 'true');
    }
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      try {
        window.scrollTo({ top: 0, left: 0, behavior: 'smooth' });
      } catch (_) {
        window.scrollTo(0, 0);
      }
    });
    window.addEventListener('scroll', sync, { passive: true });
    sync();
  }

  var newsSearchState = {
    bound: false,
    open: false,
    timer: 0,
    cards: [],
  };

  function collectSearchCards() {
    var list = Array.prototype.slice.call(
      document.querySelectorAll(
        'main .article, main .post, .magazine-layout .article, .news-tail .article, .brief-rail .article',
      ),
    );
    var seen = new Set();
    return list.filter(function (el) {
      if (seen.has(el)) return false;
      seen.add(el);
      return true;
    });
  }

  function refreshNewsSearchCards() {
    newsSearchState.cards = collectSearchCards();
    var input = document.getElementById('news-search-input');
    if (input && (input.value || '').trim()) {
      applyNewsSearchQuery(input.value);
    } else {
      // Nettoyer d’éventuels masques d’un rendu précédent.
      document.querySelectorAll('.is-search-hidden').forEach(function (el) {
        el.classList.remove('is-search-hidden');
      });
      document.querySelectorAll('.news-features, .brief-rail, .news-tail').forEach(function (block) {
        block.style.display = '';
      });
    }
  }

  function applyNewsSearchQuery(raw) {
    var root = document.getElementById('news-search');
    var toggle = document.getElementById('news-search-toggle');
    var clear = document.getElementById('news-search-clear');
    var hint = document.getElementById('news-search-hint');
    var tokens = searchTokens(raw);
    var hasQuery = tokens.length > 0;
    if (root) root.classList.toggle('has-query', hasQuery);
    if (toggle) toggle.classList.toggle('is-active', hasQuery);
    if (clear) clear.classList.toggle('hidden', !hasQuery);
    if (!newsSearchState.cards.length) newsSearchState.cards = collectSearchCards();
    var visible = 0;
    newsSearchState.cards.forEach(function (card) {
      if (!card.isConnected) return;
      if (!tokens.length) {
        card.classList.remove('is-search-hidden');
        visible += 1;
        return;
      }
      var hay = normalizeSearchText(card.textContent || '');
      var ok = tokens.every(function (t) { return hay.indexOf(t) !== -1; });
      card.classList.toggle('is-search-hidden', !ok);
      if (ok) visible += 1;
    });
    document.querySelectorAll('.news-features, .brief-rail').forEach(function (block) {
      var any = block.querySelector('.article:not(.is-search-hidden)');
      block.style.display = (!hasQuery || any) ? '' : 'none';
    });
    var tail = document.querySelector('.news-tail');
    if (tail) {
      if (hasQuery) {
        var anyTail = tail.querySelector('.article:not(.is-search-hidden)');
        tail.style.display = anyTail ? '' : 'none';
      } else {
        tail.style.display = '';
      }
    }
    if (hint) {
      hint.textContent = hasQuery
        ? (visible === 0
          ? 'Aucun article ne correspond à « ' + String(raw).trim() + ' ».'
          : visible + ' article' + (visible > 1 ? 's' : '') + ' pour « ' + String(raw).trim() + ' ».')
        : 'Recherche locale : titres, auteurs, rubriques et extraits déjà sur la page.';
    }
  }

  function initNewsSearch() {
    var root = document.getElementById('news-search');
    var toggle = document.getElementById('news-search-toggle');
    var panel = document.getElementById('news-search-panel');
    var input = document.getElementById('news-search-input');
    var clear = document.getElementById('news-search-clear');
    var tools = document.getElementById('page-tools');
    if (!root || !toggle || !panel || !input) return;

    newsSearchState.cards = collectSearchCards();
    if (newsSearchState.bound) return;
    newsSearchState.bound = true;

    function setOpen(next) {
      newsSearchState.open = !!next;
      root.classList.toggle('is-open', newsSearchState.open);
      toggle.setAttribute('aria-expanded', newsSearchState.open ? 'true' : 'false');
      panel.hidden = !newsSearchState.open;
      panel.setAttribute('aria-hidden', newsSearchState.open ? 'false' : 'true');
      var loupe = toggle.querySelector('.news-search__fab-loupe');
      var closeIco = toggle.querySelector('.news-search__fab-close');
      if (loupe) loupe.classList.toggle('hidden', newsSearchState.open);
      if (closeIco) closeIco.classList.toggle('hidden', !newsSearchState.open);
      if (newsSearchState.open) {
        window.requestAnimationFrame(function () {
          try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); }
        });
      }
      updateVkInset();
    }

    function scheduleApply() {
      window.clearTimeout(newsSearchState.timer);
      newsSearchState.timer = window.setTimeout(function () {
        applyNewsSearchQuery(input.value || '');
      }, 120);
    }

    function updateVkInset() {
      if (!tools) return;
      var vv = window.visualViewport;
      if (!vv || !newsSearchState.open) {
        tools.style.removeProperty('--vk-inset');
        return;
      }
      var occluded = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      if (occluded > 1) tools.style.setProperty('--vk-inset', Math.round(occluded) + 'px');
      else tools.style.removeProperty('--vk-inset');
    }

    toggle.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      if (!newsSearchState.open && (input.value || '').trim()) {
        input.value = '';
        applyNewsSearchQuery('');
        setOpen(false);
        return;
      }
      setOpen(!newsSearchState.open);
    });
    input.addEventListener('input', scheduleApply);
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (input.value) {
          input.value = '';
          applyNewsSearchQuery('');
        } else {
          setOpen(false);
        }
      }
    });
    if (clear) {
      clear.addEventListener('click', function (e) {
        e.preventDefault();
        input.value = '';
        applyNewsSearchQuery('');
        try { input.focus({ preventScroll: true }); } catch (_) { input.focus(); }
      });
    }
    document.addEventListener('click', function (e) {
      if (!newsSearchState.open) return;
      if (root.contains(e.target)) return;
      setOpen(false);
    });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateVkInset);
      window.visualViewport.addEventListener('scroll', updateVkInset);
    }
  }

  /**
   * Re-applique collaps suite du fil + équité magazine + index recherche
   * après un re-render éditorial (la démo remplace main.innerHTML).
   */
  function refreshFeedChrome() {
    newsTailExpanded = false;
    try {
      var tail = document.querySelector('.news-tail');
      if (tail) {
        tail.classList.remove('is-expanded');
        // Remettre le corps en état repliable avant sync.
        var body = newsTailBody(tail);
        if (body) {
          body.style.removeProperty('max-height');
          body.style.removeProperty('--news-tail-collapsed-h');
        }
      }
      syncNewsTailCollapse();
    } catch (_) { /* ignore */ }
    try {
      if (typeof scheduleMagazineColumnBalance === 'function') {
        scheduleMagazineColumnBalance();
      } else if (typeof balanceMagazineColumns === 'function') {
        balanceMagazineColumns();
      }
    } catch (_) { /* ignore */ }
    try { refreshNewsSearchCards(); } catch (_) { /* ignore */ }
    try { initMarquees(); } catch (_) { /* ignore */ }
    try { rebindMastheadBackgrounds(); } catch (_) { /* ignore */ }
    try {
      sportsBoardExpanded = false;
      syncSportsBoardCollapse();
    } catch (_) { /* ignore */ }
    try { focusSportsTeamFromUrl(); } catch (_) { /* ignore */ }
  }

  window.KiosqueRefreshFeed = refreshFeedChrome;


  function initShareAndRevue() {
    document.addEventListener('click', function (event) {
      var printBtn = event.target.closest('[data-revue-print]');
      if (printBtn) {
        event.preventDefault();
        window.print();
        return;
      }
      var button = event.target.closest('[data-share]');
      if (!button) return;
      var kind = button.getAttribute('data-share');
      var url = button.getAttribute('data-share-url') || location.href;
      var title = button.getAttribute('data-share-title') || document.title;
      if (kind === 'copy') {
        event.preventDefault();
        var done = function () {
          button.textContent = 'Lien copié';
          window.setTimeout(function () { button.textContent = 'Copier le lien'; }, 2000);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(done).catch(function () {
            window.prompt('Copiez le lien :', url);
          });
        } else {
          window.prompt('Copiez le lien :', url);
        }
      }
      if (kind === 'mastodon') {
        event.preventDefault();
        var host = window.prompt('Adresse de votre instance Mastodon (par exemple mastodon.social)');
        if (!host) return;
        host = host.replace(/^https?:\/\//, '').replace(/\/.*$/, '').trim();
        if (!host) return;
        window.open('https://' + host + '/share?text=' + encodeURIComponent(title + ' ' + url), '_blank', 'noopener');
      }
    });
  }

  function initRecherchePage() {
    var indexNode = document.getElementById('recherche-index');
    var results = document.getElementById('recherche-results');
    var input = document.getElementById('recherche-q');
    if (!indexNode || !results || !input) return;
    var items = [];
    try { items = JSON.parse(indexNode.textContent || '[]'); } catch (error) { items = []; }
    var apply = function (query) {
      input.value = query;
      var needle = query.trim().toLowerCase();
      if (!needle) {
        results.innerHTML = '<p class="empty">Écrivez un mot, un titre ou un nom, puis lancez la recherche.</p>';
        return;
      }
      var matches = items.filter(function (item) {
        return [item.title, item.excerpt, item.authors].join(' ').toLowerCase().indexOf(needle) !== -1;
      });
      results.innerHTML = matches.length
        ? '<ul class="search-results">' + matches.map(function (item) {
            return '<li><a href="' + String(item.href || '').replace(/"/g, '&quot;') + '">' + String(item.title || '').replace(/</g, '&lt;') + '</a><p>' + String(item.excerpt || '').replace(/</g, '&lt;') + '</p></li>';
          }).join('') + '</ul>'
        : '<p class="empty">Aucun article ne correspond à « ' + query.replace(/</g, '&lt;') + ' ».</p>';
    };
    var params = new URLSearchParams(location.search);
    apply(params.get('q') || '');
    var form = input.form;
    if (form) {
      form.addEventListener('submit', function (event) {
        event.preventDefault();
        var query = input.value.trim();
        var url = new URL(form.action || location.pathname, location.href);
        if (query) url.searchParams.set('q', query);
        else url.searchParams.delete('q');
        history.pushState({}, '', url.pathname + url.search);
        apply(query);
      });
    }
  }


  /**
   * La barre radio vient de LE-RADAR (Shadow DOM ouvert). Les titres longs
   * défilent (marquee), mais le module coupe le texte net (text-overflow: clip)
   * avant et pendant le défilement. Un masque à droite, ajouté ici, adoucit
   * la coupe sans copier le module ni dépasser le bord de la barre.
   */
  function softenRadarRadioMarquee(slot) {
    var host = (slot || document.querySelector('.radar-radio-slot')) &&
      (slot || document.querySelector('.radar-radio-slot')).querySelector('.radar-radio');
    var root = host && host.shadowRoot;
    if (!root || root.getElementById('kiosque-radio-marquee-mask')) return;
    var style = document.createElement('style');
    style.id = 'kiosque-radio-marquee-mask';
    style.textContent = [
      '.now { position: relative; }',
      '.now:has(.is-marquee)::after {',
      '  content: ""; position: absolute; top: 0; right: 0; bottom: 0; width: 48px;',
      '  pointer-events: none; z-index: 2;',
      '  background: linear-gradient(to right, rgba(16,24,22,0), #101816 85%);',
      '}',
      '@container (max-width: 679px) {',
      '  .now:has(.is-marquee)::after {',
      '    width: 32px;',
      '    background: linear-gradient(to right, rgba(37,40,48,0), #252830 85%);',
      '  }',
      '}',
      '.air:has(.is-marquee) { position: relative; }',
      '.air:has(.is-marquee)::after {',
      '  content: ""; position: absolute; top: 0; right: 0; bottom: 0; width: 24px;',
      '  pointer-events: none; z-index: 2;',
      '  background: linear-gradient(to right, rgba(16,24,22,0), #101816 85%);',
      '}',
    ].join('');
    root.appendChild(style);
  }

  function initRadarRadioMarqueeMask() {
    var slot = document.querySelector('.radar-radio-slot');
    if (!slot) return;
    function apply() { softenRadarRadioMarquee(slot); }
    apply();
    if (typeof MutationObserver === 'function' && !initRadarRadioMarqueeMask._obs) {
      initRadarRadioMarqueeMask._obs = new MutationObserver(apply);
      initRadarRadioMarqueeMask._obs.observe(slot, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-radar-radio'] });
    }
  }

  function init() {
    initTheme();
    initDemoBannerStickyOffset();
    initRadarRadioMarqueeMask();
    initMastheadClock();
    initMastheadBackgrounds();
    initMastheadSports();
    initMastheadWeather();
    initMastheadStatusDock();
    initMastheadToolRelease();
    initNavCollapse();
    initNewsTailCollapse();
    initSportsBoardCollapse();
    initMagazineColumnBalance();
    initMarquees();
    initPageScrollTop();
    initNewsSearch();
    initShareAndRevue();
    initRecherchePage();
    focusSportsTeamFromUrl();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
