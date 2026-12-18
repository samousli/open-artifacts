import { ARTIFACT_WIDTHS, listArtifactThemes, type ArtifactKind, type ShareMode } from "@open-artifacts/shared";
import { escapeHtml, truncate } from "../services/html.js";
import { VIEWER_CSS } from "./viewer-styles.js";
import { VIEWER_STRINGS, type ViewerStrings } from "./viewer-i18n.js";

/**
 * `manager` = full write access (`resolveOrgArtifactAccess.write`): the artifact's owner, an
 * owner/admin of its team, or a superadmin. `member` = logged in and a member (any role) of the
 * artifact's team, but without write access. `anon` = everyone else (including a logged-in user
 * from an unrelated team). This is a property of the VIEWER, never of the share's own mode — a
 * team member sees the `member` panel on a `public` share too, not only on a `team` share.
 *
 * Modeled as a discriminated union rather than optional fields on purpose: `vm.manage` on an
 * `anon`-branch is a compile error, not an accidentally-rendered leak. A future edit to this
 * template that tries to read a manager-only field from the wrong branch fails to typecheck
 * instead of shipping author names to anonymous visitors.
 */
export type ViewerAudience = "anon" | "member" | "manager";

export interface ViewerVersionEntry {
  versionNo: number;
  createdAt: Date;
  message: string | null;
  isCurrent: boolean;
  isPinned: boolean;
  isActive: boolean;
  href: string;
}

interface BaseFields {
  title: string;
  kind: ArtifactKind;
  /** The version number actually rendered in the iframe right now — never the total version count. */
  versionNo: number;
  /** The DISPLAYED version's own `createdAt` — deliberately not `artifacts.updatedAt`, which also
   *  moves on metadata-only edits and, on a pinned share, would announce "a newer version exists"
   *  to a viewer who was deliberately not given it. */
  versionDate: Date;
  embedSrc: string;
  downloadHref: string;
  /** The share URL with no `?v=` — what "Copy link" always copies, regardless of what's on screen. */
  canonicalHref: string;
  /** What the viewer may restyle from the panel; `null` hides the control entirely. */
  restyle: { theme: boolean; width: boolean } | null;
}

interface MemberFields {
  authorName: string;
  orgName: string;
  /** Null when this member lacks read access to a `private` artifact they weren't the owner of
   *  (possible on a `team` share, which grants membership-based access independent of the
   *  visibility matrix) — a link into the cabinet would just 403 for them. */
  cabinetHref: string | null;
}

interface ManagerFields extends MemberFields {
  cabinetHref: string;
  description: string | null;
  versionMessage: string | null;
  sizeBytes: number;
  expiresAt: Date | null;
  viewCount: number;
  versions: ViewerVersionEntry[];
  versionsTruncated: boolean;
  /** Set when `?v=` resolved to something other than the share's default (current/pinned) version. */
  nonDefaultNotice: { canonicalHref: string } | null;
  /** This share's own id (not the artifact's) — the visibility control PATCHes `/api/v1/shares/:id`. */
  shareId: string;
  shareMode: ShareMode;
  /** Modes the team's policy currently allows choosing; `"public"` is absent when forbidden — see
   *  the visibility control, which renders it anyway as a disabled row rather than hiding it. */
  allowedModes: ShareMode[];
}

export type ViewerShellModel =
  | ({ audience: "anon" } & BaseFields)
  | ({ audience: "member" } & BaseFields & MemberFields)
  | ({ audience: "manager" } & BaseFields & ManagerFields);

type ManagerModel = Extract<ViewerShellModel, { audience: "manager" }>;

const KIND_LABELS: Record<ArtifactKind, string> = {
  html: "HTML",
  markdown: "Markdown",
  svg: "SVG",
  mermaid: "Mermaid",
  spec: "Spec",
};

const SHARE_MODE_ICONS: Record<ShareMode, IconName> = {
  team: "users",
  password: "lock",
  public: "globe",
};

/** Row order in the visibility menu: narrowest audience first. */
const SHARE_MODES = ["team", "password", "public"] as const satisfies readonly ShareMode[];

/**
 * Inline 14px stroke icons. Static markup only — never interpolated with server data, and no
 * `style` attributes anywhere (the shell's CSP allows inline styles only via the nonce'd `<style>`).
 */
const ICON_PATHS = {
  users:
    '<circle cx="6" cy="5.5" r="2.5"/><path d="M1.5 13c0-2.5 2-4 4.5-4s4.5 1.5 4.5 4"/><path d="M10.5 3.2a2.5 2.5 0 0 1 0 4.6"/><path d="M12.5 9.4c1.4.5 2.5 1.7 2.5 3.6"/>',
  lock: '<rect x="3" y="7" width="10" height="7" rx="1.5"/><path d="M5 7V5a3 3 0 0 1 6 0v2"/>',
  globe:
    '<circle cx="8" cy="8" r="6.5"/><path d="M1.5 8h13"/><path d="M8 1.5c2 2 3 4.2 3 6.5s-1 4.5-3 6.5c-2-2-3-4.2-3-6.5s1-4.5 3-6.5z"/>',
  chevron: '<path d="m4 6 4 4 4-4"/>',
  dots: '<circle cx="3.5" cy="8" r="1"/><circle cx="8" cy="8" r="1"/><circle cx="12.5" cy="8" r="1"/>',
  check: '<path d="m3.5 8.5 3 3 6-7"/>',
  palette: '<circle cx="8" cy="8" r="6.5"/><circle cx="5.2" cy="7" r="1"/><circle cx="8" cy="4.6" r="1"/><circle cx="10.8" cy="7" r="1"/>',
} as const;

type IconName = keyof typeof ICON_PATHS;

function svg(name: IconName): string {
  const fill = name === "dots" ? "currentColor" : "none";
  return `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false" fill="${fill}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">${ICON_PATHS[name]}</svg>`;
}

function icon(name: IconName, extraClass = ""): string {
  return `<span class="oa-icon${extraClass ? ` ${extraClass}` : ""}">${svg(name)}</span>`;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  // Round to one decimal below 10 (e.g. "2.5 KB") and to a whole number at or above it (e.g. "128
  // KB") — using a numeric round (not `toFixed`) so a whole value like "2 KB" doesn't print "2.0".
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[i]}`;
}

function formatDateShort(d: Date, locale: string): string {
  return d.toLocaleDateString(locale, { year: "numeric", month: "short", day: "numeric" });
}

function formatDateTime(d: Date, locale: string): string {
  return d.toLocaleString(locale, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

/**
 * Runs in `<head>`, before first paint, on every public-viewer page — the classic anti-FOUC
 * pattern. Deliberately contains zero server-supplied data: it only ever reads two well-known
 * localStorage keys and mirrors the exact contract `apps/web/src/lib/theme.tsx` uses for
 * `oa_theme`, so a visitor who is also a logged-in user of the product sees their own theme choice
 * honored here too, with no flash of the wrong theme.
 *
 * The details block is collapsed unless the visitor explicitly opened it before (`oa.viewer.details`
 * = 'open'). That is a fresh key rather than a re-read of the old `oa.viewer.panelCollapsed`, whose
 * meaning was the opposite (expanded by default) — reusing it would flip everyone's saved choice.
 */
const HEAD_BOOT_SCRIPT = `(function(){try{var t=localStorage.getItem('oa_theme');if(t==='light'||t==='dark'){document.documentElement.setAttribute('data-theme',t);}}catch(e){}try{var s=JSON.parse(localStorage.getItem('oa.viewer.style')||'{}');if(s&&(s.scheme==='light'||s.scheme==='dark')){document.documentElement.setAttribute('data-theme',s.scheme);}}catch(e){}var open=false;try{open=localStorage.getItem('oa.viewer.details')==='open';}catch(e){}if(!open){document.documentElement.setAttribute('data-oa-panel','collapsed');}})();`;

/**
 * Runs at the end of `<body>` on the viewer shell only. Contains zero server-supplied data (the only
 * interpolation is the static interface-string table from viewer-i18n.ts, JSON-encoded) —
 * everything it reads comes from `window.location` or from the DOM it is attached to (including the
 * visibility control's row labels and icons, which it copies rather than duplicating), which is
 * precisely what keeps this script safe to serve alongside artifact/team/user-supplied strings
 * elsewhere on the same page: there is no template hole here for an escaping mistake to land in.
 */
function panelScript(m: ViewerStrings["script"]): string {
  return `(function(){
  var root=document.documentElement;
  var live=document.getElementById('oa-live');
  function announce(msg){
    if(!live)return;
    live.textContent='';
    setTimeout(function(){live.textContent=msg;},30);
  }

  var toggle=document.getElementById('oa-toggle');
  if(toggle){
    var syncToggle=function(){
      var collapsed=root.getAttribute('data-oa-panel')==='collapsed';
      var label=collapsed?${JSON.stringify(m.showDetails)}:${JSON.stringify(m.hideDetails)};
      toggle.setAttribute('aria-expanded',String(!collapsed));
      toggle.setAttribute('aria-label',label);
      toggle.setAttribute('title',label);
    };
    syncToggle();
    toggle.addEventListener('click',function(){
      var collapsed=root.getAttribute('data-oa-panel')==='collapsed';
      if(collapsed){root.removeAttribute('data-oa-panel');}else{root.setAttribute('data-oa-panel','collapsed');}
      try{localStorage.setItem('oa.viewer.details',collapsed?'open':'closed');}catch(e){}
      syncToggle();
    });
  }

  // Every popover in the header (versions, visibility, "more") is a <details>; browsers don't
  // auto-close them, so this keeps at most one open, and closes it on an outside click, on Escape
  // (returning focus to its trigger) and when focus moves into the artifact iframe — clicks inside
  // a cross-origin iframe never bubble up to this document, but the window does lose focus.
  var pops=Array.prototype.slice.call(document.querySelectorAll('.oa-pop'));
  pops.forEach(function(d){
    d.addEventListener('toggle',function(){
      if(!d.open)return;
      pops.forEach(function(o){if(o!==d)o.open=false;});
    });
  });
  function closeAll(){pops.forEach(function(d){d.open=false;});}
  document.addEventListener('click',function(e){
    pops.forEach(function(d){if(d.open&&!d.contains(e.target))d.open=false;});
  });
  document.addEventListener('keydown',function(e){
    if(e.key!=='Escape')return;
    pops.forEach(function(d){
      if(!d.open)return;
      var hadFocus=d.contains(document.activeElement);
      d.open=false;
      var s=d.querySelector('summary');
      if(hadFocus&&s)s.focus();
    });
  });
  window.addEventListener('blur',function(){
    if(document.activeElement&&document.activeElement.tagName==='IFRAME')closeAll();
  });

  // Viewer's own look (theme / colour mode / width), kept in this browser only and sent to the embed
  // as query parameters. Sets the iframe src exactly once on load; later changes reload it with r=1
  // so the re-render is not counted as another view.
  (function(){
    var frame=document.querySelector('.oa-frame[data-src]');
    if(!frame)return;
    var KEY='oa.viewer.style';
    var keys=['theme','scheme','width'];
    var base=frame.getAttribute('data-src');
    var st={theme:'',scheme:'',width:''};
    try{
      var raw=JSON.parse(localStorage.getItem(KEY)||'{}');
      keys.forEach(function(k){if(raw&&typeof raw[k]==='string')st[k]=raw[k];});
    }catch(e){}
    function url(rerender){
      var u=base;
      keys.forEach(function(k){if(st[k])u+='&'+k+'='+encodeURIComponent(st[k]);});
      return rerender?u+'&r=1':u;
    }
    function shellScheme(){
      var forced=st.scheme==='light'||st.scheme==='dark';
      var t=null;
      if(forced){t=st.scheme;}else{try{var p=localStorage.getItem('oa_theme');if(p==='light'||p==='dark')t=p;}catch(e){}}
      if(t){root.setAttribute('data-theme',t);}else{root.removeAttribute('data-theme');}
    }
    var menu=document.querySelector('.oa-style');
    function sync(){
      if(!menu)return;
      Array.prototype.forEach.call(menu.querySelectorAll('.oa-style-opt'),function(b){
        b.setAttribute('aria-checked',String(st[b.getAttribute('data-key')]===b.getAttribute('data-val')));
      });
    }
    function changed(){
      try{localStorage.setItem(KEY,JSON.stringify(st));}catch(e){}
      sync();
      shellScheme();
      frame.src=url(true);
      announce(${JSON.stringify(m.styleChanged)});
    }
    frame.src=url(false);
    if(!menu)return;
    sync();
    menu.addEventListener('click',function(e){
      var t=e.target&&e.target.closest?e.target.closest('button'):null;
      if(!t||!menu.contains(t))return;
      if(t.hasAttribute('data-reset')){keys.forEach(function(k){st[k]='';});changed();return;}
      if(!t.classList.contains('oa-style-opt'))return;
      var k=t.getAttribute('data-key');
      if(keys.indexOf(k)<0)return;
      st[k]=t.getAttribute('data-val')||'';
      changed();
    });
  })();

  function legacyCopy(text){
    var ta=document.createElement('textarea');
    ta.value=text;
    ta.style.position='fixed';
    ta.style.opacity='0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    var ok=false;
    try{ok=document.execCommand('copy');}catch(e){ok=false;}
    document.body.removeChild(ta);
    return ok;
  }
  var copyBtn=document.getElementById('oa-copy');
  if(copyBtn){
    copyBtn.addEventListener('click',function(e){
      var url=new URL(window.location.href);
      url.search='';
      var text=url.toString();
      function onCopied(){
        e.preventDefault();
        var original=copyBtn.textContent;
        copyBtn.textContent=${JSON.stringify(m.copied)};
        announce(${JSON.stringify(m.linkCopied)});
        setTimeout(function(){copyBtn.textContent=original;},1500);
      }
      // navigator.clipboard is unavailable on insecure origins (plain HTTP) and its write can
      // also be denied by the browser/embedder — neither surfaces an error, so fall back to
      // execCommand('copy'), and only let the link's own default navigation through if both fail.
      if(navigator.clipboard&&window.isSecureContext){
        navigator.clipboard.writeText(text).then(onCopied).catch(function(){
          if(legacyCopy(text)){onCopied();}
        });
      }else if(legacyCopy(text)){
        onCopied();
      }
    });
  }

  // Visibility control: picking a row saves it straight away (team / public), or — for a password,
  // which the API refuses without one — reveals the password field and saves on "Set password".
  // The panel is updated in place from the row that was clicked; nothing reloads, so the artifact
  // iframe keeps its scroll position and state.
  (function(details){
    if(!details)return;
    var shareId=details.dataset.shareId;
    var rows=Array.prototype.slice.call(details.querySelectorAll('.oa-mode-opt'));
    var pwWrap=details.querySelector('.oa-mode-pw');
    var pwInput=document.getElementById('oa-mode-pw');
    var pwApply=document.getElementById('oa-mode-pw-apply');
    var pwRow=details.querySelector('.oa-mode-opt[data-mode="password"]');
    var statusEl=document.getElementById('oa-mode-status');
    var errEl=document.getElementById('oa-mode-err');
    var sumIcon=document.getElementById('oa-mode-summary-icon');
    var sumLabel=document.getElementById('oa-mode-summary-label');
    var busy=false;

    function enabledRows(){return rows.filter(function(r){return !r.disabled;});}
    function showError(msg){
      errEl.textContent=msg;
      errEl.setAttribute('data-visible','true');
    }
    function clearFeedback(){
      errEl.removeAttribute('data-visible');
      statusEl.textContent='';
    }
    function setBusy(on,row){
      busy=on;
      if(on){details.setAttribute('data-busy','true');}else{details.removeAttribute('data-busy');}
      rows.forEach(function(r){r.removeAttribute('data-busy');});
      if(on&&row)row.setAttribute('data-busy','true');
      pwApply.disabled=on;
      pwInput.disabled=on;
    }
    function onSaved(row){
      setBusy(false);
      rows.forEach(function(r){
        var on=r===row;
        r.setAttribute('aria-checked',String(on));
        r.tabIndex=on?0:-1;
      });
      var label=row.querySelector('.oa-mode-label').textContent;
      sumIcon.replaceChildren(row.querySelector('.oa-mode-icon svg').cloneNode(true));
      sumLabel.textContent=label;
      pwInput.value='';
      pwWrap.hidden=true;
      statusEl.textContent=${JSON.stringify(m.visibilityUpdated)};
      announce(${JSON.stringify(m.visibilityChangedTo)}+label);
      setTimeout(function(){
        if(!details.open)return;
        var hadFocus=details.contains(document.activeElement);
        details.open=false;
        if(hadFocus)details.querySelector('summary').focus();
      },900);
    }
    function save(mode,password,row){
      if(busy)return;
      clearFeedback();
      setBusy(true,row);
      statusEl.textContent=${JSON.stringify(m.saving)};
      var payload={mode:mode};
      if(password)payload.password=password;
      function failed(msg){
        setBusy(false);
        statusEl.textContent='';
        showError(msg);
      }
      fetch('/api/v1/shares/'+encodeURIComponent(shareId),{
        method:'PATCH',
        credentials:'same-origin',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),
      }).then(function(res){
        if(res.ok){onSaved(row);return;}
        return res.json().catch(function(){return {};}).then(function(body){
          failed((body&&body.error&&body.error.message)||${JSON.stringify(m.couldNotChange)});
        });
      }).catch(function(){failed(${JSON.stringify(m.couldNotChange)});});
    }
    function submitPassword(){
      var value=pwInput.value;
      if(value.length<4){
        showError(${JSON.stringify(m.passwordTooShort)});
        pwInput.focus();
        return;
      }
      save('password',value,pwRow);
    }

    rows.forEach(function(r){
      r.addEventListener('click',function(){
        if(busy||r.disabled)return;
        clearFeedback();
        var mode=r.getAttribute('data-mode');
        if(mode==='password'){
          pwWrap.hidden=false;
          pwInput.focus();
          return;
        }
        if(r.getAttribute('aria-checked')==='true')return;
        save(mode,'',r);
      });
      r.addEventListener('focus',function(){
        rows.forEach(function(o){o.tabIndex=o===r?0:-1;});
      });
    });
    pwApply.addEventListener('click',submitPassword);
    pwInput.addEventListener('keydown',function(e){
      if(e.key==='Enter'){e.preventDefault();submitPassword();}
    });
    details.addEventListener('keydown',function(e){
      var list=enabledRows();
      var i=list.indexOf(document.activeElement);
      if(i<0||!list.length)return;
      var next=-1;
      if(e.key==='ArrowDown')next=(i+1)%list.length;
      else if(e.key==='ArrowUp')next=(i-1+list.length)%list.length;
      else if(e.key==='Home')next=0;
      else if(e.key==='End')next=list.length-1;
      if(next<0)return;
      e.preventDefault();
      list[next].focus();
    });
    details.addEventListener('toggle',function(){
      if(details.open){
        var current=details.querySelector('.oa-mode-opt[aria-checked="true"]:not([disabled])')||enabledRows()[0];
        if(current)current.focus();
      }else if(!busy){
        clearFeedback();
        pwInput.value='';
        pwWrap.hidden=true;
      }
    });
  })(document.querySelector('.oa-share-mode'));
})();`;
}

function documentShell(opts: { title: string; nonce: string; bodyClass?: string; headExtra?: string; body: string }): string {
  return `<!doctype html><html lang="${VIEWER_STRINGS.htmlLang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>${opts.title}</title><style nonce="${opts.nonce}">${VIEWER_CSS}</style><script nonce="${opts.nonce}">${HEAD_BOOT_SCRIPT}</script>${opts.headExtra ?? ""}</head><body${opts.bodyClass ? ` class="${opts.bodyClass}"` : ""}>${opts.body}</body></html>`;
}

const FRAME_SANDBOX = "allow-scripts allow-forms allow-popups allow-modals allow-downloads";

/**
 * With the style picker on, the iframe is deliberately emitted WITHOUT `src`: the panel script sets
 * it once, already carrying the viewer's saved choice. Loading the plain URL first and swapping it
 * would hit `/embed/:token` twice per visit (two renders, and two counted views).
 */
function renderFrame(vm: ViewerShellModel, str: ViewerStrings): string {
  const plain = `<iframe class="oa-frame" title="${str.frameTitle}" src="${escapeHtml(vm.embedSrc)}" sandbox="${FRAME_SANDBOX}"></iframe>`;
  if (!vm.restyle) return plain;
  return `<iframe class="oa-frame" title="${str.frameTitle}" data-src="${escapeHtml(vm.embedSrc)}" sandbox="${FRAME_SANDBOX}"></iframe><noscript>${plain}</noscript>`;
}

/**
 * The viewer's own look for this page: theme, colour mode, width. Only static labels and fixed
 * enum values (theme ids, widths) are rendered here; the choice lives in the viewer's localStorage
 * and is sent to `/embed/:token` as query parameters that the server matches against those same
 * fixed lists. Nothing here changes the artifact for anyone else.
 */
function renderStyleControl(restyle: NonNullable<ViewerShellModel["restyle"]>, str: ViewerStrings): string {
  const s = str.style;
  const opt = (key: string, val: string, text: string) =>
    `<button type="button" class="oa-style-opt" role="menuitemradio" data-key="${key}" data-val="${val}" aria-checked="false"><span>${escapeHtml(text)}</span>${icon("check", "oa-mode-check")}</button>`;
  const group = (key: string, label: string, opts: string, extraClass = "") =>
    `<div class="oa-style-group${extraClass ? ` ${extraClass}` : ""}" role="group" aria-label="${escapeHtml(label)}"><p class="oa-pop-title">${escapeHtml(label)}</p>${opts}</div>`;

  const themes = group(
    "theme",
    s.theme,
    opt("theme", "", s.asAuthor) + listArtifactThemes().map((t) => opt("theme", t.id, t.name)).join(""),
  );
  const schemes = group(
    "scheme",
    s.scheme,
    opt("scheme", "", s.schemeSystem) + opt("scheme", "light", s.schemeLight) + opt("scheme", "dark", s.schemeDark),
  );
  const widths = restyle.width
    ? group(
        "width",
        s.width,
        opt("width", "", s.asAuthor) + ARTIFACT_WIDTHS.map((w) => opt("width", w, s.widths[w])).join(""),
        "oa-style-width",
      )
    : "";

  return `<details class="oa-pop oa-style">
<summary class="oa-btn oa-chip" title="${escapeHtml(s.title)}">${icon("palette")}<span>${escapeHtml(s.title)}</span>${icon("chevron", "oa-chevron")}</summary>
<div class="oa-pop-menu oa-style-menu">${themes}${schemes}${widths}<div class="oa-style-foot"><button type="button" class="oa-btn" data-reset>${escapeHtml(s.reset)}</button><span>${escapeHtml(s.note)}</span></div></div>
</details>`;
}

function renderVersionPicker(vm: ManagerModel, str: ViewerStrings): string {
  const items = vm.versions
    .map((v) => {
      const tag = v.isPinned ? ` (${str.pinned})` : v.isCurrent ? ` (${str.current})` : "";
      const msg = v.message ? `<span class="oa-version-msg">${escapeHtml(truncate(v.message, 80))}</span>` : "";
      return `<a href="${escapeHtml(v.href)}" aria-current="${v.isActive}"><span>${str.versionWord} ${v.versionNo}${escapeHtml(tag)} · ${escapeHtml(formatDateShort(v.createdAt, str.dateLocale))}</span>${msg}</a>`;
    })
    .join("");
  const more = vm.versionsTruncated ? `<div class="oa-versions-more">${str.versionsMore}</div>` : "";
  return `<details class="oa-pop oa-versions"><summary class="oa-btn oa-chip" title="${str.switchVersion}"><span>${str.versionWord} ${vm.versionNo}</span>${icon("chevron", "oa-chevron")}</summary><div class="oa-pop-menu oa-versions-menu"><p class="oa-pop-title">${str.versionsTitle}</p>${items}${more}</div></details>`;
}

/**
 * Visibility control for a manager: who can open THIS link, changeable in place (same token, same
 * URL — see `PATCH /shares/:id`). The only server data it carries into the DOM is `data-share-id`
 * (escaped) plus `aria-checked` / `tabindex` / `disabled` on its own statically-labelled rows; the
 * handlers that read and submit it live entirely in PANEL_SCRIPT, which per its own docblock must
 * never gain a server-supplied value of its own.
 *
 * A mode the team's policy forbids is rendered as a disabled row (with the reason) rather than
 * hidden, so a manager can see it exists and why it can't be picked.
 */
function renderShareModeControl(vm: ManagerModel, str: ViewerStrings): string {
  const isAllowed = (mode: ShareMode) => vm.allowedModes.includes(mode);
  // Roving tabindex: exactly one row is a Tab stop — the current mode, or the first pickable one
  // when the current mode is itself no longer allowed (a disabled row cannot take focus).
  const tabStop = isAllowed(vm.shareMode) ? vm.shareMode : SHARE_MODES.find(isAllowed);

  const rows = SHARE_MODES.map((mode) => {
    const allowed = isAllowed(mode);
    const hint = allowed ? str.shareModeHints[mode] : str.disabledForTeam;
    return `<button type="button" class="oa-mode-opt" role="menuitemradio" data-mode="${mode}" aria-checked="${mode === vm.shareMode}" tabindex="${mode === tabStop ? 0 : -1}"${allowed ? "" : " disabled"}>${icon(SHARE_MODE_ICONS[mode], "oa-mode-icon")}<span class="oa-mode-label">${escapeHtml(str.shareModes[mode])}</span><span class="oa-mode-hint">${escapeHtml(hint)}</span>${icon("check", "oa-mode-check")}</button>`;
  }).join("");

  return `<details class="oa-pop oa-share-mode" data-share-id="${escapeHtml(vm.shareId)}">
<summary class="oa-btn oa-chip" title="${str.visibilityTitle}"><span class="oa-sr-only">${str.visibilityPrefix}</span><span class="oa-icon" id="oa-mode-summary-icon">${svg(SHARE_MODE_ICONS[vm.shareMode])}</span><span id="oa-mode-summary-label">${escapeHtml(str.shareModes[vm.shareMode])}</span>${icon("chevron", "oa-chevron")}</summary>
<div class="oa-pop-menu oa-mode-menu">
<p class="oa-pop-title" id="oa-mode-title">${str.whoCanOpen}</p>
<div class="oa-mode-list" role="menu" aria-labelledby="oa-mode-title">${rows}</div>
<div class="oa-mode-pw" hidden><input type="password" id="oa-mode-pw" placeholder="${str.newPassword}" aria-label="${str.newPassword}" autocomplete="new-password" maxlength="200"><button type="button" id="oa-mode-pw-apply" class="oa-btn oa-btn-primary">${str.setPassword}</button></div>
<p class="oa-pop-status" id="oa-mode-status"></p>
<p class="oa-error" id="oa-mode-err" role="alert"></p>
</div>
</details>`;
}

interface SecondaryAction {
  label: string;
  href: string;
  external?: boolean;
}

/**
 * Secondary actions: a single one stays a plain button (a menu of one is just an extra click); two
 * or more collapse into one "more" menu so the primary row keeps room for what matters.
 */
function renderSecondaryActions(actions: SecondaryAction[], str: ViewerStrings): string {
  const attrs = (a: SecondaryAction) => (a.external ? ` target="_blank" rel="noopener noreferrer"` : "");
  if (actions.length === 0) return "";
  if (actions.length === 1) {
    const a = actions[0]!;
    return `<a class="oa-btn" href="${escapeHtml(a.href)}"${attrs(a)}>${escapeHtml(a.label)}</a>`;
  }
  const items = actions.map((a) => `<a class="oa-menu-item" href="${escapeHtml(a.href)}"${attrs(a)}>${escapeHtml(a.label)}</a>`).join("");
  return `<details class="oa-pop oa-more"><summary class="oa-btn oa-icon-btn" aria-label="${str.moreActions}" title="${str.moreActions}">${icon("dots")}</summary><div class="oa-pop-menu oa-more-menu">${items}</div></details>`;
}

export function renderViewerShell(vm: ViewerShellModel, nonce: string): string {
  const str = VIEWER_STRINGS;
  const kindLabel = KIND_LABELS[vm.kind];
  const escapedTitle = escapeHtml(vm.title);

  // Primary meta rides in the title row and is clipped rather than wrapped; `data-hide` marks what
  // the stylesheet drops first as the viewport narrows. A manager already sees the version on its
  // picker chip, so it isn't repeated here.
  const primaryMeta: string[] = [];
  if (vm.audience !== "manager") primaryMeta.push(`<li>${str.versionWord} ${vm.versionNo}</li>`);
  primaryMeta.push(
    `<li data-hide="sm"><time datetime="${vm.versionDate.toISOString()}" title="${escapeHtml(formatDateTime(vm.versionDate, str.dateLocale))}">${escapeHtml(formatDateShort(vm.versionDate, str.dateLocale))}</time></li>`,
  );
  if (vm.audience === "member" || vm.audience === "manager") {
    primaryMeta.push(`<li data-hide="md">${str.by} ${escapeHtml(vm.authorName)}</li>`, `<li data-hide="md">${escapeHtml(vm.orgName)}</li>`);
  }

  const secondary: SecondaryAction[] = [{ label: str.downloadSource, href: vm.downloadHref }];
  if ((vm.audience === "member" || vm.audience === "manager") && vm.cabinetHref) {
    secondary.push({ label: str.openInWorkspace, href: vm.cabinetHref, external: true });
  }

  const actions: string[] = [];
  if (vm.audience === "manager") {
    actions.push(renderShareModeControl(vm, str), renderVersionPicker(vm, str));
  }
  if (vm.restyle) actions.push(renderStyleControl(vm.restyle, str));
  actions.push(`<a id="oa-copy" class="oa-btn" href="${escapeHtml(vm.canonicalHref)}">${str.copyLink}</a>`);
  actions.push(renderSecondaryActions(secondary, str));

  // Only a manager has anything to expand (size, views, expiry, version note, description), so only
  // a manager gets the details block and its toggle; anon/member panels are a single fixed row.
  let details = "";
  if (vm.audience === "manager") {
    const detailMeta: string[] = [
      `<li>${formatBytes(vm.sizeBytes)}</li>`,
      `<li>${str.view(vm.viewCount)}</li>`,
      `<li>${vm.expiresAt ? `${str.expires} ${escapeHtml(formatDateShort(vm.expiresAt, str.dateLocale))}` : str.neverExpires}</li>`,
    ];
    if (vm.versionMessage) detailMeta.push(`<li>“${escapeHtml(truncate(vm.versionMessage, 120))}”</li>`);
    const description = vm.description ? `<p class="oa-desc">${escapeHtml(truncate(vm.description, 200))}</p>` : "";
    details = `<div class="oa-panel-details" id="oa-panel-body"><ul class="oa-meta">${detailMeta.join("")}</ul>${description}</div>`;
    actions.push(
      `<button type="button" id="oa-toggle" class="oa-btn oa-icon-btn oa-toggle" aria-expanded="false" aria-controls="oa-panel-body" aria-label="${str.showDetails}" title="${str.showDetails}">${icon("chevron")}</button>`,
    );
  }

  const notice =
    vm.audience === "manager" && vm.nonDefaultNotice
      ? `<div class="oa-banner">${str.olderVersionNotice} <a href="${escapeHtml(vm.nonDefaultNotice.canonicalHref)}">${str.backToShared}</a></div>`
      : "";

  const body = `${notice}<header class="oa-panel">
<div class="oa-panel-row">
<div class="oa-panel-title"><a class="oa-logo" href="/" aria-label="${str.homeAria}"><span class="oa-logo-mark" aria-hidden="true"></span></a><h1 title="${escapedTitle}">${escapedTitle}</h1><span class="oa-kind">${kindLabel}</span><ul class="oa-meta oa-meta-inline">${primaryMeta.join("")}</ul></div>
<div class="oa-actions">${actions.join("")}</div>
</div>
${details}
<span id="oa-live" class="oa-sr-only" role="status" aria-live="polite"></span>
</header>
${renderFrame(vm, str)}
<script nonce="${nonce}">${panelScript(str.script)}</script>`;

  return documentShell({ title: escapedTitle, nonce, bodyClass: "oa-viewer", body });
}

export function renderPasswordFormPage(nonce: string): string {
  const str = VIEWER_STRINGS;
  const script = `document.getElementById('f').addEventListener('submit', function (e) {
  e.preventDefault();
  var password = document.getElementById('pw').value;
  var err = document.getElementById('err');
  fetch(window.location.pathname + '/unlock', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: password }),
  }).then(function (res) {
    if (res.ok) { window.location.reload(); } else { err.setAttribute('data-visible', 'true'); }
  }).catch(function () { err.setAttribute('data-visible', 'true'); });
});`;
  const body = `<div class="oa-page"><div class="oa-card">
<h1>${str.passwordRequired}</h1>
<p>${str.passwordIntro}</p>
<form id="f">
<input type="password" id="pw" placeholder="${str.passwordPlaceholder}" autofocus autocomplete="current-password" />
<button type="submit" class="oa-btn oa-btn-primary">${str.unlock}</button>
<p class="oa-error" id="err">${str.incorrectPassword}</p>
</form>
</div></div>`;
  return documentShell({ title: str.passwordRequired, nonce, headExtra: `<script nonce="${nonce}">${script}</script>`, body });
}

export function renderRestrictedPage(loginHref: string, nonce: string): string {
  const str = VIEWER_STRINGS;
  const body = `<div class="oa-page"><div class="oa-card">
<h1>${str.membersOnly}</h1>
<p>${str.restrictedBody(escapeHtml(loginHref))}</p>
</div></div>`;
  return documentShell({ title: str.restricted, nonce, body });
}

export function renderErrorPage(message: string, nonce: string): string {
  const body = `<div class="oa-page"><div class="oa-card"><p>${escapeHtml(message)}</p></div></div>`;
  return documentShell({ title: VIEWER_STRINGS.unavailable, nonce, body });
}

export interface GalleryEntry {
  title: string;
  description: string | null;
  kind: ArtifactKind;
  updatedAt: Date;
  orgName: string;
  token: string;
}

const GALLERY_CSS = /* css */ `
.oa-gallery { max-width: 960px; margin: 0 auto; padding: 40px 16px 64px; }
.oa-gallery header { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 20px; }
.oa-gallery h1 { font-size: 28px; line-height: 1.2; margin: 0; }
.oa-gallery-count { color: var(--oa-muted); }
.oa-gallery-search { width: 100%; padding: 10px 12px; margin-bottom: 16px; font: inherit; color: var(--oa-field-fg); background: var(--oa-field); border: 1px solid var(--oa-border); border-radius: var(--oa-radius); }
.oa-gallery ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 8px; }
.oa-gallery li a { display: grid; grid-template-columns: 1fr auto; gap: 4px 16px; padding: 14px 16px; background: var(--oa-panel); border-radius: var(--oa-radius); text-decoration: none; }
.oa-gallery li a:hover { background: var(--oa-panel-muted); }
.oa-gallery-title { font-weight: 600; min-width: 0; overflow-wrap: anywhere; }
.oa-gallery-kind { justify-self: end; font-size: 12px; padding: 2px 8px; border-radius: 999px; background: var(--oa-accent-soft); }
.oa-gallery-desc { grid-column: 1 / -1; color: var(--oa-muted); font-size: 14px; }
.oa-gallery-meta { grid-column: 1 / -1; color: var(--oa-muted); font-size: 13px; }
.oa-gallery-empty { color: var(--oa-muted); padding: 24px 0; }
.oa-gallery li[hidden] { display: none; }
`;

/** Public listing of every artifact with an active public link (`GET /gallery`). */
export function renderGalleryPage(entries: GalleryEntry[], nonce: string): string {
  const items = entries
    .map((e) => {
      const date = escapeHtml(formatDateShort(e.updatedAt, VIEWER_STRINGS.dateLocale));
      const search = escapeHtml(`${e.title} ${e.description ?? ""} ${e.orgName} ${KIND_LABELS[e.kind] ?? e.kind}`.toLowerCase());
      return `<li data-q="${search}"><a href="/s/${encodeURIComponent(e.token)}">
<span class="oa-gallery-title">${escapeHtml(e.title)}</span><span class="oa-gallery-kind">${escapeHtml(KIND_LABELS[e.kind] ?? e.kind)}</span>
${e.description ? `<span class="oa-gallery-desc">${escapeHtml(e.description)}</span>` : ""}
<span class="oa-gallery-meta">${escapeHtml(e.orgName)} · <time datetime="${e.updatedAt.toISOString()}">${date}</time></span>
</a></li>`;
    })
    .join("\n");
  const script = `var q = document.getElementById('q'), items = document.querySelectorAll('.oa-gallery li');
q.addEventListener('input', function () {
  var t = q.value.trim().toLowerCase();
  items.forEach(function (li) { li.hidden = t !== '' && li.getAttribute('data-q').indexOf(t) === -1; });
});`;
  const body = `<main class="oa-gallery">
<header><h1>Public artifacts</h1><span class="oa-gallery-count">${entries.length} ${entries.length === 1 ? "artifact" : "artifacts"}</span></header>
${entries.length ? `<input id="q" class="oa-gallery-search" type="search" placeholder="Filter by title, team or type" aria-label="Filter artifacts">
<ul>${items}</ul><script nonce="${nonce}">${script}</script>` : `<p class="oa-gallery-empty">Nothing has been shared publicly yet.</p>`}
</main>`;
  return documentShell({ title: "Public artifacts", nonce, body, headExtra: `<style nonce="${nonce}">${GALLERY_CSS}</style>` });
}
