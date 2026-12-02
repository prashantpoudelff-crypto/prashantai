/* Relay - browser edition.
 * Part 1 is plain logic (no DOM) so it can be tested in Node.
 * Part 2 is the user interface. Data is saved in localStorage only.
 */
(function () {
  'use strict';

  /* ------------------------------------------------------------------
   * Part 1: core logic
   * ---------------------------------------------------------------- */
  const STOP = new Set(
    ('the a an and or of to in on for is was are were we our what where did do ' +
      'does it that this with about from by at be as how when who which').split(' ')
  );

  const DAYS =
    'today|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|' +
    'next week|eod|end of day|\\d{1,2}/\\d{1,2}';
  const PROMISE = /^(I|We|[A-Z][a-z]+)\s*(?:'ll|will|am going to|are going to|can take)\s+(.+)$/;
  const DUE = new RegExp('\\b(?:by |on |before )?(' + DAYS + ')\\b', 'i');

  const DEFAULT_STYLE = {
    tone: 'friendly and concise',
    greeting: 'Hi',
    signoff: 'Thanks',
    detail: 'short',
    notes: [],
  };

  function pad(n) { return String(n).padStart(2, '0'); }

  function stamp() {
    const d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  function words(text) {
    return (text.toLowerCase().match(/[a-z0-9']+/g) || []).filter(function (w) {
      return !STOP.has(w);
    });
  }

  function sentences(text) {
    return text.split(/(?<=[.!?])\s+|\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
  }

  function extractCommitments(text) {
    const out = [];
    sentences(text).forEach(function (s) {
      const m = PROMISE.exec(s.replace(/[.!]+$/, ''));
      if (!m) return;
      const owner = m[1] === 'I' ? 'me' : m[1] === 'We' ? 'team' : m[1];
      const d = DUE.exec(s);
      out.push({ owner: owner, action: m[2], due: d ? d[1] : '' });
    });
    return out;
  }

  function overlapCount(wordList, querySet) {
    const seen = new Set(wordList);
    let n = 0;
    querySet.forEach(function (w) { if (seen.has(w)) n++; });
    return n;
  }

  function search(items, query, k) {
    const q = new Set(words(query));
    const scored = [];
    if (!q.size) return scored;
    items.forEach(function (item) {
      const bw = words(item.body);
      const overlap = overlapCount(bw, q);
      if (!overlap) return;
      const total = bw.filter(function (w) { return q.has(w); }).length;
      scored.push({
        item: item,
        overlap: overlap,
        score: overlap * 10 + total,
        confidence: overlap / q.size,
      });
    });
    scored.sort(function (a, b) { return b.score - a.score; });
    return scored.slice(0, k || 5);
  }

  function bestSnippet(body, query) {
    const q = new Set(words(query));
    let best = body;
    let bestN = -1;
    sentences(body).forEach(function (s) {
      const n = overlapCount(words(s), q);
      if (n > bestN) { best = s; bestN = n; }
    });
    return best;
  }

  function defaultState() {
    return {
      current: 'My first project',
      nextId: 1,
      projects: { 'My first project': { items: [], commitments: [] } },
      style: JSON.parse(JSON.stringify(DEFAULT_STYLE)),
      outbox: [],
    };
  }

  function addItem(state, project, source, text) {
    const p = state.projects[project];
    const item = { id: state.nextId++, source: source, body: text, created: stamp() };
    p.items.push(item);
    const found = extractCommitments(text).map(function (c) {
      return {
        id: state.nextId++,
        owner: c.owner,
        action: c.action,
        due: c.due,
        status: 'open',
        itemId: item.id,
        created: stamp(),
      };
    });
    found.forEach(function (c) { p.commitments.push(c); });
    return { item: item, found: found };
  }

  function briefData(project) {
    const open = project.commitments
      .filter(function (c) { return c.status === 'open'; })
      .sort(function (a, b) { return a.owner.localeCompare(b.owner); });
    const latest = project.items.slice(-5).reverse().map(function (i) {
      return { source: i.source, created: i.created, line: (sentences(i.body)[0] || '').slice(0, 120) };
    });
    return { open: open, latest: latest };
  }

  function draftText(style, to, instruction) {
    return style.greeting + ' ' + to + ',\n\n' + instruction + '\n\n' + style.signoff;
  }

  const core = {
    extractCommitments: extractCommitments,
    search: search,
    bestSnippet: bestSnippet,
    addItem: addItem,
    briefData: briefData,
    draftText: draftText,
    defaultState: defaultState,
    DEFAULT_STYLE: DEFAULT_STYLE,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = core;
  if (typeof document === 'undefined') return; // Node: stop before any UI code

  /* ------------------------------------------------------------------
   * Part 2: storage + interface
   * ---------------------------------------------------------------- */
  const KEY = 'relay.v1';

  function loadState() {
    const base = defaultState();
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        const merged = Object.assign(base, saved);
        merged.style = Object.assign({}, DEFAULT_STYLE, saved.style || {});
        if (!merged.projects[merged.current]) merged.current = Object.keys(merged.projects)[0];
        return merged;
      }
    } catch (e) { /* storage blocked or corrupted: start fresh */ }
    return base;
  }

  function saveState() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
  }

  let state = loadState();

  const $ = function (sel) { return document.querySelector(sel); };

  // Build elements safely (text is never parsed as HTML).
  function h(tag, props) {
    const el = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      const v = props[k];
      if (k === 'class') el.className = v;
      else if (k.indexOf('on') === 0) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v);
    });
    Array.prototype.slice.call(arguments, 2).forEach(function add(kid) {
      if (Array.isArray(kid)) return kid.forEach(add);
      if (kid == null) return;
      el.append(kid.nodeType ? kid : String(kid));
    });
    return el;
  }

  function project() { return state.projects[state.current]; }

  function say(target, text, good) {
    target.replaceChildren(h('p', { class: 'notice' + (good ? ' good' : '') }, text));
  }

  /* ---- Projects + tabs ---- */
  function renderProjects() {
    const sel = $('#projectSelect');
    sel.replaceChildren.apply(sel, Object.keys(state.projects).map(function (name) {
      const o = h('option', { value: name }, name);
      if (name === state.current) o.selected = true;
      return o;
    }));
  }

  const tabButtons = Array.prototype.slice.call(document.querySelectorAll('.tab'));
  const panels = Array.prototype.slice.call(document.querySelectorAll('.panel'));
  let activeTab = 'add';

  const renderers = {
    add: function () { /* static form */ },
    ask: function () { $('#askResult').replaceChildren(); },
    commitments: renderCommitments,
    brief: renderBrief,
    draft: function () { $('#draftOut').replaceChildren(); renderOutbox(); },
    style: renderStyle,
  };

  function setTab(name) {
    activeTab = name;
    tabButtons.forEach(function (b) {
      const on = b.dataset.tab === name;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', String(on));
    });
    panels.forEach(function (p) { p.hidden = p.id !== 'panel-' + name; });
    renderers[name]();
  }

  tabButtons.forEach(function (b) {
    b.addEventListener('click', function () { setTab(b.dataset.tab); });
  });

  $('#projectSelect').addEventListener('change', function (e) {
    state.current = e.target.value;
    saveState();
    $('#addResult').replaceChildren();
    setTab(activeTab);
  });

  $('#newProject').addEventListener('submit', function (e) {
    e.preventDefault();
    const name = $('#newProjectName').value.trim();
    if (!name) return;
    if (!state.projects[name]) state.projects[name] = { items: [], commitments: [] };
    state.current = name;
    $('#newProjectName').value = '';
    saveState();
    renderProjects();
    setTab(activeTab);
  });

  /* ---- Add notes ---- */
  function showFound(found) {
    const box = $('#addResult');
    const kids = [h('p', { class: 'notice good' }, 'Saved to "' + state.current + '".')];
    if (found.length) {
      kids.push(h('p', { class: 'notice' }, 'Commitments spotted (remove any that are wrong in the Commitments tab):'));
      found.forEach(function (c) {
        kids.push(h('div', { class: 'card' },
          h('strong', {}, c.owner), ': ' + c.action,
          c.due ? h('span', { class: 'badge' }, ' due ' + c.due) : null));
      });
    } else {
      kids.push(h('p', { class: 'notice' }, 'No commitments found in that text.'));
    }
    box.replaceChildren.apply(box, kids);
  }

  $('#addForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const text = $('#addText').value.trim();
    if (!text) return;
    const res = addItem(state, state.current, $('#source').value, text);
    saveState();
    $('#addText').value = '';
    showFound(res.found);
  });

  $('#sampleBtn').addEventListener('click', function () {
    const samples = [
      ['meeting', 'Sam will send the revised vendor contract by Friday. We agreed the vendor contract renewal is capped at 5 percent. I\'ll book the legal review tomorrow.'],
      ['chat', 'Priya: budget approved for Q1. Priya will share the pricing sheet on Monday.'],
    ];
    const all = [];
    samples.forEach(function (s) { addItem(state, state.current, s[0], s[1]).found.forEach(function (c) { all.push(c); }); });
    saveState();
    showFound(all);
  });

  /* ---- Ask ---- */
  $('#askForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const question = $('#askInput').value.trim();
    const box = $('#askResult');
    const hits = search(project().items, question, 5);
    if (!hits.length) {
      say(box, 'I don\'t have anything on that in this project yet. Add notes in the "Add notes" tab first.');
      return;
    }
    const kids = [];
    if (hits[0].confidence < 0.5) {
      kids.push(h('p', {}, h('span', { class: 'badge warn' }, 'Not sure'),
        'These only partly match your question. Check the sources.'));
    } else {
      kids.push(h('p', {}, h('span', { class: 'badge ok' }, 'Good match'), 'Closest passages:'));
    }
    hits.slice(0, 3).forEach(function (hit, i) {
      kids.push(h('div', { class: 'card' },
        h('div', {}, '[' + (i + 1) + '] ' + bestSnippet(hit.item.body, question)),
        h('div', { class: 'meta' }, hit.item.source + ' · ' + hit.item.created)));
    });
    box.replaceChildren.apply(box, kids);
  });

  /* ---- Commitments ---- */
  function setStatus(id, status) {
    project().commitments.forEach(function (c) { if (c.id === id) c.status = status; });
    saveState();
    renderCommitments();
  }

  function renderCommitments() {
    const box = $('#commitList');
    const open = project().commitments.filter(function (c) { return c.status === 'open'; });
    if (!open.length) { say(box, 'No open commitments.'); return; }
    box.replaceChildren.apply(box, open.map(function (c) {
      return h('div', { class: 'card commit' },
        h('div', {}, h('strong', {}, c.owner), ': ' + c.action,
          c.due ? h('span', { class: 'badge' }, ' due ' + c.due) : null),
        h('div', { class: 'actions' },
          h('button', { class: 'small', onclick: function () { setStatus(c.id, 'done'); } }, 'Done'),
          h('button', { class: 'small', onclick: function () { setStatus(c.id, 'dropped'); } }, 'Drop')));
    }));
  }

  /* ---- Brief ---- */
  function renderBrief() {
    const box = $('#briefOut');
    const data = briefData(project());
    const kids = [h('h3', {}, 'Open commitments')];
    if (!data.open.length) kids.push(h('p', { class: 'notice' }, 'None.'));
    data.open.forEach(function (c) {
      kids.push(h('div', { class: 'card' }, h('strong', {}, c.owner), ': ' + c.action,
        c.due ? h('span', { class: 'badge' }, ' due ' + c.due) : null));
    });
    kids.push(h('h3', {}, 'Latest updates'));
    if (!data.latest.length) kids.push(h('p', { class: 'notice' }, 'Nothing added yet.'));
    data.latest.forEach(function (u) {
      kids.push(h('div', { class: 'card' }, u.line,
        h('div', { class: 'meta' }, u.source + ' · ' + u.created)));
    });
    box.replaceChildren.apply(box, kids);
  }

  /* ---- Draft + approval ---- */
  function renderOutbox() {
    const list = $('#outboxList');
    if (!state.outbox.length) {
      list.replaceChildren(h('li', {}, h('span', { class: 'notice' }, 'Nothing approved yet.')));
      return;
    }
    list.replaceChildren.apply(list, state.outbox.slice().reverse().map(function (m) {
      return h('li', {}, h('div', {}, h('strong', {}, 'To ' + m.to), h('div', { class: 'meta' }, m.sent),
        h('pre', { class: 'draft-box' }, m.body)));
    }));
  }

  $('#draftForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const to = $('#draftTo').value.trim();
    const text = draftText(state.style, to, $('#draftInstr').value.trim());
    const out = $('#draftOut');
    out.replaceChildren(h('div', { class: 'card' },
      h('pre', { class: 'draft-box' }, text),
      h('div', { class: 'row' },
        h('button', {
          class: 'primary',
          onclick: function () {
            state.outbox.push({ to: to, body: text, sent: stamp() });
            saveState();
            out.replaceChildren(h('p', { class: 'notice good' },
              'Approved and saved to your outbox. Connect an email or Slack sender to actually send it.'));
            renderOutbox();
          },
        }, 'Approve'),
        h('button', {
          class: 'ghost',
          onclick: function () { out.replaceChildren(h('p', { class: 'notice' }, 'Draft discarded.')); },
        }, 'Discard'))));
  });

  /* ---- Style ---- */
  function renderNotes() {
    const list = $('#notesList');
    if (!state.style.notes.length) {
      list.replaceChildren(h('li', {}, h('span', { class: 'notice' }, 'No rules yet.')));
      return;
    }
    list.replaceChildren.apply(list, state.style.notes.map(function (note, i) {
      return h('li', {}, h('span', {}, note),
        h('button', {
          class: 'small',
          onclick: function () { state.style.notes.splice(i, 1); saveState(); renderNotes(); },
        }, 'Remove'));
    }));
  }

  function renderStyle() {
    $('#styleTone').value = state.style.tone;
    $('#styleGreeting').value = state.style.greeting;
    $('#styleSignoff').value = state.style.signoff;
    $('#styleDetail').value = state.style.detail;
    renderNotes();
  }

  $('#styleForm').addEventListener('submit', function (e) {
    e.preventDefault();
    state.style.tone = $('#styleTone').value.trim();
    state.style.greeting = $('#styleGreeting').value.trim();
    state.style.signoff = $('#styleSignoff').value.trim();
    state.style.detail = $('#styleDetail').value;
    saveState();
    say($('#styleStatus'), 'Style saved.', true);
  });

  $('#noteForm').addEventListener('submit', function (e) {
    e.preventDefault();
    const v = $('#noteInput').value.trim();
    if (!v) return;
    state.style.notes.push(v);
    $('#noteInput').value = '';
    saveState();
    renderNotes();
  });

  $('#resetStyle').addEventListener('click', function () {
    state.style = JSON.parse(JSON.stringify(DEFAULT_STYLE));
    saveState();
    renderStyle();
    say($('#styleStatus'), 'Style reset.', true);
  });

  $('#eraseAll').addEventListener('click', function () {
    if (!confirm('Erase all projects, notes, commitments, drafts and style from this browser?')) return;
    try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ }
    state = defaultState();
    renderProjects();
    setTab('add');
  });

  /* ---- Start ---- */
  renderProjects();
  setTab('add');
})();
