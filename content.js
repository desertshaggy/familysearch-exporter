/**
 * Runs on familysearch.org so tree reads can use the page's signed-in session.
 * The background worker remains the orchestrator.
 */

function readPidFromLocation() {
  const href = location.href;
  const match =
    href.match(/\/tree\/person\/(?:[a-z-]+\/)?([A-Z0-9]{3,8}-[A-Z0-9]{2,5})/i) ||
    href.match(/\/tree\/pedigree(?:\/[a-z-]+)?\/([A-Z0-9]{3,8}-[A-Z0-9]{2,5})/i) ||
    href.match(/4:1:([A-Z0-9]{3,8}-[A-Z0-9]{2,5})/i);
  return match ? match[1].toUpperCase() : null;
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'GET_PAGE_CONTEXT') {
    sendResponse({
      url: location.href,
      pid: readPidFromLocation(),
      title: document.title,
    });
    return false;
  }

  if (message?.type === 'FS_FETCH') {
    (async () => {
      try {
        const response = await fetch(message.url, {
          method: 'GET',
          credentials: 'include',
          redirect: 'manual',
          headers: message.headers || {},
        });
        const text = await response.text();
        const headers = {};
        response.headers.forEach((value, key) => {
          headers[key] = value;
        });
        sendResponse({
          ok: true,
          status: response.status,
          headers,
          text,
        });
      } catch (error) {
        sendResponse({
          ok: false,
          error: error?.message || 'FamilySearch page fetch failed',
        });
      }
    })();
    return true;
  }

  return false;
});
