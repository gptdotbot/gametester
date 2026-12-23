export const JS_CORE = `  var state = {
    lang: 'en', theme: 'graphite', density: 'normal', view: 'dashboard',
    runs: [], loaded: false, projects: [], projectDetails: {}, projectPending: {},
    projectRequest: 0, project: null, analysisRequest: null, analysisData: null, analysisSaved: false, analysisLoaded: false,
    selected: null, detail: null, source: null, lastSeq: -1, timelineEvents: [],
    runFindings: null, pageFindings: null, findingsPageRunId: null,
    tab: 'activity', zoom100: false, selectedFrameId: null,
    search: '', filter: '', health: null, healthError: false, starting: false,
    templates: [], agentConfig: null
  };

  function byId(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }
  function t(key, vars) {
    var dict = I18N[state.lang] || I18N.en;
    var value = dict[key];
    if (value === undefined) value = I18N.en[key];
    if (value === undefined) return key;
    if (vars) value = value.replace(/\\{(\\w+)\\}/g, function (m, k) { return vars[k] !== undefined ? vars[k] : m; });
    return value;
  }
  function locale() { return state.lang === 'tr' ? 'tr-TR' : 'en-US'; }
`;
