// Готовый полноэкранный просмотр изображений: локальный PhotoSwipe, без CDN.
import PhotoSwipe from '/vendor/photoswipe.esm.min.js?v=photoswipe1';
import PhotoSwipeLightbox from '/vendor/photoswipe-lightbox.esm.min.js?v=photoswipe1';

const lightbox = new PhotoSwipeLightbox({
  pswpModule: () => PhotoSwipe,
  bgOpacity: 0.92,
  showHideAnimationType: 'fade',
  padding: { top: 48, bottom: 48, left: 48, right: 48 },
  wheelToZoom: true,
  closeOnVerticalDrag: true
});

window.KonViewer = {
  open(images, index) {
    if (!images || !images.length) return;
    const items = images.map((img) => ({
      src: img.currentSrc || img.src,
      width: Number(img.dataset.pswpWidth) || img.naturalWidth || img.width || 0,
      height: Number(img.dataset.pswpHeight) || img.naturalHeight || img.height || 0,
      alt: img.alt || ''
    }));
    lightbox.loadAndOpen(index, items);
  },
  close() {
    if (window.pswp) window.pswp.close();
  }
};
