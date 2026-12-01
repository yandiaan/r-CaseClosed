mergeInto(LibraryManager.library, {
  CaseClosedReducedMotion: function () {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1 : 0;
  }
});
