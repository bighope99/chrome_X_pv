(() => {
  'use strict';

  const ARTICLE_SEL = 'article[role="article"]';
  const TEST_IDS = ['reply', 'retweet', 'like']; // リプ/リポスト/いいね
  const VIEWS_LABEL_RE = /(view|views|表示|閲覧|表示回数)/i; // 表示数(views) を広く検出

  const STATE = {
    processed: new WeakSet(),
    // 記録用: 1ツイート(=article)ごとの非表示状態
    hiddenByArticle: new WeakMap(),
  };

  function injectStyles() {
    if (document.getElementById('cxh-style')) return;
    const style = document.createElement('style');
    style.id = 'cxh-style';
    style.textContent = `
      /* 記号で覆うのではなくCSSで不可視化＋擬似要素表示 */
      article.cxh-hidden .cxh-num:not(.cxh-reveal) {
        color: transparent !important;
      }
      article.cxh-hidden .cxh-num:not(.cxh-reveal)::after {
        content: '•••';
        color: currentColor;
      }
      /* Ctrl 押下時は常に表示 */
      html.cxh-ctrl article .cxh-num {
        color: inherit !important;
      }
      html.cxh-ctrl article .cxh-num::after {
        content: none !important;
      }
      /* ボタンの見た目微調整（ダーク/ライト両対応） */
      .cxh-chip { font-family: inherit; }
    `;
    document.head.appendChild(style);
  }

  function isNumericText(s) {
    if (!s) return false;
    const t = s.trim();
    // 例: 1,234 / 12.3K / 1.2M / 3万 / 2億 / 123 / ０
    return /^(?:\d{1,3}(?:,\d{3})*|\d+)(?:\.\d+)?(?:[KkMm]|万|億)?$/.test(t);
  }

  function maskNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node;
    if (el.classList.contains('cxh-num')) return;
    el.classList.add('cxh-num');
    el.style.userSelect = 'none';
    el.style.cursor = 'pointer';
    el.title = 'クリックで表示';
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      // 個別表示トグル（記事が隠し状態でも単独で表示）
      el.classList.toggle('cxh-reveal');
    }, { capture: true });
  }

  function unmaskNode(node) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node;
    el.classList.remove('cxh-reveal');
  }

  function findCountSpanInButton(btn) {
    if (!btn) return null;
    const spans = Array.from(btn.querySelectorAll('span'));
    // 後ろの方に数値スパンが来ることが多い
    for (let i = spans.length - 1; i >= 0; i--) {
      const s = spans[i];
      const text = s.textContent?.trim() || '';
      if (isNumericText(text)) return s;
    }
    return null;
  }

  function maskMetricsInArticle(article) {
    article.classList.add('cxh-hidden');
    // reply/retweet/like の数
    TEST_IDS.forEach((id) => {
      const buttons = article.querySelectorAll(`[data-testid="${id}"]`);
      buttons.forEach((btn) => {
        const span = findCountSpanInButton(btn);
        if (span) maskNode(span);
      });
    });

    // Views(表示数) 推定: aria-label に views/表示/閲覧 が含まれていて、子に数値スパンがあるリンク
    const viewLinks = article.querySelectorAll('a[aria-label], div[aria-label]');
    viewLinks.forEach((el) => {
      const label = (el.getAttribute('aria-label') || '').toLowerCase();
      if (!VIEWS_LABEL_RE.test(label)) return;
      const spans = Array.from(el.querySelectorAll('span'));
      for (let i = spans.length - 1; i >= 0; i--) {
        const s = spans[i];
        if (isNumericText(s.textContent || '')) {
          maskNode(s);
          break;
        }
      }
    });
  }

  function unmaskMetricsInArticle(article) {
    article.classList.remove('cxh-hidden');
    // 個別表示解除（任意）
    article.querySelectorAll('.cxh-num.cxh-reveal').forEach(unmaskNode);
  }

  function findActionBarContainer(article) {
    // reply/retweet/like ボタンの共通祖先（アクションバー相当）を推定
    const btns = TEST_IDS
      .map(id => article.querySelector(`[data-testid="${id}"]`))
      .filter(Boolean);
    if (btns.length === 0) return null;
    // 2つ以上見つかったら最近傍の共通祖先を探す
    const ancestors = (el) => {
      const a = [];
      let n = el;
      while (n) { a.push(n); n = n.parentElement; }
      return a;
    };
    const lists = btns.map(ancestors);
    // 最初の配列を基準に最初に全配列に含まれるノードを採用
    for (const node of lists[0]) {
      if (lists.every(l => l.includes(node))) {
        return node;
      }
    }
    // フォールバックで最初のボタンの親
    return btns[0]?.parentElement || null;
  }

  function ensureChip(article) {
    // ポストの一番下（アクションバー）にボタンを設置
    const bar = findActionBarContainer(article) || article;
    if (!bar || bar.querySelector('.cxh-chip')) return;

    const chip = document.createElement('button');
    chip.className = 'cxh-chip';
    chip.type = 'button';
    chip.textContent = '数値を表示';
    chip.setAttribute('aria-label', '数値の表示/非表示');
    Object.assign(chip.style, {
      display: 'inline-block',
      marginLeft: '8px',
      marginTop: '4px',
      padding: '2px 8px',
      fontSize: '12px',
      lineHeight: '18px',
      color: 'var(--cxh-chip-fg, #0f1419)',
      background: 'var(--cxh-chip-bg, #e2ecf9)',
      border: '1px solid rgba(0,0,0,0.12)',
      borderRadius: '999px',
      cursor: 'pointer',
      userSelect: 'none',
    });

    const syncLabel = () => {
      const hidden = STATE.hiddenByArticle.get(article) ?? true;
      chip.textContent = hidden ? '数値を表示' : '数値を隠す';
    };

    chip.addEventListener('click', (e) => {
      e.stopPropagation();
      const hidden = STATE.hiddenByArticle.get(article) ?? true;
      if (hidden) {
        unmaskMetricsInArticle(article);
        STATE.hiddenByArticle.set(article, false);
      } else {
        maskMetricsInArticle(article);
        STATE.hiddenByArticle.set(article, true);
      }
      syncLabel();
    }, { capture: true });

    // 右寄せ気味に配置（Xのアクションバー末尾に近い位置）
    bar.appendChild(chip);
    syncLabel();
  }

  function processArticle(article) {
    if (!STATE.processed.has(article)) {
      STATE.processed.add(article);
      // 既定は非表示
      STATE.hiddenByArticle.set(article, true);
    }

    ensureChip(article);

    const hidden = STATE.hiddenByArticle.get(article);
    if (hidden) {
      maskMetricsInArticle(article);
    } else {
      unmaskMetricsInArticle(article);
    }
  }

  function processAll() {
    document.querySelectorAll(ARTICLE_SEL).forEach(processArticle);
  }

  // 初回 & 遅延処理
  // Ctrl 一時表示制御（CSSクラスで一括制御）
  let CTRL_HELD = false;

  const start = () => {
    injectStyles();
    processAll();
    // 変更を監視（タイムラインの差し替え/追加に追従）
    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList') {
          m.addedNodes.forEach((n) => {
            if (!(n instanceof HTMLElement)) return;
            // 追加ノードが記事、またはその子孫に記事がある場合
            if (n.matches && n.matches(ARTICLE_SEL)) {
              processArticle(n);
            } else {
              n.querySelectorAll?.(ARTICLE_SEL).forEach(processArticle);
            }
          });
        } else if (m.type === 'attributes' && m.target instanceof HTMLElement) {
          const art = m.target.closest?.(ARTICLE_SEL);
          if (art) processArticle(art);
        }
      }
    });
    obs.observe(document.body, { childList: true, subtree: true, attributes: false });

    // 念のため定期的に再チェック（Xの再描画に対処）
    setInterval(() => {
      try { processAll(); } catch {}
    }, 3000);

    // Ctrl 押下で全ポストの数値を一時表示、離したら元に戻す
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Control' && !CTRL_HELD) {
        CTRL_HELD = true;
        document.documentElement.classList.add('cxh-ctrl');
      }
    }, { capture: true });

    window.addEventListener('keyup', (e) => {
      if (e.key === 'Control') {
        CTRL_HELD = false;
        document.documentElement.classList.remove('cxh-ctrl');
      }
    }, { capture: true });
  };

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
