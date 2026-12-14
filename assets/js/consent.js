/*
 * Cookie consent manager for kordara.ai
 *
 * Designed to meet UK GDPR / PECR and EU GDPR / ePrivacy guidance (ICO, EDPB):
 *  - No optional cookies or scripts run until the visitor opts in.
 *  - "Reject all" is as easy and as prominent as "Accept all".
 *  - Per-category choices; optional categories are never pre-ticked.
 *  - Choice can be changed or withdrawn at any time ("Cookie settings").
 *  - Consent is versioned and expires, so visitors are asked again when the
 *    policy changes or after ~6 months.
 *  - A Global Privacy Control signal is treated as "reject all".
 *
 * Gating a third-party script behind consent:
 *
 *   <script type="text/plain" data-cookie-category="analytics"
 *           src="https://example.com/analytics.js"></script>
 *
 * It is activated only once the visitor consents to that category. Pages can
 * also listen for the `kordara:consent` event or call
 * `window.KordaraConsent.has('analytics')`.
 */
(function () {
  'use strict';

  var COOKIE_NAME = 'kordara_consent';
  var POLICY_VERSION = 1; // bump when categories or purposes change, to re-ask
  var MAX_AGE = 60 * 60 * 24 * 182; // ~6 months, in seconds
  var POLICY_URL = '/cookies.html';

  var CATEGORIES = [
    {
      id: 'necessary',
      label: 'Strictly necessary',
      required: true,
      description: 'Needed for the site to work, such as remembering your cookie choices. These cannot be switched off.'
    },
    {
      id: 'analytics',
      label: 'Analytics',
      description: 'Help us understand how visitors use the site so we can improve it. We only collect this if you agree.',
      cookies: [/^_ga/, /^_gid$/, /^_gat/, /^_pk_/, /^_hj/]
    },
    {
      id: 'marketing',
      label: 'Marketing',
      description: 'Used to measure and personalise advertising across other websites. We only set these if you agree.',
      cookies: [/^_fbp$/, /^_gcl_/, /^IDE$/, /^li_/]
    }
  ];

  var optional = CATEGORIES.filter(function (c) { return !c.required; });
  var banner, dialog, lastFocus;

  /* ---------- Storage ---------- */

  function readConsent() {
    var match = document.cookie.match(new RegExp('(?:^|;\\s*)' + COOKIE_NAME + '=([^;]*)'));
    if (!match) return null;
    try {
      var data = JSON.parse(decodeURIComponent(match[1]));
      if (!data || data.v !== POLICY_VERSION || typeof data.c !== 'object') return null;
      return data;
    } catch (e) {
      return null;
    }
  }

  function writeConsent(choices, method) {
    var data = {
      v: POLICY_VERSION,
      t: new Date().toISOString(),
      m: method, // how consent was given: accept | reject | custom | gpc
      c: {}
    };
    optional.forEach(function (cat) { data.c[cat.id] = !!choices[cat.id]; });
    document.cookie = COOKIE_NAME + '=' + encodeURIComponent(JSON.stringify(data)) +
      '; Max-Age=' + MAX_AGE + '; Path=/; SameSite=Lax' +
      (location.protocol === 'https:' ? '; Secure' : '');
    return data;
  }

  /* Remove cookies for categories the visitor has declined or withdrawn. */
  function purge(categoryIds) {
    var names = document.cookie.split(';').map(function (p) { return p.split('=')[0].trim(); });
    var host = location.hostname;
    var domains = ['', host, '.' + host];
    var parts = host.split('.');
    if (parts.length > 2) domains.push('.' + parts.slice(-2).join('.'));

    categoryIds.forEach(function (id) {
      var cat = CATEGORIES.filter(function (c) { return c.id === id; })[0];
      if (!cat || !cat.cookies) return;
      names.forEach(function (name) {
        if (!cat.cookies.some(function (re) { return re.test(name); })) return;
        domains.forEach(function (d) {
          document.cookie = name + '=; Max-Age=0; Path=/' + (d ? '; Domain=' + d : '');
        });
      });
    });
  }

  /* ---------- Applying consent ---------- */

  function activateScripts(consent) {
    var blocked = document.querySelectorAll('script[type="text/plain"][data-cookie-category]');
    Array.prototype.forEach.call(blocked, function (old) {
      if (!consent.c[old.getAttribute('data-cookie-category')]) return;
      var s = document.createElement('script');
      Array.prototype.forEach.call(old.attributes, function (a) {
        if (a.name !== 'type' && a.name !== 'data-cookie-category') s.setAttribute(a.name, a.value);
      });
      s.async = old.hasAttribute('async');
      s.text = old.text;
      old.parentNode.replaceChild(s, old);
    });
  }

  function apply(consent, previous) {
    var declined = optional.filter(function (c) { return !consent.c[c.id]; }).map(function (c) { return c.id; });
    purge(declined);
    activateScripts(consent);
    document.dispatchEvent(new CustomEvent('kordara:consent', { detail: consent }));

    // Scripts that have already run can't be unloaded: reload so a withdrawal
    // takes full effect.
    var withdrew = previous && optional.some(function (c) { return previous.c[c.id] && !consent.c[c.id]; });
    if (withdrew) location.reload();
  }

  function save(choices, method) {
    var previous = readConsent();
    var consent = writeConsent(choices, method);
    hideBanner();
    closeDialog();
    apply(consent, previous);
  }

  function all(value) {
    var c = {};
    optional.forEach(function (cat) { c[cat.id] = value; });
    return c;
  }

  /* ---------- UI ---------- */

  function el(tag, attrs, html) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (html) node.innerHTML = html;
    return node;
  }

  function buildBanner() {
    banner = el('section', { 'class': 'consent', 'aria-labelledby': 'consent-title', 'aria-describedby': 'consent-desc' },
      '<div class="consent__text">' +
        '<h2 class="consent__title" id="consent-title">Cookies on kordara.ai</h2>' +
        '<p id="consent-desc">We use strictly necessary cookies to make this site work. We’d also like to set optional ' +
        'analytics and marketing cookies, but only if you agree. ' +
        '<a href="' + POLICY_URL + '">Read our cookie policy</a>.</p>' +
      '</div>' +
      '<div class="consent__actions">' +
        '<button type="button" class="consent__btn" data-consent="accept">Accept all</button>' +
        '<button type="button" class="consent__btn" data-consent="reject">Reject all</button>' +
        '<button type="button" class="consent__link" data-consent="manage">Manage preferences</button>' +
      '</div>');
    banner.hidden = true;
    document.body.insertBefore(banner, document.body.firstChild);

    banner.addEventListener('click', function (e) {
      var action = e.target.closest('[data-consent]');
      if (!action) return;
      var a = action.getAttribute('data-consent');
      if (a === 'accept') save(all(true), 'accept');
      else if (a === 'reject') save(all(false), 'reject');
      else if (a === 'manage') openDialog();
    });
  }

  function buildDialog() {
    var rows = CATEGORIES.map(function (cat) {
      var id = 'consent-cat-' + cat.id;
      return '<div class="consent-cat">' +
        '<div class="consent-cat__head">' +
          '<label class="consent-cat__label" for="' + id + '">' + cat.label + '</label>' +
          (cat.required
            ? '<span class="consent-cat__always">Always on</span>' +
              '<input type="checkbox" id="' + id + '" checked disabled class="consent-switch" aria-describedby="' + id + '-desc">'
            : '<input type="checkbox" id="' + id + '" name="' + cat.id + '" class="consent-switch" role="switch" aria-describedby="' + id + '-desc">') +
        '</div>' +
        '<p class="consent-cat__desc" id="' + id + '-desc">' + cat.description + '</p>' +
      '</div>';
    }).join('');

    dialog = el('dialog', { 'class': 'consent-dialog', 'aria-labelledby': 'consent-dialog-title' },
      '<form class="consent-dialog__form" method="dialog">' +
        '<div class="consent-dialog__head">' +
          '<h2 id="consent-dialog-title">Cookie preferences</h2>' +
          '<button type="button" class="consent-dialog__close" data-consent="close" aria-label="Close cookie preferences">' +
            '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>' +
          '</button>' +
        '</div>' +
        '<p class="consent-dialog__intro">Choose which cookies you’re happy for us to use. You can change your mind at any time from the “Cookie settings” link at the bottom of every page. ' +
        '<a href="' + POLICY_URL + '">Cookie policy</a>.</p>' +
        rows +
        '<div class="consent-dialog__actions">' +
          '<button type="button" class="consent__btn" data-consent="save">Save preferences</button>' +
          '<button type="button" class="consent__btn consent__btn--ghost" data-consent="reject">Reject all</button>' +
          '<button type="button" class="consent__btn consent__btn--ghost" data-consent="accept">Accept all</button>' +
        '</div>' +
      '</form>');
    document.body.appendChild(dialog);

    dialog.addEventListener('click', function (e) {
      if (e.target === dialog) { closeDialog(); return; } // backdrop click
      var action = e.target.closest('[data-consent]');
      if (!action) return;
      var a = action.getAttribute('data-consent');
      if (a === 'close') closeDialog();
      else if (a === 'accept') save(all(true), 'accept');
      else if (a === 'reject') save(all(false), 'reject');
      else if (a === 'save') {
        var choices = {};
        optional.forEach(function (cat) { choices[cat.id] = dialog.querySelector('[name="' + cat.id + '"]').checked; });
        save(choices, 'custom');
      }
    });
    dialog.addEventListener('close', function () {
      if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
    });
  }

  function showBanner() { banner.hidden = false; }
  function hideBanner() { if (banner) banner.hidden = true; }

  function openDialog() {
    var consent = readConsent();
    optional.forEach(function (cat) {
      dialog.querySelector('[name="' + cat.id + '"]').checked = !!(consent && consent.c[cat.id]);
    });
    lastFocus = document.activeElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
    dialog.querySelector('.consent-switch:not([disabled])').focus();
  }

  function closeDialog() {
    if (!dialog || !dialog.open) return;
    if (typeof dialog.close === 'function') dialog.close();
    else { dialog.removeAttribute('open'); if (lastFocus) lastFocus.focus(); }
  }

  /* ---------- Init ---------- */

  function init() {
    buildBanner();
    buildDialog();

    document.addEventListener('click', function (e) {
      var opener = e.target.closest('[data-consent-open]');
      if (!opener) return;
      e.preventDefault();
      openDialog();
    });

    var consent = readConsent();
    if (!consent && navigator.globalPrivacyControl === true) {
      consent = writeConsent(all(false), 'gpc');
    }
    if (consent) apply(consent, null);
    else showBanner();
  }

  window.KordaraConsent = {
    get: readConsent,
    has: function (id) {
      var c = readConsent();
      return id === 'necessary' || !!(c && c.c[id]);
    },
    open: function () { openDialog(); }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
