export const JS_COMPONENTS = `  function lifecyclePill(s) { return el('span', 'pill st-' + s, s); }
  function verdictPill(v) { return el('span', 'pill vd-' + v, v); }
  function statBox(label, value, mono) {
    var box = el('div', 'stat');
    box.append(el('div', 'k', label), el('div', 'v' + (mono ? ' mono' : ''), value === null || value === undefined ? '—' : String(value)));
    return box;
  }
  function cell(labelKey, main, sub, mono) {
    var c = el('div');
    c.appendChild(el('span', 'cell-k', t(labelKey)));
    c.appendChild(el('span', mono ? 'mono' : '', main === null || main === undefined ? '—' : String(main)));
    if (sub) c.appendChild(el('span', 'cell-sub', sub));
    return c;
  }
  function pillCell(labelKey, pill) {
    var c = el('div');
    c.appendChild(el('span', 'cell-k', t(labelKey)));
    c.appendChild(pill);
    return c;
  }

  function setLanguageLocal(value) {
    state.lang = value === 'tr' ? 'tr' : 'en';
    document.documentElement.lang = state.lang;
    byId('language').value = state.lang;
    byId('settings-language').value = state.lang;
    byId('agent-language').value = state.lang;
  }
  function setTheme(value) {
    state.theme = THEMES.indexOf(value) >= 0 ? value : 'graphite';
    document.documentElement.dataset.theme = state.theme;
    try { localStorage.setItem('gqa.theme', state.theme); } catch (e) {}
    byId('theme').value = state.theme;
    byId('settings-theme').value = state.theme;
  }
  function setDensity(value) {
    state.density = DENSITIES.indexOf(value) >= 0 ? value : 'normal';
    document.documentElement.dataset.density = state.density;
    try { localStorage.setItem('gqa.density', state.density); } catch (e) {}
    byId('settings-density').value = state.density;
  }
  function applyI18n() {
    document.documentElement.lang = state.lang;
    document.querySelectorAll('[data-i18n]').forEach(function (node) { node.textContent = t(node.dataset.i18n); });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (node) { node.placeholder = t(node.dataset.i18nPlaceholder); });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (node) { node.setAttribute('aria-label', t(node.dataset.i18nAria)); });
    renderHealth();
    renderRuns();
    renderActive();
    renderProjects();
    renderReports();
    renderCrumbs();
    if (state.view === 'dashboard') renderDesk();
    if (state.project) {
      fillProjectSelects(state.project, true);
      if (state.analysisData) renderAnalysis(state.project, state.analysisData, state.analysisSaved);
    }
    if (state.view === 'findings') refreshFindingsRuns();
    if (state.detail) {
      renderDetail(state.detail);
      renderTimelineList(false);
      renderRunFindings();
    }
    if (state.pageFindings) renderPageFindings();
    if (state.runFindings && state.detail && state.runFindings.runId === state.detail.run.runId) renderRunFindings();
  }

  function renderHealth() {
    var badge = byId('worker');
    var online = !!(state.health && state.health.workerAvailable);
    if (state.healthError || !state.health) {
      badge.textContent = state.healthError ? t('worker.error') : t('worker.connecting');
      badge.className = 'badge ' + (state.healthError ? 'error' : '');
    } else {
      badge.textContent = online ? t('worker.online') : t('worker.offline');
      badge.className = 'badge ' + (online ? 'online' : 'offline');
    }
    var warn = byId('queue-warning');
    if (warn) warn.hidden = online;
    var box = byId('settings-worker');
    if (!box) return;
    box.textContent = '';
    var status = el('div', 'kv');
    status.append(el('span', '', t('se.status')), el('span', '', online ? t('se.workerOnline') : t('se.workerOffline')));
    box.appendChild(status);
    if (state.health && state.health.version) {
      var ver = el('div', 'kv');
      ver.append(el('span', '', t('se.version')), el('span', 'mono', state.health.version));
      box.appendChild(ver);
    }
    box.appendChild(el('p', 'hint', t('se.workerHint')));
  }
  function loadHealth() {
    api('/api/health').then(function (h) {
      state.health = h;
      state.healthError = false;
      renderHealth();
    }).catch(function () {
      state.health = null;
      state.healthError = true;
      renderHealth();
    });
  }

  function loadProjectDetail(projectId) {
    if (state.projectDetails[projectId]) return Promise.resolve(state.projectDetails[projectId]);
    if (state.projectPending[projectId]) return state.projectPending[projectId];
    var p = api('/api/projects/' + encodeURIComponent(projectId)).then(function (d) {
      state.projectDetails[projectId] = d;
      delete state.projectPending[projectId];
      return d;
    }).catch(function () {
      delete state.projectPending[projectId];
      return null;
    });
    state.projectPending[projectId] = p;
    return p;
  }
  function projectName(projectId) {
    var p = state.projects.find(function (item) { return item.projectId === projectId; });
    return p ? p.name : projectId;
  }

  function loadRuns() {
    api('/api/runs?limit=100').then(function (data) {
      var runs = data.runs || [];
      if (state.loaded && JSON.stringify(runs) === JSON.stringify(state.runs)) return;
      state.loaded = true;
      state.runs = runs;
      renderRuns();
      renderActive();
      renderReports();
      if (state.view === 'dashboard') refreshDesk();
      if (state.view === 'projects') renderProjects();
      if (state.view === 'findings') refreshFindingsRuns();
    }).catch(function () {
      if (!state.loaded) {
        document.querySelectorAll('.js-runs').forEach(function (c) { c.replaceChildren(el('p', 'empty', t('runs.error'))); });
      }
    });
  }

  function filterOptions() {
    var states = [];
    state.runs.forEach(function (run) { if (states.indexOf(run.state) < 0) states.push(run.state); });
    document.querySelectorAll('.js-filter').forEach(function (select) {
      select.textContent = '';
      select.add(new Option(t('filter.all'), ''));
      states.forEach(function (s) { select.add(new Option(s, s)); });
      if (state.filter && states.indexOf(state.filter) < 0) state.filter = '';
      select.value = state.filter || '';
    });
    document.querySelectorAll('.js-search').forEach(function (input) {
      if (input.value !== state.search) input.value = state.search;
    });
  }
  function buildRunRow(run) {
    var row = el('button', 'run-row');
    row.type = 'button';
    row.onclick = function () { location.hash = '#run/' + encodeURIComponent(run.runId); };
    var runCell = cell('col.run', shortId(run.runId), fmtDate(run.createdAt), true);
    runCell.className = 'cell-run';
    row.appendChild(runCell);
    row.appendChild(cell('col.project', projectName(run.projectId), run.projectId));
    row.appendChild(cell('col.scenario', run.scenarioId, run.mode));
    row.appendChild(cell('col.device', run.profileId, ''));
    row.appendChild(pillCell('col.state', lifecyclePill(run.state)));
    row.appendChild(pillCell('col.verdict', run.verdict ? verdictPill(run.verdict) : el('span', 'muted', '—')));
    row.appendChild(cell('col.duration', fmtMs(run.elapsedWallMs), '', true));
    row.appendChild(cell('col.findings', run.findingsCount, '', true));
    return row;
  }
  function renderRuns() {
    filterOptions();
    document.querySelectorAll('.js-run-count').forEach(function (n) { n.textContent = String(state.runs.length); });
    var q = (state.search || '').trim().toLowerCase();
    var visible = state.runs.filter(function (run) {
      if (state.filter && run.state !== state.filter) return false;
      if (!q) return true;
      var hay = [run.runId, run.projectId, projectName(run.projectId), run.scenarioId, run.mode, run.profileId, run.state, run.verdict || ''].join(' ').toLowerCase();
      return hay.indexOf(q) >= 0;
    });
    document.querySelectorAll('.js-runs').forEach(function (container) {
      container.textContent = '';
      if (!state.runs.length) { container.appendChild(el('p', 'empty', t('runs.empty'))); return; }
      if (!visible.length) { container.appendChild(el('p', 'empty', t('runs.nomatch'))); return; }
      var head = el('div', 'run-row head');
      [['col.run', 'cell-run'], ['col.project', ''], ['col.scenario', ''], ['col.device', ''], ['col.state', ''], ['col.verdict', ''], ['col.duration', ''], ['col.findings', '']].forEach(function (pair) {
        var h = el('span', pair[1], t(pair[0]));
        head.appendChild(h);
      });
      container.appendChild(head);
      visible.forEach(function (run) { container.appendChild(buildRunRow(run)); });
    });
  }

  function buildActiveCard(run) {
    if (!run) {
      var empty = el('section', 'panel active-card');
      var eb = el('div', 'panel-body');
      eb.appendChild(el('p', 'empty', t('active.none')));
      empty.appendChild(eb);
      return empty;
    }
    var detail = state.projectDetails[run.projectId];
    if (!detail) {
      loadProjectDetail(run.projectId).then(function (d) { if (d) renderActive(); });
    }
    var gameName = projectName(run.projectId);
    var profile = detail && detail.profiles ? detail.profiles.find(function (p) { return p.id === run.profileId; }) : null;
    var device = profile ? profileLabel(profile) : run.profileId;
    var model = detail && detail.model && detail.model.model ? detail.model.model : '—';
    var preset = detail && detail.presets ? detail.presets.find(function (p) { return p.id === run.presetId; }) : null;
    var limit = preset ? fmtMs(preset.maxWallMs) : '—';
    var card = el('section', 'panel active-card');
    var head = el('div', 'panel-head');
    var titleWrap = el('div');
    titleWrap.append(el('h2', '', t('active.title') + ' · ' + gameName), el('span', 'mono muted', shortId(run.runId) + ' · ' + run.scenarioId + ' · ' + run.mode));
    var badges = el('div', 'pills');
    badges.appendChild(lifecyclePill(run.state));
    if (run.verdict) badges.appendChild(verdictPill(run.verdict));
    head.append(titleWrap, badges);
    var body = el('div', 'panel-body');
    var grid = el('div', 'active-grid');
    grid.append(
      statBox(t('active.game'), gameName),
      statBox(t('active.device'), device),
      statBox(t('active.model'), model, true),
      statBox(t('active.elapsed'), fmtMs(run.elapsedWallMs) + ' / ' + limit, true),
      statBox(t('active.actions'), run.actionsCount, true),
      statBox(t('active.modelCalls'), run.modelCallsCount, true)
    );
    body.appendChild(grid);
    var actions = el('div', 'project-actions');
    var open = el('a', 'primary', t('active.open'));
    open.href = '#run/' + encodeURIComponent(run.runId);
    var cancel = el('button', 'btn-danger', t('run.cancel'));
    cancel.type = 'button';
    cancel.onclick = function () {
      if (!confirm(t('run.cancelConfirm'))) return;
      cancel.disabled = true;
      api('/api/runs/' + encodeURIComponent(run.runId) + '/cancel', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
      }).then(function () { loadRuns(); loadHealth(); }).catch(function (err) { cancel.disabled = false; alert(localizeError(err)); });
    };
    actions.append(open, cancel);
    body.appendChild(actions);
    card.append(head, body);
    return card;
  }
  function renderActive() {
    var active = state.runs.find(function (run) { return !isTerminal(run.state); });
    document.querySelectorAll('.js-active-slot').forEach(function (slot) {
      slot.textContent = '';
      slot.appendChild(buildActiveCard(active));
    });
  }

`;
