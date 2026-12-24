import { UI_HTML } from "./html.js";
import { UI_CSS } from "./styles.js";
import { JS_I18N } from "./i18n.js";
import { JS_CORE } from "./core.js";
import { JS_API } from "./api.js";
import { JS_COMPONENTS } from "./components.js";
import { JS_PAPER_PLANNER } from "./paper-planner.js";
import { JS_PAPER_DESK } from "./paper-desk.js";
import { JS_STUDIO } from "./studio.js";
import { JS_VIEWS } from "./views.js";

/**
 * Single offline, CSP-compatible client bundle assembled from the modular
 * client sources (html, styles, i18n, api, components, views). No external
 * CDN or runtime module loader is used.
 */
export const UI_JS = JS_I18N + JS_CORE + JS_API + JS_COMPONENTS + JS_PAPER_PLANNER + JS_PAPER_DESK + JS_STUDIO + JS_VIEWS + "})();\n";

export { UI_HTML, UI_CSS };
