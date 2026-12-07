/**
 * OJBS — Open Social Browser
 * Front-end shell. No build step. No dependencies.
 *
 * Security note
 * -------------
 * Everything rendered from upstream platforms is UNTRUSTED. This file never
 * assigns upstream strings to innerHTML. All dynamic text goes through
 * textContent, and all attributes are set explicitly.
 */

/* ------------------------------------------------------------------ state */

var STORE_KEY = 'ojbs.state.v1';
var MAX_HISTORY = 400;
var MAX_RECENT = 24;
var MAX_RESULTS = 48;

var state = {
  theme: 'dark',
  tabs: [],
  activeId: null,
  history: [],
  bookmarks: [],
  recent: [],
  panel: 'history'
};

/* -------------------------------------------------------------- platforms */

var PLATFORMS = {
  youtube: { name: 'YouTube', color: '#ff0033', home: 'https://www.youtube.com' },
  tiktok: { name: 'TikTok', color: '#25f4ee', home: 'https://www.tiktok.com' },
  instagram: { name: 'Instagram', color: '#e1306c', home: 'https://www.instagram.com' },
  facebook: { name: 'Facebook', color: '#1877f2', home: 'https://www.facebook.com' },
  x: { name: 'X', color: '#8b98a5', home: 'https://x.com' },
  reddit: { name: 'Reddit', color: '#ff4500', home: 'https://www.reddit.com' },
  pinterest: { name: 'Pinterest', color: '#e60023', home: 'https://www.pinterest.com' },
  bluesky: { name: 'Bluesky', color: '#0a7aff', home: 'https://bsky.app' },
  mastodon: { name: 'Mastodon', color: '#6364ff', home: 'https://mastodon.social' },
  tumblr: { name: 'Tumblr', color: '#36465d', home: 'https://www.tumblr.com' },
  dailymotion: { name: 'Dailymotion', color: '#00aaff', home: 'https://www.dailymotion.com' },
  vimeo: { name: 'Vimeo', color: '#1ab7ea', home: 'https://vimeo.com' },
  threads: { name: 'Threads', color: '#8b98a5', home: 'https://www.threads.net' }
};

/* --------------------------------------------------------------- helpers */

function el(tag, props) {
  var node = document.createElement(tag);
  if (props) {
    for (var key in props) {
      if (!Object.prototype.hasOwnProperty.call(props, key)) continue;
      var value = props[key];
      if (value === null || value === undefined || value === false) continue;
      if (key === 'text') { node.textContent = String(value); }
      else if (key === 'class') { node.className = value; }
      else if (key === 'html') { /* deliberately unsupported */ }
      else if (key.indexOf('on') === 0 && typeof value === 'function') {
        node.addEventListener(key.slice(2).toLowerCase(), value);
      }
      else { node.setAttribute(key, String(value)); }
    }
  }
  var rest = Array.prototype.slice.call(arguments, 2);
  rest.forEach(function (child) {
    if (child === null || child === undefined || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { if (c) node.appendChild(c); }); }
    else if (typeof child === 'string' || typeof child === 'number') { node.appendChild(document.createTextNode(String(child))); }
    else { node.appendChild(child); }
  });
  return node;
}

function icon(path) {
  var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 20 20');
  svg.setAttribute('aria-hidden', 'true');
  var p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', path);
  svg.appendChild(p);
  return svg;
}

function toast(message) {
  var node = document.getElementById('toast');
  node.textContent = message;
  node.classList.add('is-on');
  clearTimeout(toast._t);
  toast._t = setTimeout(function () { node.classList.remove('is-on'); }, 2600);
}

function host(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); }
  catch (e) { return ''; }
}

function detectPlatform(url) {
  var h = host(url);
  if (!h) return null;
  if (/(^|\.)youtube\.com$/.test(h) || h === 'youtu.be') return 'youtube';
  if (/(^|\.)tiktok\.com$/.test(h)) return 'tiktok';
  if (/(^|\.)instagram\.com$/.test(h)) return 'instagram';
  if (/(^|\.)facebook\.com$/.test(h) || h === 'fb.watch') return 'facebook';
  if (h === 'x.com' || /(^|\.)twitter\.com$/.test(h)) return 'x';
  if (/(^|\.)reddit\.com$/.test(h) || h === 'redd.it') return 'reddit';
  if (/(^|\.)pinterest\.com$/.test(h) || h === 'pin.it') return 'pinterest';
  if (/(^|\.)bsky\.app$/.test(h)) return 'bluesky';
  if (/(^|\.)mastodon\.social$/.test(h)) return 'mastodon';
  if (/(^|\.)tumblr\.com$/.test(h)) return 'tumblr';
  if (/(^|\.)dailymotion\.com$/.test(h) || h === 'dai.ly') return 'dailymotion';
  if (/(^|\.)vimeo\.com$/.test(h)) return 'vimeo';
  if (/(^|\.)threads\.(net|com)$/.test(h)) return 'threads';
  return null;
}

function timeAgo(iso) {
  var t = Date.parse(iso);
  if (isNaN(t)) return '';
  var diff = Math.max(0, Date.now() - t);
  var mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return mins + 'm ago';
  var hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs + 'h ago';
  var days = Math.floor(hrs / 24);
  if (days < 30) return days + 'd ago';
  var months = Math.floor(days / 30);
  if (months < 12) return months + 'mo ago';
  return Math.floor(months / 12) + 'y ago';
}

/* ------------------------------------------------------------ persistence */

function save() {
  try {
    var slim = {
      theme: state.theme,
      history: state.history.slice(0, MAX_HISTORY),
      recent: state.recent.slice(0, MAX_RECENT),
      bookmarks: state.bookmarks,
      tabs: state.tabs.map(function (t) {
        return { id: t.id, title: t.title, input: t.input, platform: t.platform };
      }),
      activeId: state.activeId
    };
    localStorage.setItem(STORE_KEY, JSON.stringify(slim));
  } catch (e) { /* storage may be full or blocked; the app still works */ }
}

function load() {
  try {
    var raw = localStorage.getItem(STORE_KEY);
    if (!raw) return false;
    var data = JSON.parse(raw);
    if (data.theme) state.theme = data.theme;
    if (Array.isArray(data.history)) state.history = data.history.slice(0, MAX_HISTORY);
    if (Array.isArray(data.recent)) state.recent = data.recent.slice(0, MAX_RECENT);
    if (Array.isArray(data.bookmarks)) state.bookmarks = data.bookmarks;
    if (Array.isArray(data.tabs) && data.tabs.length) {
      state.tabs = data.tabs.map(function (t) {
        return {
          id: t.id, title: t.title, input: t.input || 'ojbs://home',
          platform: t.platform || null, stack: [], index: -1, route: null
        };
      });
      state.activeId = data.activeId && state.tabs.some(function (t) { return t.id === state.activeId; })
        ? data.activeId : state.tabs[0].id;
    }
    return true;
  } catch (e) { return false; }
}

/* ------------------------------------------------------------------ tabs */

var tabSeq = 0;

function newTab(input, activate) {
  var tab = {
    id: 'tab' + (++tabSeq) + Math.random().toString(36).slice(2, 6),
    input: input || 'ojbs://home',
    title: 'New tab',
    platform: null,
    stack: [],
    index: -1,
    route: null
  };
  state.tabs.push(tab);
  if (activate !== false) state.activeId = tab.id;
  return tab;
}

function activeTab() {
  for (var i = 0; i < state.tabs.length; i++) {
    if (state.tabs[i].id === state.activeId) return state.tabs[i];
  }
  return state.tabs[0] || null;
}

function closeTab(id) {
  var idx = state.tabs.findIndex(function (t) { return t.id === id; });
  if (idx < 0) return;
  state.tabs.splice(idx, 1);
  if (!state.tabs.length) newTab('ojbs://home', true);
  if (state.activeId === id) {
    var next = state.tabs[Math.min(idx, state.tabs.length - 1)];
    state.activeId = next.id;
  }
  renderTabs();
  renderActive(true);
  save();
}

/* ---------------------------------------------------------------- router */

var OJBS_PREFIX = 'ojbs://';

// Verbose aliases so hand-typed and pasted ojbs:// URLs are forgiving.
var HEAD_ALIAS = {
  home: 'home', newtab: 'home', start: 'home',
  search: 'search', s: 'search', q: 'search',
  yt: 'yt', youtube: 'yt', video: 'yt', v: 'yt',
  ytc: 'ytc', channel: 'ytc', ytchannel: 'ytc', c: 'ytc',
  tt: 'tt', tiktok: 'tt',
  rd: 'rd', reddit: 'rd', r: 'rd',
  fb: 'fb', facebook: 'fb',
  ig: 'ig', instagram: 'ig',
  pin: 'pin', pinterest: 'pin',
  x: 'x', twitter: 'x',
  site: 'site', blocked: 'site',
  yts: 'yts', ytsearch: 'yts',
  ytch: 'ytch',
  shorts: 'shorts',
  pl: 'pl', playlist: 'pl',
  ttu: 'ttu', ttuser: 'ttu',
  bsky: 'bsky', bluesky: 'bsky',
  masto: 'masto', mastodon: 'masto',
  tumblr: 'tumblr',
  dm: 'dm', dailymotion: 'dm',
  vimeo: 'vimeo',
  platforms: 'platforms', all: 'platforms', matrix: 'platforms',
  yt: 'yt', ytdiscover: 'discover', discover: 'discover'
};

function parseInput(raw) {
  var input = String(raw || '').trim();
  if (!input) return { kind: 'home' };

  if (input.indexOf(OJBS_PREFIX) === 0) {
    var rest = input.slice(OJBS_PREFIX.length);
    var qIdx = rest.indexOf('?');
    var path = qIdx >= 0 ? rest.slice(0, qIdx) : rest;
    var qs = new URLSearchParams(qIdx >= 0 ? rest.slice(qIdx + 1) : '');
    var parts = path.split('/').filter(Boolean);
    var head = HEAD_ALIAS[(parts[0] || 'home').toLowerCase()] || 'home';

    if (head === 'home') return { kind: 'home' };
    if (head === 'search') {
      return {
      kind: 'search',
      q: qs.get('q') || decodeURIComponent(parts.slice(1).join('/') || ''),
      tab: qs.get('tab') || ''
    };
    }
    if (head === 'yt') {
      if (!parts[1]) return { kind: 'discover' };
      return { kind: 'ytvideo', id: parts[1] };
    }
    if (head === 'ytc') {
      return { kind: 'ytchannel', channel: decodeURIComponent(parts.slice(1).join('/') || '') };
    }
    if (head === 'tt') {
      if (!parts[1]) return { kind: 'ttuser', user: '' };
      return { kind: 'tiktok', id: parts[1] };
    }
    if (head === 'yts') {
      return { kind: 'ytsearch', q: qs.get('q') || decodeURIComponent(parts.slice(1).join('/') || '') };
    }
    if (head === 'ytch') {
      return { kind: 'ytch', channel: decodeURIComponent(parts.slice(1).join('/') || '') };
    }
    if (head === 'shorts') {
      return { kind: 'shorts', q: qs.get('q') || decodeURIComponent(parts.slice(1).join('/') || '') };
    }
    if (head === 'pl') return { kind: 'playlist', id: parts[1] || '' };
    if (head === 'ttu') return { kind: 'ttuser', user: decodeURIComponent(parts[1] || '') };
    if (head === 'discover') return { kind: 'discover' };
    if (head === 'platforms') return { kind: 'platforms' };
    if (head === 'bsky') {
      var bTail = parts.slice(1);
      if (bTail[0] && bTail[0].toLowerCase() === 'search') {
        return { kind: 'bskysearch', q: decodeURIComponent(bTail.slice(1).join('/')) };
      }
      // /bsky/post/<handle>/<rkey> is a single post. A handle always carries a
      // dot, so it can never be mistaken for the literal 'post' segment.
      if (bTail[0] && bTail[0].toLowerCase() === 'post' && bTail.length >= 3) {
        return {
          kind: 'bskypost',
          handle: decodeURIComponent(bTail[1]),
          rkey: decodeURIComponent(bTail[2])
        };
      }
      if (!bTail.length) return { kind: 'bskyhome' };
      return { kind: 'bskyprofile', handle: decodeURIComponent(bTail.join('/')) };
    }
    if (head === 'masto') {
      var mTail = parts.slice(1);
      if (mTail[0] && mTail[0].toLowerCase() === 'tag') {
        return { kind: 'mastotag', tag: decodeURIComponent(mTail.slice(1).join('/')) };
      }
      if (!mTail.length) return { kind: 'mastohome' };
      return { kind: 'mastoacct', acct: decodeURIComponent(mTail.join('/')) };
    }
    if (head === 'tumblr') {
      var tTail = parts.slice(1);
      if (tTail[0] && tTail[0].toLowerCase() === 'tag') {
        return { kind: 'tumblrsearch', tag: decodeURIComponent(tTail.slice(1).join('/')) };
      }
      if (!tTail.length) return { kind: 'tumblrhome' };
      return { kind: 'tumblrblog', blog: decodeURIComponent(tTail.join('/')) };
    }
    if (head === 'dm') {
      var dTail = parts.slice(1);
      if (dTail[0] && dTail[0].toLowerCase() === 'search') {
        return { kind: 'dmsearch', q: decodeURIComponent(dTail.slice(1).join('/')) };
      }
      if (dTail[0] && (dTail[0].toLowerCase() === 'v' || dTail[0].toLowerCase() === 'video')) {
        return { kind: 'dmvideo', id: dTail[1] || '' };
      }
      if (!dTail.length) return { kind: 'dmhome' };
      return { kind: 'dmvideo', id: dTail[0] };
    }
    if (head === 'vimeo') {
      var vUrl = qs.get('url');
      if (vUrl) return { kind: 'vimeo', url: vUrl };
      var vId = parts.slice(1).join('/');
      if (vId) return { kind: 'vimeo', url: 'https://vimeo.com/' + vId };
      return { kind: 'platforms' };
    }
    if (head === 'ig' || head === 'instagram') return { kind: 'instagram', user: decodeURIComponent(parts[1] || '') };
    if (head === 'fb') {
      return { kind: 'facebook', target: decodeURIComponent(parts.slice(1).join('/') || '') };
    }
    if (head === 'rd') {
      var segs = parts.slice(1);
      if (segs[0] && segs[0].toLowerCase() === 'r') segs = segs.slice(1);
      return {
        kind: 'reddit',
        sub: decodeURIComponent(segs[0] || 'popular'),
        sort: (qs.get('sort') || segs[1] || 'hot').toLowerCase()
      };
    }
    if (head === 'site') return { kind: 'blocked', url: decodeURIComponent(parts.slice(1).join('/')) };
    if (head === 'ig' || head === 'pin' || head === 'x') {
      var hostOf = { ig: 'instagram.com', pin: 'pinterest.com', x: 'x.com' };
      var tail = parts.slice(1).join('/');
      return { kind: 'blocked', url: 'https://' + hostOf[head] + '/' + tail };
    }
  }

  // Shorthand nicknames.
  var lower = input.toLowerCase();
  if (lower === 'home' || lower === 'newtab') return { kind: 'home' };

  // r/subreddit
  var rd = input.match(/^(?:r\/|\/r\/)([A-Za-z0-9_+]{1,64})\/?(\w+)?$/);
  if (rd) return { kind: 'reddit', sub: rd[1], sort: (rd[2] || 'hot').toLowerCase() };

  // @handle -> youtube channel
  if (/^@[A-Za-z0-9_.\-]{1,64}$/.test(input)) return { kind: 'ytchannel', channel: input };

  // yt:VIDEOID  /  tt:VIDEOID
  var yt = input.match(/^yt:([A-Za-z0-9_\-]{6,32})$/i);
  if (yt) return { kind: 'ytvideo', id: yt[1] };
  var tt = input.match(/^tt:([0-9]{6,25})$/i);
  if (tt) return { kind: 'tiktok', id: tt[1] };
  var ch = input.match(/^(?:ytc|channel):(.+)$/i);
  if (ch) return { kind: 'ytchannel', channel: ch[1].trim() };

  // Absolute URL.
  if (/^https?:\/\//i.test(input)) return routeForUrl(input);

  // Bare domain-ish string.
  if (/^[a-z0-9][a-z0-9\-.]*\.[a-z]{2,}(\/|$)/i.test(input)) return routeForUrl('https://' + input);

  return { kind: 'search', q: input };
}

function routeForUrl(url) {
  var platform = detectPlatform(url);
  var u;
  try { u = new URL(url); } catch (e) { return { kind: 'search', q: url }; }

  if (platform === 'youtube') {
    if (u.hostname === 'youtu.be') {
      var v1 = u.pathname.split('/').filter(Boolean)[0];
      if (v1) return { kind: 'ytvideo', id: v1 };
    }
    var v = u.searchParams.get('v');
    if (v) return { kind: 'ytvideo', id: v };
    var shorts = u.pathname.match(/^\/shorts\/([A-Za-z0-9_\-]{6,32})/);
    if (shorts) return { kind: 'ytvideo', id: shorts[1] };
    var live = u.pathname.match(/^\/live\/([A-Za-z0-9_\-]{6,32})/);
    if (live) return { kind: 'ytvideo', id: live[1] };
    var chPath = u.pathname.match(/^\/(@[A-Za-z0-9_.\-]+|c\/[A-Za-z0-9_.\-]+|channel\/UC[A-Za-z0-9_\-]+)/);
    if (chPath) return { kind: 'ytchannel', channel: chPath[1] };
    return { kind: 'blocked', url: url, platform: 'youtube' };
  }

  if (platform === 'tiktok') {
    var tv = u.pathname.match(/\/video\/([0-9]{6,25})/);
    if (tv) return { kind: 'tiktok', id: tv[1] };
    return { kind: 'blocked', url: url, platform: 'tiktok' };
  }

  if (platform === 'reddit') {
    var rs = u.pathname.match(/^\/r\/([A-Za-z0-9_+]+)/);
    if (rs) {
      var sort = 'hot';
      var seg = u.pathname.split('/').filter(Boolean);
      if (seg[2] && /^(hot|new|top|rising)$/.test(seg[2])) sort = seg[2];
      return { kind: 'reddit', sub: rs[1], sort: sort };
    }
    return { kind: 'blocked', url: url, platform: 'reddit' };
  }

  if (platform === 'pinterest') {
    var pin = u.pathname.match(/\/pin\/([0-9]{6,30})/);
    if (pin) return { kind: 'oembed', url: url, platform: 'pinterest' };
    return { kind: 'blocked', url: url, platform: 'pinterest' };
  }

  if (platform === 'facebook') {
    var fbPath = u.pathname.replace(/^\//, '');
    if (fbPath) return { kind: 'facebook', target: 'https://www.facebook.com/' + fbPath.split('?')[0] };
    return { kind: 'blocked', url: url, platform: 'facebook' };
  }

  if (platform === 'x' || platform === 'instagram') {
    return { kind: 'oembed', url: url, platform: platform };
  }
  if (platform === 'bluesky') {
    var bm = u.pathname.match(/^\/profile\/([A-Za-z0-9.\-]{1,80})/);
    if (bm) return { kind: 'bskyprofile', handle: bm[1] };
    return { kind: 'bskyhome' };
  }
  if (platform === 'mastodon') {
    var mm = u.pathname.match(/^\/@([A-Za-z0-9_.\-]{1,64})\/?$/);
    if (mm) return { kind: 'mastoacct', acct: mm[1] };
    var mt = u.pathname.match(/^\/tags\/([A-Za-z0-9_]{1,100})/);
    if (mt) return { kind: 'mastotag', tag: mt[1] };
    return { kind: 'mastohome' };
  }
  if (platform === 'tumblr') {
    if (/\.tumblr\.com$/.test(u.hostname)) {
      return { kind: 'tumblrblog', blog: u.hostname.split('.')[0] };
    }
    var tb = u.pathname.match(/^\/([A-Za-z0-9][A-Za-z0-9\-]{0,63})\/?$/);
    if (tb && tb[1] !== 'search') return { kind: 'tumblrblog', blog: tb[1] };
    var ts = u.pathname.match(/^\/search\/([^/]+)/);
    if (ts) return { kind: 'tumblrsearch', tag: decodeURIComponent(ts[1]) };
    return { kind: 'tumblrhome' };
  }
  if (platform === 'dailymotion') {
    var dv = u.pathname.match(/^\/video\/([A-Za-z0-9]{1,32})/);
    if (dv) return { kind: 'dmvideo', id: dv[1] };
    if (u.hostname === 'dai.ly') {
      var ds = u.pathname.split('/').filter(Boolean)[0];
      if (ds) return { kind: 'dmvideo', id: ds };
    }
    return { kind: 'dmhome' };
  }
  if (platform === 'vimeo') {
    var vi = u.pathname.match(/^\/([0-9]{1,20})\/?$/);
    if (vi) return { kind: 'vimeo', url: 'https://vimeo.com/' + vi[1] };
    return { kind: 'platforms' };
  }
  if (platform === 'threads') {
    return { kind: 'blocked', url: url, platform: 'threads' };
  }

  return { kind: 'blocked', url: url, platform: null };
}

function routeToInput(route) {
  if (!route) return 'ojbs://home';
  switch (route.kind) {
    case 'home': return 'ojbs://home';
    case 'search': return 'ojbs://search?q=' + encodeURIComponent(route.q) + (route.tab ? '&tab=' + route.tab : '');
    case 'ytsearch': return 'ojbs://yts/' + encodeURIComponent(route.q);
    case 'ytch': return 'ojbs://ytch/' + encodeURIComponent(route.channel);
    case 'shorts': return 'ojbs://shorts' + (route.q ? '?q=' + encodeURIComponent(route.q) : '');
    case 'playlist': return 'ojbs://pl/' + route.id;
    case 'ttuser': return 'ojbs://ttu/' + encodeURIComponent(route.user);
    case 'discover': return 'ojbs://yt';
    case 'instagram': return 'ojbs://ig/' + encodeURIComponent(route.user || '');
    case 'ytvideo': return 'ojbs://yt/' + route.id;
    case 'ytchannel': return 'ojbs://ytc/' + encodeURIComponent(route.channel);
    case 'tiktok': return 'ojbs://tt/' + route.id;
    case 'facebook': return 'ojbs://fb/' + encodeURIComponent(route.target);
    case 'reddit': return 'ojbs://rd/' + encodeURIComponent(route.sub) + '?sort=' + route.sort;
    case 'oembed': return route.url;
    case 'bskyhome': return 'ojbs://bsky';
    case 'bskysearch': return 'ojbs://bsky/search/' + encodeURIComponent(route.q || '');
    case 'bskyprofile': return 'ojbs://bsky/' + encodeURIComponent(route.handle || '');
    case 'bskypost': return 'ojbs://bsky/post/' + encodeURIComponent(route.handle || '') +
      '/' + encodeURIComponent(route.rkey || '');
    case 'mastohome': return 'ojbs://masto';
    case 'mastotag': return 'ojbs://masto/tag/' + encodeURIComponent(route.tag || '');
    case 'mastoacct': return 'ojbs://masto/' + encodeURIComponent(route.acct || '');
    case 'tumblrhome': return 'ojbs://tumblr';
    case 'tumblrsearch': return 'ojbs://tumblr/tag/' + encodeURIComponent(route.tag || '');
    case 'tumblrblog': return 'ojbs://tumblr/' + encodeURIComponent(route.blog || '');
    case 'dmhome': return 'ojbs://dm';
    case 'dmsearch': return 'ojbs://dm/search/' + encodeURIComponent(route.q || '');
    case 'dmvideo': return 'ojbs://dm/v/' + encodeURIComponent(route.id || '');
    case 'vimeo': return route.url || 'ojbs://home';
    case 'platforms': return 'ojbs://platforms';
    case 'blocked': return route.url || 'ojbs://home';
    default: return 'ojbs://home';
  }
}

function navigate(input, options) {
  var opts = options || {};
  var tab = activeTab();
  if (!tab) { tab = newTab(input, true); }
  var route = parseInput(input);

  if (!opts.replace) {
    tab.stack = tab.stack.slice(0, tab.index + 1);
    tab.stack.push(input);
    tab.index = tab.stack.length - 1;
  }
  tab.input = input;
  tab.route = route;
  tab.platform = route.platform || detectPlatform(route.url || '') || (route.kind === 'ytvideo' || route.kind === 'ytchannel' ? 'youtube' : null);

  renderActive(true);
  renderTabs();
  pushHistory(input, route);
  recordRecent(input, route);
  save();
}

var WATCH_KINDS = { ytvideo: 1, tiktok: 1, dmvideo: 1, vimeo: 1, bskypost: 1 };
function recordRecent(input, route) {
  if (!route || !WATCH_KINDS[route.kind] || input === 'ojbs://home') return;
  state.recent = state.recent.filter(function (r) { return r.input !== input; });
  state.recent.unshift({ input: input, title: titleFor(route, input), kind: route.kind, at: Date.now() });
  if (state.recent.length > MAX_RECENT) state.recent.length = MAX_RECENT;
}
function pushHistory(input, route) {
  if (input === 'ojbs://home') return;
  var last = state.history[0];
  if (last && last.input === input && Date.now() - last.at < 8000) return;
  state.history.unshift({ input: input, title: titleFor(route, input), at: Date.now() });
  if (state.history.length > MAX_HISTORY) state.history.length = MAX_HISTORY;
}

function titleFor(route, fallback) {
  if (!route) return fallback || 'Untitled';
  switch (route.kind) {
    case 'home': return 'New tab';
    case 'search': return 'Search: ' + route.q;
    case 'ytsearch': return 'YouTube: ' + route.q;
    case 'ytch': return 'YouTube channel · ' + route.channel;
    case 'shorts': return 'Shorts' + (route.q ? ': ' + route.q : '');
    case 'playlist': return 'Playlist';
    case 'ttuser': return '@' + (route.user || '') + ' · TikTok';
    case 'discover': return 'YouTube · Discover';
    case 'instagram': return 'Instagram · not available anonymously';
    case 'ytvideo': return 'YouTube · ' + route.id;
    case 'ytchannel': return 'YouTube channel · ' + route.channel;
    case 'tiktok': return 'TikTok · ' + route.id;
    case 'facebook': return 'Facebook · ' + (route.target || '').replace('https://www.facebook.com/', '');
    case 'reddit': return 'r/' + route.sub;
    case 'oembed': return 'Post · ' + host(route.url || '');
    case 'bskyhome': return 'Bluesky · Discover';
    case 'bskysearch': return 'Bluesky: ' + route.q;
    case 'bskyprofile': return '@' + route.handle + ' · Bluesky';
    case 'bskypost': return '@' + route.handle + ' · Bluesky post';
    case 'mastohome': return 'Mastodon · Discover';
    case 'mastotag': return '#' + route.tag + ' · Mastodon';
    case 'mastoacct': return '@' + route.acct + ' · Mastodon';
    case 'tumblrhome': return 'Tumblr · Discover';
    case 'tumblrsearch': return '#' + route.tag + ' · Tumblr';
    case 'tumblrblog': return route.blog + ' · Tumblr';
    case 'dmhome': return 'Dailymotion · Discover';
    case 'dmsearch': return 'Dailymotion: ' + route.q;
    case 'dmvideo': return 'Dailymotion · ' + route.id;
    case 'vimeo': return 'Vimeo · video';
    case 'platforms': return 'Platforms · measured';
    case 'blocked': return host(route.url || '') || 'Open externally';
    default: return fallback || 'Untitled';
  }
}

/* ------------------------------------------------------------- rendering */

var viewport, tabsEl, addressEl, backBtn, forwardBtn, bookmarkBtn, panelEl, panelBody;

function renderTabs() {
  tabsEl.textContent = '';
  state.tabs.forEach(function (tab) {
    var dot = el('span', { class: 'tab-favicon' });
    var color = tab.platform && PLATFORMS[tab.platform] ? PLATFORMS[tab.platform].color : 'var(--text-faint)';
    dot.style.background = color;

    var close = el('button', {
      class: 'tab-close',
      'aria-label': 'Close tab',
      onclick: function (ev) { ev.stopPropagation(); closeTab(tab.id); }
    }, icon('M5 5l10 10M15 5L5 15'));

    var node = el('div', {
      class: 'tab' + (tab.id === state.activeId ? ' is-active' : ''),
      role: 'tab',
      tabindex: '0',
      'aria-selected': tab.id === state.activeId ? 'true' : 'false',
      onclick: function () { state.activeId = tab.id; renderTabs(); renderActive(true); save(); },
      onkeydown: function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); state.activeId = tab.id; renderTabs(); renderActive(true); } }
    }, dot, el('span', { class: 'tab-label', text: tab.title }), close);

    tabsEl.appendChild(node);
  });
}

// Which platform skin a route belongs to. Each skin restyles the accent,
// the result cards and the player frame so the app reads as that platform.
var APP_OF = {
  discover: 'youtube',
  ytsearch: 'youtube',
  ytvideo: 'youtube',
  ytchannel: 'youtube',
  ytch: 'youtube',
  shorts: 'youtube',
  playlist: 'youtube',
  tiktok: 'tiktok',
  ttuser: 'tiktok',
  reddit: 'reddit',
  oembed: 'neutral',
  blocked: 'neutral',
  facebook: 'facebook',
  instagram: 'instagram',
  search: 'neutral',
  bskyhome: 'bluesky',
  bskysearch: 'bluesky',
  bskyprofile: 'bluesky',
  bskypost: 'bluesky',
  mastohome: 'mastodon',
  mastotag: 'mastodon',
  mastoacct: 'mastodon',
  tumblrhome: 'tumblr',
  tumblrsearch: 'tumblr',
  tumblrblog: 'tumblr',
  dmhome: 'dailymotion',
  dmsearch: 'dailymotion',
  dmvideo: 'dailymotion',
  vimeo: 'vimeo',
  platforms: 'ojbs',
  home: 'ojbs'
};

// The "ojbs://" badge is decoration for an empty address bar. Once the field
// holds a value the badge would read as a duplicated scheme, so it steps aside.
function syncScheme() {
  var badge = document.getElementById('omni-scheme');
  if (badge) badge.style.display = addressEl.value ? 'none' : '';
}

// Keeps the real URL in step with the route on screen. pushState is used
// rather than assigning location.hash because assigning it fires hashchange,
// which would loop straight back into navigation. The browser's own back and
// forward buttons then work, and a copied URL opens the same page.
function syncAddress(input) {
  var target = (input === 'ojbs://home') ? (location.pathname + location.search) : ('#' + input);
  if (location.hash === (input === 'ojbs://home' ? '' : '#' + input)) return;
  try {
    history.pushState(null, '', target);
  } catch (err) {
    /* A blocked History API leaves the app usable; only the URL stops tracking. */
  }
}

function renderActive(showSpinner) {
  var tab = activeTab();
  if (!tab) return;

  backBtn.disabled = tab.index <= 0;
  forwardBtn.disabled = tab.index >= tab.stack.length - 1;

  var url = routeToInput(tab.route);
  if (document.activeElement !== addressEl) {
    addressEl.value = url === 'ojbs://home' ? '' : url;
    syncScheme();
  }
  syncAddress(url);

  // Provisional title from the route immediately, so a tab never keeps the
  // previous page's label while a slower renderer is still fetching.
  tab.title = titleFor(tab.route, tab.input);
  renderTabs();

  var saved = state.bookmarks.some(function (b) { return b.input === tab.input; });
  bookmarkBtn.classList.toggle('is-on', saved);
  bookmarkBtn.title = saved ? 'Remove bookmark' : 'Bookmark this page';

  viewport.textContent = '';
  if (showSpinner) {
    var wrap = el('div');
    wrap.appendChild(el('div', { class: 'spinner' }));
    viewport.appendChild(wrap);
  }

  var route = tab.route || { kind: 'home' };
  document.body.setAttribute('data-app', APP_OF[route.kind] || 'ojbs');
  var render = RENDERERS[route.kind] || RENDERERS.home;
  var result;
  try {
    result = render(route, tab);
  } catch (err) {
    result = Promise.resolve(renderError(err));
  }
  Promise.resolve(result).then(function (node) {
    var current = activeTab();
    if (!current || current.id !== tab.id) return;
    viewport.textContent = '';
    viewport.appendChild(node);
    viewport.scrollTop = 0;
    var t = node.getAttribute('data-title');
    if (t) { tab.title = t; renderTabs(); save(); }
  }).catch(function (err) {
    viewport.textContent = '';
    viewport.appendChild(renderError(err));
  });
}

function renderError(err) {
  return page([
    el('div', { class: 'notice blocked' },
      el('h3', { text: 'Something went wrong rendering this view' }),
      el('p', { text: String(err && err.message ? err.message : err) }))
  ]);
}

function page(children, narrow) {
  var p = el('div', { class: 'page' + (narrow ? ' narrow' : '') });
  children.forEach(function (c) { if (c) p.appendChild(c); });
  return p;
}

function notice(kind, title, body, actions) {
  var box = el('div', { class: 'notice ' + kind }, el('h3', { text: title }), el('p', { text: body }));
  if (actions && actions.length) {
    var row = el('div', { class: 'actions' });
    actions.forEach(function (a) { row.appendChild(a); });
    box.appendChild(row);
  }
  return box;
}

function externalBtn(url, label) {
  return el('a', {
    class: 'btn primary',
    href: url,
    target: '_blank',
    rel: 'noopener noreferrer nofollow',
    text: label || 'Open on the platform'
  });
}

function copyBtn(url) {
  return el('button', {
    class: 'btn',
    text: 'Copy link',
    onclick: function () {
      if (navigator.clipboard) {
        navigator.clipboard.writeText(url).then(function () { toast('Link copied'); },
          function () { toast('Copy blocked by the browser'); });
      } else { toast('Clipboard is unavailable'); }
    }
  });
}

function apiGet(path) {
  return fetch(path, { headers: { 'Accept': 'application/json' }, credentials: 'omit' })
    .then(function (res) {
      return res.json().catch(function () { return { ok: false, error: 'HTTP ' + res.status }; })
        .then(function (body) {
          if (!res.ok || body.ok === false) {
            var err = new Error(body.error || ('Request failed with HTTP ' + res.status));
            err.status = res.status;
            err.upstream = body.upstreamStatus;
            throw err;
          }
          return body;
        });
    });
}

/* ------------------------------------------------------------- renderers */

var RENDERERS = {};

/* --- home ---------------------------------------------------------- */

RENDERERS.home = function () {
  var hero = el('section', { class: 'hero' },
    el('h1', { text: 'Browse the public web of social media. No account.' }),
    el('p', { class: 'lede', text: 'OJBS wraps the parts of each platform that are genuinely reachable without signing in. Where a platform refuses to be embedded, you get the public metadata plus a clean hand-off instead of a login wall.' }),
    el('div', { class: 'hero-actions' },
      el('button', {
        class: 'btn',
        type: 'button',
        text: 'See what works, measured',
        onclick: function () { navigate('ojbs://platforms'); }
      }))
  );

  var cards = Object.keys(PLATFORMS).map(function (key) {
    var p = PLATFORMS[key];
    var dot = el('span', { class: 'chip-dot' });
    dot.style.background = p.color;
    return el('button', {
      class: 'card',
      onclick: function () {
        var probes = {
          youtube: 'ojbs://ytc/UC_x5XG1OV2P6uZZ5FSM9Ttw',
          tiktok: 'ojbs://tt/6718335390845095173',
          facebook: 'ojbs://fb/' + encodeURIComponent('https://www.facebook.com/nasa'),
          reddit: 'ojbs://rd/popular?sort=hot',
          instagram: 'https://www.instagram.com/',
          x: 'https://x.com/',
          pinterest: 'https://www.pinterest.com/',
          bluesky: 'ojbs://bsky',
          mastodon: 'ojbs://masto',
          tumblr: 'ojbs://tumblr',
          dailymotion: 'ojbs://dm',
          vimeo: 'ojbs://platforms',
          threads: 'ojbs://platforms'
        };
        navigate(probes[key] || p.home);
      }
    },
      el('div', { class: 'card-title' }, dot, p.name),
      el('div', { class: 'card-sub', text: CAPABILITY_LABEL[key] || '' })
    );
  });

  var quick = el('div', { class: 'grid platforms' }, cards);

  var form = el('form', {
    class: 'field',
    onsubmit: function (ev) { ev.preventDefault(); open(VALUE); }
  });
  var input = el('input', { type: 'text', placeholder: 'r/technology', 'aria-label': 'Jump to a subreddit or channel' });
  form.appendChild(input);
  form.appendChild(el('button', { class: 'btn', type: 'submit', text: 'Open' }));

  var VALUE = '';
  input.addEventListener('input', function () { VALUE = input.value; });

  var recentBlock = null;
  if (state.recent.length) {
    var recentList = el('div', { class: 'recent-list' });
    state.recent.slice(0, 8).forEach(function (entry) {
      recentList.appendChild(el('button', {
        class: 'recent-item',
        type: 'button',
        onclick: function () { open(entry.input); }
      },
        el('span', { class: 'recent-title', text: entry.title }),
        el('span', { class: 'recent-sub', text: entry.input + ' \u00b7 ' + timeAgo(new Date(entry.at).toISOString()) })));
    });
    recentBlock = el('section', { class: 'recent-block' },
      el('h2', { text: 'Recently watched' }),
      recentList,
      el('button', {
        class: 'chip',
        type: 'button',
        text: 'Clear',
        onclick: function () { state.recent = []; save(); renderActive(true); }
      }));
  }
  return page([
    hero,
    recentBlock,
    el('h2', { text: 'Platforms' }),
    quick,
    el('div', { class: 'notice partial' },
      el('h3', { text: 'How this actually works' }),
      el('p', { text: 'Embedding was measured live, not assumed. YouTube videos, YouTube Shorts, TikTok videos, and Facebook video/page plugins send no X-Frame-Options and no frame-ancestors directive, so they render inside the tab. Instagram, X, Reddit, and Pinterest send DENY or SAMEORIGIN, so the tab shows their public metadata and hands off to the original page.' }),
      el('p', { text: 'No authentication, CAPTCHA, paywall, or access control is bypassed anywhere in this app.' })),
    el('h2', { text: 'Jump straight to something' }),
    form
  ]);
};

var CAPABILITY_LABEL = {
  youtube: 'Video + Shorts embed · channel feeds',
  tiktok: 'Video embed via official player',
  instagram: 'Metadata only · embedding blocked',
  facebook: 'Video + page plugin embed',
  x: 'Metadata only · embedding blocked',
  reddit: 'Public feed + metadata',
  pinterest: 'Metadata only · embedding blocked',
  bluesky: 'Search, people, profiles, feeds',
  mastodon: 'Tag timelines + accounts',
  tumblr: 'Tag search + blog RSS',
  dailymotion: 'Search + channels · HLS only',
  vimeo: 'oEmbed metadata only',
  threads: 'Unsupported · JS shell only'
};

/* --- youtube video -------------------------------------------------- */

RENDERERS.ytvideo = function (route) {
  var id = route.id;
  if (!/^[A-Za-z0-9_\-]{6,32}$/.test(id)) {
    return page([notice('blocked', 'That is not a valid video ID', 'YouTube IDs are 11 characters of letters, digits, hyphens, and underscores.')]);
  }

  var root = el('div');
  root.setAttribute('data-title', 'YouTube · ' + id);

  var bar = el('div', { class: 'frame-bar' },
    el('span', { class: 'badge', text: 'Embedded' }),
    el('span', { text: 'youtube.com · privacy-enhanced mode' }),
    el('a', { href: 'https://www.youtube.com/watch?v=' + id, target: '_blank', rel: 'noopener noreferrer nofollow', text: 'Open on YouTube' })
  );

  var iframe = document.createElement('iframe');
  iframe.className = 'embed';
  iframe.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(id) + '?rel=0&modestbranding=1';
  iframe.title = 'YouTube video player';
  iframe.allow = 'accelerometer; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen';
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  iframe.loading = 'eager';

  var wrap = el('div', { class: 'frame-wrap' }, bar, iframe);
  // Watch page: player on the left, related column on the right on desktop,
  // stacked vertically on narrow screens.
  var stage = el('div', { class: 'yt-watch' },
    el('div', { class: 'yt-watch-main' }, wrap),
    el('aside', { class: 'yt-watch-side' }));
  root.appendChild(stage);
  var side = stage.lastChild;

  apiGet('/api/oembed?url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))
    .then(function (meta) {
      if (meta.title) {
        bar.children[1].textContent = meta.author ? meta.author + ' · youtube.com' : 'youtube.com';
        var t = activeTab();
        if (t) { t.title = (meta.author ? meta.author : 'YouTube') + ' · ' + meta.title.slice(0, 20); renderTabs(); }
        root.setAttribute('data-title', meta.title);
      }
    })
    .catch(function () { /* embed still works without metadata */ });

  // Related shelf, same source YouTube's own watch page uses.
  var relHost = el('div', { class: 'vt-related' });
  side.appendChild(relHost);
  relHost.appendChild(loadingBlock('Loading related videos\u2026'));
  apiGet('/api/yt/related?id=' + encodeURIComponent(id))
    .then(function (data) {
      relHost.textContent = '';
      var items = (data.items || []).filter(function (item) { return item.id !== id; });
      if (!items.length) { relHost.remove(); return; }
      relHost.appendChild(sectionHead('Up next', 'Related videos'));
      relHost.appendChild(videoGrid(items.slice(0, 12)));
    })
    .catch(function () { relHost.remove(); });

  return ytWrap(root, 'discover');
};

/* --- tiktok video --------------------------------------------------- */

RENDERERS.tiktok = function (route) {
  var id = route.id;
  if (!/^[0-9]{6,25}$/.test(id)) {
    return page([notice('blocked', 'That is not a valid TikTok video ID', 'TikTok video IDs are numeric. Paste a full video URL and it will be extracted.')]);
  }

  var bar = el('div', { class: 'frame-bar' },
    el('span', { class: 'badge', text: 'Embedded' }),
    el('span', { text: 'tiktok.com · official player' }),
    el('a', { href: 'https://www.tiktok.com/@i/video/' + id, target: '_blank', rel: 'noopener noreferrer nofollow', text: 'Open on TikTok' })
  );

  var iframe = document.createElement('iframe');
  iframe.className = 'embed';
  iframe.src = 'https://www.tiktok.com/player/v1/' + encodeURIComponent(id) + '?autoplay=0&loop=0';
  iframe.title = 'TikTok video player';
  iframe.allow = 'encrypted-media; fullscreen; picture-in-picture';
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');

  var root = el('div', { class: 'frame-wrap' }, bar, iframe);
  return root;
};

/* --- facebook plugin ------------------------------------------------ */

RENDERERS.facebook = function (route) {
  var target = route.target || '';
  if (target.indexOf('https://www.facebook.com/') !== 0) {
    return page([notice('blocked', 'Provide a full Facebook page or video URL', 'The plugin needs a canonical facebook.com URL.')]);
  }

  var encoded = encodeURIComponent(target);
  var isVideo = /\/videos\/|\/watch\/|v=/.test(target);

  var bar = el('div', { class: 'frame-bar' },
    el('span', { class: 'badge', text: 'Embedded' }),
    el('span', { text: 'facebook.com · official plugin' }),
    el('a', { href: target, target: '_blank', rel: 'noopener noreferrer nofollow', text: 'Open on Facebook' })
  );

  var iframe = document.createElement('iframe');
  iframe.className = 'embed';
  iframe.src = isVideo
    ? 'https://www.facebook.com/plugins/video.php?href=' + encoded + '&show_text=false'
    : 'https://www.facebook.com/plugins/page.php?href=' + encoded + '&tabs=timeline&small_header=true&adapt_container_width=true&hide_cover=false';
  iframe.title = 'Facebook plugin';
  iframe.allow = 'encrypted-media; fullscreen; picture-in-picture';
  iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
  iframe.style.background = '#fff';

  return el('div', { class: 'frame-wrap' }, bar, iframe);
};

/* --- reddit feed ---------------------------------------------------- */

RENDERERS.reddit = function (route) {
  var sub = route.sub || 'popular';
  var sort = route.sort || 'hot';

  var sortSelect = el('select', { 'aria-label': 'Sort order' },
    ['hot', 'new', 'top', 'rising'].map(function (s) {
      var o = el('option', { value: s, text: s });
      if (s === sort) o.selected = true;
      return o;
    })
  );
  sortSelect.addEventListener('change', function () {
    navigate('ojbs://rd/' + encodeURIComponent(sub) + '?sort=' + sortSelect.value);
  });

  var root = el('div');
  root.appendChild(page([
    el('h1', { text: 'r/' + sub }),
    el('div', { class: 'field' }, sortSelect,
      el('a', { class: 'btn', href: 'https://www.reddit.com/r/' + encodeURIComponent(sub) + '/', target: '_blank', rel: 'noopener noreferrer nofollow', text: 'Open on Reddit' })),
    el('div', { class: 'spinner' })
  ], false));

  var container = root.firstChild;

  var load = apiGet('/api/reddit?sub=' + encodeURIComponent(sub) + '&sort=' + encodeURIComponent(sort) + '&limit=40')
    .catch(function (primaryError) {
      return apiGet('/api/feed?type=reddit&sub=' + encodeURIComponent(sub) + '&sort=' + encodeURIComponent(sort))
        .catch(function () { throw primaryError; });
    });

  load.then(function (doc) {
    var spinner = container.querySelector('.spinner');
    if (spinner) spinner.remove();
    var items = (doc.items || []).filter(function (i) { return i.title; });
    if (!items.length) {
      container.appendChild(notice('partial', 'No items came back', 'The feed returned an empty document. Reddit throttles anonymous readers per source address.'));
      return;
    }
    container.appendChild(el('p', { class: 'muted', text: items.length + ' posts · refreshed ' + new Date().toLocaleTimeString() }));
    container.appendChild(el('div', { class: 'grid results' }, items.map(redditCard)));
    container.appendChild(notice('ok', 'Read-only view', 'This list is Reddit public data. Voting, commenting, and saving need a Reddit account and are deliberately not implemented here.'));
  }).catch(function (err) {
    var spinner = container.querySelector('.spinner');
    if (spinner) spinner.remove();
    container.appendChild(notice('blocked', 'Reddit refused the anonymous request',
      'Upstream said: ' + err.message + (err.upstream ? ' (HTTP ' + err.upstream + ')' : '') +
      '. Reddit rate-limits anonymous JSON and RSS per source IP address, which is common on shared hosting.',
      [externalBtn('https://www.reddit.com/r/' + encodeURIComponent(sub) + '/', 'Read r/' + sub + ' on Reddit')]));
  });

  return root;
};

function redditCard(item) {
  var body = el('div', { class: 'result-body' },
    el('div', { class: 'result-title', text: item.title }),
    el('div', { class: 'result-meta' },
      el('span', { text: 'u/' + (item.author || 'unknown') }),
      item.score !== undefined ? el('span', { text: item.score + ' points' }) : null,
      item.comments !== undefined ? el('span', { text: item.comments + ' comments' }) : null,
      el('span', { text: timeAgo(item.published) })
    )
  );

  var thumb = null;
  if (item.thumbnail) {
    thumb = el('img', { class: 'result-thumb', src: item.thumbnail, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    thumb.addEventListener('error', function () { thumb.replaceWith(placeholderThumb()); });
  } else {
    thumb = placeholderThumb();
  }

  return el('a', {
    class: 'result',
    href: item.link || ('https://www.reddit.com/r/' + item.subreddit),
    target: '_blank',
    rel: 'noopener noreferrer nofollow'
  }, thumb, body);
}

function placeholderThumb() {
  return el('div', { class: 'result-thumb placeholder', text: 'no preview' });
}

/* --- youtube channel feed ------------------------------------------- */

RENDERERS.ytchannel = function (route) {
  var channel = route.channel || '';
  var root = el('div');

  if (/^UC[A-Za-z0-9_\-]{20,24}$/.test(channel)) {
    renderChannelFeed(root, channel, channel);
  } else {
    root.appendChild(page([
      el('h1', { text: 'Resolving ' + channel }),
      el('div', { class: 'spinner' })
    ]));
    apiGet('/api/channel?handle=' + encodeURIComponent(channel))
      .then(function (res) {
        root.textContent = '';
        renderChannelFeed(root, res.channelId, channel);
      })
      .catch(function (err) {
        root.textContent = '';
        root.appendChild(page([
          el('h1', { text: 'Could not resolve that channel' }),
          notice('blocked', err.message, 'Paste the channel ID directly (it starts with UC) instead of the handle.', [
            externalBtn('https://www.youtube.com/' + channel.replace(/^@?/, '@'), 'Open the channel on YouTube')
          ])
        ]));
      });
  }
  return root;
};

function renderChannelFeed(root, channelId, label) {
  var container = page([
    el('h1', { text: 'Channel feed' }),
    el('p', { class: 'muted', text: channelId }),
    el('div', { class: 'actions' },
      el('a', { class: 'btn', href: 'https://www.youtube.com/channel/' + channelId, target: '_blank', rel: 'noopener noreferrer nofollow', text: 'Open on YouTube' })),
    el('div', { class: 'spinner' })
  ], false);
  root.appendChild(container);

  apiGet('/api/feed?type=youtube&channel=' + encodeURIComponent(channelId))
    .then(function (doc) {
      var spinner = container.querySelector('.spinner');
      if (spinner) spinner.remove();
      var items = (doc.items || []).filter(function (i) { return i.videoId; });
      container.appendChild(el('p', { class: 'muted', text: items.length + ' recent uploads · ' + (doc.title || '') }));
      container.appendChild(el('div', { class: 'grid results' }, items.map(function (item) {
        return el('a', {
          class: 'result',
          href: 'ojbs://yt/' + item.videoId,
          onclick: function (ev) { ev.preventDefault(); navigate('ojbs://yt/' + item.videoId); }
        },
          item.thumbnail
            ? el('img', { class: 'result-thumb', src: item.thumbnail, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
            : placeholderThumb(),
          el('div', { class: 'result-body' },
            el('div', { class: 'result-title', text: item.title }),
            el('div', { class: 'result-meta' },
              el('span', { text: item.author || 'YouTube' }),
              el('span', { text: timeAgo(item.published) })))
        );
      })));
    })
    .catch(function (err) {
      var spinner = container.querySelector('.spinner');
      if (spinner) spinner.remove();
      container.appendChild(notice('blocked', 'YouTube did not return the feed', err.message, [
        externalBtn('https://www.youtube.com/channel/' + channelId, 'Open on YouTube')
      ]));
    });
}

/* --- generic oEmbed metadata card ----------------------------------- */

RENDERERS.oembed = function (route) {
  var url = route.url || '';
  var platform = route.platform || detectPlatform(url) || 'this platform';
  var label = PLATFORMS[platform] ? PLATFORMS[platform].name : platform;

  var container = page([
    el('h1', { text: label + ' post' }),
    el('p', { class: 'muted', text: url }),
    el('div', { class: 'spinner' })
  ], true);

  apiGet('/api/oembed?url=' + encodeURIComponent(url))
    .then(function (meta) {
      container.textContent = '';
      var block = el('div', { class: 'notice partial' },
        el('h3', { text: label + ' will not render inside another site' }),
        el('p', { text: 'Measured live: this domain sends X-Frame-Options: DENY or SAMEORIGIN (or a CSP frame-ancestors restriction). Embedding it would require stripping that header server-side, which violates the platform terms and is not something OJBS does.' }),
        el('p', { text: 'What you get instead is the real public metadata the platform publishes through oEmbed, plus a direct hand-off.' })
      );

      var parts = [el('h1', { text: meta.title || label + ' post' })];
      if (meta.author) parts.push(el('p', { text: 'by ' + meta.author }));
      if (meta.thumbnail) {
        parts.push(el('img', { class: 'result-thumb', src: meta.thumbnail, alt: '', referrerpolicy: 'no-referrer', style: 'max-width:520px;border-radius:12px;border:1px solid var(--line)' }));
      }
      parts.push(block);
      parts.push(el('div', { class: 'actions' },
        externalBtn(url, 'Open on ' + label),
        copyBtn(url)));
      parts.forEach(function (p) { container.appendChild(p); });
      container.setAttribute('data-title', meta.title || label + ' post');
    })
    .catch(function (err) {
      container.textContent = '';
      container.appendChild(el('h1', { text: label + ' post' }));
      container.appendChild(notice('blocked', 'No public metadata available',
        'Upstream said: ' + err.message + (err.upstream ? ' (HTTP ' + err.upstream + ')' : '') +
        '. The post may be private, deleted, or the platform has retired anonymous oEmbed.',
        [externalBtn(url, 'Open on ' + label), copyBtn(url)]));
    });

  return container;
};

/* --- blocked / external --------------------------------------------- */

RENDERERS.blocked = function (route) {
  var url = route.url || '';
  var platform = route.platform || detectPlatform(url);
  var label = platform && PLATFORMS[platform] ? PLATFORMS[platform].name : (host(url) || 'that site');

  var reason = platform === 'instagram'
    ? 'Instagram sends X-Frame-Options: DENY on both the main site and the /embed/ paths. There is no anonymous API for feed or profile data since the Basic Display API was withdrawn for new apps.'
    : platform === 'x'
      ? 'X sends X-Frame-Options: SAMEORIGIN plus a frame-ancestors allowlist that names only x.com. Anonymous reads would need the paid API tier.'
      : platform === 'pinterest'
        ? 'Pinterest sends X-Frame-Options: SAMEORIGIN and a CSP frame-ancestors restriction naming only pinterest.com.'
        : platform === 'reddit'
          ? 'Reddit sends X-Frame-Options: SAMEORIGIN. The public JSON and RSS endpoints are also rate limited per source address.'
          : platform === 'youtube'
            ? 'YouTube sends X-Frame-Options: SAMEORIGIN on the main site. Only the /embed/ player path is framable, which OJBS uses for videos.'
            : 'This site sends framing restrictions or is not a recognised platform.';

  return page([
    el('h1', { text: label + ' will not load inside a frame' }),
    notice('blocked', 'Why', reason),
    el('p', { class: 'muted', text: url }),
    el('div', { class: 'actions' }, externalBtn(url, 'Open ' + label + ' in a new tab'), copyBtn(url))
  ], true);
};

/* ------------------------------------------------------- platform apps */

/* Shared pieces: every platform app is built from these, then restyled by the
   data-app attribute on <body>, so the shell stays one code path. */

function thumbImg(item) {
  if (!item || !item.thumbnail) return placeholderThumb();
  var img = el('img', { class: 'vt-thumb', src: item.thumbnail, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
  img.addEventListener('error', function () { img.replaceWith(placeholderThumb()); });
  return img;
}

function videoCard(item) {
  var meta = el('div', { class: 'vt-meta' });
  if (item.channel) meta.appendChild(el('span', { class: 'vt-channel', text: item.channel }));
  var bits = [];
  if (item.views) bits.push(item.views);
  if (item.published) bits.push(item.published);
  if (bits.length) meta.appendChild(el('span', { class: 'vt-sub', text: bits.join(' \u00b7 ') }));

  var frame = el('div', { class: 'vt-thumbwrap' }, thumbImg(item));
  if (item.length) frame.appendChild(el('span', { class: 'vt-len', text: item.length }));

  var body = el('div', { class: 'vt-body' }, el('div', { class: 'vt-row' }));
  var row = body.firstChild;

  if (item.channel) {
    row.appendChild(el('div', { class: 'vt-avatar', text: item.channel.replace(/^@/, '').slice(0, 1).toUpperCase() }));
  }

  var textCol = el('div', { class: 'vt-textcol' }, el('div', { class: 'vt-title', text: item.title }), meta);
  row.appendChild(textCol);

  return el('a', {
    class: 'vt-card',
    href: 'ojbs://yt/' + item.id,
    onclick: function (ev) { ev.preventDefault(); navigate('ojbs://yt/' + item.id); }
  }, frame, body);
}

function videoGrid(items) {
  var grid = el('div', { class: 'vt-grid' });
  items.forEach(function (item) { grid.appendChild(videoCard(item)); });
  return grid;
}

function sectionHead(title, sub) {
  return el('div', { class: 'vt-head' },
    el('h2', { text: title }),
    sub ? el('span', { class: 'vt-head-sub', text: sub }) : null);
}

function loadingBlock(label) {
  return el('div', { class: 'vt-loading' },
    el('div', { class: 'spinner' }),
    el('p', { class: 'muted', text: label || 'Loading\u2026' }));
}

function emptyBlock(title, body) {
  return el('div', { class: 'notice partial' }, el('h3', { text: title }), el('p', { text: body }));
}

function failBlock(err, what) {
  return el('div', { class: 'notice blocked' },
    el('h3', { text: what || 'Could not load that' }),
    el('p', { text: String(err && err.message ? err.message : err) }),
    err && err.upstream ? el('p', { class: 'vt-upstream', text: 'Upstream said: HTTP ' + err.upstream }) : null);
}

function attachSuggestions(input, form) {
  var box = el('div', { class: 'vt-suggest', hidden: true });
  form.appendChild(box);
  var timer = null;
  function hide() { box.hidden = true; box.textContent = ''; }
  input.addEventListener('input', function () {
    var value = input.value.trim();
    if (timer) clearTimeout(timer);
    if (value.length < 2) { hide(); return; }
    timer = setTimeout(function () {
      apiGet('/api/yt/suggest?q=' + encodeURIComponent(value)).then(function (data) {
        var items = data.items || [];
        if (!items.length || input.value.trim() !== value) { hide(); return; }
        box.textContent = '';
        items.forEach(function (text) {
          box.appendChild(el('button', {
            class: 'vt-suggest-item',
            type: 'button',
            text: text,
            onclick: function () {
              input.value = text;
              hide();
              form.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true }));
            }
          }));
        });
        box.hidden = false;
      }).catch(hide);
    }, 180);
  });
  input.addEventListener('blur', function () { setTimeout(hide, 150); });
  return box;
}

function appSearchBar(placeholder, onSearch, chips, suggest) {
  var input = el('input', { class: 'vt-search-input', type: 'search', placeholder: placeholder, 'aria-label': placeholder });
  var form = el('form', { class: 'vt-search' }, input, el('button', { class: 'vt-search-go', type: 'submit', text: 'Search' }));
  form.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var value = input.value.trim();
    if (value) onSearch(value);
  });
  if (suggest) attachSuggestions(input, form);
  if (!chips || !chips.length) return form;
  var row = el('div', { class: 'vt-chips' });
  chips.forEach(function (chip) {
    row.appendChild(el('button', {
      class: 'vt-chip',
      type: 'button',
      text: chip.label,
      onclick: function () { onSearch(chip.value || chip.label); }
    }));
  });
  return el('div', { class: 'vt-searchwrap' }, form, row);
}

/* --- YouTube: discover (home) -------------------------------------- */

RENDERERS.discover = function () {
  var root = el('div', { class: 'vt-app vt-youtube' });
  root.setAttribute('data-title', 'YouTube \u00b7 Discover');
  root.appendChild(appSearchBar('Search YouTube', function (value) {
    navigate('ojbs://yts/' + encodeURIComponent(value));
  }, [
    { label: 'Music' }, { label: 'Gaming' }, { label: 'Documentary' },
    { label: 'Cooking' }, { label: 'Shorts', value: 'shorts' }
  ], true));
  root.appendChild(el('nav', { class: 'vt-nav' },
    navLink('Discover', 'ojbs://yt'),
    navLink('Shorts', 'ojbs://shorts'),
    navLink('Search', 'ojbs://search?q=music')));
  root.appendChild(sectionHead('Discover', 'Public videos across popular subjects'));
  root.appendChild(el('p', { class: 'vt-note', text: 'YouTube serves no personalised home feed to a signed-out session, so this is fresh public video gathered from topic searches rather than a "For you" feed.' }));

  var host = el('div');
  root.appendChild(host);
  host.appendChild(loadingBlock('Gathering videos\u2026'));

  apiGet('/api/yt/discover').then(function (data) {
    host.textContent = '';
    var items = data.items || [];
    if (!items.length) { host.appendChild(emptyBlock('Nothing came back', 'YouTube returned no videos for the discover topics.')); return; }
    host.appendChild(videoGrid(items));
  }).catch(function (err) {
    host.textContent = '';
    host.appendChild(failBlock(err, 'Discover is unavailable'));
  });
  return ytWrap(root, 'discover');
};

/* YouTube's own furniture: a left rail of destinations around whatever page is
   open. Wrapping each renderer keeps the rail in one place instead of six. */
var YT_RAIL = [
  { label: 'Discover', input: 'ojbs://yt', key: 'discover' },
  { label: 'Shorts', input: 'ojbs://shorts', key: 'shorts' },
  { label: 'Search', input: 'ojbs://search?q=', key: 'search' }
];
var YT_RAIL_CHANNELS = ['@GoogleDevelopers', '@NASA', '@NatGeo', '@Vox'];

function ytWrap(root, active) {
  var shell = el('div', { class: 'yt-shell' });
  var title = root.getAttribute('data-title');
  if (title) shell.setAttribute('data-title', title);

  var rail = el('aside', { class: 'yt-rail' });
  rail.appendChild(el('div', { class: 'yt-rail-brand', text: 'YouTube' }));

  YT_RAIL.forEach(function (item) {
    rail.appendChild(el('a', {
      class: 'yt-rail-link' + (item.key === active ? ' is-active' : ''),
      href: item.input,
      onclick: function (ev) { ev.preventDefault(); navigate(item.input); },
      text: item.label
    }));
  });

  rail.appendChild(el('div', { class: 'yt-rail-label', text: 'Channels' }));
  YT_RAIL_CHANNELS.forEach(function (handle) {
    rail.appendChild(el('a', {
      class: 'yt-rail-link yt-rail-sub',
      href: 'ojbs://ytch/' + encodeURIComponent(handle),
      onclick: function (ev) { ev.preventDefault(); navigate('ojbs://ytch/' + encodeURIComponent(handle)); },
      text: handle
    }));
  });

  shell.appendChild(rail);
  shell.appendChild(el('div', { class: 'yt-main' }, root));
  return shell;
}

function navLink(label, target) {
  return el('a', {
    class: 'vt-navlink',
    href: target,
    onclick: function (ev) { ev.preventDefault(); navigate(target); },
    text: label
  });
}

/* --- YouTube: search ------------------------------------------------ */

RENDERERS.ytsearch = function (route) {
  var q = (route.q || '').trim();
  var root = el('div', { class: 'vt-app vt-youtube' });
  root.setAttribute('data-title', 'YouTube: ' + q);
  root.appendChild(appSearchBar('Search YouTube', function (value) {
    navigate('ojbs://yts/' + encodeURIComponent(value));
  }, true));
  root.appendChild(sectionHead('Results', q));

  var host = el('div');
  root.appendChild(host);
  host.appendChild(loadingBlock('Searching YouTube\u2026'));

  apiGet('/api/yt/search?q=' + encodeURIComponent(q)).then(function (data) {
    host.textContent = '';
    var items = data.items || [];
    if (!items.length) { host.appendChild(emptyBlock('No results', 'YouTube returned no videos for that query.')); return; }
    host.appendChild(videoGrid(items));
  }).catch(function (err) {
    host.textContent = '';
    host.appendChild(failBlock(err, 'Search failed'));
  });
  return ytWrap(root, 'search');
};

/* --- YouTube: shorts ------------------------------------------------ */

RENDERERS.shorts = function (route) {
  var q = (route.q || '').trim();
  var root = el('div', { class: 'vt-app vt-youtube' });
  root.setAttribute('data-title', 'Shorts' + (q ? ': ' + q : ''));
  root.appendChild(appSearchBar('Search Shorts', function (value) {
    navigate('ojbs://shorts?q=' + encodeURIComponent(value));
  }, true));
  root.appendChild(sectionHead('Shorts', q || 'Popular right now'));

  var feed = el('div', { class: 'vt-shorts' });
  root.appendChild(feed);
  feed.appendChild(loadingBlock('Loading Shorts\u2026'));

  apiGet('/api/yt/shorts' + (q ? '?q=' + encodeURIComponent(q) : '')).then(function (data) {
    feed.textContent = '';
    (data.items || []).slice(0, 12).forEach(function (item) {
      var frame = document.createElement('iframe');
      frame.className = 'vt-short-frame';
      frame.src = 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(item.id) + '?rel=0&modestbranding=1&playsinline=1';
      frame.title = item.title;
      frame.loading = 'lazy';
      frame.setAttribute('allow', 'encrypted-media; picture-in-picture; fullscreen');
      frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
      feed.appendChild(el('div', { class: 'vt-short' }, frame,
        el('div', { class: 'vt-short-cap' },
          el('div', { class: 'vt-short-title', text: item.title }),
          el('a', {
            class: 'vt-short-open',
            href: 'ojbs://yt/' + item.id,
            onclick: function (ev) { ev.preventDefault(); navigate('ojbs://yt/' + item.id); },
            text: 'Open'
          }))));
    });
    if (!feed.children.length) feed.appendChild(emptyBlock('No Shorts', 'YouTube returned nothing.'));
  }).catch(function (err) {
    feed.textContent = '';
    feed.appendChild(failBlock(err, 'Shorts unavailable'));
  });
  return ytWrap(root, 'shorts');
};

/* --- YouTube: channel ----------------------------------------------- */

RENDERERS.ytch = function (route) {
  var channel = (route.channel || '').trim();
  var root = el('div', { class: 'vt-app vt-youtube' });
  root.setAttribute('data-title', 'YouTube channel \u00b7 ' + channel);
  root.appendChild(appSearchBar('Search YouTube', function (value) {
    navigate('ojbs://yts/' + encodeURIComponent(value));
  }, true));

  var host = el('div');
  root.appendChild(host);
  host.appendChild(loadingBlock('Loading channel\u2026'));

  apiGet('/api/yt/channel?c=' + encodeURIComponent(channel)).then(function (data) {
    host.textContent = '';
    host.appendChild(sectionHead(data.title || channel, 'Recent uploads'));
    var items = data.items || [];
    if (!items.length) { host.appendChild(emptyBlock('No public uploads', 'That channel returned no videos.')); return; }
    host.appendChild(videoGrid(items));
  }).catch(function (err) {
    host.textContent = '';
    host.appendChild(failBlock(err, 'Channel unavailable'));
  });
  return ytWrap(root, 'discover');
};

/* --- YouTube: playlist ---------------------------------------------- */

RENDERERS.playlist = function (route) {
  var root = el('div', { class: 'vt-app vt-youtube' });
  root.setAttribute('data-title', 'Playlist');
  root.appendChild(sectionHead('Playlist', route.id));
  var host = el('div');
  root.appendChild(host);
  host.appendChild(loadingBlock('Loading playlist\u2026'));
  apiGet('/api/yt/playlist?id=' + encodeURIComponent(route.id)).then(function (data) {
    host.textContent = '';
    var items = data.items || [];
    if (!items.length) { host.appendChild(emptyBlock('Nothing here', 'That playlist returned no public videos.')); return; }
    host.appendChild(videoGrid(items));
  }).catch(function (err) {
    host.textContent = '';
    host.appendChild(failBlock(err, 'Playlist unavailable'));
  });
  return ytWrap(root, 'discover');
};

/* --- TikTok: creator profile ---------------------------------------- */

RENDERERS.ttuser = function (route) {
  var user = (route.user || '').replace(/^@/, '');
  var root = el('div', { class: 'vt-app vt-tiktok' });
  root.setAttribute('data-title', user ? '@' + user + ' \u00b7 TikTok' : 'TikTok creators');
  root.appendChild(appSearchBar('Open a TikTok creator by @handle', function (value) {
    navigate('ojbs://ttu/' + encodeURIComponent(value.replace(/^@/, '')));
  }));

  if (!user) {
    root.appendChild(sectionHead('TikTok', 'Public creator profiles'));
    root.appendChild(el('p', { class: 'vt-note', text: 'TikTok answers no feed or search request without a session, so OJBS does not invent one. What it can do anonymously is open any public creator and play their videos in-app. The list below is live: recent public videos pulled from several creators\u2019 embed pages, with no session and no invented feed.' }));
    root.appendChild(el('div', { class: 'vt-chips' }, ['natgeo', 'nasa', 'redbull', 'netflix'].map(function (handle) {
      return el('button', {
        class: 'vt-chip',
        type: 'button',
        text: '@' + handle,
        onclick: function () { navigate('ojbs://ttu/' + handle); }
      });
    })));
    var feed = el('div', { class: 'recent-list' });
    root.appendChild(sectionHead('Across creators', 'Newest public videos OJBS can reach'));
    root.appendChild(feed);
    feed.appendChild(loadingBlock('Gathering public videos\u2026'));
    var handles = ['natgeo', 'nasa', 'redbull', 'netflix'];
    Promise.all(handles.map(function (h) {
      return apiGet('/api/tiktok/user?user=' + encodeURIComponent(h)).then(function (d) {
        return { handle: d.user || h, videos: (d.videos || []).slice(0, 3) };
      }).catch(function () { return null; });
    })).then(function (groups) {
      feed.textContent = '';
      var any = false;
      groups.forEach(function (g) {
        if (!g || !g.videos.length) return;
        any = true;
        feed.appendChild(el('div', { class: 'vt-head' }, el('h3', { text: '@' + g.handle })));
        g.videos.forEach(function (v) {
          feed.appendChild(el('button', {
            class: 'recent-item',
            type: 'button',
            onclick: function () { navigate('ojbs://tt/' + v.id); }
          },
            el('span', { class: 'recent-title', text: v.caption ? v.caption.slice(0, 120) : v.id }),
            el('span', { class: 'recent-sub', text: '@' + g.handle + ' \u00b7 ' + v.id })));
        });
      });
      if (!any) {
        feed.appendChild(emptyBlock('No public videos', 'TikTok returned no public videos for these creators right now.'));
      }
    });
    return root;
  }

  var host = el('div');
  root.appendChild(host);
  host.appendChild(loadingBlock('Loading creator\u2026'));

  apiGet('/api/tiktok/user?user=' + encodeURIComponent(user)).then(function (data) {
    host.textContent = '';
    var handle = data.user || user;
    var seen = data.videos || [];

    if (!seen.length) {
      host.appendChild(emptyBlock('No public videos', 'TikTok returned no public videos for this creator.'));
      return;
    }

    // Header built from the fields the creator embed actually carries:
    // nickname, handle, follower/heart/following counts, signature, avatar.
    var avatar = data.avatar || data.thumbnail
      ? el('img', { class: 'tt-avatar', src: data.avatar || data.thumbnail, alt: '', referrerpolicy: 'no-referrer' })
      : el('div', { class: 'tt-avatar', text: (data.nickname || handle).slice(0, 1).toUpperCase() });

    var nameLine = el('div', { class: 'tt-nameline' }, el('h2', { text: data.nickname || ('@' + handle) }));
    if (data.verified) nameLine.appendChild(el('span', { class: 'tt-verified', text: 'Verified' }));

    var stats = el('div', { class: 'tt-stats' });
    function stat(value, label) {
      if (!value) return;
      stats.appendChild(el('span', { class: 'tt-stat' },
        el('b', { text: String(value) }),
        el('span', { text: label })));
    }
    stat(data.followers, 'Followers');
    stat(data.following, 'Following');
    stat(data.hearts, 'Likes');

    var idBlock = el('div', { class: 'tt-id' },
      nameLine,
      el('span', { class: 'tt-handle', text: '@' + handle }),
      stats);

    if (data.signature) idBlock.appendChild(el('p', { class: 'tt-bio', text: data.signature }));

    idBlock.appendChild(el('a', {
      class: 'tt-ext',
      href: 'https://www.tiktok.com/@' + encodeURIComponent(handle),
      target: '_blank',
      rel: 'noopener noreferrer nofollow',
      text: 'Open on TikTok'
    }));

    host.appendChild(el('div', { class: 'tt-head' }, avatar, idBlock));

    // Vertical feed: one video per snap position, caption underneath. The
    // official player is framed (verified framable), and the caption is the
    // real one parsed from the creator embed, so nothing here is invented.
    var feed = el('div', { class: 'tt-feed' });
    host.appendChild(feed);

    var shown = seen.slice(0, 12);
    shown.forEach(function (video) {
      var frame = document.createElement('iframe');
      frame.className = 'tt-feed-frame';
      frame.src = 'https://www.tiktok.com/player/v1/' + encodeURIComponent(video.id) + '?autoplay=0&loop=0';
      frame.title = video.caption || ('TikTok video ' + video.id);
      frame.loading = 'lazy';
      frame.setAttribute('allow', 'encrypted-media; picture-in-picture; fullscreen');
      frame.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');

      var cap = el('div', { class: 'tt-feed-cap' });
      if (video.caption) cap.appendChild(el('p', { class: 'tt-feed-text', text: video.caption }));
      cap.appendChild(el('a', {
        class: 'tt-feed-open',
        href: 'https://www.tiktok.com/@' + encodeURIComponent(handle) + '/video/' + video.id,
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
        text: 'Open on TikTok'
      }));

      feed.appendChild(el('article', { class: 'tt-feed-item' }, frame, cap));
    });

    host.appendChild(el('p', { class: 'vt-note', text: 'TikTok publishes twelve public videos per creator to an anonymous reader and offers no pagination, so this feed stops at twelve. It is the full public set, not a truncation of a larger anonymous list.' }));
  }).catch(function (err) {
    host.textContent = '';
    host.appendChild(failBlock(err, 'Creator unavailable'));
  });
  return root;
};

/* --- search --------------------------------------------------------- */

/* --- instagram ------------------------------------------------------- */

/* Measured, not assumed. Every anonymous read path Instagram publishes was
   tried with and without its public web app-id. All of them are refused, so
   this page states the measurement instead of framing a login wall. */

var INSTAGRAM_MEASURED = [
  { call: 'i.instagram.com/api/v1/users/web_profile_info', result: '429 Too Many Requests' },
  { call: 'instagram.com/{user}/?__a=1&__d=dis', result: '403 / 401, login wall' },
  { call: 'instagram.com/api/v1/users/web_profile_info', result: '429 Too Many Requests' },
  { call: 'same calls with X-IG-App-ID 936619743392459', result: '429, unchanged' },
  { call: 'api.instagram.com/oembed', result: '200 but an HTML login page' },
  { call: 'instagram.com/p/{code}/embed/', result: 'X-Frame-Options: DENY' }
];

RENDERERS.instagram = function (route) {
  var user = (route.user || '').replace(/^@/, '');
  var root = el('div', { class: 'vt-app vt-instagram' });
  root.setAttribute('data-title', 'Instagram \u00b7 not available anonymously');

  root.appendChild(sectionHead('Instagram', user ? '@' + user : 'Unavailable anonymously'));
  root.appendChild(el('p', { class: 'vt-note', text: 'Instagram requires a session for every public read. OJBS tried the anonymous paths it publishes, with and without its public web app-id, and recorded what each one returned. Nothing here is a login wall being framed, and nothing here is invented content.' }));

  var table = el('div', { class: 'ig-table' });
  INSTAGRAM_MEASURED.forEach(function (row) {
    table.appendChild(el('div', { class: 'ig-row' },
      el('code', { class: 'ig-call', text: row.call }),
      el('span', { class: 'ig-result', text: row.result })));
  });
  root.appendChild(table);

  root.appendChild(el('p', { class: 'vt-note', text: 'Alternative frontends were checked too, because reusing one would have been better than refusing. Every instance tried was Cloudflare-blocked, offline, or returning 404, and a volunteer instance is a dependency and an uptime risk OJBS will not take on your behalf.' }));

  var actions = el('div', { class: 'st-handoff-row' });
  if (user) {
    actions.appendChild(el('a', {
      class: 'st-handoff',
      href: 'https://www.instagram.com/' + encodeURIComponent(user) + '/',
      target: '_blank',
      rel: 'noopener noreferrer nofollow',
      text: 'Open @' + user + ' on Instagram'
    }));
  }
  actions.appendChild(el('a', {
    class: 'st-handoff',
    href: 'https://www.instagram.com/',
    target: '_blank',
    rel: 'noopener noreferrer nofollow',
    text: 'Open Instagram'
  }));
  root.appendChild(actions);

  return root;
};

/* --- unified search -------------------------------------------------- */

/* One query, several platforms, each result set kept visibly separate. The
   tabs are not decoration: a tab exists only where OJBS can actually answer,
   and a platform that refuses anonymous search says so in its own tab instead
   of pretending to have results. */

var SEARCH_TABS = [
  { key: 'all', label: 'All' },
  { key: 'youtube', label: 'YouTube' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'bluesky', label: 'Bluesky' },
  { key: 'mastodon', label: 'Mastodon' },
  { key: 'tumblr', label: 'Tumblr' },
  { key: 'dailymotion', label: 'Dailymotion' },
  { key: 'reddit', label: 'Reddit' },
  { key: 'instagram', label: 'Instagram' }
];

RENDERERS.search = function (route) {
  var q = (route.q || '').trim();
  if (!q) return RENDERERS.home();

  var enc = encodeURIComponent(q);
  var active = SEARCH_TABS.some(function (t) { return t.key === route.tab; }) ? route.tab : 'all';

  var root = el('div', { class: 'vt-app vt-search-app' });
  root.setAttribute('data-title', 'Search: ' + q);
  root.appendChild(appSearchBar('Search every platform', function (value) {
    navigate('ojbs://search?q=' + encodeURIComponent(value) + (active === 'all' ? '' : '&tab=' + active));
  }, null, true));

  var tabBar = el('div', { class: 'st-tabs', role: 'tablist' });
  SEARCH_TABS.forEach(function (tab) {
    tabBar.appendChild(el('button', {
      class: 'st-tab' + (tab.key === active ? ' is-active' : ''),
      type: 'button',
      role: 'tab',
      'aria-selected': tab.key === active ? 'true' : 'false',
      text: tab.label,
      onclick: function () {
        navigate('ojbs://search?q=' + enc + (tab.key === 'all' ? '' : '&tab=' + tab.key));
      }
    }));
  });
  root.appendChild(tabBar);

  var panel = el('div', { class: 'st-panel' });
  root.appendChild(panel);

  if (active === 'all') {
    panel.appendChild(sectionHead('Every platform at once', 'Four live searches, run side by side'));
    panel.appendChild(platformNote('Each block below is its own live request to its own platform. They are shown next to each other, not merged or ranked: a YouTube video and a Bluesky post are not comparable, and OJBS will not pretend they are.'));

    var blocks = [
      { label: 'YouTube', note: 'Videos', path: '/api/yt/search?q=' + enc, kind: 'grid' },
      { label: 'Bluesky', note: 'Public posts', path: '/api/bsky/search?q=' + enc, kind: 'social', site: 'Bluesky' },
      { label: 'Tumblr', note: 'Tagged posts', path: '/api/tumblr/search?tag=' + enc, kind: 'social', site: 'Tumblr' },
      { label: 'Dailymotion', note: 'Videos', path: '/api/dm/search?q=' + enc, kind: 'dm' }
    ];

    blocks.forEach(function (block) {
      var box = el('div', { class: 'st-block' });
      box.appendChild(sectionHead(block.label, block.note));
      var target = el('div');
      box.appendChild(target);
      target.appendChild(loadingBlock('Searching ' + block.label));
      apiGet(block.path).then(function (data) {
        target.textContent = '';
        var items = (data.items || []).slice(0, 8);
        if (!items.length) {
          target.appendChild(emptyBlock('Nothing found', block.label + ' returned nothing for that query.'));
          return;
        }
        if (block.kind === 'grid') { target.appendChild(videoGrid(items)); return; }
        if (block.kind === 'social') { target.appendChild(socialFeed(items, block.site)); return; }
        var grid = el('div', { class: 'vt-grid' });
        items.forEach(function (item) { grid.appendChild(dmCard(item)); });
        target.appendChild(grid);
      }).catch(function (err) {
        target.textContent = '';
        target.appendChild(failBlock(err, block.label + ' search failed'));
      });
      panel.appendChild(box);
    });

    // Named rather than hidden. A missing block would read as "no results",
    // which would be a different and false statement.
    panel.appendChild(el('div', { class: 'st-block' },
      sectionHead('Not in this list', 'No anonymous search endpoint'),
      el('ul', { class: 'st-gaps' },
        el('li', { text: 'TikTok: search is refused without a session. Creator pages do work.' }),
        el('li', { text: 'Mastodon: signed out, search returns accounts and hashtags only.' }),
        el('li', { text: 'Instagram: no anonymous surface at all.' }),
        el('li', { text: 'Reddit: public listings answer, but not from every network.' }),
        el('li', { text: 'Vimeo: oEmbed metadata only, no search.' }))));
  }
  if (active === 'youtube') {
    panel.appendChild(sectionHead('YouTube', 'Live results, fetched anonymously'));
    var marked = el('div');
    panel.appendChild(marked);
    marked.appendChild(loadingBlock('Searching YouTube'));

    apiGet('/api/yt/search?q=' + enc).then(function (data) {
      marked.textContent = '';
      var items = data.items || [];
      if (!items.length) {
        marked.appendChild(emptyBlock('No results', 'YouTube returned no videos for that query.'));
        return;
      }
      marked.appendChild(videoGrid(items));
    }).catch(function (err) {
      marked.textContent = '';
      marked.appendChild(failBlock(err, 'YouTube search failed'));
    });
  }

  if (active === 'tiktok') {
    panel.appendChild(sectionHead('TikTok', 'Creator pages only'));
    panel.appendChild(el('p', { class: 'vt-note', text: 'TikTok answers no search request without a session. Every keyless call to its search endpoint is refused or returns an empty payload. OJBS will not sign in for you, so there are no TikTok search results to show. What does work anonymously is opening a creator and playing their twelve public videos, so the search box below goes straight to a creator page.' }));
    panel.appendChild(appSearchBar('Open a TikTok creator by @handle', function (value) {
      navigate('ojbs://ttu/' + encodeURIComponent(value.replace(/^@/, '')));
    }));
    panel.appendChild(el('div', { class: 'vt-chips' }, ['natgeo', 'nasa', 'redbull', 'netflix'].map(function (handle) {
      return el('button', {
        class: 'vt-chip',
        type: 'button',
        text: '@' + handle,
        onclick: function () { navigate('ojbs://ttu/' + handle); }
      });
    })));
    panel.appendChild(el('a', {
      class: 'st-handoff',
      href: 'https://www.tiktok.com/search?q=' + enc,
      target: '_blank',
      rel: 'noopener noreferrer nofollow',
      text: 'Open this query on TikTok'
    }));
  }

  if (active === 'reddit') {
    panel.appendChild(sectionHead('Reddit', 'Depends on where OJBS runs'));
    panel.appendChild(el('p', { class: 'vt-note', text: 'Reddit publishes public JSON and Atom listings, and OJBS reads them directly with no account. Reddit also blocks anonymous traffic from datacentre IPs, which is where this server is almost certainly running if you see this notice. From a home connection the same endpoints answer normally. Try a community directly, or open the search on Reddit.' }));
    panel.appendChild(el('div', { class: 'st-handoff-row' },
      el('button', {
        class: 'vt-chip',
        type: 'button',
        text: 'Try r/' + q,
        onclick: function () { navigate('ojbs://rd/' + enc + '?sort=hot'); }
      }),
      el('a', {
        class: 'st-handoff',
        href: 'https://www.reddit.com/search/?q=' + enc,
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
        text: 'Open this query on Reddit'
      })));
  }

  if (active === 'instagram') {
    panel.appendChild(sectionHead('Instagram', 'Not available anonymously'));
    panel.appendChild(el('p', { class: 'vt-note', text: 'Instagram requires a session for every public read. OJBS measured this rather than assuming it: the public profile API answers 429, the legacy ?__a=1 path answers 403 or 401 with a login wall, sending the public web app-id changes nothing, and every unrelated alternative frontend tried was either Cloudflare-blocked, offline or returning 404. Post and reel embeds send X-Frame-Options: DENY. There is no honest way to show Instagram content here, so this tab tells you that instead of showing a broken frame.' }));
    panel.appendChild(el('a', {
      class: 'st-handoff',
      href: 'https://www.instagram.com/explore/search/keyword/?q=' + enc,
      target: '_blank',
      rel: 'noopener noreferrer nofollow',
      text: 'Open this query on Instagram'
    }));
  }

  if (active === 'bluesky') {
    panel.appendChild(sectionHead('Bluesky', 'Live public search'));
    var bHost = el('div');
    panel.appendChild(bHost);
    bHost.appendChild(loadingBlock('Searching Bluesky'));
    apiGet('/api/bsky/search?q=' + enc).then(function (data) {
      bHost.textContent = '';
      var items = data.items || [];
      if (!items.length) {
        bHost.appendChild(emptyBlock('No posts', 'Bluesky returned no posts for that query.'));
        return;
      }
      bHost.appendChild(socialFeed(items, 'Bluesky'));
    }).catch(function (err) {
      bHost.textContent = '';
      bHost.appendChild(failBlock(err, 'Bluesky search failed'));
    });
  }
  if (active === 'mastodon') {
    panel.appendChild(sectionHead('Mastodon', 'Hashtags only'));
    panel.appendChild(platformNote('Signed out, mastodon.social answers search with accounts and hashtags, never statuses. OJBS will not sign in for you, so this tab opens the hashtag timeline instead of pretending to have post search.'));
    panel.appendChild(appSearchBar('Open a hashtag', function (value) {
      navigate('ojbs://masto/tag/' + encodeURIComponent(value.replace(/^#/, '')));
    }));
    panel.appendChild(el('div', { class: 'vt-chips' },
      ['photography', 'art', 'linux', 'scifi'].map(function (tag) {
        return el('button', {
          class: 'vt-chip', type: 'button', text: '#' + tag,
          onclick: function () { navigate('ojbs://masto/tag/' + tag); }
        });
      })));
  }
  if (active === 'tumblr') {
    panel.appendChild(sectionHead('Tumblr', 'Live tag search'));
    var tHost = el('div');
    panel.appendChild(tHost);
    tHost.appendChild(loadingBlock('Searching Tumblr'));
    apiGet('/api/tumblr/search?tag=' + enc).then(function (data) {
      tHost.textContent = '';
      var items = data.items || [];
      if (!items.length) {
        tHost.appendChild(emptyBlock('No posts', 'Tumblr returned nothing for that tag.'));
        return;
      }
      tHost.appendChild(socialFeed(items, 'Tumblr'));
    }).catch(function (err) {
      tHost.textContent = '';
      tHost.appendChild(failBlock(err, 'Tumblr search failed'));
    });
  }
  if (active === 'dailymotion') {
    panel.appendChild(sectionHead('Dailymotion', 'Live public search'));
    var dHost = el('div');
    panel.appendChild(dHost);
    dHost.appendChild(loadingBlock('Searching Dailymotion'));
    apiGet('/api/dm/search?q=' + enc).then(function (data) {
      dHost.textContent = '';
      var items = data.items || [];
      if (!items.length) {
        dHost.appendChild(emptyBlock('No results', 'Dailymotion returned no videos for that query.'));
        return;
      }
      var grid = el('div', { class: 'vt-grid' });
      items.forEach(function (i) { grid.appendChild(dmCard(i)); });
      dHost.appendChild(grid);
    }).catch(function (err) {
      dHost.textContent = '';
      dHost.appendChild(failBlock(err, 'Dailymotion search failed'));
    });
  }
  if (active !== 'all') {
    root.appendChild(el('p', { class: 'vt-note', text: 'Results are kept inside their own tab on purpose. Mixing platforms into one ranked list would imply a comparison OJBS cannot honestly make. The All tab shows them side by side without ranking them.' }));
  }
  return root;
};

/* ==================================================================
   OJBS 2.2 — Bluesky, Mastodon, Tumblr, Dailymotion, Vimeo
   ------------------------------------------------------------------
   Every renderer below draws only fields the server normalised from a
   public, anonymous upstream read. Where a platform refuses something,
   the view says so instead of rendering an empty shell.
   ================================================================== */
/* --- shared: social post card -------------------------------------- */
// Bluesky publishes video as an HLS playlist whose segments are MPEG-TS.
// Nothing renders that in <video>, so the poster stays put until the reader
// asks for it and the transmuxer in hls.js turns the stream into fMP4 for
// Media Source. The bytes come straight from video.bsky.app, never through
// this server. If the browser refuses the codec, the card says so and the
// original post is still one click away.
function videoBlock(item) {
  var wrap = el('div', { class: 'sc-video' });
  var poster = el('img', {
    class: 'sc-media', src: item.image || '', alt: '',
    loading: 'lazy', referrerpolicy: 'no-referrer'
  });
  var play = el('button', { class: 'sc-play', type: 'button', 'aria-label': 'Play this video' });
  play.appendChild(icon('M8 5v14l11-7z'));
  wrap.appendChild(poster);
  wrap.appendChild(play);

  var started = false;
  play.addEventListener('click', function () {
    if (started) return;
    started = true;
    wrap.textContent = '';
    var video = document.createElement('video');
    video.className = 'sc-media';
    video.controls = true;
    video.playsInline = true;
    video.preload = 'auto';
    if (item.image) video.poster = item.image;
    wrap.appendChild(video);

    if (!window.OJBSHLS) {
      wrap.appendChild(el('p', {
        class: 'vt-note',
        text: 'The player script did not load, so this video cannot be prepared.'
      }));
      return;
    }

    window.OJBSHLS.attach(video, item.video, {
      onError: function (err) {
        wrap.textContent = '';
        wrap.appendChild(el('p', {
          class: 'vt-note',
          text: 'This video would not play: ' +
            (err && err.message ? err.message : 'the stream could not be prepared') +
            '. The original post still opens on Bluesky.'
        }));
      }
    });
  });

  return wrap;
}

function socialCard(item, site) {
  var name = item.author || item.blogTitle || item.blog || '';
  // Bluesky cards know their handle and record key, so they can open inside
  // OJBS. Other platforms only expose an external URL, and keep that.
  var inApp = (site === 'Bluesky') && item.handle;
  var avatar = item.avatar
    ? el('img', { class: 'sc-avatar', src: item.avatar, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
    : el('div', { class: 'sc-avatar sc-avatar-fallback', text: (name || '?').slice(0, 1).toUpperCase() });
  var sub = item.handle || item.acct || item.blog || '';
  if (item.createdAt) sub += (sub ? ' \u00b7 ' : '') + timeAgo(item.createdAt);
  else if (item.date) sub += (sub ? ' \u00b7 ' : '') + item.date;
  var head = el('div', { class: 'sc-head' }, avatar,
    el('div', { class: 'sc-who' },
      inApp
        ? el('button', {
            class: 'sc-name sc-name-link',
            type: 'button',
            onclick: function () {
              navigate('ojbs://bsky/' + encodeURIComponent(item.handle));
            }
          }, el('span', { text: name }))
        : el('span', { class: 'sc-name', text: name }),
      el('span', { class: 'sc-handle', text: sub })));
  var body = el('div', { class: 'sc-body' });
  if (item.title && item.title !== item.text) {
    body.appendChild(el('h3', { class: 'sc-title', text: item.title }));
  }
  if (item.text) body.appendChild(el('p', { class: 'sc-text', text: item.text }));
  if (item.video) {
    body.appendChild(videoBlock(item));
  } else if (item.image) {
    var img = el('img', { class: 'sc-media', src: item.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
    img.addEventListener('error', function () { img.remove(); });
    body.appendChild(img);
  }
  var foot = el('div', { class: 'sc-foot' },
    el('span', { text: '\u2665 ' + (item.likes || item.favourites || item.notes || 0) }),
    el('span', { text: '\u21bb ' + (item.reposts || item.reblogs || 0) }),
    el('span', { text: '\u21a9 ' + (item.replies || 0) }));
  if (inApp && item.id) {
    foot.appendChild(el('button', {
      class: 'sc-inapp',
      type: 'button',
      onclick: function () {
        navigate('ojbs://bsky/post/' + encodeURIComponent(item.handle) +
                 '/' + encodeURIComponent(item.id));
      }
    }, el('span', { text: 'View post' })));
  }
  var node = el('article', { class: 'sc-card' }, head, body, foot);
  if (item.tags && item.tags.length) {
    var tagRow = el('div', { class: 'sc-tags' });
    item.tags.forEach(function (tag) {
      tagRow.appendChild(el('span', { class: 'sc-tag', text: '#' + tag }));
    });
    node.appendChild(tagRow);
  }
  if (item.url) {
    node.appendChild(el('a', {
      class: 'sc-open',
      href: item.url,
      target: '_blank',
      rel: 'noopener noreferrer nofollow',
      text: 'Open on ' + (site || 'the original site')
    }));
  }
  return node;
}
function socialFeed(items, site) {
  var list = el('div', { class: 'sc-feed' });
  items.forEach(function (item) { list.appendChild(socialCard(item, site)); });
  return list;
}
function platformNote(text) {
  return el('p', { class: 'vt-note', text: text });
}
function fetchInto(host, path, build, what) {
  host.textContent = '';
  host.appendChild(loadingBlock('Loading\u2026'));
  apiGet(path).then(function (data) {
    host.textContent = '';
    var node = build(data);
    host.appendChild(node);
  }).catch(function (err) {
    host.textContent = '';
    host.appendChild(failBlock(err, what || 'That request failed'));
  });
}

/* --- Bluesky -------------------------------------------------------- */
RENDERERS.bskyhome = function () {
  var root = el('div', { class: 'vt-app vt-bluesky' });
  root.setAttribute('data-title', 'Bluesky \u00b7 Discover');
  root.appendChild(appSearchBar('Search Bluesky posts', function (value) {
    navigate('ojbs://bsky/search/' + encodeURIComponent(value));
  }, [{ label: 'art' }, { label: 'photography' }, { label: 'science' }, { label: 'music' }], false));
  root.appendChild(sectionHead('Bluesky', 'Public AppView reads, no account'));
  root.appendChild(platformNote('Bluesky publishes a public read API. Search, people search, profiles and author feeds all answer without a token, so everything below is live.'));
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/bsky/search?q=photography', function (data) {
    var items = data.items || [];
    if (!items.length) return emptyBlock('Nothing came back', 'Bluesky returned no posts for that topic.');
    return socialFeed(items.slice(0, 24), 'Bluesky');
  }, 'Bluesky is unavailable');
  return root;
};
RENDERERS.bskysearch = function (route) {
  var q = (route.q || '').trim();
  var root = el('div', { class: 'vt-app vt-bluesky' });
  root.setAttribute('data-title', 'Bluesky \u00b7 ' + q);
  root.appendChild(appSearchBar('Search Bluesky posts', function (value) {
    navigate('ojbs://bsky/search/' + encodeURIComponent(value));
  }, null, false));
  var enc = encodeURIComponent(q);
  var peopleHost = el('div');
  root.appendChild(peopleHost);
  var postHost = el('div');
  root.appendChild(postHost);
  fetchInto(peopleHost, '/api/bsky/people?q=' + enc, function (data) {
    var actors = data.actors || [];
    if (!actors.length) return el('div');
    var wrap = el('div');
    wrap.appendChild(sectionHead('People', 'Handles matching that query'));
    var row = el('div', { class: 'sc-people' });
    actors.forEach(function (a) {
      row.appendChild(el('button', {
        class: 'sc-person',
        type: 'button',
        onclick: function () { navigate('ojbs://bsky/' + encodeURIComponent(a.handle)); }
      },
        a.avatar ? el('img', { class: 'sc-avatar', src: a.avatar, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
                 : el('div', { class: 'sc-avatar sc-avatar-fallback', text: (a.name || '?').slice(0, 1).toUpperCase() }),
        el('div', { class: 'sc-who' },
          el('span', { class: 'sc-name', text: a.name }),
          el('span', { class: 'sc-handle', text: '@' + a.handle }))));
    });
    wrap.appendChild(row);
    return wrap;
  }, 'People search failed');
  fetchInto(postHost, '/api/bsky/search?q=' + enc, function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('Posts', items.length + ' public posts'));
    if (!items.length) {
      wrap.appendChild(emptyBlock('No posts', 'Bluesky returned no posts for that query.'));
      return wrap;
    }
    wrap.appendChild(socialFeed(items, 'Bluesky'));
    return wrap;
  }, 'Bluesky search failed');
  return root;
};
RENDERERS.bskyprofile = function (route) {
  var handle = route.handle || '';
  var root = el('div', { class: 'vt-app vt-bluesky' });
  root.setAttribute('data-title', '@' + handle + ' \u00b7 Bluesky');
  var headHost = el('div');
  root.appendChild(headHost);
  var feedHost = el('div');
  root.appendChild(feedHost);
  fetchInto(headHost, '/api/bsky/profile?actor=' + encodeURIComponent(handle), function (data) {
    var banner = null;
    if (typeof data.banner === 'string' && data.banner.indexOf('https://') === 0) {
      banner = el('div', { class: 'sc-banner' });
      banner.style.backgroundImage = 'url("' + data.banner.replace(/["\\)]/g, '') + '")';
    }
    return el('header', { class: 'sc-profile' },
      banner,
      el('div', { class: 'sc-profile-row' },
        data.avatar ? el('img', { class: 'sc-avatar sc-avatar-lg', src: data.avatar, alt: '', referrerpolicy: 'no-referrer' })
                    : el('div', { class: 'sc-avatar sc-avatar-lg sc-avatar-fallback', text: (data.name || '?').slice(0, 1).toUpperCase() }),
        el('div', {},
          el('h2', { text: data.name || handle }),
          el('div', { class: 'sc-handle', text: '@' + (data.handle || handle) }),
          el('div', { class: 'sc-counts' },
            el('span', { text: (data.posts || 0) + ' posts' }),
            el('span', { text: (data.followers || 0) + ' followers' }),
            el('span', { text: (data.follows || 0) + ' following' })))),
      data.description ? el('p', { class: 'sc-text', text: data.description }) : null,
      el('a', {
        class: 'sc-open',
        href: data.url || ('https://bsky.app/profile/' + handle),
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
        text: 'Open on Bluesky'
      }));
  }, 'That Bluesky profile is unavailable');
  fetchInto(feedHost, '/api/bsky/feed?actor=' + encodeURIComponent(handle), function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('Posts', items.length + ' recent'));
    if (!items.length) {
      wrap.appendChild(emptyBlock('No posts', 'This account has no public posts to show.'));
      return wrap;
    }
    wrap.appendChild(socialFeed(items, 'Bluesky'));
    return wrap;
  }, 'That Bluesky feed is unavailable');
  return root;
};

/* --- Bluesky: one post, its author, and honest related shelves ------- */

// A trail of where the reader is, with every step but the last one clickable.
// Used on post and profile pages so a deep page is never a dead end.
function breadcrumbs(items) {
  var bar = el('nav', { class: 'vt-crumbs', 'aria-label': 'Breadcrumb' });
  items.forEach(function (item, index) {
    if (index) bar.appendChild(el('span', { class: 'vt-crumb-sep', 'aria-hidden': 'true', text: '\u203a' }));
    if (item.input) {
      bar.appendChild(el('button', {
        class: 'vt-crumb',
        type: 'button',
        onclick: function () { navigate(item.input); }
      }, el('span', { text: item.label })));
    } else {
      bar.appendChild(el('span', { class: 'vt-crumb vt-crumb-here', text: item.label }));
    }
  });
  return bar;
}

RENDERERS.bskypost = function (route) {
  var handle = route.handle || '';
  var rkey = route.rkey || '';

  var root = el('div', { class: 'vt-app vt-bluesky' });
  root.setAttribute('data-title', '@' + handle + ' \u00b7 Bluesky post');
  root.appendChild(breadcrumbs([
    { label: 'Bluesky', input: 'ojbs://bsky' },
    { label: '@' + handle, input: 'ojbs://bsky/' + encodeURIComponent(handle) },
    { label: 'Post' }
  ]));

  var postHost = el('div', { class: 'bp-post' });
  var relatedHost = el('div', { class: 'bp-related' });
  var authorHost = el('div');
  root.appendChild(postHost);
  relatedHost.appendChild(authorHost);
  root.appendChild(relatedHost);

  // The same author's other posts. getAuthorFeed is a real endpoint with a
  // real ordering, so this shelf is a fact rather than a guess.
  fetchInto(authorHost, '/api/bsky/feed?actor=' + encodeURIComponent(handle), function (data) {
    var items = (data.items || []).filter(function (item) { return item.id !== rkey; }).slice(0, 6);
    var wrap = el('div');
    wrap.appendChild(sectionHead('More from @' + handle, 'Newest posts from the same author'));
    if (!items.length) {
      wrap.appendChild(platformNote('This author has no other public posts to show right now.'));
      return wrap;
    }
    wrap.appendChild(socialFeed(items, 'Bluesky'));
    return wrap;
  }, 'Could not load that author\u2019s other posts');

  fetchInto(postHost, '/api/bsky/post?actor=' + encodeURIComponent(handle) +
    '&rkey=' + encodeURIComponent(rkey), function (data) {
    var post = data.post || {};
    var wrap = el('div');

    // Reply context, when there is one. The parent is a real post, so it links
    // to its own page rather than being described second-hand.
    if (data.parent) {
      var parent = data.parent;
      var parentButton = el('button', {
        class: 'bp-parent-link',
        type: 'button',
        onclick: function () {
          if (parent.handle && parent.id) {
            navigate('ojbs://bsky/post/' + encodeURIComponent(parent.handle) +
                     '/' + encodeURIComponent(parent.id));
          } else if (parent.handle) {
            navigate('ojbs://bsky/' + encodeURIComponent(parent.handle));
          }
        }
      }, el('span', { text: '@' + (parent.handle || 'someone') }));

      wrap.appendChild(el('div', { class: 'bp-parent' },
        el('span', { class: 'bp-parent-label', text: 'In reply to' }),
        parentButton,
        el('p', { class: 'bp-parent-text', text: (parent.text || '').slice(0, 200) })));
    }

    var authorRow = el('div', { class: 'bp-author' },
      post.avatar
        ? el('img', { class: 'sc-avatar-lg', src: post.avatar, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
        : el('div', { class: 'sc-avatar-lg sc-avatar-fallback', text: (post.author || '?').slice(0, 1).toUpperCase() }),
      el('div', { class: 'bp-author-who' },
        el('button', {
          class: 'bp-author-name',
          type: 'button',
          onclick: function () { navigate('ojbs://bsky/' + encodeURIComponent(post.handle || handle)); }
        }, el('span', { text: post.author || post.handle || handle })),
        el('span', { class: 'sc-handle', text: '@' + (post.handle || handle) }),
        post.createdAt ? el('span', { class: 'sc-handle', text: timeAgo(post.createdAt) }) : null));

    var card = el('article', { class: 'bp-card' }, authorRow);
    if (post.text) card.appendChild(el('p', { class: 'bp-text', text: post.text }));
    if (post.video) {
      card.appendChild(videoBlock(post));
    } else if (post.image) {
      var img = el('img', { class: 'bp-media', src: post.image, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' });
      img.addEventListener('error', function () { img.remove(); });
      card.appendChild(img);
    }

    card.appendChild(el('div', { class: 'sc-foot bp-foot' },
      el('span', { text: '\u2665 ' + (post.likes || 0) }),
      el('span', { text: '\u21bb ' + (post.reposts || 0) }),
      el('span', { text: '\u21a9 ' + (post.replies || 0) })));

    if (post.hashtags && post.hashtags.length) {
      var tags = el('div', { class: 'sc-tags' });
      post.hashtags.forEach(function (tag) {
        tags.appendChild(el('button', {
          class: 'sc-tag',
          type: 'button',
          onclick: function () { navigate('ojbs://bsky/search/' + encodeURIComponent(tag)); }
        }, el('span', { text: '#' + tag })));
      });
      card.appendChild(tags);
    }

    if (post.url) {
      card.appendChild(el('a', {
        class: 'sc-open',
        href: post.url,
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
        text: 'Open on Bluesky'
      }));
    }
    wrap.appendChild(card);

    // A second shelf, built only from tags the author actually wrote. When
    // there are none the page says so instead of inventing relevance.
    var tagHost = el('div');
    relatedHost.appendChild(tagHost);
    var tags = post.hashtags || [];
    if (tags.length) {
      fetchInto(tagHost, '/api/bsky/search?q=' + encodeURIComponent(tags[0]), function (found) {
        var others = (found.items || []).filter(function (item) { return item.id !== rkey; }).slice(0, 6);
        var shelf = el('div');
        shelf.appendChild(sectionHead('Posts tagged #' + tags[0],
          'Public search results, not a recommendation'));
        if (!others.length) {
          shelf.appendChild(platformNote('No other public posts matched that tag just now.'));
          return shelf;
        }
        shelf.appendChild(socialFeed(others, 'Bluesky'));
        return shelf;
      }, 'Could not search that tag');
    } else {
      tagHost.appendChild(el('div', {},
        sectionHead('Related posts', ''),
        platformNote('This post carries no hashtags, so there is nothing to search on. '
          + 'OJBS will not invent a related feed to fill the space.')));
    }

    return wrap;
  }, 'That post could not be loaded');

  return root;
};

/* --- Mastodon ------------------------------------------------------- */
RENDERERS.mastohome = function () {
  var root = el('div', { class: 'vt-app vt-mastodon' });
  root.setAttribute('data-title', 'Mastodon \u00b7 Discover');
  root.appendChild(appSearchBar('Open a hashtag', function (value) {
    navigate('ojbs://masto/tag/' + encodeURIComponent(value.replace(/^#/, '')));
  }, [{ label: 'photography' }, { label: 'art' }, { label: 'linux' }, { label: 'scifi' }], false));
  root.appendChild(sectionHead('Mastodon', 'mastodon.social public timelines'));
  root.appendChild(platformNote('Mastodon instances publish their public timelines. Signed out, search returns accounts and hashtags only, so OJBS browses by hashtag and by account rather than pretending to offer full-text search.'));
  var tagHost = el('div');
  root.appendChild(tagHost);
  fetchInto(tagHost, '/api/masto/trends', function (data) {
    var tags = data.tags || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('Trending tags', 'What this instance is talking about'));
    if (!tags.length) {
      wrap.appendChild(emptyBlock('No trends', 'The instance returned no trending tags.'));
      return wrap;
    }
    var row = el('div', { class: 'vt-chips' });
    tags.forEach(function (t) {
      row.appendChild(el('button', {
        class: 'vt-chip',
        type: 'button',
        text: '#' + t.name,
        onclick: function () { navigate('ojbs://masto/tag/' + encodeURIComponent(t.name)); }
      }));
    });
    wrap.appendChild(row);
    return wrap;
  }, 'Trending tags are unavailable');
  var feedHost = el('div');
  root.appendChild(feedHost);
  fetchInto(feedHost, '/api/masto/tag?tag=photography', function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('#photography', items.length + ' public posts'));
    if (!items.length) {
      wrap.appendChild(emptyBlock('No posts', 'That tag returned nothing right now.'));
      return wrap;
    }
    wrap.appendChild(socialFeed(items, 'Mastodon'));
    return wrap;
  }, 'That timeline is unavailable');
  return root;
};
RENDERERS.mastotag = function (route) {
  var tag = route.tag || '';
  var root = el('div', { class: 'vt-app vt-mastodon' });
  root.setAttribute('data-title', '#' + tag + ' \u00b7 Mastodon');
  root.appendChild(appSearchBar('Open a hashtag', function (value) {
    navigate('ojbs://masto/tag/' + encodeURIComponent(value.replace(/^#/, '')));
  }, null, false));
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/masto/tag?tag=' + encodeURIComponent(tag), function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('#' + tag, items.length + ' public posts'));
    if (!items.length) {
      wrap.appendChild(emptyBlock('No posts', 'Nobody on this instance has posted that tag recently.'));
      return wrap;
    }
    wrap.appendChild(socialFeed(items, 'Mastodon'));
    return wrap;
  }, 'That hashtag is unavailable');
  return root;
};
RENDERERS.mastoacct = function (route) {
  var acct = route.acct || '';
  var root = el('div', { class: 'vt-app vt-mastodon' });
  root.setAttribute('data-title', '@' + acct + ' \u00b7 Mastodon');
  var headHost = el('div');
  root.appendChild(headHost);
  var feedHost = el('div');
  root.appendChild(feedHost);
  fetchInto(headHost, '/api/masto/account?acct=' + encodeURIComponent(acct), function (data) {
    return el('header', { class: 'sc-profile' },
      el('div', { class: 'sc-profile-row' },
        data.avatar ? el('img', { class: 'sc-avatar sc-avatar-lg', src: data.avatar, alt: '', referrerpolicy: 'no-referrer' })
                    : el('div', { class: 'sc-avatar sc-avatar-lg sc-avatar-fallback', text: (data.name || '?').slice(0, 1).toUpperCase() }),
        el('div', {},
          el('h2', { text: data.name || acct }),
          el('div', { class: 'sc-handle', text: '@' + (data.acct || acct) + (data.bot ? ' \u00b7 bot' : '') }),
          el('div', { class: 'sc-counts' },
            el('span', { text: (data.statuses || 0) + ' posts' }),
            el('span', { text: (data.followers || 0) + ' followers' }),
            el('span', { text: (data.following || 0) + ' following' })))),
      data.note ? el('p', { class: 'sc-text', text: data.note }) : null,
      data.url ? el('a', {
        class: 'sc-open', href: data.url, target: '_blank',
        rel: 'noopener noreferrer nofollow', text: 'Open on Mastodon'
      }) : null);
  }, 'That Mastodon account is unavailable');
  fetchInto(feedHost, '/api/masto/account?acct=' + encodeURIComponent(acct), function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('Posts', items.length + ' recent'));
    if (!items.length) {
      wrap.appendChild(emptyBlock('No posts', 'This account has no public posts to show.'));
      return wrap;
    }
    wrap.appendChild(socialFeed(items, 'Mastodon'));
    return wrap;
  }, 'That Mastodon timeline is unavailable');
  return root;
};

/* --- Tumblr --------------------------------------------------------- */
RENDERERS.tumblrhome = function () {
  var root = el('div', { class: 'vt-app vt-tumblr' });
  root.setAttribute('data-title', 'Tumblr \u00b7 Discover');
  root.appendChild(appSearchBar('Search Tumblr tags', function (value) {
    navigate('ojbs://tumblr/tag/' + encodeURIComponent(value.replace(/^#/, '')));
  }, [{ label: 'art' }, { label: 'photography' }, { label: 'minecraft' }, { label: 'vintage' }], false));
  root.appendChild(sectionHead('Tumblr', 'Public search and blog feeds'));
  root.appendChild(platformNote('Tumblr renders its search results into the public page, so tag search works without a key. Blogs also publish RSS, which is what a blog page reads.'));
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/tumblr/search?tag=photography', function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('#photography', items.length + ' public posts'));
    if (!items.length) {
      wrap.appendChild(emptyBlock('No posts', 'Tumblr returned nothing for that tag.'));
      return wrap;
    }
    wrap.appendChild(socialFeed(items, 'Tumblr'));
    return wrap;
  }, 'Tumblr is unavailable');
  return root;
};
RENDERERS.tumblrsearch = function (route) {
  var tag = route.tag || '';
  var root = el('div', { class: 'vt-app vt-tumblr' });
  root.setAttribute('data-title', '#' + tag + ' \u00b7 Tumblr');
  root.appendChild(appSearchBar('Search Tumblr tags', function (value) {
    navigate('ojbs://tumblr/tag/' + encodeURIComponent(value.replace(/^#/, '')));
  }, null, false));
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/tumblr/search?tag=' + encodeURIComponent(tag), function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('#' + tag, items.length + ' public posts'));
    if (!items.length) {
      wrap.appendChild(emptyBlock('No posts', 'Tumblr returned nothing for that tag.'));
      return wrap;
    }
    wrap.appendChild(socialFeed(items, 'Tumblr'));
    return wrap;
  }, 'That Tumblr search failed');
  return root;
};
RENDERERS.tumblrblog = function (route) {
  var blog = route.blog || '';
  var root = el('div', { class: 'vt-app vt-tumblr' });
  root.setAttribute('data-title', blog + ' \u00b7 Tumblr');
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/tumblr/blog?name=' + encodeURIComponent(blog), function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(el('header', { class: 'sc-profile' },
      el('h2', { text: blog }),
      el('div', { class: 'sc-handle', text: items.length + ' posts in the public RSS feed' }),
      el('a', {
        class: 'sc-open', href: data.url || ('https://' + blog + '.tumblr.com'),
        target: '_blank', rel: 'noopener noreferrer nofollow', text: 'Open on Tumblr'
      })));
    if (!items.length) {
      wrap.appendChild(emptyBlock('Empty feed', 'This blog published no items in its RSS feed.'));
      return wrap;
    }
    wrap.appendChild(socialFeed(items, 'Tumblr'));
    return wrap;
  }, 'That Tumblr blog is unavailable');
  return root;
};

/* --- Dailymotion ---------------------------------------------------- */
function dmCard(item) {
  var bits = [];
  if (item.author) bits.push(item.author);
  if (item.duration) {
    var m = Math.floor(item.duration / 60);
    var s = item.duration % 60;
    bits.push(m + ':' + (s < 10 ? '0' + s : s));
  }
  var frame = el('div', { class: 'vt-thumbwrap' },
    item.thumbnail
      ? el('img', { class: 'vt-thumb', src: item.thumbnail, alt: '', loading: 'lazy', referrerpolicy: 'no-referrer' })
      : placeholderThumb());
  return el('a', {
    class: 'vt-card',
    href: 'ojbs://dm/v/' + item.id,
    onclick: function (ev) { ev.preventDefault(); navigate('ojbs://dm/v/' + item.id); }
  },
    frame,
    el('div', { class: 'vt-body' },
      el('div', { class: 'vt-title', text: item.title }),
      el('div', { class: 'vt-meta' }, el('span', { class: 'vt-sub', text: bits.join(' \u00b7 ') }))));
}
RENDERERS.dmhome = function () {
  var root = el('div', { class: 'vt-app vt-dailymotion' });
  root.setAttribute('data-title', 'Dailymotion \u00b7 Discover');
  root.appendChild(appSearchBar('Search Dailymotion', function (value) {
    navigate('ojbs://dm/search/' + encodeURIComponent(value));
  }, [{ label: 'music' }, { label: 'news' }, { label: 'sport' }, { label: 'gaming' }], false));
  root.appendChild(sectionHead('Dailymotion', 'Public video API, no key'));
  root.appendChild(platformNote('Dailymotion serves search and channel listings over its public REST API. Playback is HLS only and its embed endpoint refused this client, so a video opens with full metadata and a hand-off to the player.'));
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/dm/channel?c=music', function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('Music', items.length + ' public videos'));
    if (!items.length) {
      wrap.appendChild(emptyBlock('No videos', 'That channel returned nothing.'));
      return wrap;
    }
    var grid = el('div', { class: 'vt-grid' });
    items.forEach(function (i) { grid.appendChild(dmCard(i)); });
    wrap.appendChild(grid);
    return wrap;
  }, 'Dailymotion is unavailable');
  return root;
};
RENDERERS.dmsearch = function (route) {
  var q = (route.q || '').trim();
  var root = el('div', { class: 'vt-app vt-dailymotion' });
  root.setAttribute('data-title', 'Dailymotion \u00b7 ' + q);
  root.appendChild(appSearchBar('Search Dailymotion', function (value) {
    navigate('ojbs://dm/search/' + encodeURIComponent(value));
  }, null, false));
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/dm/search?q=' + encodeURIComponent(q), function (data) {
    var items = data.items || [];
    var wrap = el('div');
    wrap.appendChild(sectionHead('Results', items.length + ' videos'));
    if (!items.length) {
      wrap.appendChild(emptyBlock('No results', 'Dailymotion returned no videos for that query.'));
      return wrap;
    }
    var grid = el('div', { class: 'vt-grid' });
    items.forEach(function (i) { grid.appendChild(dmCard(i)); });
    wrap.appendChild(grid);
    return wrap;
  }, 'Dailymotion search failed');
  return root;
};
RENDERERS.dmvideo = function (route) {
  var id = route.id || '';
  var root = el('div', { class: 'vt-app vt-dailymotion' });
  root.setAttribute('data-title', 'Dailymotion \u00b7 ' + id);
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/dm/video?id=' + encodeURIComponent(id), function (data) {
    var mins = data.duration ? Math.floor(data.duration / 60) + 'm ' + (data.duration % 60) + 's' : '';
    return el('div', { class: 'vt-watch' },
      el('div', { class: 'vt-player' },
        data.thumbnail
          ? el('img', { class: 'vt-thumb', src: data.thumbnail, alt: '', referrerpolicy: 'no-referrer' })
          : placeholderThumb()),
      el('h2', { text: data.title || id }),
      el('div', { class: 'vt-meta' },
        el('span', { class: 'vt-channel', text: data.author || '' }),
        el('span', { class: 'vt-sub', text: [mins, (data.views || 0) + ' views'].filter(Boolean).join(' \u00b7 ') })),
      data.description ? el('p', { class: 'sc-text', text: data.description }) : null,
      el('div', { class: 'notice partial' },
        el('h3', { text: 'Playback hands off' }),
        el('p', { text: 'Dailymotion serves this video as an HLS playlist and refused the embed endpoint for this client. OJBS shows the measured metadata rather than a frame that will not load.' })),
      el('a', {
        class: 'sc-open',
        href: data.url || ('https://www.dailymotion.com/video/' + id),
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
        text: 'Open on Dailymotion'
      }));
  }, 'That Dailymotion video is unavailable');
  return root;
};

/* --- Vimeo ---------------------------------------------------------- */
RENDERERS.vimeo = function (route) {
  var url = route.url || '';
  var root = el('div', { class: 'vt-app vt-vimeo' });
  root.setAttribute('data-title', 'Vimeo \u00b7 video');
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/vimeo?url=' + encodeURIComponent(url), function (data) {
    var mins = data.duration ? Math.floor(data.duration / 60) + 'm ' + (data.duration % 60) + 's' : '';
    return el('div', { class: 'vt-watch' },
      el('div', { class: 'vt-player' },
        data.thumbnail
          ? el('img', { class: 'vt-thumb', src: data.thumbnail, alt: '', referrerpolicy: 'no-referrer' })
          : placeholderThumb()),
      el('h2', { text: data.title || 'Vimeo video' }),
      el('div', { class: 'vt-meta' },
        el('span', { class: 'vt-channel', text: data.author || '' }),
        el('span', { class: 'vt-sub', text: mins })),
      el('div', { class: 'notice partial' },
        el('h3', { text: 'Metadata only' }),
        el('p', { text: 'Vimeo refuses anonymous search and its player pages send framing headers, so OJBS can read oEmbed metadata for a video but cannot play it in the tab.' })),
      el('a', {
        class: 'sc-open',
        href: url,
        target: '_blank',
        rel: 'noopener noreferrer nofollow',
        text: 'Open on Vimeo'
      }));
  }, 'That Vimeo video is unavailable');
  return root;
};

/* --- platform discovery --------------------------------------------- */
RENDERERS.platforms = function () {
  var root = el('div', { class: 'vt-app vt-platforms' });
  root.setAttribute('data-title', 'Platforms \u00b7 measured');
  root.appendChild(sectionHead('Every platform, measured', 'What actually answers without an account'));
  root.appendChild(platformNote('Each row is the result of a live anonymous request from this server. "None" means the platform refused, not that OJBS did not try.'));
  var host = el('div');
  root.appendChild(host);
  fetchInto(host, '/api/capabilities', function (data) {
    var rows = data.platforms || [];
    var table = el('div', { class: 'pf-table' });
    var head = el('div', { class: 'pf-row pf-head' },
      el('span', { text: 'Platform' }),
      el('span', { text: 'Search' }),
      el('span', { text: 'Feed' }),
      el('span', { text: 'Profile' }),
      el('span', { text: 'Playback' }));
    table.appendChild(head);
    rows.forEach(function (row) {
      var canOpen = ['youtube', 'tiktok', 'bluesky', 'mastodon', 'tumblr', 'dailymotion'].indexOf(row.id) >= 0;
      var cell = el('div', {
        class: 'pf-row' + (canOpen ? ' is-live' : ''),
        onclick: canOpen ? function () { navigate(PLATFORM_HOME[row.id]); } : null
      },
        el('span', { class: 'pf-name', text: row.name }),
        el('span', { class: 'pf-val pf-' + row.search, 'data-label': 'Search', text: row.search }),
        el('span', { class: 'pf-val pf-' + row.feed, 'data-label': 'Feed', text: row.feed }),
        el('span', { class: 'pf-val pf-' + row.profile, 'data-label': 'Profile', text: row.profile }),
        el('span', { class: 'pf-val', 'data-label': 'Playback', text: row.playback }));
      table.appendChild(cell);
      table.appendChild(el('p', { class: 'pf-note', text: row.note }));
    });
    var wrap = el('div');
    wrap.appendChild(table);
    return wrap;
  }, 'Capabilities are unavailable');
  return root;
};
var PLATFORM_HOME = {
  youtube: 'ojbs://yt',
  tiktok: 'ojbs://ttu/',
  bluesky: 'ojbs://bsky',
  mastodon: 'ojbs://masto',
  tumblr: 'ojbs://tumblr',
  dailymotion: 'ojbs://dm',
  reddit: 'ojbs://rd/popular?sort=hot'
};
/* ------------------------------------------------------------- chrome UI */

function open(input) {
  navigate(input);
  addressEl.blur();
}

function renderPanel() {
  panelBody.textContent = '';
  var list = state.panel === 'history' ? state.history : state.bookmarks;
  if (!list.length) {
    panelBody.appendChild(el('div', { class: 'empty', text: state.panel === 'history' ? 'Nothing here yet.' : 'No bookmarks yet. Hit the star in the toolbar.' }));
    return;
  }
  list.forEach(function (entry, i) {
    var main = el('div', { class: 'entry-main' },
      el('div', { class: 'entry-title', text: entry.title || entry.input }),
      el('div', { class: 'entry-sub', text: entry.input })
    );
    var del = el('button', {
      class: 'entry-del',
      'aria-label': 'Remove',
      onclick: function (ev) {
        ev.stopPropagation();
        if (state.panel === 'history') state.history.splice(i, 1);
        else state.bookmarks.splice(i, 1);
        renderPanel(); save();
      }
    }, icon('M5 5l10 10M15 5L5 15'));

    panelBody.appendChild(el('button', {
      class: 'entry',
      onclick: function () { open(entry.input); renderPanel(); }
    }, main, del));
  });
}

function toggleBookmark() {
  var tab = activeTab();
  if (!tab || tab.input === 'ojbs://home') { toast('Open a page first'); return; }
  var idx = state.bookmarks.findIndex(function (b) { return b.input === tab.input; });
  if (idx >= 0) {
    state.bookmarks.splice(idx, 1);
    toast('Bookmark removed');
  } else {
    state.bookmarks.unshift({ input: tab.input, title: tab.title, at: Date.now() });
    toast('Bookmarked');
  }
  renderActive(false);
  renderPanel();
  save();
}

function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  document.querySelector('meta[name="color-scheme"]').setAttribute('content', state.theme);
}

/* ------------------------------------------------------------------ boot */

function boot() {
  viewport = document.getElementById('viewport');
  tabsEl = document.getElementById('tabs');
  addressEl = document.getElementById('address');
  backBtn = document.getElementById('back');
  forwardBtn = document.getElementById('forward');
  bookmarkBtn = document.getElementById('bookmark-toggle');
  panelEl = document.getElementById('panel');
  panelBody = document.getElementById('panel-body');

  var restored = load();
  applyTheme();

  if (!restored || !state.tabs.length) {
    var t = newTab('ojbs://home', true);
    t.route = { kind: 'home' };
    t.stack = ['ojbs://home'];
    t.index = 0;
  } else {
    state.tabs.forEach(function (tab) {
      tab.route = parseInput(tab.input);
      tab.stack = [tab.input];
      tab.index = 0;
    });
  }

  renderTabs();
  renderActive(false);

  addressEl.addEventListener('input', syncScheme);

  document.getElementById('omnibox').addEventListener('submit', function (ev) {
    ev.preventDefault();
    if (addressEl.value.trim()) open(addressEl.value.trim());
  });

  document.getElementById('new-tab').addEventListener('click', function () {
    var t = newTab('ojbs://home', true);
    t.route = { kind: 'home' };
    t.stack = ['ojbs://home'];
    t.index = 0;
    renderTabs(); renderActive(false); addressEl.focus(); save();
  });

  backBtn.addEventListener('click', function () {
    var tab = activeTab();
    if (!tab || tab.index <= 0) return;
    tab.index -= 1;
    tab.input = tab.stack[tab.index];
    tab.route = parseInput(tab.input);
    renderActive(true); renderTabs(); save();
  });

  forwardBtn.addEventListener('click', function () {
    var tab = activeTab();
    if (!tab || tab.index >= tab.stack.length - 1) return;
    tab.index += 1;
    tab.input = tab.stack[tab.index];
    tab.route = parseInput(tab.input);
    renderActive(true); renderTabs(); save();
  });

  document.getElementById('reload').addEventListener('click', function () {
    renderActive(true);
  });

  bookmarkBtn.addEventListener('click', toggleBookmark);

  document.getElementById('theme-toggle').addEventListener('click', function () {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme(); save();
  });

  document.getElementById('panel-toggle').addEventListener('click', function () {
    panelEl.hidden = !panelEl.hidden;
    if (!panelEl.hidden) renderPanel();
  });

  document.getElementById('panel-close').addEventListener('click', function () {
    panelEl.hidden = true;
  });

  document.querySelectorAll('.panel-tab').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.panel-tab').forEach(function (b) { b.classList.remove('is-active'); });
      btn.classList.add('is-active');
      state.panel = btn.getAttribute('data-panel');
      renderPanel();
    });
  });

  document.getElementById('clear-history').addEventListener('click', function () {
    state.history = [];
    renderPanel(); save();
    toast('History cleared');
  });

  // Platform switcher: one row, the OJBS way to move between apps. Only
  // surfaces that actually resolve anonymously are listed; a chip that would
  // land on a login wall is worse than no chip.
  var appsEl = document.getElementById('apps');
  [
    { label: 'YouTube', input: 'ojbs://yt', app: 'youtube' },
    { label: 'Shorts', input: 'ojbs://shorts', app: 'youtube' },
    { label: 'TikTok', input: 'ojbs://ttu/', app: 'tiktok' },
    { label: 'Bluesky', input: 'ojbs://bsky', app: 'bluesky' },
    { label: 'Mastodon', input: 'ojbs://masto', app: 'mastodon' },
    { label: 'Tumblr', input: 'ojbs://tumblr', app: 'tumblr' },
    { label: 'Dailymotion', input: 'ojbs://dm', app: 'dailymotion' },
    { label: 'Reddit', input: 'ojbs://rd/popular', app: 'reddit' },
    { label: 'Platforms', input: 'ojbs://platforms', app: 'ojbs' }
  ].forEach(function (item) {
    appsEl.appendChild(el('button', {
      class: 'app-chip',
      type: 'button',
      'data-app': item.app,
      text: item.label,
      onclick: function () { open(item.input); }
    }));
  });

  // Platform shortcut chips.
  var shortcuts = document.getElementById('shortcuts');
  [
    { label: 'Home', input: 'ojbs://home' },
    { label: 'YouTube', input: 'ojbs://ytc/UC_x5XG1OV2P6uZZ5FSM9Ttw' },
    { label: 'Reddit', input: 'ojbs://rd/popular?sort=hot' },
    { label: 'TikTok', input: 'ojbs://tt/6718335390845095173' },
    { label: 'Facebook', input: 'ojbs://fb/' + encodeURIComponent('https://www.facebook.com/nasa') },
    { label: 'Bluesky', input: 'ojbs://bsky' },
    { label: 'Mastodon', input: 'ojbs://masto' },
    { label: 'Tumblr', input: 'ojbs://tumblr' },
    { label: 'Dailymotion', input: 'ojbs://dm' },
    { label: 'Platforms', input: 'ojbs://platforms' }
  ].forEach(function (s) {
    shortcuts.appendChild(el('button', { class: 'chip', text: s.label, onclick: function () { open(s.input); } }));
  });

  // Keyboard shortcuts.
  document.addEventListener('keydown', function (ev) {
    var mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key === 't') { ev.preventDefault(); document.getElementById('new-tab').click(); }
    else if (mod && ev.key === 'w') { ev.preventDefault(); if (activeTab()) closeTab(activeTab().id); }
    else if (mod && ev.key === 'l') { ev.preventDefault(); addressEl.focus(); addressEl.select(); }
    else if (mod && ev.key === 'd') { ev.preventDefault(); toggleBookmark(); }
    else if (mod && ev.key === 'r') { ev.preventDefault(); renderActive(true); }
    else if (ev.altKey && ev.key === 'ArrowLeft') { ev.preventDefault(); backBtn.click(); }
    else if (ev.altKey && ev.key === 'ArrowRight') { ev.preventDefault(); forwardBtn.click(); }
    else if (ev.key === 'Escape' && !panelEl.hidden) { panelEl.hidden = true; }
  });

  // Routing across reloads and deep links: #ojbs://...
  // A typed address and the browser's back/forward both arrive here. The route
  // is restored with replace, so returning to a page does not stack a second
  // browser entry for it.
  function readHash() {
    var h = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (!h) return;
    var tab = activeTab();
    if (tab && tab.input === h) return;
    navigate(h, { replace: true });
  }
  window.addEventListener('hashchange', readHash);
  window.addEventListener('popstate', readHash);
  if (location.hash.length > 1) {
    navigate(decodeURIComponent(location.hash.replace(/^#/, '')), { replace: true });
  }

  if (navigator.storage && navigator.storage.persist) {
    navigator.storage.persist().catch(function () {});
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot);
} else {
  boot();
}
