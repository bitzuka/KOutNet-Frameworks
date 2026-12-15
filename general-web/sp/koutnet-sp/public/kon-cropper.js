// Тонкая обёртка над готовым локальным Cropper.js: круг для аватарки, прямоугольник для баннера.
(function () {
  'use strict';
  if (window.KonCropper) return;

  let active = null;

  function node(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function teardown(fireCancel) {
    if (!active) return;
    const a = active;
    active = null;
    document.removeEventListener('keydown', a.onKey);
    if (a.cropper) a.cropper.destroy();
    a.overlay.remove();
    if (a.objectUrl) URL.revokeObjectURL(a.objectUrl);
    if (a.prevOverflow !== undefined) document.body.style.overflow = a.prevOverflow;
    if (fireCancel && a.onCancel) a.onCancel();
  }

  function close() {
    teardown(true);
  }

  function open(options) {
    const opts = Object.assign({
      file: null,
      shape: 'banner',
      title: '',
      width: 1200,
      height: 400,
      limit: 380 * 1024,
      quality: 0.85,
      onSave: null,
      onError: null,
      onCancel: null
    }, options || {});

    if (!opts.file) return;
    if (!window.Cropper) {
      if (opts.onError) opts.onError(new Error('Cropper.js не загружен.'));
      return;
    }
    close();

    const avatar = opts.shape === 'avatar';
    const ratio = avatar ? 1 : opts.width / opts.height;
    const overlay = node('div', 'kon-cropper');
    overlay.dataset.shape = avatar ? 'avatar' : 'banner';
    const box = node('div', 'kon-cropper-box');
    const title = node('h2', 'kon-cropper-title', opts.title || (avatar ? 'Выберите круг для аватарки' : 'Выберите область для баннера'));
    const hint = node('p', 'kon-cropper-hint', avatar
      ? 'Тяните рамку за углы, чтобы изменить размер круга. Изображение можно двигать и масштабировать.'
      : 'Тяните рамку за углы, чтобы изменить размер прямоугольника. Изображение можно двигать и масштабировать.');
    const stage = node('div', 'kon-cropper-stage');
    const img = node('img', 'kon-cropper-image');
    stage.append(img);
    const actions = node('div', 'kon-cropper-actions');
    const cancel = node('button', '', 'Отмена');
    const save = node('button', 'btn-primary', 'Применить');
    cancel.type = 'button';
    save.type = 'button';
    save.disabled = true;
    actions.append(cancel, save);
    box.append(title, hint, stage, actions);
    overlay.append(box);
    document.body.append(overlay);

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const objectUrl = URL.createObjectURL(opts.file);
    let cropper = null;
    let failed = false;

    const onKey = (e) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter' && !save.disabled) save.click();
    };
    document.addEventListener('keydown', onKey);

    active = { overlay, cropper: null, objectUrl, onKey, onCancel: opts.onCancel, prevOverflow };

    cancel.onclick = close;
    overlay.onclick = (e) => { if (e.target === overlay) close(); };

    img.onload = () => {
      if (failed || !active) return;
      cropper = new window.Cropper(img, {
        aspectRatio: ratio,
        viewMode: 1,
        dragMode: 'move',
        autoCropArea: 0.78,
        responsive: true,
        restore: false,
        guides: !avatar,
        center: true,
        highlight: false,
        background: true,
        cropBoxMovable: true,
        cropBoxResizable: true,
        toggleDragModeOnDblclick: false,
        minCropBoxWidth: avatar ? 100 : 240,
        minCropBoxHeight: avatar ? 100 : 80
      });
      active.cropper = cropper;
      save.disabled = false;
    };

    img.onerror = () => {
      failed = true;
      const error = new Error('Не удалось прочитать картинку.');
      teardown(false);
      if (opts.onError) opts.onError(error);
    };

    save.onclick = () => {
      if (!cropper || save.disabled) return;
      try {
        const canvas = cropper.getCroppedCanvas({
          width: opts.width,
          height: opts.height,
          fillColor: '#ffffff',
          imageSmoothingEnabled: true,
          imageSmoothingQuality: 'high'
        });
        if (!canvas) throw new Error('Не удалось подготовить картинку.');
        let q = Number(opts.quality) || 0.85;
        let data = canvas.toDataURL('image/jpeg', q);
        while (data.length * 0.75 > opts.limit && q > 0.4) {
          q -= 0.1;
          data = canvas.toDataURL('image/jpeg', q);
        }
        const cb = opts.onSave;
        teardown(false);
        if (cb) cb(data);
      } catch (err) {
        if (opts.onError) opts.onError(err);
      }
    };

    img.src = objectUrl;
  }

  function readFile(file, maxBytes) {
    return new Promise((resolve, reject) => {
      if (!file || !/^image\/(jpeg|png|webp|gif)$/.test(file.type)) {
        reject(new Error('Нужна картинка JPEG, PNG, WebP или GIF.'));
        return;
      }
      if (maxBytes && file.size > maxBytes) {
        reject(new Error('Файл слишком большой, максимум ' + Math.round(maxBytes / 1024 / 1024) + ' МБ.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Не удалось прочитать файл.'));
      reader.readAsDataURL(file);
    });
  }

  window.KonCropper = { open, close, readFile };
})();
