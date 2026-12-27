(() => {
  "use strict";
  const sound = window.IncubataSound;
  const pending = new Set();
  const count = key => ST?.[key]?.length ?? -1;
  const flow = key => () => count(key);
  const mbch = () => state.samples.length;

  function checkLater(id, read, accepted) {
    if (pending.has(id)) return;
    pending.add(id);
    const before = read();
    setTimeout(() => {
      pending.delete(id);
      if (accepted(before, read())) sound.fx(id);
    }, 0);
  }

  function wrap(name, next) {
    const original = window[name];
    if (typeof original === "function") {
      window[name] = function (...args) { return next(original.bind(this), args); };
    }
  }

  // «Поток» also opens the local Excel review. This does not unlock Flow or developer mode.
  wrap("stGateCheck", (run, args) => {
    if (stGateFor !== "" || stHash("trend:" + stCode) !== 3583651611287288) {
      return run(...args);
    }
    stCode = "";
    stGateClose(openTrendReview);
  });

  function openTrendReview() {
    const box = document.createElement("dialog");
    const frame = document.createElement("iframe");
    box.setAttribute("aria-label", "Тренд 2026");
    box.style.cssText = "border:0;padding:0;width:100vw;height:100dvh;max-width:none;max-height:none;background:#f6f6f9;overflow:hidden";
    frame.title = "Тренд 2026";
    frame.setAttribute("sandbox", "allow-scripts allow-downloads");
    frame.style.cssText = "display:block;width:100%;height:100%;border:0";
    frame.src = "./trend-2026.html";
    box.appendChild(frame);
    document.body.appendChild(box);
    function closeTrend(event) {
      if (event.source === frame.contentWindow && event.data === "incubata-trend-close") box.close();
    }
    window.addEventListener("message", closeTrend);
    box.addEventListener("close", () => {
      window.removeEventListener("message", closeTrend);
      box.remove();
    }, {once:true});
    box.showModal();
  }

  const changes = [
    ["#plusBtn", "mbch-rows/add", mbch, (a,b) => b > a],
    ["#minusBtn", "mbch-rows/minus", mbch, (a,b) => b < a],
    ["#clearBtn", "mbch-rows/clear", mbch, (a,b) => a > 0 && b === 0],
    ["#stPAdd", "flow-edit/sample-add", flow("prow"), (a,b) => b > a],
    ["#stPTable [data-pdel]", "flow-edit/sample-delete", flow("prow"), (a,b) => b >= 0 && b < a],
    ["#stAddRow", "flow-edit/copy-add", flow("rows"), (a,b) => b > a],
    ["#stTable [data-rdel]", "flow-edit/copy-delete", flow("rows"), (a,b) => b >= 0 && b < a],
    ["#stPClr", "flow-edit/clear", () => ST?.prow, (a,b) => a !== b],
    ["#stClr", "flow-edit/clear", () => ST?.rows, (a,b) => a !== b],
    ["#stViewP", "flow-output/preview", () => ST?.view, (a,b) => a !== b && b === -2],
  ];

  window.addEventListener("click", event => {
    const target = event.target;
    if (!target.closest || target.closest("button:disabled, input:disabled")) return;
    for (const [selector, id, read, accepted] of changes) {
      if (target.closest(selector)) {
        checkLater(id, read, accepted);
        return;
      }
    }
    const mark = target.closest("#panel-shift [data-yn], #panel-shift [data-exyn]");
    if (mark && mark.getAttribute("aria-pressed") !== "true") {
      const option = {0:"none", 1:"has", 2:"low"}[mark.dataset.yn ?? mark.dataset.exyn];
      if (option) sound.fx("shift/" + option);
      return;
    }
    const tube = target.closest("#bf-how .hwt");
    if (tube) {
      const {r, i, j, tog} = tube.dataset;
      const before = HOW[r]?.[Number(i)] ?? 0;
      if (tog != null ? !before : before !== Number(j) + 1) {
        setTimeout(() => {
          if ((HOW[r]?.[Number(i)] ?? 0) !== before) sound.fx("explore/tube-mark");
        }, 0);
      }
    }
    if (target.closest(".gr-go[data-zoom]")) sound.fx("explore/cell-view");
  }, true);

  window.addEventListener("change", event => {
    const input = event.target;
    if (input.matches?.("#rows .r-fmt")) sound.fx("mbch-edit/format");
    else if (input.matches?.("#rows .r-cat")) sound.fx("mbch-edit/category");
    else if (input.matches?.("#rows .k-d50, #rows .k-d100, #rows .k-d1000")) sound.fx("mbch-edit/dilution");
  }, true);

  window.addEventListener("keydown", event => {
    if (event.key === "Enter" && event.target.matches?.("#stTable [data-cell]")) {
      checkLater("flow-edit/copy-add", flow("rows"), (a,b) => b > a);
    }
  }, true);

  window.addEventListener("paste", event => {
    const text = event.clipboardData?.getData("text")?.trim() || "";
    if (!/[\t\r\n]/.test(text)) return;
    if (state.tab === "mbch" && event.target.matches?.("#first,#count,body,html")) {
      const codes = () => state.samples.map(sample => sample.id + "|" + sample.code).join("\n");
      checkLater("mbch-edit/paste", codes, (a,b) => a !== b);
    } else if (state.tab === "stamp" && event.target.closest?.("#stPTable,#stTable,#stPaper")) {
      const draft = ST;
      const data = () => JSON.stringify([draft?.prow, draft?.rows]);
      checkLater("flow-edit/paste", data, (a,b) => draft === ST && a !== b);
    }
  }, true);

  wrap("applyCountInput", (run, args) => {
    const before = mbch();
    const result = run(...args);
    if (mbch() !== before) sound.fx("mbch-edit/count");
    return result;
  });
  wrap("deleteRow", (run, args) => {
    const before = mbch();
    const result = run(...args);
    if (mbch() < before) sound.fx("mbch-rows/delete");
    return result;
  });
  wrap("toast", (run, args) => {
    const message = String(args[0] ?? "");
    if (/^Сообщение скопировано/i.test(message)) sound.fx("shift/copy");
    if (/Нужен документ Word|Это старый \.doc|не умеет открывать \.docx|Не получилось открыть документ|Нужен реестр Excel|В файле не нашёл таблицу|Не получилось прочитать реестр/i.test(message)) {
      sound.fx("flow-load/file-error");
    }
    if (typeof args[1] === "function") {
      const restore = args[1];
      const tab = state.tab;
      args[1] = function (...inner) {
        const before = mbch();
        const samples = ST?.prow, copies = ST?.rows;
        const result = restore.apply(this, inner);
        if (tab === "mbch" && before !== mbch()) sound.fx("mbch-rows/undo");
        else if (tab === "stamp" && (samples !== ST?.prow || copies !== ST?.rows)) sound.fx("flow-edit/undo");
        return result;
      };
    }
    return run(...args);
  });

  wrap("qzFeedback", (run, args) => {
    const result = run(...args);
    sound.fx(args[1] ? "quiz/right" : "quiz/wrong");
    return result;
  });
  wrap("qzFinish", (run, args) => {
    const result = run(...args);
    sound.fx("quiz/round-done");
    return result;
  });
  wrap("sfFsOpen", (run, args) => {
    const wasOpen = SF_FS.open;
    const result = run(...args);
    if (!wasOpen && SF_FS.open) sound.fx("explore/scheme-open");
    return result;
  });

  for (const id of ["catDlg", "guide", "qzDlg", "stGate"]) {
    document.getElementById(id)?.addEventListener("close", sound.stopTyping);
  }
  for (const id of ["catClose", "gdClose", "gdNext", "gdSkip", "qzClose"]) {
    document.getElementById(id)?.addEventListener("click", sound.stopTyping, true);
  }
  document.getElementById("gdText").addEventListener("animationstart", event => {
    if (event.animationName !== "gdW" || !event.target.matches("span")) return;
    const word = event.target.textContent;
    const symbol = word.match(/[!?:…]/u)?.[0];
    const index = Math.round(parseFloat(event.target.style.animationDelay) / 55);
    if (symbol || index % 2 === 0) sound.tick(index, symbol, /тише|ш[её]пот/i.test(word));
  });

  const mainButton = document.getElementById("soundToggle");
  for (const id of ["catClose", "qzClose", "gdClose"]) {
    const close = document.getElementById(id);
    if (!close) continue;
    const copy = mainButton.cloneNode(true);
    copy.removeAttribute("id");
    copy.classList.add("audio-dialog-button");
    close.before(copy);
  }
  sound.sync();
})();
