const form = document.querySelector('#proxy-form');
const urlInput = document.querySelector('#target-url');
const message = document.querySelector('#form-message');

form?.addEventListener('submit', (event) => {
  message.textContent = '';

  if (!urlInput.value) {
    return;
  }

  try {
    const url = new URL(urlInput.value);
    if (!['http:', 'https:'].includes(url.protocol)) {
      event.preventDefault();
      message.textContent = 'http:// または https:// のURLを入力してください。';
    }
  } catch {
    event.preventDefault();
    message.textContent = '正しいURLを入力してください。例: https://example.com';
  }
});

document.querySelectorAll('[data-demo-url]').forEach((link) => {
  link.addEventListener('click', () => {
    const demoUrl = link.getAttribute('data-demo-url');
    if (demoUrl && urlInput) {
      urlInput.value = demoUrl;
    }
  });
});
