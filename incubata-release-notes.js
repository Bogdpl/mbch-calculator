(() => {
  "use strict";
  const disclosure = document.getElementById("updChanges");
  const list = document.getElementById("updChangesList");
  const dialog = document.getElementById("updDlg");
  const isMajor = version => /^[1-9]\d*\.0\.0$/.test(version);
  const seenKey = "incubata:release-notes-seen";

  async function show(version) {
    disclosure.hidden = true;
    disclosure.open = false;
    list.replaceChildren();
    if (!isMajor(version)) return;
    try {
      const response = await fetch("release-notes.json?v=" + encodeURIComponent(version), {cache: "no-cache"});
      if (!response.ok) return;
      const notes = (await response.json())[version];
      if (dialog.dataset.v !== version || !Array.isArray(notes) || !notes.length) return;
      for (const note of notes) {
        const item = document.createElement("li");
        item.textContent = note;
        list.append(item);
      }
      disclosure.hidden = false;
    } catch {}
  }
  window.IncubataReleaseNotes = {show};

  const requested = new URLSearchParams(location.search).get("v");
  if (requested !== APP_VER || !isMajor(APP_VER)) return;
  try { if (localStorage.getItem(seenKey) === APP_VER) return; } catch {}
  function showAfterIntro() {
    if (document.getElementById("intro")) {
      setTimeout(showAfterIntro, 125);
      return;
    }
    updShow(APP_VER, true);
    try { localStorage.setItem(seenKey, APP_VER); } catch {}
  }
  showAfterIntro();
})();
