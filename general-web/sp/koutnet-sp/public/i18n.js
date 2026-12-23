/*
 * RU/EN language layer for sp.koutnet.pw.
 *
 * English is the default, Russian is chosen automatically when the device
 * language is Russian. A manual choice from the RU/EN button is remembered in
 * localStorage.
 *
 * The Russian text stays the source in app.js and index.html: this script
 * translates rendered text nodes and attributes after the fact, and keeps
 * watching for content the app renders later. Nothing here changes the app's
 * own logic.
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

  // Keys are the Russian source text.
  var DICT = {
    // --- navigation, header, index.html ---
    'Лента': 'Feed',
    'Профиль': 'Profile',
    'главная': 'home',
    'задачи': 'tasks',
    'поиск по постам': 'search posts',
    'найти': 'search',
    'уведомления': 'notifications',
    'закрыть': 'close',
    'Щитпосты': 'Shitposts',
    'Вход через аккаунт Tasks - аккаунт и активность общие.': 'Log in with your Tasks account - the account and activity are shared.',
    'Войти через Tasks': 'Log in via Tasks',
    'Нет аккаунта?': 'No account?',
    'Зарегистрироваться': 'Sign up',
    'Новый пост': 'New post',
    'до 9000 символов': 'up to 9000 characters',
    'блин,, а че я хотел то АААААА собакам точно нельзя верить потому что они издают LIE - bitzuka':
      'damn,, what did i even want AAAAAA\ndogs really can not be trusted because they emit LIE\n                 - bitzuka',
    'Форматирование': 'Formatting',
    'Жирный: **текст**': 'Bold: **text**',
    'Курсив: *текст*': 'Italic: *text*',
    'Код: `текст` или блок кода': 'Code: `text` or a code block',
    'Ссылка: [текст](https://...)': 'Link: [text](https://...)',
    'Цитата: > текст': 'Quote: > text',
    'Список: - пункт': 'List: - item',
    'посты поддерживают markdown!': 'posts support markdown!',
    'Прикрепить файлы (до 6)': 'Attach files (up to 6)',
    'Убрать файлы': 'Remove files',
    'предпросмотр': 'preview',
    'Опубликовать': 'Publish',
    'справка о KON markdown': 'KON markdown help',
    'ограничения постов (?)': 'post limits (?)',
    'Предпросмотр поста': 'Post preview',
    'Загрузка ленты…': 'Loading feed…',
    'Загрузка профиля…': 'Loading profile…',
    'не беспокоить — отключить уведомления': 'do not disturb - mute notifications',
    'жалоба': 'report',
    'пожаловаться': 'report',
    'причина': 'reason',
    'выберите причину': 'choose a reason',
    'спам': 'spam',
    'оскорбления': 'insults',
    'травля': 'harassment',
    'ненависть': 'hate',
    'угрозы': 'threats',
    'мошенничество': 'fraud',
    'самоповреждение': 'self-harm',
    'сексуальный контент': 'sexual content',
    'насилие': 'violence',
    'личные данные': 'personal data',
    'выдача себя за другого': 'impersonation',
    'нарушение авторских прав': 'copyright infringement',
    'что произошло (обязательно)': 'what happened (required)',
    'подтверждаю, что жалоба добросовестная и не является злоупотреблением': 'I confirm the report is made in good faith and is not abuse',
    'За ложные обвинения, ложные юридические запросы/DMCA, выдачу себя за правообладателя или пострадавшего аккаунт может быть заблокирован.':
      'For false accusations, false legal requests/DMCA, or impersonating a rights holder or victim, the account may be blocked.',
    'отправить': 'send',
    'отмена': 'cancel',
    'оформление': 'appearance',
    'размер ленты': 'feed width',
    'ЭТОТ НАСТРОЙКА-ИНАТОР ДЕЛАТЬ ПОСТЫ [ШИРОКО] ИЛИ [УЗКО] В ЗАВИСИМОСТИ ОТ ТОГО ЧТО ТЫ ВЫБРАЛ!':
      'THIS SETTING-INATOR MAKES POSTS [WIDE] OR [NARROW] DEPENDING ON WHAT YOU PICKED!',
    'свои обои (файл)': 'custom wallpaper (file)',
    'убрать обои': 'remove wallpaper',
    'или url фона': 'or background url',
    'применить url': 'apply url',
    'подстраивать цвета под фон': 'match colors to the background',
    'отключать чужие фоновые изображения профиля': "turn off other users' profile backgrounds",
    'фон': 'background',
    'текст': 'text',
    'карточки': 'cards',
    'граница': 'border',
    'приглушённый': 'muted',
    'акцент': 'accent',
    'текст на акценте': 'text on accent',
    'сбросить': 'reset',
    'всё хранится только в этом браузере': 'everything is stored only in this browser',
    'Закрыть': 'Close',

    // --- sizes ---
    'микро': 'tiny',
    'маленький': 'small',
    'средний': 'medium',
    'обычный': 'normal',
    'большой': 'large',
    'ГИГАНТСКИЙ': 'HUGE',
    'БОЛЬШЕ ТИТАНИКА': 'BIGGER THAN TITANIC',

    // --- toasts and small notices ---
    'браузер не дал сохранить настройки.': 'the browser would not let us save the settings.',
    'обоев нет': 'no wallpaper',
    'обои загружены локально и хранятся в этом браузере': 'wallpaper loaded locally and kept in this browser',
    'фон по ссылке загружается через sp.koutnet.pw': 'link backgrounds are loaded through sp.koutnet.pw',
    'всё хранится только в этом браузере': 'everything is stored only in this browser',
    'обои применены локально.': 'wallpaper applied locally.',
    'не удалось прочитать картинку.': 'could not read the image.',
    'обои убраны.': 'wallpaper removed.',
    'введите ссылку на картинку.': 'enter an image link.',
    'некорректная ссылка.': 'invalid link.',
    'нужна ссылка http или https.': 'the link must be http or https.',
    'не удалось загрузить фон по ссылке.': 'could not load the background from the link.',
    'фон применён.': 'background applied.',
    'настройки сброшены.': 'settings reset.',
    'Проверенный': 'Verified',
    'Сначала войдите через Tasks.': 'Log in via Tasks first.',
    'Изменено': 'Edited',
    'Пост изменён.': 'Post updated.',
    'Пост удалён.': 'Post deleted.',
    'Сохранено.': 'Saved.',
    'Аккаунт удалён.': 'Account deleted.',
    'Введите пароль.': 'Enter your password.',
    'Выберите причину.': 'Choose a reason.',
    'Опишите нарушение.': 'Describe the violation.',
    'Подтвердите добросовестность жалобы.': 'Confirm that your report is made in good faith.',
    'Жалоба отправлена модерации.': 'Report sent to moderation.',
    'Напишите комментарий.': 'Write a comment.',
    'Пока никто не написал. Можно начать обсуждение.': 'Nobody has written yet. Start the discussion.',
    'Ничего не найдено.': 'Nothing found.',
    'загружаю последний пост…': 'loading the latest post…',
    'постов пока нет': 'no posts yet',
    'Постов пока нет.': 'No posts yet.',
    'Пока нет засчитанных задач. Решённые задачи отмечает администратор.':
      'No counted tasks yet. Solved tasks are marked by an administrator.',
    'В активность входят сообщения, отклики, ветки и ответы на форуме, решённые задачи и посты в SP.':
      'Activity includes messages, applications, forum threads and replies, solved tasks and SP posts.',
    'пока нет уведомлений': 'no notifications yet',
    'предупреждение': 'warning',
    'упоминание': 'mention',
    'уведомления отключены': 'notifications muted',
    'уведомления включены': 'notifications on',
    'Самый залайкнутый комментарий': 'Most liked comment',
    'Самый свежий комментарий': 'Newest comment',

    // --- profile ---
    'удалённый аккаунт': 'deleted account',
    'комментарии': 'comments',
    'Решено': 'Solved',
    'Отклики': 'Applications',
    'Сообщения': 'Messages',
    'Обои и цвета': 'Wallpaper and colors',
    'Сменить тему': 'Switch theme',
    'Выйти': 'Log out',
    'Регистрация': 'Sign up',
    'Ответить': 'Reply',
    'Отклик': 'Application',
    'Удалить свой комментарий': 'Delete your comment',
    'Отменить ответ': 'Cancel reply',
    'Ваш комментарий': 'Your comment',
    'Отправить': 'Send',
    'Вложение к посту': 'Attachment to the post',
    'Просмотры': 'Views',
    'Убрать лайк': 'Remove like',
    'Поставить лайк': 'Like',
    'Убрать дизлайк': 'Remove dislike',
    'Поставить дизлайк': 'Dislike',
    'добавить файлы': 'add files',
    'убрать все файлы': 'remove all files',
    'сохранить': 'save',
    'редактировать': 'edit',
    'изменить': 'change',
    'Редактировать свой пост': 'Edit your post',
    'Удалить свой пост': 'Delete your post',
    'Удалить ваш пост?': 'Delete your post?',
    'Удалить ваш комментарий?': 'Delete your comment?',
    'Удалить аккаунт и все его картинки? Это необратимо.': 'Delete the account and all its images? This cannot be undone.',
    'Изменить профиль': 'Edit profile',
    'выйти': 'log out',
    'Выйти из аккаунта': 'Log out of the account',
    'Меньше': 'Less',
    'Больше': 'More',
    'Посты': 'Posts',
    'Загрузка постов…': 'Loading posts…',
    'Редактирование профиля': 'Edit profile',
    'Отображаемое имя': 'Display name',
    'О себе': 'About you',
    'Сохранить': 'Save',
    'Аватарка': 'Avatar',
    'Выберите круг для аватарки': 'Choose a circle for the avatar',
    'Баннер': 'Banner',
    'Выберите область для баннера': 'Choose an area for the banner',
    'Основной фон профиля': 'Main profile background',
    'Cropper.js не загружен.': 'Cropper.js is not loaded.',
    'Не удалось сохранить картинку.': 'Could not save the image.',
    'Не удалось прочитать картинку.': 'Could not read the image.',
    'Удалить': 'Delete',
    'Аватарка и баннер обрезаются в удобной рамке. Основной фон профиля может быть фото или GIF до 4 МБ и применяется ко всей странице просматриваемого профиля.':
      'Avatar and banner are cropped in a handy frame. The main profile background can be a photo or GIF up to 4 MB and is applied to the whole viewed profile page.',
    'Удаление аккаунта': 'Delete account',
    'Пароль для подтверждения': 'Password to confirm',
    'Удалить аккаунт': 'Delete account',

    // --- media and composer ---
    'изображение': 'image',
    'скачать': 'download',
    'Скачать изображение': 'Download image',
    'Копировать': 'Copy',
    'Скопировано': 'Copied',
    'Не вышло': 'Failed',
    'удалить': 'delete',
    'файлов': 'files',
    'Предпросмотр': 'Preview',
    'Убрать файл': 'Remove file',
    'Не удалось прочитать файл.': 'Could not read the file.',
    'GIF слишком большой, максимум 4 МБ.': 'GIF is too large, 4 MB max.',
    'Поддерживаются видео MP4 и WebM.': 'MP4 and WebM videos are supported.',
    'Видео слишком большое, максимум 10 МБ.': 'Video is too large, 10 MB max.',
    'Нужна картинка JPEG, PNG, WebP, GIF или видео MP4/WebM.': 'Need a JPEG, PNG, WebP or GIF image, or an MP4/WebM video.',
    'Можно прикрепить не больше 6 файлов.': 'You can attach at most 6 files.',
    'Можно прикрепить не больше одного видео.': 'You can attach at most one video.',
    'жирный': 'bold',
    'курсив': 'italic',
    'цитата': 'quote',
    'пункт': 'item',
    'код': 'code'
  };

  // Interpolated sentences: the app builds these from pieces.
  var PATTERNS = [
    [/^Комментарии \((\d+)\)$/, 'Comments ($1)'],
    [/^Обсуждение \((\d+)\)$/, 'Discussion ($1)'],
    [/^Ответ для (.*?)(:?)$/, function (m) { return 'Reply to ' + m[1] + m[2]; }],
    [/^Вы пишете как (.*)$/, 'You are writing as $1'],
    [/^Активность за (\d{4}) год: (\d+)$/, 'Activity in $1: $2'],
    [/^На сайте с (.+)$/, 'Member since $1'],
    [/^Посты: (\d+)$/, 'Posts: $1'],
    [/^добавить файлы \((\d+)\/(\d+)\)$/, 'add files ($1/$2)'],
    [/^(\d+) \/ (\d+) файлов$/, '$1 / $2 files'],
    [/^поиск: (.*) · найдено (\d+)$/, 'search: $1 · found $2'],
    [/^\[отредактировано!\((\d+) раз\)\]$/, function (m) {
      return '[edited!(' + m[1] + ' ' + (m[1] === '1' ? 'time' : 'times') + ')]';
    }],
    [/^Изменено (.*)$/, 'Edited $1'],
    [/^Не удалось завершить сессию на сервере: (.*)$/, 'Could not end the session on the server: $1'],
    [/^предупреждение - (.*)$/, 'warning - $1'],
    [/^упоминание - (.*)$/, 'mention - $1']
  ];

  function normalize(text) {
    return text.replace(/\s+/g, ' ').trim();
  }

  // English for a Russian source string, or null when unknown.
  function translate(raw) {
    if (lang === 'ru') return null;
    var parts = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw);
    var core = normalize(parts[2]);
    if (!core) return null;
    var out = DICT[core];
    if (out === undefined) {
      for (var i = 0; i < PATTERNS.length; i++) {
        var m = PATTERNS[i][0].exec(core);
        if (m) {
          out = typeof PATTERNS[i][1] === 'function' ? PATTERNS[i][1](m) : core.replace(PATTERNS[i][0], PATTERNS[i][1]);
          break;
        }
      }
    }
    if (out === undefined) return null;
    return parts[1] + out + parts[3];
  }

  var textState = new WeakMap(); // text node -> { original, translated }
  var attrState = new WeakMap(); // element -> { name: { original, translated } }

  function setText(node, value) {
    if (node.nodeValue !== value) node.nodeValue = value;
  }

  function applyText(node) {
    var current = node.nodeValue;
    if (!current || !current.trim()) return;
    var state = textState.get(node);
    if (!state) {
      if (!/[А-Яа-яЁё]/.test(current)) return;
      state = { original: current, translated: translate(current) };
      textState.set(node, state);
    } else if (current !== state.original && current !== state.translated) {
      // The app rewrote the node: the new value becomes the new source.
      state = { original: current, translated: translate(current) };
      textState.set(node, state);
    }
    if (lang === 'ru') setText(node, state.original);
    else if (state.translated !== null) setText(node, state.translated);
  }

  function applyAttr(element, name) {
    var current = element.getAttribute(name);
    if (current === null || !current.trim()) return;
    var store = attrState.get(element);
    if (!store) {
      store = {};
      attrState.set(element, store);
    }
    var state = store[name];
    if (!state) {
      if (!/[А-Яа-яЁё]/.test(current)) return;
      state = { original: current, translated: translate(current) };
      store[name] = state;
    } else if (current !== state.original && current !== state.translated) {
      state = { original: current, translated: translate(current) };
      store[name] = state;
    }
    if (lang === 'ru') {
      if (current !== state.original) element.setAttribute(name, state.original);
    } else if (state.translated !== null && current !== state.translated) {
      element.setAttribute(name, state.translated);
    }
  }

  function scanElement(element) {
    for (var i = 0; i < ATTRS.length; i++) {
      if (element.hasAttribute(ATTRS[i])) applyAttr(element, ATTRS[i]);
    }
  }

  function walk(root) {
    if (root.nodeType === Node.TEXT_NODE) {
      applyText(root);
      return;
    }
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_NODE) return;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (node.nodeType === Node.ELEMENT_NODE) {
          var tag = node.tagName.toLowerCase();
          if (tag === 'script' || tag === 'style' || tag === 'noscript' || tag === 'template') return NodeFilter.FILTER_REJECT;
          // User-written content is not interface text.
          if (node.classList && node.classList.contains('markdown-body')) return NodeFilter.FILTER_REJECT;
          scanElement(node);
          return NodeFilter.FILTER_SKIP;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    while (walker.nextNode()) applyText(walker.currentNode);
  }

  function updateButtons() {
    var buttons = document.querySelectorAll('[data-lang-toggle]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].textContent = lang.toUpperCase();
      buttons[i].setAttribute('title', lang === 'ru' ? 'Сменить язык' : 'Change language');
    }
  }

  function applyAll() {
    document.documentElement.lang = lang;
    walk(document.documentElement);
    updateButtons();
  }

  function setLang(next) {
    lang = next;
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch (e) { /* private mode: the choice just is not remembered */ }
    try {
      var url = new URL(location.href);
      url.searchParams.set('lang', lang);
      history.replaceState(history.state, '', url.pathname + url.search + url.hash);
    } catch (e) { /* no history in this context */ }
    applyAll();
  }

  // --- follow what the app renders ---
  var observer = new MutationObserver(function (mutations) {
    observer.disconnect();
    for (var i = 0; i < mutations.length; i++) {
      var m = mutations[i];
      if (m.type === 'childList') {
        for (var j = 0; j < m.addedNodes.length; j++) walk(m.addedNodes[j]);
      } else if (m.type === 'characterData') {
        applyText(m.target);
      } else if (m.type === 'attributes' && m.attributeName) {
        applyAttr(m.target, m.attributeName);
      }
    }
    observe();
  });

  function observe() {
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ATTRS
    });
  }

  // --- native dialogs get the same translation ---
  ['confirm', 'prompt', 'alert'].forEach(function (name) {
    var original = window[name];
    if (typeof original !== 'function') return;
    window[name] = function (message) {
      var args = Array.prototype.slice.call(arguments);
      if (typeof message === 'string') args[0] = translate(message) || message;
      return original.apply(window, args);
    };
  });

  // --- the RU/EN button ---
  function injectButton() {
    if (document.querySelector('[data-lang-toggle]')) return;
    var header = document.querySelector('header.top');
    if (!header) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('data-lang-toggle', '');
    button.style.cssText = 'background:none;border:0;color:inherit;font:inherit;font-weight:700;' +
      'font-size:13px;cursor:pointer;padding:6px 8px;border-radius:6px;opacity:.75;';
    button.addEventListener('click', function () {
      setLang(lang === 'ru' ? 'en' : 'ru');
    });
    header.appendChild(button);
    updateButtons();
  }

  function start() {
    injectButton();
    applyAll();
    observe();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
