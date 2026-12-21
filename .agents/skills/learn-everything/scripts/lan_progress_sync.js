(function () {
  'use strict';
  if (window.__leLanProgressSyncLoaded) return;
  window.__leLanProgressSyncLoaded = true;

  var scriptEl = document.currentScript;
  var BOOK_ID = (scriptEl && scriptEl.getAttribute('data-book-id')) || '';
  if (!BOOK_ID) {
    var mPath = location.pathname.match(/\/(?:web|files)\/([^/]+)\.html$/i);
    if (mPath) BOOK_ID = decodeURIComponent(mPath[1]);
  }
  if (!BOOK_ID) return;

  var IDB_NAME = 'learn_everything_ink_v1';
  var IDB_STORE = 'layers';

  function detectWorkbookKey() {
    var scripts = document.querySelectorAll('script');
    for (var i = 0; i < scripts.length; i++) {
      var txt = scripts[i].textContent || '';
      var m = txt.match(/(?:const|let|var)\s+KEY\s*=\s*['"]([^'"]+)['"]/);
      if (m && m[1]) return m[1];
    }
    return 'learn_everything_workbook_v1';
  }

  var WORKBOOK_KEY = detectWorkbookKey();
  var WRONG_META_KEY = WORKBOOK_KEY + '__wrong_meta_v1';

  function openInkDB() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      try {
        var req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = function (ev) {
          var db = ev.target.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = function (ev) { resolve(ev.target.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) {
        resolve(null);
      }
    });
  }

  function readAllInkLayers() {
    return openInkDB().then(function (db) {
      if (!db) return {};
      return new Promise(function (resolve) {
        var layers = {};
        try {
          var tx = db.transaction(IDB_STORE, 'readonly');
          var store = tx.objectStore(IDB_STORE);
          var prefix = WORKBOOK_KEY + '::';
          var req = store.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
          req.onsuccess = function (ev) {
            var cursor = ev.target.result;
            if (cursor) {
              layers[cursor.key] = cursor.value;
              cursor.continue();
            } else {
              resolve(layers);
            }
          };
          req.onerror = function () { resolve(layers); };
        } catch (e) {
          resolve(layers);
        }
      });
    });
  }

  function writeInkLayers(inkLayers, replaceExisting) {
    return openInkDB().then(function (db) {
      if (!db) return;
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(IDB_STORE, 'readwrite');
          var store = tx.objectStore(IDB_STORE);
          var prefix = WORKBOOK_KEY + '::';
          var incoming = inkLayers && typeof inkLayers === 'object' ? inkLayers : {};

          function writeAll() {
            Object.keys(incoming).forEach(function (key) {
              var val = incoming[key];
              if (val && typeof val === 'object') {
                store.put(val, key);
              }
            });
          }

          if (replaceExisting) {
            var cursorReq = store.openCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
            cursorReq.onsuccess = function (ev) {
              var cursor = ev.target.result;
              if (cursor) {
                if (!Object.prototype.hasOwnProperty.call(incoming, cursor.key)) {
                  cursor.delete();
                }
                cursor.continue();
              } else {
                writeAll();
              }
            };
          } else {
            writeAll();
          }

          tx.oncomplete = function () { resolve(); };
          tx.onerror = function () { resolve(); };
          tx.onabort = function () { resolve(); };
        } catch (e) {
          resolve();
        }
      });
    });
  }

  function exportLocalPayload() {
    var prog = null;
    var wrongMeta = {};
    try { prog = JSON.parse(localStorage.getItem(WORKBOOK_KEY) || 'null'); } catch (e) {}
    try { wrongMeta = JSON.parse(localStorage.getItem(WRONG_META_KEY) || '{}') || {}; } catch (e) {}
    return readAllInkLayers().then(function (inkLayers) {
      return {
        schema: 'learn_everything_full_backup_v1',
        workbookKey: WORKBOOK_KEY,
        exportedAt: new Date().toISOString(),
        progress: prog || { done: {}, wrong: {}, lastQid: '', path: '', filter: '' },
        wrongMeta: wrongMeta,
        inkLayers: inkLayers
      };
    });
  }

  function applyStatePayload(state, replaceExisting) {
    if (!state || typeof state !== 'object') return Promise.resolve();
    if (state.progress && typeof state.progress === 'object') {
      try { localStorage.setItem(WORKBOOK_KEY, JSON.stringify(state.progress)); } catch (e) {}
    }
    if (state.wrongMeta && typeof state.wrongMeta === 'object') {
      try { localStorage.setItem(WRONG_META_KEY, JSON.stringify(state.wrongMeta)); } catch (e) {}
    }
    return writeInkLayers(state.inkLayers || {}, replaceExisting);
  }

  var toastEl = null;
  var toastTimer = null;
  function showToast(msg, isError) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'le-lan-sync-toast';
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.className = 'le-lan-toast show' + (isError ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      if (toastEl) toastEl.classList.remove('show');
    }, 3200);
  }

  var syncing = false;
  function runSync(mode) {
    if (syncing) return;
    if (mode === 'push' && !window.confirm('确认用当前浏览器数据覆盖电脑同步枢纽？\n（枢纽会自动留存历史快照）')) return;
    if (mode === 'pull' && !window.confirm('确认用电脑同步枢纽覆盖当前浏览器进度与手写？')) return;

    syncing = true;
    setButtonBusy(true);
    exportLocalPayload()
      .then(function (payload) {
        return fetch('/api/state/' + encodeURIComponent(BOOK_ID) + '/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: mode,
            client: 'pc-web',
            payload: payload
          })
        });
      })
      .then(function (resp) {
        return resp.json().then(function (data) {
          if (!resp.ok || !data.ok) {
            throw new Error((data && data.error) || ('HTTP ' + resp.status));
          }
          return data;
        });
      })
      .then(function (res) {
        var st = res.stats || {};
        if (!res.exists || !res.state) {
          showToast('电脑同步枢纽暂无这本刷题本的历史进度，可先点击「智能合并」上传', false);
          return;
        }
        var summary =
          '完成 ' + (st.doneCount || 0) + ' 题 · 错题 ' + (st.wrongCount || 0) +
          ' · 手写 ' + (st.inkLayerCount || 0) + ' 处 (rev ' + (st.revision || 1) + ')';

        if (mode === 'pull' || res.clientNeedsUpdate) {
          return applyStatePayload(res.state, mode === 'pull').then(function () {
            showToast('✅ 已同步更新：' + summary + '，正在刷新...', false);
            setTimeout(function () { location.reload(); }, 450);
          });
        }
        showToast('✅ 已同步到电脑枢纽：' + summary, false);
      })
      .catch(function (err) {
        showToast('❌ 同步失败：' + (err && err.message ? err.message : '网络异常'), true);
      })
      .finally(function () {
        syncing = false;
        setButtonBusy(false);
      });
  }

  var mainBtn = null;
  function setButtonBusy(busy) {
    if (!mainBtn) return;
    mainBtn.disabled = busy;
    mainBtn.textContent = busy ? '⏳ 同步中...' : '☁️ 同步进度';
  }

  function injectStyles() {
    if (document.getElementById('le-lan-sync-style')) return;
    var style = document.createElement('style');
    style.id = 'le-lan-sync-style';
    style.textContent =
      '.le-lan-widget{position:fixed;top:12px;right:14px;z-index:9998;font-family:"OPPO Sans","HarmonyOS Sans SC","PingFang SC","Microsoft YaHei UI",sans-serif;}' +
      '.le-lan-bar{display:flex;align-items:center;gap:6px;background:rgba(255,255,255,0.84);border:1px solid rgba(15,23,42,0.10);border-radius:999px;padding:4px 6px;box-shadow:inset 0 1px 0 rgba(255,255,255,0.95),0 6px 18px rgba(15,23,42,0.08);backdrop-filter:blur(16px);}' +
      '.le-lan-btn{appearance:none;border:none;border-radius:999px;padding:6px 12px;font-size:12.5px;font-weight:600;cursor:pointer;line-height:1.2;transition:background .15s ease,opacity .15s ease;}' +
      '.le-lan-btn-primary{background:rgba(37,99,235,0.13);color:#1D4ED8;border:1px solid rgba(37,99,235,0.32);}' +
      '.le-lan-btn-primary:hover{background:rgba(37,99,235,0.20);}' +
      '.le-lan-btn-primary:disabled{opacity:.6;cursor:wait;}' +
      '.le-lan-btn-soft{background:rgba(237,241,247,0.85);color:#0F172A;border:1px solid rgba(15,23,42,0.10);text-decoration:none;display:inline-flex;align-items:center;}' +
      '.le-lan-btn-soft:hover{background:rgba(226,232,240,0.92);}' +
      '.le-lan-menu{position:absolute;top:44px;right:0;min-width:210px;background:rgba(255,255,255,0.92);border:1px solid rgba(15,23,42,0.10);border-radius:16px;padding:6px;box-shadow:0 12px 30px rgba(15,23,42,0.14);backdrop-filter:blur(18px);display:none;flex-direction:column;gap:4px;}' +
      '.le-lan-menu.open{display:flex;}' +
      '.le-lan-menu button,.le-lan-menu a{appearance:none;border:none;background:transparent;text-align:left;padding:8px 10px;border-radius:10px;font-size:13px;color:#0F172A;cursor:pointer;text-decoration:none;display:block;}' +
      '.le-lan-menu button:hover,.le-lan-menu a:hover{background:rgba(37,99,235,0.11);color:#1D4ED8;}' +
      '.le-lan-toast{position:fixed;left:50%;bottom:24px;transform:translateX(-50%) translateY(16px);opacity:0;pointer-events:none;z-index:9999;background:rgba(15,23,42,0.92);color:#F8FAFC;padding:9px 16px;border-radius:999px;font-size:13px;font-weight:600;box-shadow:0 8px 22px rgba(0,0,0,0.28);transition:opacity .2s ease,transform .2s ease;max-width:90vw;text-align:center;}' +
      '.le-lan-toast.error{background:#DC2626;}' +
      '.le-lan-toast.show{opacity:1;transform:translateX(-50%) translateY(0);}' +
      'html[data-theme="dark"] .le-lan-bar,html[data-theme="dark"] .le-lan-menu{background:rgba(20,25,33,0.88);border-color:rgba(255,255,255,0.12);box-shadow:inset 0 1px 0 rgba(255,255,255,0.14),0 10px 28px rgba(0,0,0,0.45);}' +
      'html[data-theme="dark"] .le-lan-btn-primary{background:rgba(79,140,255,0.20);color:#78A9FF;border-color:rgba(79,140,255,0.42);}' +
      'html[data-theme="dark"] .le-lan-btn-soft{background:rgba(30,36,46,0.85);color:#F1F5F9;border-color:rgba(255,255,255,0.10);}' +
      'html[data-theme="dark"] .le-lan-menu button,html[data-theme="dark"] .le-lan-menu a{color:#F1F5F9;}' +
      'html[data-theme="dark"] .le-lan-menu button:hover,html[data-theme="dark"] .le-lan-menu a:hover{background:rgba(79,140,255,0.18);color:#78A9FF;}' +
      '@media print{.le-lan-widget,.le-lan-toast{display:none!important;}}';
    document.head.appendChild(style);
  }

  function mountUI() {
    injectStyles();
    var wrap = document.createElement('div');
    wrap.className = 'le-lan-widget';

    var bar = document.createElement('div');
    bar.className = 'le-lan-bar';

    mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'le-lan-btn le-lan-btn-primary';
    mainBtn.textContent = '☁️ 同步进度';
    mainBtn.title = '与平板/电脑同步枢纽智能按题合并（含手写与错因）';
    mainBtn.addEventListener('click', function () { runSync('merge'); });

    var moreBtn = document.createElement('button');
    moreBtn.type = 'button';
    moreBtn.className = 'le-lan-btn le-lan-btn-soft';
    moreBtn.textContent = '⋯';
    moreBtn.title = '更多同步选项';

    var menu = document.createElement('div');
    menu.className = 'le-lan-menu';

    var items = [
      { label: '🔄 智能按题合并（推荐）', mode: 'merge' },
      { label: '⬆️ 覆盖上传到电脑枢纽', mode: 'push' },
      { label: '⬇️ 从电脑枢纽拉取覆盖', mode: 'pull' }
    ];
    items.forEach(function (it) {
      var b = document.createElement('button');
      b.type = 'button';
      b.textContent = it.label;
      b.addEventListener('click', function () {
        menu.classList.remove('open');
        runSync(it.mode);
      });
      menu.appendChild(b);
    });

    var backLink = document.createElement('a');
    backLink.href = '/';
    backLink.textContent = '← 返回电脑同步书架';
    menu.appendChild(backLink);

    moreBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      menu.classList.toggle('open');
    });
    document.addEventListener('click', function () { menu.classList.remove('open'); });

    bar.appendChild(mainBtn);
    bar.appendChild(moreBtn);
    wrap.appendChild(bar);
    wrap.appendChild(menu);
    document.body.appendChild(wrap);

    var syncPanel = document.getElementById('sync-panel');
    var actionsRow = syncPanel && syncPanel.querySelector('.progress-actions');
    if (actionsRow) {
      var panelBtn = document.createElement('button');
      panelBtn.type = 'button';
      panelBtn.className = 'action-btn primary';
      panelBtn.textContent = '☁️ 局域网双向合并同步';
      panelBtn.addEventListener('click', function () { runSync('merge'); });
      actionsRow.appendChild(panelBtn);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountUI);
  } else {
    mountUI();
  }
})();
