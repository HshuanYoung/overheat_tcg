/* 《神蚀创痕》（Overheat TCG）官网极简欢迎页逻辑 */
(function () {
  'use strict';

  var DATA = window.OVERHEAT_DATA;
  if (!DATA) return;

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function renderIcon(name) {
    return (DATA.icons && DATA.icons[name]) || '';
  }

  function hydrateIcons() {
    document.querySelectorAll('[data-icon]').forEach(function (el) {
      var name = el.getAttribute('data-icon');
      if (name && DATA.icons[name]) {
        el.innerHTML = DATA.icons[name];
      }
    });
  }

  /* 1. 左侧欢迎语与介绍渲染 */
  function renderHeroCopy() {
    var taglineEl = document.getElementById('hero-tagline');
    var descEl = document.getElementById('hero-desc');
    var highlightsEl = document.getElementById('hero-highlights');
    if (taglineEl) taglineEl.textContent = '“' + DATA.hero.tagline + '”';
    if (descEl) descEl.textContent = DATA.hero.description;

    if (highlightsEl) {
      highlightsEl.innerHTML = DATA.hero.highlights.map(function (h) {
        return (
          '<span class="highlight-pill">' +
            '<span class="nav-ico">' + renderIcon(h.icon) + '</span>' +
            '<span>' + escapeHtml(h.text) + '</span>' +
          '</span>'
        );
      }).join('');
    }

  }

  /* 2. 右侧 真理 SR / 风花 OHR 点击翻转切换 */
  function initFlipCard() {
    var trigger = document.getElementById('flip-card-trigger');
    var inner = document.getElementById('flip-card-inner');
    var hintBtn = document.getElementById('flip-hint-btn');
    var nameEl = document.getElementById('card-meta-name');
    var subEl = document.getElementById('card-meta-sub');
    var dot0 = document.getElementById('dot-0');
    var dot1 = document.getElementById('dot-1');

    if (!trigger || !inner || !DATA.hero.cards || DATA.hero.cards.length < 2) return;

    var isFlipped = false;

    function updateCardView() {
      var card = isFlipped ? DATA.hero.cards[1] : DATA.hero.cards[0];
      inner.classList.toggle('is-flipped', isFlipped);
      trigger.setAttribute('aria-pressed', isFlipped ? 'true' : 'false');
      if (nameEl) nameEl.textContent = card.name + ' · ' + card.rarity;
      if (subEl) subEl.textContent = card.subtitle;
      if (dot0) dot0.classList.toggle('is-active', !isFlipped);
      if (dot1) dot1.classList.toggle('is-active', isFlipped);
    }

    function toggleFlip() {
      isFlipped = !isFlipped;
      updateCardView();
    }

    trigger.addEventListener('click', toggleFlip);
    trigger.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        toggleFlip();
      }
    });

    if (hintBtn) {
      hintBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        toggleFlip();
      });
    }

    updateCardView();
  }

  /* 3. 下载弹窗（Windows 版 / 安卓版） */
  function renderDownloads() {
    var gridEl = document.getElementById('download-grid');
    if (!gridEl) return;

    gridEl.innerHTML = DATA.siteConfig.downloads.map(function (item) {
      var btnHtml = '<a class="btn btn-primary" href="' + escapeHtml(item.url) + '" download>' +
        '<span class="nav-ico">' + renderIcon('download') + '</span>' +
        '<span>下载 ' + escapeHtml(item.name) + '</span></a>';

      return (
        '<article class="download-card">' +
          '<div class="download-card-head">' +
            '<div class="platform-ico">' + renderIcon(item.icon) + '</div>' +
            '<div>' +
              '<h3>' + escapeHtml(item.name) + '</h3>' +
              '<span>' + escapeHtml(item.subtitle) + '</span>' +
            '</div>' +
          '</div>' +
          '<p>' + escapeHtml(item.note) + '</p>' +
          btnHtml +
        '</article>'
      );
    }).join('');

  }

  /* 4. 简易规则书弹窗内容 */
  function renderRulebook() {
    var bodyEl = document.getElementById('rulebook-body');
    if (!bodyEl) return;

    var rb = DATA.rulebook;
    var deckList = rb.deckRules.map(function (t) { return '<li>' + escapeHtml(t) + '</li>'; }).join('');
    var winList = rb.winConditions.map(function (t) { return '<li>' + escapeHtml(t) + '</li>'; }).join('');
    var goddessList = rb.goddessMode.effects.map(function (t) { return '<li>' + escapeHtml(t) + '</li>'; }).join('');
    var phasesHtml = rb.phases.map(function (p) {
      return (
        '<div class="rb-phase-card">' +
          '<strong>' + escapeHtml(p.title) + '</strong>' +
          '<span>' + escapeHtml(p.desc) + '</span>' +
        '</div>'
      );
    }).join('');

    bodyEl.innerHTML =
      '<section>' +
        '<h3 class="rb-section-title">一、核心规则</h3>' +
        '<div class="rb-grid-2">' +
          '<div class="rb-box">' +
            '<h4>' + renderIcon('shield') + ' 卡组构筑</h4>' +
            '<ul>' + deckList + '</ul>' +
          '</div>' +
          '<div class="rb-box">' +
            '<h4>' + renderIcon('swords') + ' 胜利条件</h4>' +
            '<ul>' + winList + '</ul>' +
          '</div>' +
        '</div>' +
      '</section>' +
      '<section>' +
        '<h3 class="rb-section-title">二、使用卡牌</h3>' +
        '<div class="rb-grid-2">' +
          '<div class="rb-box">' +
            '<h4>1. 颜色需求</h4>' +
            '<p style="margin:0;">' + escapeHtml(rb.casting.colorReq) + '</p>' +
          '</div>' +
          '<div class="rb-box">' +
            '<h4>2. 支付 ACESS 值</h4>' +
            '<p style="margin:0 0 6px;">' + escapeHtml(rb.casting.acessPos) + '</p>' +
            '<p style="margin:0;">' + escapeHtml(rb.casting.acessNeg) + '</p>' +
          '</div>' +
        '</div>' +
      '</section>' +
      '<section class="rb-goddess">' +
        '<h4>' + renderIcon('flame') + ' 女神化状态</h4>' +
        '<p style="margin:0;">' + escapeHtml(rb.goddessMode.intro) + '</p>' +
        '<ul>' + goddessList + '</ul>' +
      '</section>' +
      '<section>' +
        '<h3 class="rb-section-title">三、回合流程</h3>' +
        '<div class="rb-phases">' + phasesHtml + '</div>' +
      '</section>';
  }

  /* 5. 导航与弹窗控制 */
  function openModal(modalId) {
    closeAllModals();
    var modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.add('is-open');
    modal.setAttribute('aria-hidden', 'false');
    document.body.style.overflow = 'hidden';


  }

  function closeAllModals() {
    document.querySelectorAll('.modal-backdrop.is-open').forEach(function (m) {
      m.classList.remove('is-open');
      m.setAttribute('aria-hidden', 'true');
    });
    document.body.style.overflow = '';
    setActiveNav('nav-home');
  }

  function setActiveNav(id) {
    document.querySelectorAll('.nav-links .nav-link').forEach(function (el) {
      el.classList.toggle('is-active', el.id === id);
    });
  }

  function initNavigationAndModals() {
    var navHome = document.getElementById('nav-home');
    var navDownload = document.getElementById('nav-download');
    var navRulebook = document.getElementById('nav-rulebook');
    var heroBtnDownload = document.getElementById('hero-btn-download');
    var heroBtnRulebook = document.getElementById('hero-btn-rulebook');
    var toggleBtn = document.getElementById('mobile-menu-toggle');
    var drawer = document.getElementById('mobile-drawer');

    function closeDrawer() {
      if (drawer) drawer.classList.remove('is-open');
      if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
    }

    if (navHome) {
      navHome.addEventListener('click', function () {
        closeAllModals();
        closeDrawer();
      });
    }

    [navDownload, heroBtnDownload].forEach(function (btn) {
      if (btn) {
        btn.addEventListener('click', function () {
          openModal('download-modal');
          setActiveNav('nav-download');
          closeDrawer();
        });
      }
    });

    [navRulebook, heroBtnRulebook].forEach(function (btn) {
      if (btn) {
        btn.addEventListener('click', function () {
          openModal('rulebook-modal');
          setActiveNav('nav-rulebook');
          closeDrawer();
        });
      }
    });

    if (toggleBtn && drawer) {
      toggleBtn.addEventListener('click', function () {
        var open = drawer.classList.toggle('is-open');
        toggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
      });

      drawer.querySelectorAll('[data-mobile-action]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var action = btn.getAttribute('data-mobile-action');
          closeDrawer();
          if (action === 'home') closeAllModals();
          if (action === 'download') {
            openModal('download-modal');
            setActiveNav('nav-download');
          }
          if (action === 'rulebook') {
            openModal('rulebook-modal');
            setActiveNav('nav-rulebook');
          }
        });
      });

      var mobileWeb = document.getElementById('mobile-nav-web');
      if (mobileWeb) mobileWeb.addEventListener('click', closeDrawer);
    }

    document.querySelectorAll('[data-close-modal]').forEach(function (btn) {
      btn.addEventListener('click', closeAllModals);
    });

    document.querySelectorAll('.modal-backdrop').forEach(function (backdrop) {
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) closeAllModals();
      });
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') closeAllModals();
    });
  }

  /* 6. 背景余烬粒子 */
  function initEmberCanvas() {
    var canvas = document.getElementById('ember-canvas');
    if (!canvas) return;
    var prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    var ctx = canvas.getContext('2d');
    if (!ctx) return;

    var particles = [];
    var rafId = null;

    function resize() {
      var rect = canvas.parentElement.getBoundingClientRect();
      canvas.width = Math.max(320, Math.floor(rect.width));
      canvas.height = Math.max(400, Math.floor(rect.height));
    }

    function createParticle(randomY) {
      return {
        x: Math.random() * canvas.width,
        y: randomY ? Math.random() * canvas.height : canvas.height + 10,
        r: 1 + Math.random() * 2,
        vy: 0.45 + Math.random() * 1.0,
        vx: (Math.random() - 0.5) * 0.35,
        alpha: 0.25 + Math.random() * 0.5,
        hue: Math.random() > 0.45 ? '242, 125, 38' : '239, 68, 68'
      };
    }

    resize();
    for (var i = 0; i < 32; i++) particles.push(createParticle(true));

    function tick() {
      if (document.hidden) {
        rafId = requestAnimationFrame(tick);
        return;
      }
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (var i = 0; i < particles.length; i++) {
        var p = particles[i];
        p.y -= p.vy;
        p.x += p.vx + Math.sin(p.y * 0.015) * 0.16;
        if (p.y < -12) {
          particles[i] = createParticle(false);
          continue;
        }
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(' + p.hue + ', ' + p.alpha + ')';
        ctx.fill();
      }
      rafId = requestAnimationFrame(tick);
    }

    window.addEventListener('resize', resize);
    rafId = requestAnimationFrame(tick);

    window.addEventListener('beforeunload', function () {
      if (rafId) cancelAnimationFrame(rafId);
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    hydrateIcons();
    renderHeroCopy();
    initFlipCard();
    renderDownloads();
    renderRulebook();
    initNavigationAndModals();
    if (window.location.hash === '#download') {
      openModal('download-modal');
      setActiveNav('nav-download');
    }
    initEmberCanvas();
  });
})();
