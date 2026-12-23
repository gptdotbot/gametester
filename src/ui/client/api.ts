export const JS_API = `  function api(path, opts) {
    return fetch(path, opts).then(function (res) {
      return res.text().then(function (body) {
        var data = null;
        if (body) { try { data = JSON.parse(body); } catch (e) { data = null; } }
        if (!res.ok) {
          var msg = data && data.message ? data.message : t('err.http', { status: res.status });
          var err = new Error(msg);
          err.status = res.status;
          err.code = data && data.error ? data.error : 'error';
          throw err;
        }
        return data;
      });
    });
  }
  function localizeError(err) {
    if (err && err.code) {
      var key = 'err.code.' + err.code;
      var msg = t(key);
      if (msg !== key) return msg;
    }
    if (err && err.message) {
      if (/Failed to fetch|NetworkError|Load failed|fetch failed/i.test(err.message)) return t('err.network');
      return err.message;
    }
    return t('err.generic');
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
    if (n < 60000) return (n / 1000).toFixed(1) + ' s';
    var m = Math.floor(n / 60000);
    var s = Math.round((n % 60000) / 1000);
    return m + 'm ' + s + 's';
  }
  function fmtDate(iso) {
    if (!iso) return '—';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleString(locale(), { dateStyle: 'short', timeStyle: 'medium' });
  }
  function fmtTime(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    return d.toLocaleTimeString(locale());
  }
  function isTerminal(s) { return TERMINAL.indexOf(s) >= 0; }
  function shortId(id) { return id && id.length > 12 ? id.slice(0, 10) + '…' : (id || ''); }
  function artifactUrl(runId, artifactId) {
    return '/api/runs/' + encodeURIComponent(runId) + '/artifacts/' + encodeURIComponent(artifactId);
  }
  function modeLabel(mode) { return t('nw.mode' + mode.charAt(0).toUpperCase() + mode.slice(1)); }
  function profileLabel(p) {
    if (!p) return '—';
    if (p.id === 'desktop' || (p.viewport && p.viewport.width === 1440 && p.viewport.height === 900)) return t('nw.deviceDesktop');
    if (p.id === 'mobile-portrait' || (p.viewport && p.viewport.width === 390 && p.viewport.height === 844)) return t('nw.deviceMobile');
    return p.id + (p.viewport ? ' ' + p.viewport.width + 'x' + p.viewport.height : '');
  }
  function sourceLabel(type) {
    if (type === 'https-url') return t('pr.sourceUrl');
    if (type === 'local-url') return t('pr.sourceLocalUrl');
    if (type === 'static-dir') return t('pr.sourceStatic');
    if (type === 'manifest') return t('pr.sourceManifest');
    return type || '—';
  }
`;
