/* Quick Finder: user-initiated home-screen installation. No Play Store redirect or tracking. */
(() => {
  'use strict';
  const isStandalone = () =>
    window.matchMedia?.('(display-mode: standalone)').matches || navigator.standalone === true;
  if (isStandalone()) document.body.classList.add('standalone-app');

  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    // A page that already had the offline helper reloads once when a newer version
    // takes over, so visitors never sit on an old copy after an upload.
    const hadHelper = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadHelper || reloaded) return;
      reloaded = true;
      window.location.reload();
    });
    window.addEventListener('load', () => navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .then(reg => reg.update())
      .catch(() => {}));
  }

  const desktopButton = document.getElementById('install-app');
  const mobileButton = document.getElementById('install-mobile');
  const dialog = document.getElementById('install-help');
  const steps = document.getElementById('install-steps');
  const close = document.getElementById('dismiss-install');
  const mobileBanner = document.getElementById('mobile-install-banner');
  const bigVoice = document.getElementById('big-voice-action');
  const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
  const supportsMic = Boolean(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  if (bigVoice) bigVoice.hidden = !(Speech || supportsMic);

  let installPrompt = null;
  if (desktopButton && isStandalone()) desktopButton.hidden = true;
  if (desktopButton && !isStandalone() && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) {
    desktopButton.hidden = false; // mobile CSS shows the more discoverable inline button instead
  }
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    installPrompt = event;
    if (desktopButton && !isStandalone()) desktopButton.hidden = false;
  });

  const markInstalled = () => {
    installPrompt = null;
    document.body.classList.add('standalone-app');
    if (desktopButton) {
      desktopButton.hidden = false;
      desktopButton.textContent = 'On your phone ✓';
    }
    if (mobileButton) {
      mobileButton.textContent = 'Installed ✓';
      mobileButton.setAttribute('aria-label', 'Quick Finder is already on your home screen');
    }
    if (mobileBanner) {
      const note = mobileBanner.querySelector('.mobile-install-copy span');
      if (note) note.textContent = 'Quick Finder is already on your home screen';
    }
  };
  if (isStandalone()) markInstalled();
  window.addEventListener('appinstalled', markInstalled);

  function showInstructions() {
    if (!dialog || !steps) return;
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const android = /Android/i.test(navigator.userAgent);
    const items = ios ? [
      'Open Quick Finder in Safari (if you are viewing it in another browser).',
      'Tap the Share icon (a square with an arrow pointing up).',
      'Choose Add to Home Screen, then tap Add.'
    ] : android ? [
      'Open Quick Finder in Chrome.',
      'Tap the three-dot browser menu.',
      'Select Add to Home screen or Install app, then follow Chrome’s instructions.'
    ] : [
      'Open Quick Finder in your browser.',
      'Open your browser menu.',
      'Choose Add to Home screen, Install app, or Create shortcut if offered.'
    ];
    const list = document.createElement('ol');
    for (const item of items) {
      const li = document.createElement('li');
      li.textContent = item;
      list.appendChild(li);
    }
    steps.replaceChildren(list);
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else alert(items.join('\n'));
  }

  async function requestInstall() {
    if (isStandalone()) {
      markInstalled();
      if (dialog && steps) {
        const paragraph = document.createElement('p');
        paragraph.textContent = 'Quick Finder is already running from your home screen. It does not need installing again.';
        steps.replaceChildren(paragraph);
        if (typeof dialog.showModal === 'function') dialog.showModal();
      }
      return;
    }
    if (installPrompt) {
      const prompt = installPrompt;
      installPrompt = null;
      try {
        await prompt.prompt();
        // Dismissal is normal. Keep the mobile entry point available.
      } catch (error) {
        showInstructions();
      }
    } else {
      showInstructions();
    }
  }

  if (desktopButton) desktopButton.addEventListener('click', requestInstall);
  if (mobileButton) mobileButton.addEventListener('click', requestInstall);
  if (close) close.addEventListener('click', () => dialog?.close());
  if (dialog) dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
})();
