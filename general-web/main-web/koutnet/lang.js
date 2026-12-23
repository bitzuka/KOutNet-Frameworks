/*
 * Shared RU/EN language runtime for koutnet.pw pages.
 *
 * English is the default, Russian is chosen automatically when the device
 * language is Russian. A manual choice made with a [data-lang-toggle] button
 * is remembered in localStorage.
 *
 * The Russian text is the source and stays in the HTML: pages only add a
 * dictionary (window.KOUTNET_I18N = { en: { "русский текст": "english" } })
 * and this script swaps text nodes and common attributes. Nothing is lost
 * when JavaScript is off - the Russian original is what the markup says.
 */
(function () {
  'use strict';

  var STORAGE_KEY = 'koutnet_lang';
  var ATTRS = ['placeholder', 'title', 'aria-label', 'alt'];

  function deviceLanguage() {
    var languages = (navigator.languages && navigator.languages.length) ? navigator.languages : [navigator.language];
    return String(languages[0] || 'en').toLowerCase();
  }

  function savedLanguage() {
    try {
      var saved = localStorage.getItem(STORAGE_KEY);
      return (saved === 'ru' || saved === 'en') ? saved : null;
    } catch (e) {
      return null;
    }
  }

  function urlLanguage() {
    try {
      var value = new URLSearchParams(location.search).get('lang');
      return (value === 'ru' || value === 'en') ? value : null;
    } catch (e) {
      return null;
    }
  }

  var lang = urlLanguage() || savedLanguage() || (deviceLanguage().indexOf('ru') === 0 ? 'ru' : 'en');

  // Strings shared by every page. Keys are the Russian source text.
  var COMMON_EN = {
    'Загрузка': 'Download',
    'Главная': 'Home',
    'Новости': 'News',
    'План развития': 'Roadmap',
    'Руководство': 'Manual',
    'задачи': 'tasks',
    'посты': 'posts',
    'Создать аккаунт': 'Create account',
    'где ты хочешь быть завтра?': 'where do you want to be tomorrow?',
    'Проекты': 'Projects',
    'Matrix-сервер': 'Matrix server',
    'Портал задач': 'Task portal',
    'Разработка': 'Development',
    'Исходный код': 'Source code',
    'Баг-трекер': 'Bug tracker',
    'Простота': 'Simplicity',
    'Сообщество': 'Community',
    'Telegram-канал': 'Telegram channel',
    'Форум': 'Forum',
    'Рассылки': 'Mailing lists',
    'Рассылка': 'Mailing list',
    'Написать автору': 'Message the author',
    'Поддержать': 'Support us',
    'Донаты': 'Donations',
    'Выбери, какой аккаунт тебе нужен.': 'Choose which account you need.',
    'Аккаунт @username:koutnet.pw для мессенджера.': '@username:koutnet.pw account for the messenger.',
    'Внутренний аккаунт для задач, постов и форума.': 'Internal account for tasks, posts and the forum.',
    'KOutNet распространяется под лицензией': 'KOutNet is licensed under the',
    'Закрыть': 'Close',
    'Написать': 'Write me',
    'Маскот KOutNet': 'KOutNet mascot',
    'Сменить язык': 'Change language'
  };

  var page = window.KOUTNET_I18N || {};
  var pageEn = page.en || {};
  var patterns = page.patterns || [];

  function dictionary() {
    var out = {};
    var key;
    for (key in COMMON_EN) {
      if (Object.prototype.hasOwnProperty.call(COMMON_EN, key)) out[key] = COMMON_EN[key];
    }
    for (key in pageEn) {
      if (Object.prototype.hasOwnProperty.call(pageEn, key)) out[key] = pageEn[key];
    }
    return out;
  }

  function normalize(text) {
    return text.replace(/\s+/g, ' ').trim();
  }

  // The English text for a Russian source string, or null when there is no
  // translation (the Russian original then stays untouched).
  function translate(raw) {
    if (lang === 'ru') return null;
    var parts = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
    var core = normalize(parts[2]);
    if (!core) return null;
    var translated = dictionary()[core];
    if (translated === undefined) {
      for (var i = 0; i < patterns.length; i++) {
        if (patterns[i][0].test(core)) {
          translated = core.replace(patterns[i][0], patterns[i][1]);
          break;
        }
      }
    }
    if (translated === undefined) return null;
    return parts[1] + translated + parts[3];
  }

  var textOriginals = new WeakMap();
  var attrOriginals = new WeakMap();

  function applyToText(node) {
    var original = textOriginals.get(node);
    if (original === undefined) {
      if (!/[А-Яа-яЁё]/.test(node.nodeValue)) return;
      original = node.nodeValue;
      textOriginals.set(node, original);
    }
    if (lang === 'ru') {
      if (node.nodeValue !== original) node.nodeValue = original;
      return;
    }
    var translated = translate(original);
    if (translated !== null && node.nodeValue !== translated) node.nodeValue = translated;
  }

  function applyToElement(element) {
    for (var i = 0; i < ATTRS.length; i++) {
      var name = ATTRS[i];
      if (!element.hasAttribute(name)) continue;
      var store = attrOriginals.get(element);
      if (!store) {
        store = {};
        attrOriginals.set(element, store);
      }
      if (!(name in store)) {
        var value = element.getAttribute(name);
        if (!/[А-Яа-яЁё]/.test(value)) continue;
        store[name] = value;
      }
      if (lang === 'ru') {
        element.setAttribute(name, store[name]);
      } else {
        var translated = translate(store[name]);
        if (translated !== null) element.setAttribute(name, translated);
      }
    }
  }

  function updateToggles() {
    var buttons = document.querySelectorAll('[data-lang-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].textContent = lang.toUpperCase();
      buttons[i].setAttribute('title', lang === 'ru' ? 'Сменить язык' : 'Change language');
      buttons[i].setAttribute('aria-label', lang === 'ru' ? 'Сменить язык' : 'Change language');
    }
  }

  function apply() {
    document.documentElement.lang = lang;
    var walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          var tag = node.tagName.toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') {
            return NodeFilter.FILTER_REJECT;
          }
          applyToElement(node);
          return NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) applyToText(walker.currentNode);
    updateToggles();
    document.dispatchEvent(new CustomEvent('koutnet:lang', { detail: { lang: lang } }));
  }

  document.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('[data-lang-toggle]') : null;
    if (!button) return;
    event.preventDefault();
    lang = lang === 'ru' ? 'en' : 'ru';
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch (e) { /* private mode: the choice just is not remembered */ }
    try {
      var url = new URL(location.href);
      url.searchParams.set('lang', lang);
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    } catch (e) { /* no history in this context */ }
    apply();
  });

  // For text written by scripts: the Russian source, translated when possible.
  // {name} placeholders are filled from the second argument.
  window.KOUTNET_T = function (text, params) {
    var out = text;
    if (lang !== 'ru') {
      var translated = dictionary()[text];
      if (translated !== undefined) out = translated;
    }
    if (params) {
      out = out.replace(/\{(\w+)\}/g, function (match, name) {
        return params[name] !== undefined ? params[name] : match;
      });
    }
    return out;
  };

  window.KOUTNET_LANG = function () {
    return lang;
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', apply);
  } else {
    apply();
  }
})();
