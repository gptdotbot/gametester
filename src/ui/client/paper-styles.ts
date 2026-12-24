/** Shared workspace layout; Paper changes surfaces through the theme tokens. */
export const UI_PAPER_CSS = String.raw`
:root{--selected:var(--surface2);--selected-border:var(--border);--success-bg:var(--surface2);--warning-bg:var(--surface2);--rail-active:var(--surface2);--section-gap:14px}
:root[data-theme=paper]{
  --bg:#f7f7f3;--surface:#fffefa;--surface2:#f2f4ee;--border:#dce2db;
  --text:#202d27;--muted:#64716a;--accent:#285e46;--accent-fg:#fff;--ok:#285e46;
  --warn:#86612a;--danger:#a34135;--radius:8px;
  --selected:#e8f1e9;--selected-border:#c8d9ca;--success-bg:#e8f1e6;
  --warning-bg:#faf1df;--rail-active:#e5eee6;
}
.app{grid-template-columns:218px minmax(0,1fr)}
.rail{gap:30px;padding:22px 14px}
.brand{font-size:16px;padding:0 8px}
.logo{width:24px;height:24px}
#main-nav{gap:24px}
.nav-label{padding:0 10px 5px;text-transform:uppercase;letter-spacing:.055em;font-weight:650;font-size:11px}
#main-nav a{min-height:37px;padding:8px 10px}
#main-nav a[aria-current=page]{background:var(--rail-active);color:var(--accent);box-shadow:inset 3px 0 var(--accent)}
.rail-foot{margin-top:auto;display:grid;gap:18px}
.workspace-state{padding:11px 12px 0;border-top:1px solid var(--border);font-size:12px;color:var(--muted)}
.workspace-state span{display:flex;align-items:center;gap:8px}
.workspace-state span:before{content:'';width:7px;height:7px;border-radius:50%;background:var(--ok)}
.workspace-state small{font-size:11px;display:block;margin-top:2px}
.rail-cta{min-height:40px}
.topbar{padding:10px 30px;min-height:62px}
.crumbs{gap:9px}.crumbs .sep{color:var(--muted)}
:root[data-theme=paper] .topbar select{background:var(--surface);border-radius:6px}
:root[data-theme=paper] .badge.online{background:var(--success-bg);border-color:var(--selected-border)}
main{padding:22px 30px 32px;max-width:1660px}
.paper-page h1{font-size:29px;font-weight:700;letter-spacing:-.04em}
.paper-page .page-head{margin-bottom:17px}
.paper-page .page-head .sub{margin-top:6px}
.eyebrow{margin:0 0 5px;font-size:11px;letter-spacing:.09em;text-transform:uppercase;color:var(--muted);font-weight:750}
.paper-icon{width:18px;height:18px;color:currentColor;fill:none;stroke:currentColor;stroke-width:1.35;stroke-linecap:round;stroke-linejoin:round;flex:none}
.paper-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(265px,314px);gap:18px;align-items:start;min-width:0}
.paper-stack{display:grid;gap:var(--section-gap);min-width:0;align-content:start}
.paper-actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.paper-page button,.paper-button,.paper-page .primary,.paper-dialog button{min-height:40px;font-weight:650;font-size:13px;padding:8px 13px}
.paper-page button:not(.primary),.paper-button,.paper-dialog button:not(.primary){background:var(--surface)}
.paper-button{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid var(--border);border-radius:var(--radius);color:var(--text);text-align:center}
.paper-button:hover{border-color:var(--accent);text-decoration:none;color:var(--accent)}
.paper-button.small{min-height:32px;font-size:11px;padding:5px 11px}
.paper-page .primary{white-space:normal}
.paper-page .panel + .panel{margin-top:0}
.paper-panel .panel-head{min-height:53px;padding:12px 19px}
.paper-panel .panel-head h2{display:flex;align-items:center;gap:10px}
.paper-panel .panel-body{padding:16px 19px;gap:12px}
.paper-tag{display:inline-flex;align-items:center;gap:5px;width:max-content;max-width:100%;border:1px solid var(--border);padding:4px 8px;border-radius:5px;background:var(--surface2);font-size:11px;line-height:1.3;color:var(--muted);white-space:normal}
.paper-tag.success,.paper-tag.live{color:var(--ok);background:var(--success-bg);border-color:var(--selected-border)}
.paper-tag.live:before{content:'';width:7px;height:7px;border-radius:50%;background:currentColor}
.paper-tag.warning{color:var(--warn);background:var(--warning-bg);border-color:color-mix(in srgb,var(--warn) 25%,var(--border))}
.paper-tag.danger{color:var(--danger);border-color:color-mix(in srgb,var(--danger) 45%,var(--border))}
.paper-page .text-action,.text-action{display:inline-flex;align-items:center;min-height:24px;padding:0;border:0;background:transparent!important;color:var(--accent);font-size:12px;font-weight:650}
.paper-page .text-action:hover{text-decoration:underline}
.planner-steps{display:flex;flex-wrap:wrap;gap:10px 12px;align-items:center;padding:0;margin:0 0 16px;list-style:none}
.planner-steps li{display:flex;align-items:center;gap:8px;font-weight:600;font-size:12px}
.planner-steps li:not(:last-child):after{content:'';display:block;background:var(--border);width:56px;height:1px;margin-left:5px}
.step-mark{display:grid;place-items:center;width:24px;height:24px;border-radius:50%;border:1px solid var(--border);background:var(--surface);color:var(--muted);font-size:11px}
.step-mark.done{background:var(--success-bg);color:var(--ok)}
.planner-steps [aria-current=step] .step-mark{border-color:var(--accent);background:var(--accent);color:var(--accent-fg)}
.build-card{display:grid;grid-template-columns:minmax(140px,1.15fr) minmax(140px,.82fr) auto;align-items:center;gap:16px;min-height:92px;padding:15px 19px}
.build-game{display:flex;align-items:center;gap:12px;min-width:0}
.build-game small,.build-card label>span{color:var(--muted);font-size:11px}
.build-name{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:3px}
.build-thumb{display:grid;place-items:center;width:68px;height:47px;overflow:hidden;border:1px solid var(--selected-border);border-radius:6px;flex:none;color:var(--accent);background:var(--selected)}
.build-thumb .paper-icon{width:24px;height:24px}
.build-thumb img{display:block;width:100%;height:100%;object-fit:cover}
.build-card label{display:grid;gap:3px;margin:0;max-width:240px}
.build-card select{min-height:37px;width:100%;font-size:12px}
.build-card #open-add{background:var(--surface2);justify-self:end}
.step-number{letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.mode-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.mode-card{position:relative;display:grid;align-content:start;justify-items:start;gap:5px;min-width:0;margin:0;padding:12px;border:1px solid var(--border);border-radius:var(--radius);cursor:pointer;font-weight:400}
.mode-card.selected{background:var(--selected);border-color:var(--accent);box-shadow:0 0 0 1px var(--selected-border)}
.mode-card:hover{border-color:var(--accent)}
.mode-card input{position:absolute;top:12px;right:12px;margin:0;accent-color:var(--accent);width:15px;height:15px}
.mode-card:focus-within,.device-card:focus-within{outline:2px solid var(--accent);outline-offset:2px}
.mode-card strong{font-size:13px;margin-top:1px}
.mode-description{color:var(--muted);font-size:11px;line-height:1.5}
.mode-card .paper-tag{margin-top:3px}
.mode-icon{display:inline-grid;place-items:center;width:31px;height:31px;border-radius:6px;background:var(--surface2);color:var(--accent);flex:none}
.mode-card.selected .mode-icon{background:var(--rail-active)}
.scope-bar{display:flex;justify-content:space-between;gap:8px;font-size:12px;color:var(--muted);font-weight:600}
.chip-row{display:flex;flex-wrap:wrap;gap:6px}
.paper-page .chip-row button{min-height:27px;padding:4px 8px;font-weight:500;font-size:11px}
.paper-page .chip-row button.success{background:var(--success-bg)}
.scope-body #scenario-picker{margin:0}
.extra-profiles summary{cursor:pointer;color:var(--muted);font-size:12px}.extra-profiles .profile-grid{margin-top:8px}
.profile-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.device-card{display:flex;align-items:center;gap:9px;padding:9px 11px;margin:0;border:1px solid var(--border);border-radius:6px;font-size:12px;min-height:54px;cursor:pointer}
.device-card.selected{background:var(--surface2)}
.device-card input{margin:0;accent-color:var(--accent);flex:none;width:16px;height:16px}
.device-card strong,.device-card small{display:block}
.device-card small{color:var(--muted);font-size:11px}
#planner-advanced{margin:0;padding-top:8px;border:0;border-top:1px solid var(--border);border-radius:0;background:none}
#planner-advanced summary{padding:3px 0 0;font-size:12px}
#planner-advanced .adv-body{padding:14px 0 0}
#new .logs-panel{position:static;max-height:none}
#new #logs-body{max-height:320px}
.planner-summary .summary-count{color:var(--muted);font-size:12px}
.summary-count small{font-size:11px;font-weight:650}
.summary-count p{margin:1px 0 2px;font-size:12px}
.summary-count strong{font-size:28px;line-height:1.18;color:var(--text)}
.summary-limits{display:grid;gap:8px;padding:14px 0;margin:0;border-top:1px solid var(--border);border-bottom:1px solid var(--border)}
.summary-limits div{display:flex;justify-content:space-between;gap:9px;font-size:12px}
.summary-limits dt{color:var(--muted)}
.summary-limits dd{margin:0;text-align:right;font-weight:650}
.summary-sharing{background:var(--success-bg);color:var(--ok);padding:10px 11px;border-radius:6px;font-size:12px}
.summary-sharing .text-action{display:flex;margin-top:3px}
.summary-buttons{display:grid;gap:8px}
.summary-buttons .primary{min-height:44px}
.summary-buttons .primary:before{content:'▷';margin-right:2px}
#form-msg:empty{display:none}
#form-msg{font-size:12px}
.verification ul{list-style:none;margin:0;padding:0;color:var(--muted);font-size:12px}
.verification li{display:flex;gap:4px;margin:0 0 3px}
.verification li:before{content:'✓';color:var(--ok)}
.verification small{color:var(--muted);font-size:11px}
.desk-title{display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.desk-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-bottom:14px}
.desk-metric{min-height:100px;padding:13px 16px;display:grid;align-content:start;gap:5px}
.desk-metric-top{display:flex;justify-content:space-between;align-items:center;gap:6px;font-size:11px;font-weight:650;color:var(--muted)}
.desk-metric-top .paper-icon{color:var(--accent);width:16px;height:16px}
.desk-metric:nth-child(3) .paper-icon{color:var(--warn)}
.desk-metric-value{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px;color:var(--muted);line-height:1.18;font-size:13px}
.desk-metric-value strong{font-size:25px;color:var(--text);letter-spacing:-.04em}
.desk-metric>small{font-size:11px;line-height:1.4}
.desk-progress-group{display:grid;gap:6px}
.desk-progress{display:block;width:100%;height:6px;border:0;border-radius:999px;accent-color:var(--ok);overflow:hidden;background:var(--surface2)}
.desk-progress::-webkit-progress-bar{background:var(--surface2);border-radius:999px}
.desk-progress::-webkit-progress-value{background:var(--ok);border-radius:999px}
.desk-progress::-moz-progress-bar{background:var(--ok);border-radius:999px}
.desk-device-row{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:10px;align-items:center;min-width:0}
.desk-device-copy{display:grid;gap:5px;min-width:0}
.desk-device-caption{display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:2px 8px;font-size:12px}
.desk-panel-footer{display:flex;align-items:center;justify-content:space-between;gap:9px;flex-wrap:wrap;padding-top:11px;border-top:1px solid var(--border)}
.desk-panel-footer .hint{max-width:45ch}
.desk-table-scroll{overflow-x:auto}
.desk-table{width:100%;border-collapse:collapse;font-size:12px}
.desk-table th,.desk-table td{padding:10px 14px;text-align:left;border-bottom:1px solid var(--border)}
.desk-table th{background:var(--surface2);font-size:11px;color:var(--muted)}
.desk-table td small{display:block;font-size:11px}
.desk-row-link{font-size:12px;font-weight:650}
.desk-table-footer{display:flex;justify-content:space-between;align-items:baseline;gap:8px;flex-wrap:wrap;padding:10px 14px}
#desk-msg{margin-bottom:10px}
#desk-empty .paper-button{margin:0 19px 16px}
.review-items{gap:10px}
.review-card{display:flex;align-items:flex-start;gap:10px;padding-bottom:10px;border-bottom:1px solid var(--border)}
.review-copy{flex:1;min-width:0}
.review-copy h3{margin:7px 0 3px}
.review-description{color:var(--muted);font-size:12px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.review-image{width:37%;border-radius:6px;overflow:hidden;flex:none;border:1px solid var(--border)}
.review-image img{display:block;width:100%;max-height:145px;object-fit:cover}
.paper-dialog{width:min(440px,calc(100% - 30px));max-height:calc(100dvh - 40px);border:1px solid var(--border);border-radius:var(--radius);padding:0;color:var(--text);background:var(--surface)}
.paper-dialog::backdrop{background:#101b16a0}
.paper-dialog .panel-body{max-height:calc(100dvh - 110px);overflow:auto}
.paper-dialog .mode-definition .paper-icon{margin-right:8px;vertical-align:middle;color:var(--accent)}
.saved-plan-row{display:flex;align-items:center;justify-content:space-between;gap:12px}
.saved-plan-row small{display:block}
@media(max-width:1100px){
  .paper-grid{grid-template-columns:minmax(0,1fr) minmax(235px,28%)}
  .build-card{gap:11px}.mode-card{padding:9px}
}
@media(max-width:1023px){
  .app{grid-template-columns:minmax(0,1fr)}
  .rail{padding:10px 16px;gap:8px}
  .rail-foot{margin:0;display:contents}.workspace-state{display:none}
  #main-nav{gap:8px}
  .topbar{padding:10px 16px;min-height:52px}
  main{padding:18px 16px}
}
@media(max-width:900px){
  .paper-grid{grid-template-columns:minmax(0,1fr)}
  .desk-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media(max-width:640px){
  .rail{display:flex;padding:8px 12px}.rail-head{width:auto;flex:1}
  .rail-cta{width:auto;min-height:44px;padding:6px 11px}.nav-toggle{min-height:44px}
  #main-nav{order:3}#main-nav a{min-height:44px}
  .topbar{position:static;gap:6px;padding:8px 12px}
  .top-actions{width:auto;justify-content:flex-start}.top-actions select{min-height:44px}
  .crumbs{width:100%;font-size:11px}main{padding:14px 12px}
  .paper-page .page-head .primary{display:inline-flex}.paper-page h1{font-size:25px}
  .paper-page button,.paper-button,.paper-page .primary,.paper-dialog button{min-height:44px}
  .paper-page .chip-row button,.paper-page .text-action{min-height:44px}
  .planner-steps li:not(:last-child):after{width:14px;margin-left:0}
  .planner-steps{gap:6px;font-size:11px}.planner-steps li{gap:4px;font-size:11px}
  .step-mark{width:21px;height:21px}
  .mode-grid,.profile-grid{grid-template-columns:minmax(0,1fr)}
  .build-card{grid-template-columns:minmax(0,1fr) auto;padding:12px}
  .build-game{grid-column:1/-1}.build-card select{min-height:44px}
  .paper-panel .panel-head,.paper-panel .panel-body{padding:12px}
  .desk-metric{padding:9px 11px}.desk-device-row{gap:6px}
  .desk-table th,.desk-table td{padding:8px;min-width:72px}.desk-table td:first-child{min-width:110px}
}

.studio-roles{margin-bottom:var(--gap)}
.studio-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-items:start;gap:var(--gap)}
.studio-grid > .panel{min-width:0}
.studio-cards{display:grid;gap:8px}
.studio-card{display:flex;align-items:start;justify-content:space-between;gap:10px;min-width:0;padding:10px 12px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface2)}
.studio-card.selected{border-color:var(--accent)}
.studio-card-text{display:grid;justify-items:start;gap:4px;min-width:0;overflow-wrap:anywhere}
.studio-card button{flex:none}
.run-models{margin:6px 0;display:grid;gap:5px}
.run-models dd{margin:0;overflow-wrap:anywhere}
.run-models dt{font-weight:600}
.guide-draft{margin:0;max-height:260px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:inherit}
.guide-warning{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
@media(max-width:900px){.studio-grid{grid-template-columns:1fr}}
`;
