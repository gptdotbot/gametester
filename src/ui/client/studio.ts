/** Agent Studio uses saved credentials, model profiles and role pointers independently. */
export const JS_STUDIO = String.raw`
  var studio = { busy: false, connectionId: null, profileId: null, catalog: new Map(), modelInfo: null };
  var connectionForm = byId('agent-connection');
  var connectionFields = connectionForm.elements;
  var profileForm = byId('agent-profile');
  var profileFields = profileForm.elements;
  var roleForm = byId('agent-roles');
  var roleFields = roleForm.elements;

  function modelByRole(role) {
    var config = state.agentConfig;
    var id = config && (role === 'helper' ? config.helperProfileId : config.activeProfileId);
    var profile = id && (config.modelProfiles || []).find(function (p) { return p.id === id; });
    if (!profile) return role === 'helper' ? null : config;
    var connection = (config.connections || []).find(function (c) { return c.id === profile.connectionId; });
    return {
      ...profile,
      allowExternalModel: connection ? connection.allowExternalModel : profile.allowExternalModel,
    };
  }
  function effortLabel(value) {
    var known = ['default', 'minimal', 'low', 'medium', 'high', 'xhigh', 'none'];
    return t('st.think.' + (known.includes(value) ? value : 'default'));
  }
  function modelRoleLabel(profile) {
    if (!profile) return t('st.none');
    var name = profile.model || (profile.provider === 'omp' ? t('st.providerOmp') : t('st.providerFake'));
    return (profile.name && profile.name !== name ? profile.name + ' · ' : '') + name + ' · ' + effortLabel(profile.thinkingLevel);
  }
  function currentConnection(id) {
    return (state.agentConfig?.connections || []).find(function (item) { return item.id === id; });
  }
  function studioStatus(id, message, error) {
    var node = byId(id);
    node.className = error ? 'err' : 'hint';
    node.textContent = message || '';
  }
  function studioBody(changes) {
    var config = state.agentConfig || {};
    var body = { language: state.lang };
    // Preserve the existing legacy configuration without copying secrets or
    // sending unrelated form edits. The server resolves active roles.
    ['provider', 'baseUrl', 'model', 'allowExternalModel', 'timeoutMs', 'maxRetries',
      'contextSize', 'inputPrice', 'outputPrice', 'cacheReadPrice', 'analysisEngine',
      'thinkingLevel', 'activeProfileId', 'helperProfileId'].forEach(function (key) {
      if (config[key] !== undefined) body[key] = config[key];
    });
    return Object.assign(body, changes);
  }
  function updateRoleOptions() {
    Array.from(roleFields.primary.options).forEach(function (option) {
      option.disabled = !!option.value && option.value === roleFields.helper.value;
    });
    Array.from(roleFields.helper.options).forEach(function (option) {
      option.disabled = !!option.value && option.value === roleFields.primary.value;
    });
  }
  function renderStudioCards() {
    var config = state.agentConfig;
    if (!config) return;
    var connections = config.connections || [], profiles = config.modelProfiles || [];
    var connCards = byId('connection-cards'), modelCards = byId('studio-profile-cards');
    connCards.replaceChildren();
    modelCards.replaceChildren();
    if (!connections.length) connCards.appendChild(el('p', 'hint', t('st.noConnections')));
    if (!profiles.length) modelCards.appendChild(el('p', 'hint', t('st.noProfiles')));
    connections.forEach(function (connection) {
      var card = el('article', 'studio-card' + (studio.connectionId === connection.id ? ' selected' : ''));
      var text = el('div', 'studio-card-text');
      text.append(el('strong', '', connection.name || connection.id), el('small', 'mono muted', connection.baseUrl));
      var hasKey = config.connectionCredentials?.[connection.id];
      if (hasKey !== undefined) text.appendChild(el('small', 'hint', t(hasKey ? 'st.keySaved' : 'st.keyNotSet')));
      var b = paperButton(t('st.edit'), function () { editConnection(connection.id); connectionFields.connectionName.focus(); }, 'btn-sm');
      b.setAttribute('aria-label', t('st.edit') + ' ' + (connection.name || connection.id));
      card.append(text, b);
      connCards.appendChild(card);
    });
    profiles.forEach(function (profile) {
      var card = el('article', 'studio-card' + (studio.profileId === profile.id ? ' selected' : ''));
      var text = el('div', 'studio-card-text');
      text.append(el('strong', '', profile.name), el('small', 'mono muted', profile.model || profile.provider));
      var connection = currentConnection(profile.connectionId);
      text.append(el('small', 'hint', [connection && (connection.name || connection.id),
        profile.contextSize && t('st.contextShort', { count: profile.contextSize.toLocaleString(locale()) }),
        effortLabel(profile.thinkingLevel)].filter(Boolean).join(' · ')));
      var role = config.activeProfileId === profile.id ? 'st.primary' : config.helperProfileId === profile.id ? 'st.helper' : null;
      if (role) text.appendChild(el('span', 'paper-tag success', t(role)));
      var b = paperButton(t('st.edit'), function () { editProfile(profile.id); profileFields.profileName.focus(); }, 'btn-sm');
      b.setAttribute('aria-label', t('st.edit') + ' ' + profile.name);
      card.append(text, b);
      modelCards.appendChild(card);
    });
    var legacy = byId('studio-legacy');
    legacy.hidden = !!config.activeProfileId || config.provider === 'fake' || !config.model;
    legacy.textContent = legacy.hidden ? '' : t('st.legacy', { model: config.model });
    var selected = profileFields.connectionId.value;
    profileFields.connectionId.replaceChildren(new Option(t('st.none'), ''));
    connections.forEach(function (c) {
      profileFields.connectionId.add(new Option(c.name || c.id, c.id));
    });
    if (connections.some(function (c) { return c.id === selected; })) profileFields.connectionId.value = selected;
    roleFields.primary.replaceChildren(new Option(t('st.none'), ''));
    roleFields.helper.replaceChildren(new Option(t('st.none'), ''));
    profiles.forEach(function (p) {
      roleFields.primary.add(new Option(p.name, p.id));
      roleFields.helper.add(new Option(p.name, p.id));
    });
    roleFields.primary.value = config.activeProfileId || '';
    roleFields.helper.value = config.helperProfileId || '';
    updateRoleOptions();
  }
  function editConnection(id) {
    var c = currentConnection(id);
    studio.connectionId = c?.id || null;
    connectionFields.connectionName.value = c?.name || '';
    connectionFields.baseUrl.value = c?.baseUrl || '';
    connectionFields.apiKey.value = '';
    connectionFields.apiKey.placeholder = t(id && state.agentConfig?.connectionCredentials?.[id] ? 'st.keySaved' : 'st.optional');
    connectionFields.allowExternalModel.checked = !!c?.allowExternalModel;
    byId('connection-delete').disabled = !c;
    studioStatus('connection-status');
    renderStudioCards();
  }
  function profileProviderChanged() {
    var provider = profileFields.provider.value;
    var direct = provider === 'openai-compat';
    byId('model-connection').hidden = !direct;
    profileFields.connectionId.disabled = !direct; profileFields.connectionId.required = direct;
    byId('model-id-field').hidden = provider === 'fake';
    profileFields.model.disabled = provider === 'fake'; profileFields.model.required = direct;
    byId('model-metadata').hidden = !direct;
    byId('fetch-models').disabled = !direct || !profileFields.connectionId.value;
  }
  function populateThinking(level) {
    var type = profileFields.provider.value;
    var reported = type === 'openai-compat' && studio.modelInfo && Array.isArray(studio.modelInfo.thinkingLevels) && studio.modelInfo.thinkingLevels.length
      ? studio.modelInfo.thinkingLevels : null;
    var levels = type === 'omp' || type === 'openai-compat'
      ? (reported || ['minimal', 'low', 'medium', 'high', 'xhigh', 'none']) : [];
    profileFields.thinkingLevel.replaceChildren(new Option(effortLabel('default'), 'default'));
    ['minimal', 'low', 'medium', 'high', 'xhigh', 'none'].forEach(function (value) {
      if (levels.includes(value)) profileFields.thinkingLevel.add(new Option(effortLabel(value), value));
    });
    profileFields.thinkingLevel.value = levels.includes(level) ? level : 'default';
    var hint = byId('thinking-hint');
    hint.textContent = type === 'openai-compat' && !reported ? t('st.thinkingUnknown') : '';
    var cap = byId('model-capabilities');
    var supportsImage = studio.modelInfo?.supportsImage;
    cap.hidden = typeof supportsImage !== 'boolean' || type !== 'openai-compat';
    cap.textContent = cap.hidden ? '' : t(supportsImage ? 'st.imageSupported' : 'st.imageUnsupported');
  }
  function renderModelCatalog() {
    var models = studio.catalog.get(profileFields.connectionId.value) || [];
    var picker = byId('models');
    picker.replaceChildren(new Option(t('st.enterManual'), ''));
    models.forEach(function (m) { picker.add(new Option(m.id, m.id)); });
    picker.value = models.some(function (m) { return m.id === profileFields.model.value; }) ? profileFields.model.value : '';
    byId('model-list').hidden = !models.length;
  }
  function editProfile(id) {
    var profile = (state.agentConfig?.modelProfiles || []).find(function (p) { return p.id === id; });
    studio.profileId = profile?.id || null;
    studio.modelInfo = profile || null;
    renderStudioCards();
    profileFields.profileName.value = profile?.name || '';
    profileFields.provider.value = profile?.provider || 'openai-compat';
    profileFields.connectionId.value = profile?.connectionId || '';
    profileFields.model.value = profile?.model || '';
    profileFields.analysisEngine.value = profile?.analysisEngine || 'api';
    ['contextSize', 'inputPrice', 'outputPrice', 'cacheReadPrice'].forEach(function (key) {
      profileFields[key].value = profile?.[key] ?? '';
    });
    byId('profile-delete').disabled = !profile;
    studioStatus('profile-status');
    studioStatus('model-status');
    profileProviderChanged();
    renderModelCatalog();
    populateThinking(profile?.thinkingLevel);
  }
  function studioBusy(busy) {
    studio.busy = busy;
    [connectionForm, profileForm, roleForm].forEach(function (form) {
      form.querySelector('fieldset').disabled = busy || !state.agentConfig;
    });
    byId('connection-new').disabled = byId('profile-new').disabled = busy || !state.agentConfig;
    document.querySelectorAll('.studio-card button').forEach(function (button) { button.disabled = busy; });
  }
  async function syncAgent(changes, statusId, done) {
    if (studio.busy) return;
    var status = statusId || 'feedback';
    studioBusy(true);
    studioStatus(status, t(changes ? 'st.saving' : 'st.loading'));
    try {
      var config = await api('/api/agent-config', changes ? paperJson(studioBody(changes)) : undefined);
      state.agentConfig = config;
      if (state.lang !== config.language) {
        setLanguageLocal(config.language);
        try { localStorage.setItem('gqa.lang', config.language); } catch (e) {}
        applyI18n();
      }
      renderStudioCards();
      if (!changes) { editConnection(studio.connectionId); editProfile(studio.profileId); }
      if (done) done(config);
      if (state.view === 'new') renderPlanner();
      studioStatus(status, changes ? t('st.saved') : '');
    } catch (err) { studioStatus(status, localizeError(err), true); }
    finally { studioBusy(false); }
  }
  function studioId(prefix) {
    return prefix + '-' + Array.from(crypto.getRandomValues(new Uint8Array(8)), function (n) {
      return n.toString(16).padStart(2, '0');
    }).join('');
  }
  byId('connection-new').onclick = function () { editConnection(null); connectionFields.connectionName.focus(); };
  byId('profile-new').onclick = function () { editProfile(null); profileFields.profileName.focus(); };
  connectionForm.onsubmit = function (event) {
    event.preventDefault();
    var id = studio.connectionId || studioId('conn');
    var baseUrl = connectionFields.baseUrl.value.trim();
    var key = connectionFields.apiKey.value.trim();
    var connection = {
      id: id, baseUrl: baseUrl,
      name: connectionFields.connectionName.value.trim() || new URL(baseUrl).host,
      allowExternalModel: connectionFields.allowExternalModel.checked
    };
    if (key) connection.apiKey = key;
    var list = (state.agentConfig.connections || []).filter(function (c) { return c.id !== id; }).concat([connection]);
    syncAgent({ connections: list }, 'connection-status', function () {
      studio.catalog.delete(id);
      editConnection(id);
      renderModelCatalog();
    });
  };
  byId('connection-delete').onclick = function () {
    var id = studio.connectionId;
    if (!id) return;
    var config = state.agentConfig;
    if ((config.modelProfiles || []).some(function (p) { return p.connectionId === id; })) {
      studioStatus('connection-status', t('st.connectionInUse'), true); return;
    }
    if (!confirm(t('st.deleteConnectionConfirm'))) return;
    syncAgent({
      connections: (config.connections || []).filter(function (c) { return c.id !== id; }),
      ...(config.activeConnectionId === id ? { activeConnectionId: null } : {})
    }, 'connection-status', function () {
      studio.catalog.delete(id);
      editConnection(null);
      renderModelCatalog();
    });
  };
  function numericField(name) {
    return profileFields[name].value === '' ? null : profileFields[name].valueAsNumber;
  }
  profileForm.onsubmit = function (event) {
    event.preventDefault();
    var config = state.agentConfig;
    var existing = (config.modelProfiles || []).find(function (p) { return p.id === studio.profileId; });
    var id = studio.profileId || studioId('model');
    var provider = profileFields.provider.value;
    var model = provider === 'fake' ? '' : profileFields.model.value.trim();
    var profile = {
      ...existing,
      id: id, provider: provider, model: model,
      name: profileFields.profileName.value.trim() || model || t(provider === 'omp' ? 'st.providerOmp' : 'st.providerFake'),
      connectionId: provider === 'openai-compat' ? profileFields.connectionId.value : null,
      analysisEngine: profileFields.analysisEngine.value,
      contextSize: provider === 'openai-compat' ? numericField('contextSize') : null,
      inputPrice: provider === 'openai-compat' ? numericField('inputPrice') : null,
      outputPrice: provider === 'openai-compat' ? numericField('outputPrice') : null,
      cacheReadPrice: provider === 'openai-compat' ? numericField('cacheReadPrice') : null,
      thinkingLevel: profileFields.thinkingLevel.value || 'default',
      thinkingLevels: provider === 'openai-compat'
        ? (studio.modelInfo?.thinkingLevels?.length ? studio.modelInfo.thinkingLevels : undefined)
        : undefined
    };
    var list = (config.modelProfiles || []).filter(function (p) { return p.id !== id; }).concat([profile]);
    syncAgent({ modelProfiles: list }, 'profile-status', function () { editProfile(id); });
  };
  byId('profile-delete').onclick = function () {
    var id = studio.profileId;
    if (!id || !confirm(t('st.deleteProfileConfirm'))) return;
    var config = state.agentConfig;
    syncAgent({
      modelProfiles: (config.modelProfiles || []).filter(function (p) { return p.id !== id; }),
      ...(config.activeProfileId === id ? { activeProfileId: null } : {}),
      ...(config.helperProfileId === id ? { helperProfileId: null } : {})
    }, 'profile-status', function () { editProfile(null); });
  };
  roleFields.primary.onchange = roleFields.helper.onchange = updateRoleOptions;
  roleForm.onsubmit = function (event) {
    event.preventDefault();
    var primary = roleFields.primary.value, helper = roleFields.helper.value;
    if (helper && (!primary || primary === helper)) { studioStatus('role-status', t('st.roleConflict'), true); return; }
    syncAgent({ activeProfileId: primary || null, helperProfileId: helper || null }, 'role-status');
  };
  function applyCatalogModel(model) {
    studio.modelInfo = model || null;
    profileFields.model.value = model?.id || profileFields.model.value;
    profileFields.contextSize.value = model?.contextLength ?? '';
    profileFields.inputPrice.value = model?.inputPrice ?? '';
    profileFields.outputPrice.value = model?.outputPrice ?? '';
    profileFields.cacheReadPrice.value = model?.cacheReadPrice ?? '';
    populateThinking();
  }
  profileFields.provider.onchange = function () {
    studio.modelInfo = null;
    profileFields.analysisEngine.value = profileFields.provider.value === 'omp' ? 'omp' : 'api';
    profileProviderChanged();
    populateThinking();
  };
  profileFields.connectionId.onchange = function () {
    studioStatus('model-status');
    applyCatalogModel(null);
    renderModelCatalog();
    profileProviderChanged();
  };
  profileFields.model.oninput = function () {
    var models = studio.catalog.get(profileFields.connectionId.value) || [];
    applyCatalogModel(models.find(function (m) { return m.id === profileFields.model.value; }));
    renderModelCatalog();
  };
  byId('models').onchange = function (event) {
    var models = studio.catalog.get(profileFields.connectionId.value) || [];
    applyCatalogModel(models.find(function (m) { return m.id === event.target.value; }));
    if (!event.target.value) profileFields.model.focus();
  };
  byId('fetch-models').onclick = async function () {
    var connection = currentConnection(profileFields.connectionId.value);
    if (!connection || studio.busy) return;
    studioBusy(true);
    studioStatus('model-status', t('st.connecting'));
    try {
      var data = await api('/api/agent-config/models', paperJson({
        connectionId: connection.id, baseUrl: connection.baseUrl, allowExternalModel: connection.allowExternalModel
      }));
      var models = data.models || [];
      studio.catalog.set(connection.id, models);
      var matched = models.find(function (m) { return m.id === profileFields.model.value; });
      if (matched) { var selected = profileFields.thinkingLevel.value; applyCatalogModel(matched); populateThinking(selected); }
      renderModelCatalog();
      studioStatus('model-status', t('st.connected') + models.length + t(models.length === 1 ? 'st.modelOne' : 'st.models'));
    } catch (err) { studioStatus('model-status', localizeError(err), true); }
    finally { studioBusy(false); }
  };
`;
