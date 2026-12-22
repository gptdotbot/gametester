export const UI_HTML = `<!doctype html>
<html lang="tr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Gameplay QA — Local Console</title>
<link rel="stylesheet" href="/style.css">
</head>
<body>
<header class="topbar">
  <div class="brand">
    <span class="mark" aria-hidden="true"></span>
    <div>
      <h1>Gameplay QA</h1>
      <p class="sub">Yerel test konsolu · yalnız 127.0.0.1</p>
    </div>
  </div>
  <div id="worker" class="badge">worker kontrol ediliyor</div>
</header>
<main class="layout">
  <aside class="panel sidebar">
    <section>
      <h2>Yeni run</h2>
      <form id="run-form" autocomplete="off">
        <label>Proje<select id="project" required></select></label>
        <label>Senaryo<select id="scenario" required></select></label>
        <div class="row">
          <label>Profil<select id="profile"></select></label>
          <label>Preset<select id="preset"></select></label>
        </div>
        <label>Idempotency key<input id="idem" maxlength="128" placeholder="opsiyonel"></label>
        <button type="submit" class="primary">Run başlat</button>
      </form>
      <p id="form-msg" class="msg" role="status"></p>
    </section>
    <section class="runs-section">
      <h2>Runlar <span id="run-count" class="count"></span></h2>
      <ul id="runs" class="runs"></ul>
    </section>
  </aside>
  <section class="panel main" id="detail">
    <p class="empty">Bir run seçin veya yeni run başlatın.</p>
  </section>
</main>
<script src="/app.js"></script>
</body>
</html>
`;

export const UI_CSS = `:root {
  --bg: #0b1016;
  --panel: #121a24;
  --panel-2: #0f161f;
  --line: #223041;
  --text: #e6edf5;
  --muted: #8fa3b8;
  --accent: #2dd4bf;
  --accent-2: #f59e0b;
  --danger: #f87171;
  --ok: #34d399;
  --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  --sans: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
}
* { box-sizing: border-box; }
html, body { margin: 0; height: 100%; }
body {
  background: radial-gradient(1200px 600px at 80% -10%, #132233 0%, var(--bg) 55%);
  color: var(--text);
  font: 14px/1.5 var(--sans);
}
.topbar {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 22px; border-bottom: 1px solid var(--line);
  background: rgba(11, 16, 22, 0.85); backdrop-filter: blur(8px);
  position: sticky; top: 0; z-index: 5;
}
.brand { display: flex; align-items: center; gap: 12px; }
.mark { width: 12px; height: 28px; border-radius: 3px; background: linear-gradient(180deg, var(--accent), #0e7490); }
h1 { font-size: 17px; margin: 0; letter-spacing: 0.02em; }
h2 { font-size: 12px; text-transform: uppercase; letter-spacing: 0.12em; color: var(--muted); margin: 0 0 10px; }
.sub { margin: 0; color: var(--muted); font-size: 12px; }
.layout { display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 16px; padding: 16px 22px 32px; align-items: start; }
.panel { background: var(--panel); border: 1px solid var(--line); border-radius: 12px; padding: 16px; }
.sidebar { display: flex; flex-direction: column; gap: 18px; position: sticky; top: 76px; max-height: calc(100vh - 96px); overflow: auto; }
label { display: flex; flex-direction: column; gap: 5px; font-size: 12px; color: var(--muted); margin-bottom: 10px; }
select, input {
  background: var(--panel-2); color: var(--text); border: 1px solid var(--line);
  border-radius: 8px; padding: 8px 10px; font: inherit; width: 100%;
}
select:focus, input:focus, button:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.row { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
button {
  background: var(--panel-2); color: var(--text); border: 1px solid var(--line);
  border-radius: 8px; padding: 8px 12px; font: inherit; cursor: pointer;
}
button:hover { border-color: var(--accent); }
button.primary { background: var(--accent); color: #04201c; border-color: var(--accent); font-weight: 600; width: 100%; }
button.primary:hover { filter: brightness(1.08); }
button.danger { border-color: #5b2626; color: var(--danger); }
button:disabled { opacity: 0.5; cursor: not-allowed; }
.msg { min-height: 18px; font-size: 12px; color: var(--muted); margin: 8px 0 0; }
.msg.err { color: var(--danger); }
.badge {
  border: 1px solid var(--line); border-radius: 999px; padding: 4px 10px;
  font-size: 12px; color: var(--muted); font-family: var(--mono);
}
.badge.live { color: var(--ok); border-color: #1d5b47; }
.badge.off { color: var(--accent-2); border-color: #5b4418; }
.count { color: var(--muted); font-weight: 400; }
.runs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.runs button {
  width: 100%; text-align: left; display: flex; flex-direction: column; gap: 2px;
  padding: 8px 10px; background: var(--panel-2);
}
.runs button.active { border-color: var(--accent); box-shadow: inset 2px 0 0 var(--accent); }
.run-id { font-family: var(--mono); font-size: 12px; }
.run-meta { color: var(--muted); font-size: 11px; display: flex; justify-content: space-between; gap: 6px; }
.empty { color: var(--muted); }
.run-head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; flex-wrap: wrap; }
.run-title { font-family: var(--mono); font-size: 16px; margin: 0 0 4px; }
.run-sub { color: var(--muted); font-size: 12px; margin: 0; }
.actions { display: flex; gap: 8px; flex-wrap: wrap; }
.actions a {
  color: var(--accent); border: 1px solid var(--line); border-radius: 8px;
  padding: 8px 12px; text-decoration: none;
}
.actions a:hover { border-color: var(--accent); }
.pills { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 10px; }
.pill { font-family: var(--mono); font-size: 11px; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--line); color: var(--muted); }
.pill.passed, .pill.completed { color: var(--ok); border-color: #1d5b47; }
.pill.failed, .pill.blocked, .pill.interrupted { color: var(--danger); border-color: #5b2626; }
.pill.partial, .pill.running, .pill.preparing, .pill.collecting { color: var(--accent-2); border-color: #5b4418; }
.stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); gap: 10px; margin: 16px 0; }
.stat { background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
.stat .k { color: var(--muted); font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; }
.stat .v { font-family: var(--mono); font-size: 16px; margin-top: 2px; }
.grid-2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; margin-top: 16px; }
.block { background: var(--panel-2); border: 1px solid var(--line); border-radius: 10px; padding: 12px; min-width: 0; }
.findings, .timeline, .artifacts { list-style: none; margin: 0; padding: 0; }
.findings li { border-bottom: 1px solid var(--line); padding: 8px 0; }
.findings li:last-child { border-bottom: 0; }
.f-head { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.f-title { font-weight: 600; }
.f-desc { color: var(--muted); font-size: 12px; margin: 4px 0 0; white-space: pre-wrap; }
.timeline { font-family: var(--mono); font-size: 11px; max-height: 340px; overflow: auto; }
.timeline li { padding: 4px 0; border-bottom: 1px dashed var(--line); word-break: break-word; }
.timeline .seq { color: var(--accent); margin-right: 6px; }
.artifacts { display: grid; grid-template-columns: repeat(auto-fill, minmax(150px, 1fr)); gap: 10px; }
.artifacts li { background: var(--panel); border: 1px solid var(--line); border-radius: 8px; padding: 8px; }
.artifacts img { width: 100%; height: 96px; object-fit: cover; border-radius: 5px; display: block; background: #000; }
.artifacts a { color: var(--accent); text-decoration: none; font-size: 12px; word-break: break-all; }
.art-cap { color: var(--muted); font-size: 11px; margin-top: 5px; }
@media (max-width: 900px) {
  .layout { grid-template-columns: 1fr; }
  .sidebar { position: static; max-height: none; }
  .grid-2 { grid-template-columns: 1fr; }
}
`;

export const UI_JS = `(function () {
  'use strict';
  var TERMINAL = ['completed', 'blocked', 'failed', 'cancelled', 'interrupted'];
  var state = { runs: [], selected: null, source: null, lastSeq: -1, detail: null, project: null };

  function byId(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function api(path, opts) {
    return fetch(path, opts).then(function (res) {
      return res.text().then(function (body) {
        var data = null;
        if (body) { try { data = JSON.parse(body); } catch (e) { data = null; } }
        if (!res.ok) {
          var msg = data && data.message ? data.message : ('HTTP ' + res.status);
          var err = new Error(msg);
          err.status = res.status;
          err.code = data && data.error ? data.error : 'error';
          throw err;
        }
        return data;
      });
    });
  }
  function fmtBytes(n) {
    if (n === null || n === undefined) return '-';
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(2) + ' MB';
  }
  function fmtMs(n) {
    if (n === null || n === undefined) return '-';
    if (n < 1000) return n + ' ms';
    return (n / 1000).toFixed(1) + ' s';
  }
  function isTerminal(s) { return TERMINAL.indexOf(s) >= 0; }

  function setMsg(text, isError) {
    var node = byId('form-msg');
    node.textContent = text || '';
    node.className = isError ? 'msg err' : 'msg';
  }

  function loadHealth() {
    api('/api/health').then(function (h) {
      var badge = byId('worker');
      if (h.workerAvailable) {
        badge.textContent = 'worker canlı';
        badge.className = 'badge live';
      } else {
        badge.textContent = 'worker yok — runlar kuyrukta bekler';
        badge.className = 'badge off';
      }
    }).catch(function () {
      var badge = byId('worker');
      badge.textContent = 'sunucu hatası';
      badge.className = 'badge off';
    });
  }

  function loadRuns() {
    api('/api/runs?limit=100').then(function (data) {
      state.runs = data.runs || [];
      renderRuns();
    }).catch(function () {});
  }

  function renderRuns() {
    var list = byId('runs');
    list.textContent = '';
    byId('run-count').textContent = state.runs.length ? '(' + state.runs.length + ')' : '';
    if (!state.runs.length) {
      list.appendChild(el('li', 'empty', 'Henüz run yok.'));
      return;
    }
    state.runs.forEach(function (run) {
      var btn = el('button');
      if (run.runId === state.selected) btn.className = 'active';
      btn.type = 'button';
      btn.appendChild(el('span', 'run-id', run.runId));
      var meta = el('span', 'run-meta');
      meta.appendChild(el('span', '', run.scenarioId));
      meta.appendChild(el('span', 'pill ' + run.state, run.state));
      btn.appendChild(meta);
      btn.addEventListener('click', function () { selectRun(run.runId); });
      var li = el('li');
      li.appendChild(btn);
      list.appendChild(li);
    });
  }

  function loadProjects() {
    api('/api/projects').then(function (data) {
      var select = byId('project');
      select.textContent = '';
      (data.projects || []).forEach(function (p) {
        var opt = document.createElement('option');
        opt.value = p.projectId;
        opt.textContent = p.name + ' (' + p.projectId + ')';
        select.appendChild(opt);
      });
      if (select.value) loadProject(select.value);
    }).catch(function (err) { setMsg(err.message, true); });
  }

  function fillSelect(id, items, valueKey, labelFn) {
    var select = byId(id);
    select.textContent = '';
    items.forEach(function (item) {
      var opt = document.createElement('option');
      opt.value = item[valueKey];
      opt.textContent = labelFn(item);
      select.appendChild(opt);
    });
  }

  function loadProject(projectId) {
    api('/api/projects/' + encodeURIComponent(projectId)).then(function (d) {
      state.project = d;
      fillSelect('scenario', d.scenarios || [], 'id', function (s) { return s.id + ' · ' + s.mode; });
      fillSelect('profile', d.profiles || [], 'id', function (p) { return p.id; });
      fillSelect('preset', d.presets || [], 'id', function (p) { return p.id; });
      syncScenarioDefaults();
    }).catch(function (err) { setMsg(err.message, true); });
  }

  function syncScenarioDefaults() {
    if (!state.project) return;
    var scenarioId = byId('scenario').value;
    var scenario = (state.project.scenarios || []).filter(function (s) { return s.id === scenarioId; })[0];
    if (!scenario) return;
    if (scenario.profile) byId('profile').value = scenario.profile;
    if (scenario.preset) byId('preset').value = scenario.preset;
  }

  function selectRun(runId) {
    if (state.source) { state.source.close(); state.source = null; }
    state.selected = runId;
    state.lastSeq = -1;
    state.detail = null;
    renderRuns();
    var detail = byId('detail');
    detail.textContent = '';
    detail.appendChild(el('p', 'empty', 'Yükleniyor…'));
    loadDetail(runId, true);
    loadFindings(runId);
    connectEvents(runId);
  }

  function loadDetail(runId, reset) {
    return api('/api/runs/' + encodeURIComponent(runId)).then(function (data) {
      if (state.selected !== runId) return;
      if (reset) {
        state.detail = data;
        renderDetail(data);
      } else {
        state.detail = data;
        updateHeader(data);
        renderArtifacts(data);
      }
    }).catch(function (err) {
      if (state.selected !== runId) return;
      var detail = byId('detail');
      detail.textContent = '';
      detail.appendChild(el('p', 'empty', err.message));
    });
  }

  function statCard(label, value) {
    var box = el('div', 'stat');
    box.appendChild(el('div', 'k', label));
    box.appendChild(el('div', 'v', value));
    return box;
  }

  function renderDetail(data) {
    var run = data.run;
    var detail = byId('detail');
    detail.textContent = '';

    var head = el('div', 'run-head');
    var left = el('div');
    left.appendChild(el('h2', 'run-title', run.runId));
    left.appendChild(el('p', 'run-sub', run.projectId + ' / ' + run.scenarioId + ' · ' + run.profileId + ' · ' + run.mode));
    var pills = el('div', 'pills');
    pills.id = 'run-pills';
    head.appendChild(left);

    var actions = el('div', 'actions');
    actions.id = 'run-actions';
    head.appendChild(actions);
    detail.appendChild(head);
    detail.appendChild(pills);

    var stats = el('div', 'stats');
    stats.id = 'run-stats';
    detail.appendChild(stats);
    updateHeader(data);

    var grid = el('div', 'grid-2');
    var findingsBlock = el('div', 'block');
    findingsBlock.appendChild(el('h2', '', 'Bulgular'));
    var flist = el('ul', 'findings');
    flist.id = 'findings';
    flist.appendChild(el('li', 'empty', 'Bulgular yükleniyor…'));
    findingsBlock.appendChild(flist);
    grid.appendChild(findingsBlock);

    var timelineBlock = el('div', 'block');
    timelineBlock.appendChild(el('h2', '', 'Timeline'));
    var tlist = el('ul', 'timeline');
    tlist.id = 'timeline';
    timelineBlock.appendChild(tlist);
    grid.appendChild(timelineBlock);
    detail.appendChild(grid);

    var artifactsBlock = el('div', 'block');
    artifactsBlock.style.marginTop = '16px';
    artifactsBlock.appendChild(el('h2', '', 'Kanıtlar'));
    var alist = el('ul', 'artifacts');
    alist.id = 'artifacts';
    artifactsBlock.appendChild(alist);
    detail.appendChild(artifactsBlock);
    renderArtifacts(data);
  }

  function updateHeader(data) {
    var run = data.run;
    var pills = byId('run-pills');
    var actions = byId('run-actions');
    var stats = byId('run-stats');
    if (!pills || !actions || !stats) return;
    pills.textContent = '';
    pills.appendChild(el('span', 'pill ' + run.state, 'state: ' + run.state));
    pills.appendChild(el('span', 'pill ' + (run.verdict || ''), 'verdict: ' + (run.verdict || '-')));
    pills.appendChild(el('span', 'pill', 'stop: ' + (run.stopReason || '-')));
    if (run.errorMessage) pills.appendChild(el('span', 'pill failed', run.errorMessage));

    actions.textContent = '';
    if (!isTerminal(run.state)) {
      var cancel = el('button', 'danger', 'İptal et');
      cancel.type = 'button';
      cancel.addEventListener('click', function () {
        cancel.disabled = true;
        api('/api/runs/' + encodeURIComponent(run.runId) + '/cancel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}'
        }).then(function () { loadDetail(run.runId, false); loadRuns(); })
          .catch(function (err) { setMsg(err.message, true); cancel.disabled = false; });
      });
      actions.appendChild(cancel);
    }
    var archive = el('a', '', 'ZIP indir');
    archive.href = '/api/runs/' + encodeURIComponent(run.runId) + '/archive';
    actions.appendChild(archive);

    stats.textContent = '';
    stats.appendChild(statCard('Durum', run.state));
    stats.appendChild(statCard('Süre', fmtMs(run.elapsedWallMs)));
    stats.appendChild(statCard('Aksiyon', run.actionsCount));
    stats.appendChild(statCard('Model çağrısı', run.modelCallsCount));
    stats.appendChild(statCard('Kanıt', fmtBytes(run.artifactBytes)));
    stats.appendChild(statCard('Bulgu', data.findingsCount));
  }

  function renderArtifacts(data) {
    var list = byId('artifacts');
    if (!list) return;
    list.textContent = '';
    var artifacts = data.artifacts || [];
    if (!artifacts.length) {
      var empty = el('li', 'empty', 'Henüz kanıt yok.');
      list.appendChild(empty);
      return;
    }
    artifacts.forEach(function (a) {
      var li = el('li');
      var url = '/api/runs/' + encodeURIComponent(data.run.runId) + '/artifacts/' + encodeURIComponent(a.artifactId);
      if ((a.mime || '').indexOf('image/') === 0) {
        var img = document.createElement('img');
        img.src = url;
        img.alt = a.kind + ' ' + a.relPath;
        img.loading = 'lazy';
        li.appendChild(img);
      } else {
        var link = el('a', '', a.kind + ' · ' + a.relPath);
        link.href = url;
        li.appendChild(link);
      }
      li.appendChild(el('div', 'art-cap', a.kind + ' · ' + fmtBytes(a.bytes)));
      list.appendChild(li);
    });
  }

  function loadFindings(runId) {
    api('/api/runs/' + encodeURIComponent(runId) + '/findings?limit=50').then(function (data) {
      if (state.selected !== runId) return;
      var list = byId('findings');
      if (!list) return;
      list.textContent = '';
      var findings = data.findings || [];
      if (!findings.length) {
        list.appendChild(el('li', 'empty', 'Bulgu yok.'));
        return;
      }
      findings.forEach(function (f) {
        var li = el('li');
        var head = el('div', 'f-head');
        head.appendChild(el('span', 'pill ' + f.severity, f.severity));
        head.appendChild(el('span', 'pill', f.class));
        head.appendChild(el('span', 'f-title', f.title));
        li.appendChild(head);
        li.appendChild(el('p', 'f-desc', f.description || ''));
        list.appendChild(li);
      });
    }).catch(function () {});
  }

  function appendTimeline(events) {
    var list = byId('timeline');
    if (!list) return;
    (events || []).forEach(function (ev) {
      if (typeof ev.seq === 'number') {
        if (ev.seq <= state.lastSeq) return;
        state.lastSeq = ev.seq;
      }
      var li = el('li');
      li.appendChild(el('span', 'seq', '#' + ev.seq));
      li.appendChild(document.createTextNode(JSON.stringify(ev)));
      list.appendChild(li);
      while (list.children.length > 400) list.removeChild(list.firstChild);
      list.scrollTop = list.scrollHeight;
    });
  }

  function loadTimeline(runId) {
    api('/api/runs/' + encodeURIComponent(runId) + '/timeline').then(function (data) {
      if (state.selected !== runId) return;
      appendTimeline(data.events || []);
    }).catch(function () {});
  }

  function connectEvents(runId) {
    if (typeof EventSource === 'undefined') {
      loadTimeline(runId);
      return;
    }
    var src = new EventSource('/api/runs/' + encodeURIComponent(runId) + '/events');
    state.source = src;
    src.addEventListener('run', function (ev) {
      if (state.selected !== runId) return;
      var run = JSON.parse(ev.data);
      if (!state.detail) { loadDetail(runId, true); return; }
      state.detail.run = run;
      updateHeader(state.detail);
      if (isTerminal(run.state)) {
        loadDetail(runId, false);
        loadFindings(runId);
      }
      loadRuns();
    });
    src.addEventListener('timeline', function (ev) {
      if (state.selected !== runId) return;
      appendTimeline(JSON.parse(ev.data));
    });
    src.addEventListener('end', function () {
      src.close();
      if (state.source === src) state.source = null;
      if (state.selected === runId) {
        loadDetail(runId, false);
        loadFindings(runId);
        loadTimeline(runId);
        loadRuns();
      }
    });
  }

  byId('project').addEventListener('change', function (e) { loadProject(e.target.value); });
  byId('scenario').addEventListener('change', syncScenarioDefaults);

  byId('run-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var body = {
      projectId: byId('project').value,
      scenarioId: byId('scenario').value
    };
    if (byId('profile').value) body.profileId = byId('profile').value;
    if (byId('preset').value) body.presetId = byId('preset').value;
    var idem = byId('idem').value.trim();
    if (idem) body.idempotencyKey = idem;
    setMsg('Run kuyruğa alınıyor…', false);
    api('/api/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (data) {
      byId('idem').value = '';
      setMsg(data.created ? 'Run oluşturuldu: ' + data.run.runId : 'Mevcut run döndü: ' + data.run.runId, false);
      loadRuns();
      selectRun(data.run.runId);
    }).catch(function (err) {
      setMsg(err.message, true);
    });
  });

  loadHealth();
  loadProjects();
  loadRuns();
  setInterval(loadHealth, 3000);
  setInterval(loadRuns, 4000);
})();
`;
