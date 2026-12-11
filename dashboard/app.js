// Token Radar's page: it reads window.RADAR (written beside dashboard/ by main.ts) and renders the
// ranked board, a log-log value map, a filterable and sortable table, and the selected protocol's
// full calculation and farm plan. No network and no framework: every byte it shows is in data.js.
(function () {
  'use strict';

  var D = window.RADAR;
  if (!D || !D.rows || !D.rows.length) return;

  var state = {
    q: '',
    cat: 'all',
    chain: 'all',
    watch: false,
    sort: 'rank',
    dir: 1,
    selected: D.rows[0].slug
  };

  var bySlug = {};
  D.rows.forEach(function (r) { bySlug[r.slug] = r; });

  var watchset = {};
  // main.ts writes the snapshot's watchlist slugs, so the page marks the same rows the gate counts.
  (D.watchlist || []).forEach(function (s) { watchset[s] = true; });

  // ------------------------------------------------------------ formatting

  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    var a = Math.abs(n);
    if (a >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (a >= 1e6) return '$' + (n / 1e6).toFixed(a >= 1e8 ? 0 : 1) + 'M';
    if (a >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return '$' + Math.round(n);
  }
  function fmtPct(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'no reading';
    return (n > 0 ? '+' : '') + n.toFixed(1) + '%';
  }
  function fmtAge(days) {
    if (days === null || days === undefined) return 'not recorded';
    if (days >= 365) return (days / 365).toFixed(1) + 'y';
    return Math.round(days) + 'd';
  }
  function fmtMult(n) {
    if (!isFinite(n)) return 'n/a';
    return (n >= 100 ? n.toFixed(0) : n >= 1 ? n.toFixed(2) : n.toFixed(3)) + '\u00d7';
  }
  function round6(n) { return Math.round(n * 1e6) / 1e6; }
  function days(n) { return Math.round(n).toLocaleString('en-US') + ' d'; }

  // ------------------------------------------------------------ dom helpers

  function h(tag, props) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (k) {
        if (k === 'class') node.className = props[k];
        else if (k === 'text') node.textContent = props[k];
        else if (k.indexOf('on') === 0) node.addEventListener(k.slice(2), props[k]);
        else if (props[k] !== null && props[k] !== undefined) node.setAttribute(k, props[k]);
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var kid = arguments[i];
      if (kid === null || kid === undefined) continue;
      if (Array.isArray(kid)) kid.forEach(function (c) { if (c) node.appendChild(c); });
      else if (typeof kid === 'string') node.appendChild(document.createTextNode(kid));
      else node.appendChild(kid);
    }
    return node;
  }

  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }

  // ------------------------------------------------------------ header + kpis

  function renderTop() {
    var top = document.getElementById('topmeta');
    clear(top);
    [['Snapshot', D.as_of], ['Watchlist floor', fmtUsd(D.floor_usd) + ' TVL'], ['Model', D.model_version], ['Ranked', D.board_size + ' protocols']]
      .forEach(function (pair) {
        top.appendChild(h('div', null, h('dt', { text: pair[0] }), h('dd', { text: pair[1] })));
      });
  }

  function renderKpis() {
    var box = document.getElementById('kpis');
    clear(box);
    var top = D.rows[0];
    var cards = [
      ['Ranked candidates', String(D.board_size), D.early_size + ' of them outside the watchlist'],
      ['Watchlist covered', D.watchlist_covered + ' / ' + D.watchlist_size, 'every slug the snapshot names'],
      ['Highest implied value', fmtUsd(top.implied_value_usd), top.name + ' at rank 1'],
      ['Market peer median', fmtMult(D.market_median), 'market cap / TVL over ' + D.market_peers + ' live protocols']
    ];
    cards.forEach(function (c, i) {
      box.appendChild(h('div', { class: 'kpi' + (i === 2 ? ' accent' : '') },
        h('span', { text: c[0] }),
        h('b', { text: c[1] }),
        h('em', { text: c[2] })
      ));
    });
  }

  // ------------------------------------------------------------ model panel

  function renderModel() {
    var box = document.getElementById('modelbar');
    clear(box);
    var m = D.model;
    box.appendChild(h('div', null,
      h('h2', { id: 'model-title', text: 'How the model works' }),
      h('div', { class: 'formula', style: null },
        'implied = TVL \u00d7 ',
        h('b', { text: 'peer multiple' }), ' \u00d7 ',
        h('b', { text: 'maturity' }), ' \u00d7 ',
        h('b', { text: 'momentum' })
      ),
      h('p', { class: 'note' },
        'Ranked: ', h('b', { text: String(D.board_size) }),
        ' protocols that record no token, the ' + D.watchlist_size + ' watchlist slugs plus ' + D.early_size + ' more. Set apart: ',
        h('b', { text: String(D.live_size) }),
        ' protocols whose token already trades, their market caps shown as facts, and ' + D.products_set_aside + ' wrapped, staked, bridged, exchange or versioned records.'
      )
    ));
    box.appendChild(h('div', { class: 'terms' },
      h('div', { class: 'term' },
        h('b', { text: 'Peer multiple' }),
        h('span', { text: 'Median market cap / TVL of the live protocols in the same category, each ratio clamped to ' + m.peer_floor + '\u2013' + m.peer_cap + ', then pulled toward the ' + fmtMult(D.market_median) + ' market median by peer count: (n\u00b7m + ' + m.peer_prior + '\u00b7market)/(n + ' + m.peer_prior + ').' })
      ),
      h('div', { class: 'term' },
        h('b', { text: 'Maturity' }),
        h('span', { text: m.maturity_start + ' on the day a protocol is first listed, rising to 1.0 after ' + Math.round(m.maturity_days / 365) + ' years with no token. A missing listed date takes the snapshot median of ' + D.age_median + ' days and is marked not recorded.' })
      ),
      h('div', { class: 'term' },
        h('b', { text: 'Momentum' }),
        h('span', { text: '1 + clamp(7-day TVL change, ' + m.momentum_floor + '% to +' + m.momentum_cap + '%) / 100 \u00d7 ' + m.momentum_weight + ', so one wild week moves the value by at most half its own size.' })
      )
    ));
  }

  // ------------------------------------------------------------ value map

  var MAP_W = 880, MAP_H = 168, PAD = { l: 46, r: 12, t: 12, b: 22 };

  function logScale(values, pad) {
    var logs = values.map(function (v) { return Math.log10(Math.max(1, v)); });
    var lo = Math.min.apply(null, logs), hi = Math.max.apply(null, logs);
    var span = Math.max(0.5, hi - lo);
    return { lo: lo - span * pad, hi: hi + span * pad };
  }
  function scaleX(v, d) {
    var t = (Math.log10(Math.max(1, v)) - d.lo) / (d.hi - d.lo);
    return PAD.l + t * (MAP_W - PAD.l - PAD.r);
  }
  function scaleY(v, d) {
    var t = (Math.log10(Math.max(1, v)) - d.lo) / (d.hi - d.lo);
    return MAP_H - PAD.b - t * (MAP_H - PAD.t - PAD.b);
  }
  function tickLabel(v) {
    var a = Math.abs(v);
    if (a >= 1e9) return '$' + (v / 1e9) + 'B';
    if (a >= 1e6) return '$' + (v / 1e6) + 'M';
    if (a >= 1e3) return '$' + (v / 1e3) + 'K';
    return '$' + v;
  }

  function renderMap() {
    var host = document.getElementById('map');
    clear(host);
    if (typeof document.createElementNS !== 'function') return;
    var NS = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', '0 0 ' + MAP_W + ' ' + MAP_H);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'TVL against implied value, log scale, one point per ranked protocol');

    var xs = D.rows.map(function (r) { return r.tvl_usd; });
    var ys = D.rows.map(function (r) { return r.implied_value_usd; });
    var xd = logScale(xs, 0.06), yd = logScale(ys, 0.1);

    function node(tag, attrs) {
      var el = document.createElementNS(NS, tag);
      Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
      return el;
    }

    for (var e = 5; e <= 12; e++) {
      var xv = Math.pow(10, e);
      if (xv > Math.pow(10, xd.lo) && xv < Math.pow(10, xd.hi)) {
        var x = scaleX(xv, xd);
        svg.appendChild(node('line', { class: 'grid-line', x1: x, y1: PAD.t, x2: x, y2: MAP_H - PAD.b }));
        var tx = node('text', { class: 'tick', x: x, y: MAP_H - 7, 'text-anchor': 'middle' });
        tx.textContent = tickLabel(xv);
        svg.appendChild(tx);
      }
    }
    for (var y = 4; y <= 12; y++) {
      var yv = Math.pow(10, y);
      if (yv > Math.pow(10, yd.lo) && yv < Math.pow(10, yd.hi)) {
        var py = scaleY(yv, yd);
        svg.appendChild(node('line', { class: 'grid-line', x1: PAD.l, y1: py, x2: MAP_W - PAD.r, y2: py }));
        var ty = node('text', { class: 'tick', x: PAD.l - 6, y: py + 3, 'text-anchor': 'end' });
        ty.textContent = tickLabel(yv);
        svg.appendChild(ty);
      }
    }
    svg.appendChild(node('line', { class: 'axis-line', x1: PAD.l, y1: MAP_H - PAD.b, x2: MAP_W - PAD.r, y2: MAP_H - PAD.b }));
    svg.appendChild(node('line', { class: 'axis-line', x1: PAD.l, y1: PAD.t, x2: PAD.l, y2: MAP_H - PAD.b }));

    function axisText(x, y, text, anchor) {
      var t = node('text', { class: 'axis-label', x: x, y: y, 'text-anchor': anchor });
      t.textContent = text;
      svg.appendChild(t);
    }
    axisText(PAD.l, 8, 'implied value', 'start');
    axisText(MAP_W - PAD.r, MAP_H - 7, 'TVL', 'end');

    var top10 = {};
    D.rows.forEach(function (r) { if (r.rank <= 10) top10[r.slug] = true; });

    function dot(r, cls, radius, fill, stroke) {
      var c = node('circle', {
        class: 'dot ' + cls,
        'data-slug': r.slug,
        cx: scaleX(r.tvl_usd, xd).toFixed(1),
        cy: scaleY(r.implied_value_usd, yd).toFixed(1),
        r: radius,
        fill: fill,
        stroke: stroke || 'none',
        'stroke-width': stroke && stroke !== 'none' ? 1.4 : 0
      });
      var t = document.createElementNS(NS, 'title');
      t.textContent = r.name + ': ' + fmtUsd(r.tvl_usd) + ' TVL, ' + fmtUsd(r.implied_value_usd) + ' implied';
      c.appendChild(t);
      svg.appendChild(c);
    }

    D.rows.forEach(function (r) { if (!watchset[r.slug] && !top10[r.slug]) dot(r, 'other', 2.1, '#55657c'); });
    D.rows.forEach(function (r) { if (watchset[r.slug]) dot(r, 'watch', 3.1, 'none', '#f3b53f'); });
    D.rows.forEach(function (r) { if (top10[r.slug]) dot(r, 'top', 2.7, '#49c8ef'); });

    var sel = bySlug[state.selected];
    if (sel) {
      svg.appendChild(node('circle', {
        cx: scaleX(sel.tvl_usd, xd).toFixed(1),
        cy: scaleY(sel.implied_value_usd, yd).toFixed(1),
        r: 5.6, fill: 'none', stroke: '#ffffff', 'stroke-width': 1.4
      }));
    }

    svg.addEventListener('click', function (ev) {
      var el = ev.target;
      if (el && el.tagName === 'circle' && el.classList.contains('dot')) {
        select(el.getAttribute('data-slug'));
      }
    });

    host.appendChild(svg);

    var legend = document.getElementById('legend');
    clear(legend);
    [['k-top', 'top ten by implied value'], ['k-watch', 'watchlist protocol'], ['k-other', 'other pre-token'], ['k-sel', 'selected']]
      .forEach(function (pair) {
        legend.appendChild(h('li', null, h('i', { class: pair[0] }), h('span', { text: pair[1] })));
      });
  }

  // ------------------------------------------------------------ filters

  function categoryList() {
    var seen = {};
    D.rows.forEach(function (r) { seen[r.category || 'Uncategorised'] = true; });
    return Object.keys(seen).sort();
  }
  function chainList() {
    var counts = {};
    D.rows.forEach(function (r) {
      (r.chains || []).forEach(function (c) { counts[c] = (counts[c] || 0) + 1; });
    });
    return Object.keys(counts).sort(function (a, b) { return counts[b] - counts[a] || (a < b ? -1 : 1); });
  }

  function baseRows() {
    var q = state.q.trim().toLowerCase();
    return D.rows.filter(function (r) {
      if (state.cat !== 'all' && (r.category || 'Uncategorised') !== state.cat) return false;
      if (state.chain !== 'all' && (r.chains || []).indexOf(state.chain) < 0) return false;
      if (!q) return true;
      var hay = [r.name, r.slug, r.category || '', (r.chains || []).join(' ')].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
  }

  function sortRows(list) {
    var key = state.sort, dir = state.dir;
    function val(r) {
      if (key === 'name') return r.name.toLowerCase();
      if (key === 'tvl') return r.tvl_usd;
      if (key === 'growth') return r.change_7d;
      if (key === 'age') return r.age_days;
      if (key === 'peer') return r.peer_multiple;
      if (key === 'implied') return r.implied_value_usd;
      return r.rank;
    }
    return list.slice().sort(function (a, b) {
      var av = val(a), bv = val(b);
      if (av === null || av === undefined) return 1;
      if (bv === null || bv === undefined) return -1;
      if (av < bv) return -1 * dir;
      if (av > bv) return 1 * dir;
      return a.rank - b.rank;
    });
  }

  function controlRow() {
    var box = document.getElementById('controls');
    clear(box);

    var search = h('input', { type: 'search', id: 'q', placeholder: 'Search protocol, category or chain', 'aria-label': 'Search the board', value: state.q });
    search.addEventListener('input', function () { state.q = search.value; renderBoard(); });

    var cat = h('select', { id: 'cat', 'aria-label': 'Filter by category' }, h('option', { value: 'all', text: 'All categories' }));
    categoryList().forEach(function (c) {
      cat.appendChild(h('option', { value: c, text: c, selected: c === state.cat ? 'selected' : null }));
    });
    cat.addEventListener('change', function () { state.cat = cat.value; renderBoard(); });

    var chain = h('select', { id: 'chain', 'aria-label': 'Filter by chain' }, h('option', { value: 'all', text: 'All chains' }));
    chainList().slice(0, 40).forEach(function (c) {
      chain.appendChild(h('option', { value: c, text: c, selected: c === state.chain ? 'selected' : null }));
    });
    chain.addEventListener('change', function () { state.chain = chain.value; renderBoard(); });

    var toggle = h('button', { type: 'button', class: 'toggle', id: 'watch', 'aria-pressed': state.watch ? 'true' : 'false' },
      h('i', { 'aria-hidden': 'true' }), h('span', { id: 'watch-label', text: '' }));
    toggle.addEventListener('click', function () {
      state.watch = !state.watch;
      toggle.setAttribute('aria-pressed', state.watch ? 'true' : 'false');
      renderBoard();
    });

    var count = h('span', { class: 'count', id: 'count', text: '' });

    box.appendChild(search);
    box.appendChild(cat);
    box.appendChild(chain);
    box.appendChild(toggle);
    box.appendChild(count);
  }

  function updateCounts(base, shown) {
    var w = base.filter(function (r) { return watchset[r.slug]; }).length;
    var label = state.watch ? 'watchlist only \u00b7 ' + w + ' of ' + base.length + ' rows' : base.length + ' rows';
    var node = document.getElementById('watch-label');
    if (node) node.textContent = label;
    var count = document.getElementById('count');
    if (count) count.textContent = shown + ' shown \u00b7 ' + D.watchlist_size + ' watchlist';
  }

  // ------------------------------------------------------------ table

  function sortHeader(key, label, cls) {
    var active = state.sort === key;
    var th = h('th', {
      scope: 'col',
      class: cls || '',
      'aria-sort': active ? (state.dir > 0 ? 'ascending' : 'descending') : 'none'
    });
    var btn = h('button', {
      type: 'button',
      text: label,
      onclick: function () {
        if (state.sort === key) state.dir = -state.dir;
        else { state.sort = key; state.dir = key === 'name' ? 1 : -1; }
        renderBoard();
      }
    });
    th.appendChild(btn);
    if (active) th.appendChild(h('span', { class: 'arrow', 'aria-hidden': 'true', text: state.dir > 0 ? '\u25b2' : '\u25bc' }));
    return th;
  }

  function renderBoard() {
    var base = baseRows();
    var list = sortRows(state.watch ? base.filter(function (r) { return watchset[r.slug]; }) : base);

    updateCounts(base, list.length);

    var wrap = document.getElementById('table-wrap');
    clear(wrap);

    if (!list.length) {
      wrap.appendChild(h('div', { class: 'empty' },
        h('p', { text: 'No protocol on the board matches that filter.' }),
        h('p', { class: 'meta', text: 'Clear the search or choose another category, chain or the watchlist toggle.' })
      ));
      return;
    }

    var maxImplied = list[0] ? Math.max.apply(null, list.map(function (r) { return r.implied_value_usd; })) : 1;

    var head = h('tr', null,
      sortHeader('rank', 'Rank', 'col-rank num'),
      sortHeader('name', 'Protocol'),
      sortHeader('tvl', 'TVL', 'num col-tvl'),
      sortHeader('growth', '7d', 'num col-growth'),
      sortHeader('age', 'Age', 'num col-age'),
      sortHeader('peer', 'Peer', 'num col-peer'),
      sortHeader('implied', 'Implied value', 'num col-implied')
    );

    var body = h('tbody');
    list.forEach(function (r) {
      var growthCls = r.change_7d === null ? 'flat' : r.change_7d >= 0 ? 'pos' : 'neg';
      var tr = h('tr', {
        class: r.slug === state.selected ? 'is-selected' : '',
        tabindex: '0',
        'aria-selected': r.slug === state.selected ? 'true' : 'false',
        onclick: function () { select(r.slug); },
        onkeydown: function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); select(r.slug); } }
      },
        h('td', { class: 'num rank', text: String(r.rank) }),
        h('td', { class: 'name' },
          h('b', { text: r.name }, watchset[r.slug] ? h('span', { class: 'chip', text: 'watchlist' }) : null),
          h('span', { text: (r.category || 'Uncategorised') + ' \u00b7 ' + ((r.chains || []).slice(0, 2).join(', ') || 'chain not recorded') })
        ),
        h('td', { class: 'num', text: fmtUsd(r.tvl_usd) }),
        h('td', { class: 'num ' + growthCls, text: r.change_7d === null ? 'n/a' : fmtPct(r.change_7d) }),
        h('td', { class: 'num', text: r.age_recorded ? fmtAge(r.age_days) : 'not recorded' }),
        h('td', { class: 'num', text: fmtMult(r.peer_multiple) }),
        h('td', { class: 'num' },
          h('div', { class: 'implied' },
            h('span', { class: 'bar', 'aria-hidden': 'true' },
              h('i', { style: 'width:' + Math.max(4, Math.round((r.implied_value_usd / maxImplied) * 100)) + '%' })
            ),
            h('b', { text: fmtUsd(r.implied_value_usd) })
          )
        )
      );
      body.appendChild(tr);
    });

    var table = h('table', null, h('thead', null, head), body);
    wrap.appendChild(table);
  }

  // ------------------------------------------------------------ detail

  function recompute(r) {
    var m = D.model;
    var age = r.age_days === null || r.age_days === undefined ? D.age_median : r.age_days;
    var maturity = m.maturity_start + (1 - m.maturity_start) * (Math.min(Math.max(age, 0), m.maturity_days) / m.maturity_days);
    var pct = Math.min(m.momentum_cap, Math.max(m.momentum_floor, r.change_7d === null || r.change_7d === undefined ? 0 : r.change_7d));
    var momentum = 1 + (pct / 100) * m.momentum_weight;
    return Math.max(1, Math.round(r.tvl_usd * r.peer_multiple * round6(maturity) * round6(momentum)));
  }

  function stat(label, value, note) {
    return h('div', null,
      h('dt', { text: label }),
      h('dd', null, value, note ? h('small', { text: note }) : null)
    );
  }

  // One farm step reads "<action>. Cost: <cost>. Time: <time>.": the action is the bold line,
  // the cost and time the muted line under it. Split on the last markers so an action that
  // happens to mention a cost or a time keeps its words, and render whatever is present.
  function splitStep(text) {
    var s = typeof text === 'string' ? text : '';
    var atCost = s.lastIndexOf(' Cost: ');
    var action = atCost >= 0 ? s.slice(0, atCost) : s;
    var rest = atCost >= 0 ? s.slice(atCost + 7) : '';
    var atTime = rest.lastIndexOf(' Time: ');
    var cost = atTime >= 0 ? rest.slice(0, atTime) : rest;
    var time = atTime >= 0 ? rest.slice(atTime + 7) : '';
    return {
      action: action.trim(),
      cost: cost.replace(/\.\s*$/, '').trim(),
      time: time.replace(/\.\s*$/, '').trim()
    };
  }

  function stepMeta(p) {
    var parts = [];
    if (p.cost) parts.push(p.cost);
    if (p.time) parts.push(p.time);
    return parts.length ? parts.join(' \u00b7 ') : '';
  }

  function renderDetail() {
    var box = document.getElementById('detail');
    var r = bySlug[state.selected];
    clear(box);
    if (!r) return;

    var onList = !!watchset[r.slug];
    var check = recompute(r);
    var agree = check === r.implied_value_usd;
    var ageNote = r.age_recorded ? fmtAge(r.age_days) : 'not recorded';
    var ageSub = r.age_recorded ? days(r.age_days) + ' listed' : 'median ' + D.age_median + ' d used';

    box.appendChild(h('div', null,
      h('p', { class: 'eyebrow', text: 'Rank ' + r.rank + ' of ' + D.board_size + (onList ? ' \u00b7 on the watchlist' : ' \u00b7 outside the watchlist') }),
      h('h2', { text: r.name }),
      h('p', { class: 'where', text: (r.category || 'Uncategorised') + ' \u00b7 ' + ((r.chains || []).join(', ') || 'chain not recorded') })
    ));

    box.appendChild(h('dl', { class: 'stats' },
      stat('TVL', fmtUsd(r.tvl_usd), 'snapshot'),
      stat('7-day TVL', r.change_7d === null ? 'n/a' : fmtPct(r.change_7d), 'snapshot'),
      stat('Age, no token', ageNote, ageSub),
      stat('Implied value', fmtUsd(r.implied_value_usd), 'model ' + D.model_version)
    ));

    var pn = r.peer_n;
    box.appendChild(h('div', { class: 'calc' },
      h('h3', { text: 'The calculation' }),
      h('div', { class: 'eq' },
        h('div', null, h('span', { text: 'TVL' }), h('b', { text: fmtUsd(r.tvl_usd) }), h('em', { text: 'snapshot' })),
        h('div', null, h('span', { text: '\u00d7 peer multiple' }), h('b', { text: fmtMult(r.peer_multiple) }), h('em', { text: 'n=' + pn + ', raw ' + fmtMult(r.peer_raw_median) })),
        h('div', null, h('span', { text: '\u00d7 maturity' }), h('b', { text: r.maturity_multiplier.toFixed(3) }), h('em', { text: r.age_recorded ? Math.round(r.age_days) + ' d, no token' : 'median age used' })),
        h('div', null, h('span', { text: '\u00d7 momentum' }), h('b', { text: r.momentum_multiplier.toFixed(3) }), h('em', { text: r.change_7d === null ? 'no 7d reading' : fmtPct(r.change_7d) + ' 7d' })),
        h('div', { class: 'total' }, h('span', { text: '= implied value' }), h('b', { text: fmtUsd(r.implied_value_usd) }), h('em', { text: 'rank ' + r.rank }))
      ),
      h('p', { text: 'Peer multiple ' + fmtMult(r.peer_multiple) + ' is the median of ' + pn + ' live ' + (r.category || 'uncategorised') + ' protocols (raw ' + fmtMult(r.peer_raw_median) + '), pulled toward the ' + fmtMult(D.market_median) + ' market median. ' + (agree ? 'Recomputed here: ' + fmtUsd(check) + ', the figure the board carries.' : 'Recomputed here: ' + fmtUsd(check) + ', which differs from the board.') })
    ));

    box.appendChild(h('div', { class: 'plan' },
      h('h3', { text: 'Farm plan' }),
      h('ol', null, (r.farm_steps || []).map(function (s) {
        var p = splitStep(s);
        var meta = stepMeta(p);
        return h('li', null,
          h('b', { text: p.action }),
          meta ? h('span', { class: 'step-meta', text: meta }) : null
        );
      }))
    ));

    box.appendChild(h('p', { class: 'fine', text: 'Every row uses this one function; no protocol name is special-cased. The plan is derived from category, chains, TVL and age. Implied value is an estimate from the snapshot, never a price or a promise of a launch.' }));
  }

  // ------------------------------------------------------------ selection + boot

  function select(slug) {
    state.selected = slug;
    renderMap();
    renderBoard();
    renderDetail();
  }

  renderTop();
  renderKpis();
  renderModel();
  controlRow();
  renderMap();
  renderBoard();
  renderDetail();
  document.getElementById('app').setAttribute('aria-busy', 'false');
})();
