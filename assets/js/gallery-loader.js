(() => {
  const section = document.getElementById('analysis-gallery');
  if (!section || section.dataset.galleryLoaderBound === 'true') return;

  section.dataset.galleryLoaderBound = 'true';
  let loadPromise;
  const stylesheets = [];

  function loadStylesheet(href) {
    return new Promise((resolve, reject) => {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = href;
      link.dataset.lazyGalleryStylesheet = 'true';
      link.addEventListener('load', resolve, { once: true });
      link.addEventListener('error', () => {
        link.remove();
        reject(new Error(`Gallery stylesheet failed to load: ${href}`));
      }, { once: true });
      stylesheets.push(link);

      const tailwindStylesheet = document.querySelector('link[href*="css/tailwind.generated.css"]');
      if (tailwindStylesheet) document.head.insertBefore(link, tailwindStylesheet);
      else document.head.append(link);
    });
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.async = false;
      script.addEventListener('load', resolve, { once: true });
      script.addEventListener('error', () => {
        script.remove();
        reject(new Error(`Gallery script failed to load: ${src}`));
      }, { once: true });
      document.head.append(script);
    });
  }

  async function loadOptionalScript(src) {
    try {
      await loadScript(src);
    } catch (error) {
      console.warn('A gallery enhancement is unavailable; keeping the static fallback.', error);
    }
  }

  function loadGallery() {
    if (loadPromise) return loadPromise;

    section.dataset.galleryLoadState = 'loading';
    loadPromise = (async () => {
      try {
        await Promise.all([
          loadStylesheet('https://cdn.jsdelivr.net/npm/swiper@11.2.10/swiper-bundle.min.css'),
          loadStylesheet('https://cdn.jsdelivr.net/npm/@fancyapps/ui@5.0.36/dist/fancybox/fancybox.css'),
        ]);
      } catch (error) {
        stylesheets.forEach((link) => link.remove());
        section.dataset.galleryLoadState = 'static';
        console.warn('Gallery stylesheets are unavailable; keeping the static gallery.', error);
        return;
      }

      await loadOptionalScript('https://cdn.jsdelivr.net/npm/swiper@11.2.10/swiper-bundle.min.js');
      await loadOptionalScript('https://cdn.jsdelivr.net/npm/@fancyapps/ui@5.0.36/dist/fancybox/fancybox.umd.js');

      try {
        await loadScript('assets/js/gallery.js');
        section.dataset.galleryLoadState = section.dataset.galleryReady === 'true' ? 'loaded' : 'static';
      } catch (error) {
        section.dataset.galleryLoadState = 'static';
        console.warn('Gallery controller is unavailable; keeping the static gallery.', error);
      }
    })();

    return loadPromise;
  }

  const startLoading = () => {
    loadGallery();
  };
  section.addEventListener('focusin', startLoading, { once: true });
  section.addEventListener('pointerdown', startLoading, { once: true });

  if ('IntersectionObserver' in window) {
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer.disconnect();
        startLoading();
      }
    }, { rootMargin: '600px 0px' });
    observer.observe(section);
  } else {
    startLoading();
  }
})();
