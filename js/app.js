// ============================================================================
// 建築基準適合判定資格者検定 考査A 過去問演習アプリ
// 問題データは data/questions/*.js が window.QUESTION_BANK に追加する
// ============================================================================
const QUESTIONS = window.QUESTION_BANK || [];

// 並び替え（新しい年度から、年度内は問題番号順）
const YEAR_ORDER = ["R7", "R6S", "R6", "R5", "R4", "R3", "R2", "R1", "H30", "H29", "H28", "H27"];
QUESTIONS.sort((a, b) => {
  const ya = YEAR_ORDER.indexOf(a.year), yb = YEAR_ORDER.indexOf(b.year);
  if (ya !== yb) return (ya < 0 ? 99 : ya) - (yb < 0 ? 99 : yb);
  return a.num - b.num;
});


// ============================================================================
// アプリケーション状態管理（LocalStorage永続化）
// ============================================================================
const STORAGE_KEY = "kenchiku_kentei_a_r1_r7_complete_v2";
let state = {
  answers: {},
  flags: {},
  memos: {},
  filterYear: "ALL",
  filterCat: "ALL",
  filterStatus: "ALL",
  searchQuery: "",
  customAnswers: {},
  exam: null,
  currentId: "R7-01"
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        state = { ...state, ...parsed };
        if (!state.customAnswers || typeof state.customAnswers !== "object") state.customAnswers = {};
        state.searchQuery = "";  // 検索語は起動時に引き継がない
      }
    }
  } catch (e) {
    console.warn("Storage load skipped:", e);
  }
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch (e) {
    console.warn("Storage save skipped:", e);
  }
}

function answerList(q) {
  let a = q.answer;
  const custom = (state.customAnswers || {})[q.id];
  if (!q.official && custom !== undefined && custom !== null) a = custom;
  if (a === null || a === undefined) return [];
  return Array.isArray(a) ? a : [a];
}
function getImage(id) {
  return `images/${id}.png`;
}
function hasAnswer(q) {
  return answerList(q).length > 0;
}
function answerSource(q) {
  if (q.official) return "official";
  const custom = (state.customAnswers || {})[q.id];
  if (custom !== undefined && custom !== null) return "custom";
  if (q.answer === null || q.answer === undefined) return "none";
  return q.claude ? "claude" : "builtin";
}
function isCorrect(q, ans) {
  return answerList(q).includes(ans);
}
function answerText(q) {
  return answerList(q).map(n => `肢${n}`).join("・");
}
function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}

function showToast(msg) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => el.classList.remove("show"), 3000);
}

// ============================================================================
// タイマー機能
// ============================================================================
let timerSeconds = 0;
let timerRunning = true;
setInterval(() => {
  tickExam();
  if (!timerRunning) return;
  timerSeconds++;
  const h = String(Math.floor(timerSeconds / 3600)).padStart(2, "0");
  const m = String(Math.floor((timerSeconds % 3600) / 60)).padStart(2, "0");
  const s = String(timerSeconds % 60).padStart(2, "0");
  const disp = document.getElementById("timerDisplay");
  if (disp) disp.textContent = `${h}:${m}:${s}`;
}, 1000);

document.getElementById("timerToggleBtn").addEventListener("click", (e) => {
  timerRunning = !timerRunning;
  e.target.textContent = timerRunning ? "一時停止" : "再開";
});

document.getElementById("timerResetBtn").addEventListener("click", () => {
  timerSeconds = 0;
  document.getElementById("timerDisplay").textContent = "00:00:00";
});

// ============================================================================
// Gemini 連携機能（プロンプト生成・クリップボードコピー・起動）
// ============================================================================
function buildGeminiPrompt(q) {
  const userAns = state.answers[q.id];
  let statusText = "未解答";
  if (userAns !== undefined) {
    statusText = hasAnswer(q)
      ? `自分の選択：肢${userAns}（${isCorrect(q, userAns) ? "正解" : "不正解"}） / 登録されている正答：${answerText(q)}`
      : `自分の選択：肢${userAns}（正答未登録）`;
  if (answerSource(q) === "claude") statusText += "\n※登録されている正答はAI（Claude）が2026年時点の法令で推定したもので、公式正答ではありません。正答の妥当性も検証してください。";
  }
  const userMemo = (state.memos[q.id] || "").trim();
  const memoBlock = userMemo ? `\n【自分の法令集メモ・疑問点】\n${userMemo}\n` : "";

  return `あなたは建築基準法・同施行令・令和7年4月施行の改正建築基準法および改正建築物省エネ法に精通した建築基準適合判定資格者検定の専門講師です。
以下の建築基準適合判定資格者検定「考査A」の問題について、各選択肢（1〜5）の正誤の根拠となる具体的な条文番号（建築基準法・同施行令・関係法令）と、令和7年4月施行の改正建築基準法・建築物省エネ法の影響がある場合はその変更点も含めて分かりやすく解説してください。

【出題年度・問題番号】${q.original ? "オリジナル練習問題（過去問ではない）" : q.yearLabel + " 考査A"} 【No.${q.num}】（分野: ${q.category}）${q.verify ? "\n※このアプリでは正答を修正済み・要確認の問題です。正答の妥当性もあわせて検証してください。" : ""}
【解答状況】${statusText}

${q.image ? `※問題文は原本PDFから自動抽出したもの${q.ocr ? "（文字認識）" : ""}で、誤りや崩れを含む可能性があります。添付した問題画像の内容を正として読んでください。\n` : ""}
【問題文】
${q.question}

【選択肢】
${q.textBroken ? "（表・組合せ形式のため、添付した問題画像を参照してください）" : q.choices.map((c, i) => `${i + 1}. ${c}`).join("\n")}${memoBlock}`;
}

function copyTextToClipboard(text) {
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "0";
  ta.style.left = "-9999px";
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch (err) {
    ok = false;
  }
  document.body.removeChild(ta);
  if (!ok && navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(text).catch(() => {});
    ok = true;
  }
  return ok;
}

function triggerGeminiAsk(q, openGeminiTab) {
  const prompt = buildGeminiPrompt(q);
  const copied = copyTextToClipboard(prompt);
  if (openGeminiTab) {
    if (copied) {
      showToast("✨ 質問プロンプトをコピーしました！Geminiを開きます（貼り付けて送信してください）");
    } else {
      showToast("✨ Geminiを新しいタブで開きます...");
    }
    window.open("https://gemini.google.com/app", "_blank", "noopener,noreferrer");
  } else {
    showToast(copied ? "📋 質問プロンプトをクリップボードにコピーしました！" : "コピーに失敗しました");
  }
}

// ============================================================================
// フィルタリング＆描画ロジック
// ============================================================================
function examActive() { return !!state.exam; }
function examHidden() { return !!(state.exam && !state.exam.submitted); }
function currentUserAns(q) {
  if (state.exam) return state.exam.answers[q.id];
  return state.answers[q.id];
}
function getFilteredQuestions() {
  if (state.exam) return state.exam.ids.map(id => QUESTIONS.find(q => q.id === id)).filter(Boolean);
  return QUESTIONS.filter(q => {
    if (state.filterYear !== "ALL" && q.year !== state.filterYear) return false;
    if (state.filterCat !== "ALL" && q.category !== state.filterCat) return false;
    const userAns = state.answers[q.id];
    if (state.filterStatus === "UNANSWERED" && userAns !== undefined && q.id !== state.currentId) return false;
    if (state.filterStatus === "WRONG" && q.id !== state.currentId && (userAns === undefined || !hasAnswer(q) || isCorrect(q, userAns))) return false;
    if (state.filterStatus === "FLAGGED" && !state.flags[q.id]) return false;
    if (state.filterStatus === "REVISED" && !q.revisionNote) return false;
    if (state.filterStatus === "VERIFY" && !q.verify) return false;
    if (state.filterStatus === "CLAUDE" && answerSource(q) !== "claude") return false;
    if (state.filterStatus === "LOWCONF" && !(q.claude && q.confidence === "低")) return false;
    if (state.searchQuery.trim() !== "") {
      const kw = state.searchQuery.trim().toLowerCase();
      const hay = `${q.yearLabel} No.${q.num} ${q.category} ${q.question} ${q.choices.join(" ")} ${q.explanations.join(" ")} ${q.revisionNote || ""} ${q.verify || ""}`.toLowerCase();
      if (!hay.includes(kw)) return false;
    }
    return true;
  });
}

function updateDashboard() {
  const total = QUESTIONS.length;
  let answered = 0;
  let correct = 0;
  let wrong = 0;
  let pending = 0;
  let flagged = 0;

  QUESTIONS.forEach(q => {
    if (state.flags[q.id]) flagged++;
    const ans = state.answers[q.id];
    if (ans !== undefined) {
      answered++;
      if (!hasAnswer(q)) pending++;
      else if (isCorrect(q, ans)) correct++;
      else wrong++;
    }
  });

  document.getElementById("totalCount").textContent = total;
  document.getElementById("answeredCount").textContent = answered;
  document.getElementById("correctCount").textContent = correct;
  document.getElementById("wrongCount").textContent = wrong;
  document.getElementById("pendingCount").textContent = pending;
  document.getElementById("flaggedCount").textContent = flagged;

  const pct = total > 0 ? Math.round((answered / total) * 100) : 0;
  document.getElementById("progressFill").style.width = `${pct}%`;

  const scored = correct + wrong;
  const acc = scored > 0 ? ((correct / scored) * 100).toFixed(1) : "0.0";
  document.getElementById("accuracyRate").textContent = acc;
  const weak = weakestCategory();
  document.getElementById("weakCat").textContent = weak && weak.rate < 1 ? `苦手：${weak.c}（${Math.round(weak.rate * 100)}%）` : "";
}

function renderNavGrid(filtered) {
  const grid = document.getElementById("qNavGrid");
  if (!grid) return;
  if (filtered.length === 0) {
    grid.innerHTML = `<div style="grid-column:1/-1;text-align:center;color:var(--text-muted);font-size:0.84rem;">該当する問題がありません</div>`;
    return;
  }

  grid.innerHTML = filtered.map(q => {
    const ans = currentUserAns(q);
    let cls = "q-nav-btn";
    if (q.id === state.currentId) cls += " current";
    if (ans !== undefined) {
      cls += (examHidden() || !hasAnswer(q)) ? " pending" : (isCorrect(q, ans) ? " correct" : " wrong");
    }
    if (state.flags[q.id]) cls += " flagged";
    return `<button class="${cls}" data-id="${q.id}" title="${q.yearLabel} No.${q.num}">${q.year === "ORG" ? "自作" : q.year === "R6S" ? "R6再" : q.year}-${q.num}</button>`;
  }).join("");

  grid.querySelectorAll(".q-nav-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.currentId = btn.dataset.id;
      saveState();
      renderAll();
    });
  });
}

function renderQuestionCard(filtered) {
  const card = document.getElementById("questionCard");
  if (!card) return;

  if (filtered.length === 0) {
    card.innerHTML = `<p style="text-align:center;padding:30px 10px 12px;color:var(--text-muted);">条件に一致する問題がありません。</p>
      <p style="text-align:center;padding-bottom:20px;"><button class="btn btn-primary" id="clearFiltersBtn">絞り込みと検索をすべて解除</button></p>`;
    document.getElementById("clearFiltersBtn").addEventListener("click", () => {
      state.filterYear = "ALL"; state.filterCat = "ALL"; state.filterStatus = "ALL"; state.searchQuery = "";
      saveState(); syncChips(); renderAll();
    });
    return;
  }

  let currentIndex = filtered.findIndex(q => q.id === state.currentId);
  if (currentIndex === -1) {
    currentIndex = 0;
    state.currentId = filtered[0].id;
  }
  const q = filtered[currentIndex];
  const userAns = currentUserAns(q);
  const isAnswered = userAns !== undefined;
  const hideResult = examHidden();
  const isFlagged = !!state.flags[q.id];
  const memoVal = state.memos[q.id] || "";

  let tableHtml = "";
  if (q.table) {
    tableHtml = `
      <div class="table-wrap">
        <table class="q-table">
          <thead><tr>${q.table.headers.map(h => `<th>${h}</th>`).join("")}</tr></thead>
          <tbody>${q.table.rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join("")}</tr>`).join("")}</tbody>
        </table>
      </div>`;
  }

  const svgHtml = q.svg ? `<div class="diagram-box">${q.svg}</div>` : "";
  const useImage = !!(q.image && getImage(q.id));
  const imageHtml = useImage ? `<div class="diagram-box q-image"><img src="${getImage(q.id)}" alt="${q.yearLabel} 考査A No.${q.num} の問題" loading="lazy" onerror="this.closest('.q-image').outerHTML='<div class=&quot;verify-alert&quot;>原本画像（images/${q.id}.png）を読み込めませんでした。下の「自動抽出テキスト」を参照してください。</div>'"></div><div class="zoom-hint">タップで拡大・縮小／長押しで写真に保存（Geminiに添付する場合）</div>` : "";
  const autoTextHtml = useImage ? `
    <details class="auto-text">
      <summary>自動抽出テキスト（検索用・崩れている場合あり）</summary>
      <p>${escapeHtml(q.question)}${q.textBroken ? "\n（表・組合せ形式のため選択肢は画像を参照）" : "\n" + q.choices.map((c, i) => `${i + 1}. ${escapeHtml(c)}`).join("\n")}</p>
    </details>` : "";

  const choicesHtml = q.choices.map((c, idx) => {
    const num = idx + 1;
    let cls = "choice-btn";
    if (isAnswered) {
      const isAns = answerList(q).includes(num);
      if (hideResult || !hasAnswer(q)) { if (num === userAns) cls += " selected-pending"; }
      else if (num === userAns && isAns) cls += " selected-correct";
      else if (num === userAns && !isAns) cls += " selected-wrong";
      else if (isAns) cls += " reveal-correct";
    }
    if (useImage) {
      return `
      <button class="${cls}" data-choice="${num}" aria-label="肢${num}">
        <span class="choice-num">${num}</span>
      </button>`;
    }
    return `
      <button class="${cls}" data-choice="${num}">
        <span class="choice-num">${num}</span>
        <span>${c || "（表形式のため原本を参照）"}</span>
      </button>`;
  }).join("");

  let expHtml = "";
  if (isAnswered && !hideResult) {
    const isOk = isCorrect(q, userAns);
    const src = answerSource(q);
    const regButtons = [1, 2, 3, 4, 5].map(n => `<button class="btn btn-sm reg-btn" data-reg="${n}">肢${n}</button>`).join("");
    const registerHtml = src === "none" ? `
      <div class="register-box">
        <strong>公式正答が未登録です。</strong>国交省の正答を確認したら、ここで登録すると採点されます（複数正答は「正答を一括登録」から「3/4」のように入力）。<br>${regButtons}
      </div>` : src === "custom" ? `
      <div class="register-box">あなたが登録した正答：${answerText(q)}${q.claude ? `（Claudeの解答は肢${[].concat(q.answer).join("・")}）` : ""}　<button class="btn btn-sm" id="unregBtn">登録を取り消す</button></div>` : "";
    const banner = !hasAnswer(q)
      ? `<div class="result-banner" style="color:var(--warning);">📝 あなたの解答：肢${userAns}（正答未登録のため未採点）</div>`
      : `<div class="result-banner ${isOk ? "ok" : "ng"}">
            ${isOk ? "✅ 正解です！" : `❌ 不正解（あなたの選択: 肢${userAns} ／ 正答: ${answerText(q)}）`}
          </div>`;
    expHtml = `
      <div class="explanation-box">
        <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:10px;margin-bottom:10px;">
          ${banner}
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button class="btn btn-sm btn-gemini" id="askGeminiExpBtn">✨ Geminiに確認する</button>
            <button class="btn btn-sm" id="copyPromptExpBtn">📋 プロンプトコピー</button>
          </div>
        </div>
        ${registerHtml}
        ${q.claude && answerSource(q) === "claude" ? `
          <div class="law-revision-alert">
            <div class="law-revision-title">🤖 Claudeの解答メモ（確度：${q.confidence}／2026年時点の法令で判断）</div>
            <div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:4px;">AIによる推定です。正確性は保証されません。</div>
            <div>正答：${answerText(q)}。${escapeHtml(q.claudeNote)}</div>
            <div style="margin-top:6px;font-size:0.8rem;color:var(--text-secondary);">国交省の公式正答ではありません。公式正答を確認したら下のボタンで上書きできます。</div>
            <div style="margin-top:6px;display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:0.8rem;">公式正答で上書き：${[1,2,3,4,5].map(n => `<button class="btn btn-sm reg-btn" data-reg="${n}">肢${n}</button>`).join("")}</div>
          </div>` : ""}
        ${q.verify ? `
          <div class="verify-alert"><strong>⚠ 要確認：</strong>${q.verify}</div>` : ""}
        ${q.revisionNote ? `
          <div class="law-revision-alert">
            <div class="law-revision-title">⚖️ 最新法令・改正対応ガイド（令和7年4月施行改正法基準）</div>
            <div style="white-space:pre-line;">${q.revisionNote}</div>
          </div>` : ""}
        ${q.explanations.length === 0 && !q.claude ? `<p style="margin-top:12px;font-size:0.86rem;color:var(--text-secondary);">この問題の解説は未収録です。問題画像を長押しして保存し、「Geminiに確認する」で添付して質問できます。</p>` : ""}
        ${q.explanations.length ? `<div style="margin-top:12px;font-size:0.8rem;font-weight:700;color:var(--text-secondary);">選択肢ごとの解説（Claude作成・2026年時点の法令で判断）</div>` : ""}
        <div class="choice-exp-list">
          ${q.explanations.map((exp, i) => `
            <div class="choice-exp-item">
              <strong>選択肢 ${i + 1}：</strong><span style="white-space:pre-line;">${exp}</span>
            </div>`).join("")}
        </div>
      </div>`;
  }

  card.innerHTML = `
    ${examBarHtml()}
    <div class="q-meta">
      <div class="q-badges">
        <span class="badge ${q.original ? "badge-org" : "badge-year"}">${q.original ? "オリジナル練習問題" : q.yearLabel + " 考査A"} 【No.${q.num}】</span>
        <span class="badge badge-cat">${q.category}</span>
        ${q.revisionNote ? `<span class="badge badge-rev">改正論点あり</span>` : ""}
        ${q.verify ? `<span class="badge badge-verify">⚠ 要確認</span>` : ""}
        ${answerSource(q) === "official" ? `<span class="badge badge-official">国交省公表の正答</span>` : answerSource(q) === "custom" ? `<span class="badge badge-official">正答：自己登録</span>` : answerSource(q) === "claude" ? `<span class="badge badge-noans">Claude解答・確度${q.confidence}</span>` : answerSource(q) === "none" ? `<span class="badge badge-noans">正答未登録</span>` : ""}
        <span style="font-size:0.82rem;color:var(--text-muted);">(${currentIndex + 1} / ${filtered.length}問目)</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm" id="flagBtn">${isFlagged ? "★ 要復習解除" : "☆ 要復習に追加"}</button>
        <button class="btn btn-sm btn-gemini" id="askGeminiTopBtn">✨ Geminiに確認する</button>
        <button class="btn btn-sm" id="copyPromptTopBtn">📋 プロンプトコピー</button>
        ${isAnswered && !examActive() ? `<button class="btn btn-sm" id="clearAnsBtn">解答クリア</button>` : ""}
      </div>
    </div>

    ${q.image && !useImage ? `<div class="verify-alert">原本画像を読み込めませんでした（画像データの読み込み中か、ファイルが途中で切れています）。自動抽出テキストを表示していますが、崩れている場合があります。</div>` : ""}
    ${useImage ? "" : `<div class="q-text">${escapeHtml(q.question)}</div>`}
    ${imageHtml}
    ${autoTextHtml}
    ${svgHtml}
    ${tableHtml}

    ${useImage ? `<div style="font-size:0.82rem;color:var(--text-secondary);margin-bottom:6px;">解答する肢を選んでください</div>` : ""}
    <div class="${useImage ? "num-grid" : "choices"}" id="choicesContainer">${choicesHtml}</div>

    ${expHtml}

    <div class="memo-section">
      <label style="font-size:0.84rem;font-weight:700;color:var(--text-secondary);">📝 マイ法令集メモ（自動保存）</label>
      <textarea class="memo-textarea" id="memoInput" placeholder="関連条文・政令のページ番号や引っかかりやすいポイントをメモ...">${escapeHtml(memoVal)}</textarea>
    </div>

    <div class="nav-footer">
      <button class="btn" id="prevBtn" ${currentIndex === 0 ? "disabled" : ""}>← 前へ</button>
      <button class="btn" id="nextUnansweredBtn">次の未解答へ</button>
      <button class="btn btn-primary" id="nextBtn" ${currentIndex === filtered.length - 1 ? "disabled" : ""}>次へ →</button>
    </div>
  `;

  // 選択肢クリックイベント
  card.querySelectorAll(".choice-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      const chosen = Number(btn.dataset.choice);
      if (state.exam) {
        if (state.exam.submitted) return;
        state.exam.answers[q.id] = chosen;
      } else {
        state.answers[q.id] = chosen;
      }
      saveState();
      renderAll();
    });
  });

  // 問題画像の拡大
  const qimg = card.querySelector(".q-image");
  if (qimg) qimg.addEventListener("click", () => qimg.classList.toggle("zoom"));

  // 正答の登録
  card.querySelectorAll(".reg-btn").forEach(btn => {
    btn.addEventListener("click", () => {
      state.customAnswers[q.id] = [Number(btn.dataset.reg)];
      saveState();
      renderAll();
      showToast(`${q.yearLabel} No.${q.num} の正答を肢${btn.dataset.reg}として登録しました`);
    });
  });
  const unreg = document.getElementById("unregBtn");
  if (unreg) unreg.addEventListener("click", () => {
    delete state.customAnswers[q.id];
    saveState();
    renderAll();
  });

  // 要復習フラグ
  document.getElementById("flagBtn").addEventListener("click", () => {
    state.flags[q.id] = !state.flags[q.id];
    saveState();
    renderAll();
  });

  // Gemini連携ボタン
  document.getElementById("askGeminiTopBtn").addEventListener("click", () => triggerGeminiAsk(q, true));
  document.getElementById("copyPromptTopBtn").addEventListener("click", () => triggerGeminiAsk(q, false));

  const askExp = document.getElementById("askGeminiExpBtn");
  if (askExp) askExp.addEventListener("click", () => triggerGeminiAsk(q, true));

  const copyExp = document.getElementById("copyPromptExpBtn");
  if (copyExp) copyExp.addEventListener("click", () => triggerGeminiAsk(q, false));

  // 解答クリア
  const clearBtn = document.getElementById("clearAnsBtn");
  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      delete state.answers[q.id];
      saveState();
      renderAll();
    });
  }

  // メモ自動保存
  document.getElementById("memoInput").addEventListener("input", (e) => {
    state.memos[q.id] = e.target.value;
    saveState();
  });

  // 前後ナビゲーション
  document.getElementById("prevBtn").addEventListener("click", () => moveQuestion(-1));
  document.getElementById("nextBtn").addEventListener("click", () => moveQuestion(1));
  document.getElementById("nextUnansweredBtn").addEventListener("click", goNextUnanswered);
  bindExamBar();
}

// ============================================================================
// ナビゲーション（ボタン・スワイプ・キーボード共通）
// ============================================================================
function scrollToCard() {
  const card = document.getElementById("questionCard");
  if (card) window.scrollTo({ top: Math.max(0, card.getBoundingClientRect().top + window.scrollY - 70), behavior: "smooth" });
}
function moveQuestion(delta) {
  const filtered = getFilteredQuestions();
  const i = filtered.findIndex(q => q.id === state.currentId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= filtered.length) return;
  state.currentId = filtered[j].id;
  saveState();
  renderAll();
  scrollToCard();
}
function goNextUnanswered() {
  const filtered = getFilteredQuestions();
  const i = Math.max(0, filtered.findIndex(q => q.id === state.currentId));
  for (let k = 1; k <= filtered.length; k++) {
    const q = filtered[(i + k) % filtered.length];
    if (currentUserAns(q) === undefined) {
      state.currentId = q.id;
      saveState();
      renderAll();
      scrollToCard();
      return;
    }
  }
  showToast("この一覧の問題はすべて解答済みです");
}
function setupGestures() {
  const card = document.getElementById("questionCard");
  let sx = 0, sy = 0, st = 0, skip = false;
  card.addEventListener("touchstart", e => {
    const t = e.touches[0]; sx = t.clientX; sy = t.clientY; st = Date.now();
    skip = !!e.target.closest(".q-image.zoom, textarea, input, .q-table, .table-wrap");
  }, { passive: true });
  card.addEventListener("touchend", e => {
    if (skip) return;
    const t = e.changedTouches[0]; const dx = t.clientX - sx; const dy = t.clientY - sy;
    if (Date.now() - st < 600 && Math.abs(dx) > 70 && Math.abs(dy) < 45) moveQuestion(dx < 0 ? 1 : -1);
  }, { passive: true });
  document.addEventListener("keydown", e => {
    if (e.target.closest("input, textarea, select") || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "ArrowRight") moveQuestion(1);
    else if (e.key === "ArrowLeft") moveQuestion(-1);
    else if (/^[1-5]$/.test(e.key)) {
      const btn = document.querySelector(`#choicesContainer .choice-btn[data-choice="${e.key}"]`);
      if (btn) btn.click();
    }
  });
}

// ============================================================================
// 模擬試験モード
// ============================================================================
const EXAM_LIMIT_SEC = 85 * 60;
function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), x = sec % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`;
}
function examScore() {
  const qs = getFilteredQuestions();
  let correct = 0, unscored = 0, answered = 0;
  qs.forEach(q => {
    const a = state.exam.answers[q.id];
    if (a !== undefined) answered++;
    if (!hasAnswer(q)) unscored++;
    else if (a !== undefined && isCorrect(q, a)) correct++;
  });
  return { total: qs.length, correct, unscored, answered };
}
function examBarHtml() {
  if (!state.exam) return "";
  const ex = state.exam;
  const label = (QUESTIONS.find(q => q.year === ex.year) || {}).yearLabel || ex.year;
  const sc = examScore();
  if (!ex.submitted) {
    const remain = EXAM_LIMIT_SEC - (Date.now() - ex.start) / 1000;
    return `<div class="exam-bar">
      <div>📝 模擬試験：${label}　残り <strong id="examRemain">${fmtTime(remain)}</strong>　解答 ${sc.answered}/${sc.total}</div>
      <div style="display:flex;gap:6px;"><button class="btn btn-sm btn-primary" id="examSubmitBtn">採点する</button><button class="btn btn-sm" id="examQuitBtn">中断</button></div>
    </div>`;
  }
  const used = Math.min(EXAM_LIMIT_SEC, (ex.finishedAt - ex.start) / 1000);
  return `<div class="exam-bar">
    <div>
      <div class="exam-result">📝 ${label} 結果：${sc.correct} / ${sc.total}問正解（${sc.correct * 2} / ${sc.total * 2}点）</div>
      <div style="font-size:0.82rem;color:var(--text-secondary);">所要時間 ${fmtTime(used)}${sc.unscored ? `／正答未登録で採点できない問題 ${sc.unscored}問` : ""}。下の問題一覧の色で正誤を確認できます。</div>
    </div>
    <button class="btn btn-sm btn-primary" id="examExitBtn">模擬試験を終了</button>
  </div>`;
}
let quitArmed = false;
function bindExamBar() {
  const submit = document.getElementById("examSubmitBtn");
  if (submit) submit.addEventListener("click", () => {
    const sc = examScore();
    if (sc.answered < sc.total && submit.dataset.armed !== "1") {
      submit.dataset.armed = "1";
      submit.textContent = `未解答${sc.total - sc.answered}問。採点する？`;
      return;
    }
    submitExam(false);
  });
  const quit = document.getElementById("examQuitBtn");
  if (quit) quit.addEventListener("click", () => {
    if (!quitArmed) { quitArmed = true; quit.textContent = "本当に中断？"; setTimeout(() => { quitArmed = false; }, 3500); return; }
    quitArmed = false; state.exam = null; saveState(); syncChips(); renderAll(); showToast("模擬試験を中断しました");
  });
  const exit = document.getElementById("examExitBtn");
  if (exit) exit.addEventListener("click", () => {
    state.currentId = state.exam.ids[0]; state.exam = null; saveState(); syncChips(); renderAll(); scrollToCard();
  });
}
function submitExam(timeUp) {
  const ex = state.exam;
  if (!ex || ex.submitted) return;
  ex.submitted = true;
  ex.finishedAt = Math.min(Date.now(), ex.start + EXAM_LIMIT_SEC * 1000);
  Object.keys(ex.answers).forEach(id => { state.answers[id] = ex.answers[id]; });
  state.currentId = ex.ids[0];
  saveState();
  renderAll();
  scrollToCard();
  showToast(timeUp ? "⏰ 時間切れです。採点しました" : "採点しました");
}
function startExam(year) {
  const ids = QUESTIONS.filter(q => q.year === year).sort((a, b) => a.num - b.num).map(q => q.id);
  if (!ids.length) return;
  state.exam = { year, ids, start: Date.now(), answers: {}, submitted: false };
  state.currentId = ids[0];
  document.getElementById("examPanel").style.display = "none";
  saveState();
  renderAll();
  scrollToCard();
}
function tickExam() {
  if (!state.exam || state.exam.submitted) return;
  const remain = EXAM_LIMIT_SEC - (Date.now() - state.exam.start) / 1000;
  const el = document.getElementById("examRemain");
  if (el) el.textContent = fmtTime(remain);
  if (remain <= 0) submitExam(true);
}

// ============================================================================
// 分野別の成績
// ============================================================================
const CATEGORIES = ["総則・手続・監督", "一般構造", "構造計算・構造方法", "防火・避難・設備", "集団規定", "消防・関係法令"];
function statsFor(qs) {
  let answered = 0, correct = 0, scored = 0;
  qs.forEach(q => {
    const a = state.answers[q.id];
    if (a === undefined) return;
    answered++;
    if (hasAnswer(q)) { scored++; if (isCorrect(q, a)) correct++; }
  });
  return { total: qs.length, answered, correct, scored, rate: scored ? correct / scored : null };
}
function statsRow(label, st) {
  const pct = st.rate === null ? "－" : `${Math.round(st.rate * 100)}%`;
  const w = st.rate === null ? 0 : Math.round(st.rate * 100);
  return `<tr><td>${label}</td><td>${st.answered}/${st.total}</td><td>${pct}</td><td><div class="bar"><div style="width:${w}%"></div></div></td></tr>`;
}
function renderStats() {
  const body = document.getElementById("statsBody");
  if (!body || document.getElementById("statsPanel").style.display === "none") return;
  const head = `<tr><th></th><th>解答</th><th>正答率</th><th></th></tr>`;
  const cats = CATEGORIES.map(c => statsRow(c, statsFor(QUESTIONS.filter(q => q.category === c)))).join("");
  const years = [];
  QUESTIONS.forEach(q => { if (!years.find(y => y.code === q.year)) years.push({ code: q.year, label: q.yearLabel }); });
  const ys = years.map(y => statsRow(y.label, statsFor(QUESTIONS.filter(q => q.year === y.code)))).join("");
  body.innerHTML = `<table class="stats-table"><thead>${head.replace("<th></th>", "<th>分野</th>")}</thead><tbody>${cats}</tbody></table>
    <table class="stats-table"><thead>${head.replace("<th></th>", "<th>年度</th>")}</thead><tbody>${ys}</tbody></table>
    <div class="panel-help">分野名をタップすると、その分野の問題に絞り込みます。</div>`;
  body.querySelectorAll("table:first-child tbody tr").forEach((tr, i) => {
    tr.style.cursor = "pointer";
    tr.addEventListener("click", () => {
      if (state.exam) return;
      state.filterCat = CATEGORIES[i]; state.filterYear = "ALL"; state.filterStatus = "ALL";
      saveState(); syncChips(); renderAll(); scrollToCard();
    });
  });
}
function weakestCategory() {
  let worst = null;
  CATEGORIES.forEach(c => {
    const st = statsFor(QUESTIONS.filter(q => q.category === c));
    if (st.scored >= 3 && (worst === null || st.rate < worst.rate)) worst = { c, rate: st.rate };
  });
  return worst;
}

// ============================================================================
// バックアップ
// ============================================================================
function buildBackup() {
  return JSON.stringify({ app: "kousaA", v: 1, exportedAt: new Date().toISOString(), answers: state.answers, flags: state.flags, memos: state.memos, customAnswers: state.customAnswers });
}
function setupBackup() {
  const ta = document.getElementById("backupText");
  const status = document.getElementById("backupStatus");
  document.getElementById("backupCopyBtn").addEventListener("click", () => {
    ta.value = buildBackup();
    const ok = copyTextToClipboard(ta.value);
    status.textContent = ok ? "コピーしました。メモアプリなどに貼り付けて保管してください。" : "下の文字列をすべて選択してコピーしてください。";
  });
  document.getElementById("backupFileBtn").addEventListener("click", () => {
    const text = buildBackup();
    ta.value = text;
    try {
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const d = new Date();
      a.href = url; a.download = `考査A_学習データ_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}.json`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      status.textContent = "ファイルを保存しました。";
    } catch (e) {
      status.textContent = "ファイル保存に失敗しました。「書き出してコピー」を使ってください。";
    }
  });
  let restoreArmed = false;
  const restoreBtn = document.getElementById("backupRestoreBtn");
  restoreBtn.addEventListener("click", () => {
    let data;
    try { data = JSON.parse(ta.value.trim()); } catch (e) { status.textContent = "読み取れませんでした。書き出した文字列をそのまま貼り付けてください。"; return; }
    if (!data || data.app !== "kousaA") { status.textContent = "このアプリのバックアップではないようです。"; return; }
    if (!restoreArmed) { restoreArmed = true; restoreBtn.textContent = "今のデータを上書きして復元？"; setTimeout(() => { restoreArmed = false; restoreBtn.textContent = "復元する"; }, 4000); return; }
    restoreArmed = false; restoreBtn.textContent = "復元する";
    ["answers", "flags", "memos", "customAnswers"].forEach(k => { if (data[k] && typeof data[k] === "object") state[k] = data[k]; });
    saveState(); renderAll();
    status.textContent = `復元しました（${data.exportedAt ? data.exportedAt.slice(0, 10) + " の" : ""}データ）。`;
  });
}

// ============================================================================
// パネル開閉・ツールボタン
// ============================================================================
function togglePanel(id) {
  ["examPanel", "statsPanel", "backupPanel", "bulkPanel"].forEach(p => {
    const el = document.getElementById(p);
    if (!el) return;
    el.style.display = (p === id && el.style.display === "none") ? "block" : "none";
  });
  if (id === "statsPanel") renderStats();
}
function setupTools() {
  const sel = document.getElementById("examYear");
  const years = [];
  QUESTIONS.forEach(q => { if (!years.find(y => y.code === q.year)) years.push({ code: q.year, label: q.yearLabel }); });
  sel.innerHTML = years.map(y => `<option value="${y.code}">${y.label}</option>`).join("");
  document.getElementById("examToggleBtn").addEventListener("click", () => {
    if (state.exam) { scrollToCard(); showToast("模擬試験の途中です"); return; }
    togglePanel("examPanel");
  });
  document.getElementById("examStartBtn").addEventListener("click", () => startExam(sel.value));
  document.getElementById("statsToggleBtn").addEventListener("click", () => togglePanel("statsPanel"));
  document.getElementById("backupToggleBtn").addEventListener("click", () => togglePanel("backupPanel"));
  document.getElementById("retryWrongBtn").addEventListener("click", () => {
    if (state.exam) { showToast("模擬試験の途中です"); return; }
    state.filterYear = "ALL"; state.filterCat = "ALL"; state.searchQuery = ""; state.filterStatus = "WRONG";
    const list = getFilteredQuestions();
    if (!list.length) { state.filterStatus = "ALL"; showToast("間違えた問題はありません"); saveState(); syncChips(); renderAll(); return; }
    state.currentId = list[0].id;
    saveState(); syncChips(); renderAll(); scrollToCard();
    showToast(`間違えた問題 ${list.length}問を出題します（正解した問題は、次の問題へ進むと一覧から外れます）`);
  });
  setupBackup();
  setupGestures();
}
function updateFoldSummaries(filtered) {
  const fs = document.getElementById("filterSummary");
  const ns = document.getElementById("navSummary");
  const fd = document.getElementById("filterDetails");
  if (state.exam) {
    if (fd) fd.style.display = "none";
    if (ns) ns.textContent = `📋 模擬試験の問題一覧（${filtered.length}問）`;
    return;
  }
  if (fd) fd.style.display = "";
  const yl = state.filterYear === "ALL" ? "全年度" : ((QUESTIONS.find(q => q.year === state.filterYear) || {}).yearLabel || "");
  const cl = state.filterCat === "ALL" ? "全分野" : state.filterCat;
  const chip = document.querySelector(`#statusFilterGroup .chip[data-status="${state.filterStatus}"]`);
  const sl = state.filterStatus === "ALL" ? "" : `・${chip ? chip.textContent : ""}`;
  const kw = state.searchQuery.trim() ? `・「${state.searchQuery.trim()}」` : "";
  if (fs) fs.textContent = `🔍 絞り込み：${yl}・${cl}${sl}${kw}（${filtered.length}問）`;
  if (ns) ns.textContent = `📋 問題一覧（${filtered.length}問）`;
}

function renderAll() {
  const filtered = getFilteredQuestions();
  updateDashboard();
  updateFoldSummaries(filtered);
  renderNavGrid(filtered);
  renderQuestionCard(filtered);
  renderStats();
}

// ============================================================================
// フィルタ＆各種コントロール初期化
// ============================================================================
function renderYearChips() {
  const group = document.getElementById("yearFilterGroup");
  const labels = [];
  QUESTIONS.forEach(q => {
    if (!labels.find(l => l.code === q.year)) labels.push({ code: q.year, label: q.yearLabel });
  });
  const count = code => QUESTIONS.filter(q => q.year === code).length;
  group.innerHTML = [`<button class="chip" data-year="ALL">すべて (${QUESTIONS.length})</button>`]
    .concat(labels.map(l => `<button class="chip" data-year="${l.code}">${l.label} (${count(l.code)})</button>`))
    .join("");
  group.querySelectorAll(".chip").forEach(chip => {
    chip.addEventListener("click", () => {
      state.filterYear = chip.dataset.year;
      saveState();
      syncChips();
      renderAll();
    });
  });
}

function syncChips() {
  const pairs = [["#yearFilterGroup", "year", "filterYear"], ["#catFilterGroup", "cat", "filterCat"], ["#statusFilterGroup", "status", "filterStatus"]];
  pairs.forEach(([sel, key, stateKey]) => {
    const chips = document.querySelectorAll(`${sel} .chip`);
    if (![...chips].some(c => c.dataset[key] === state[stateKey])) state[stateKey] = "ALL";
    chips.forEach(c => c.classList.toggle("active", c.dataset[key] === state[stateKey]));
  });
  const si = document.getElementById("searchInput");
  if (si) si.value = state.searchQuery || "";
}

document.querySelectorAll("#catFilterGroup .chip").forEach(chip => {
  chip.addEventListener("click", () => {
    state.filterCat = chip.dataset.cat;
    saveState();
    syncChips();
    renderAll();
  });
});

document.querySelectorAll("#statusFilterGroup .chip").forEach(chip => {
  chip.addEventListener("click", () => {
    state.filterStatus = chip.dataset.status;
    saveState();
    syncChips();
    renderAll();
  });
});

document.getElementById("searchInput").addEventListener("input", (e) => {
  state.searchQuery = e.target.value;
  renderAll();
});

document.getElementById("randomBtn").addEventListener("click", () => {
  if (state.exam) { showToast("模擬試験の途中です"); return; }
  const filtered = getFilteredQuestions();
  if (filtered.length === 0) {
    showToast("現在のフィルタ条件に一致する問題がありません");
    return;
  }
  const pick = filtered[Math.floor(Math.random() * filtered.length)];
  state.currentId = pick.id;
  saveState();
  renderAll();
  showToast(`🎲 ${pick.yearLabel} No.${pick.num} をランダム出題しました`);
});

let resetArmed = false;
document.getElementById("resetProgressBtn").addEventListener("click", (e) => {
  if (!resetArmed) {
    resetArmed = true;
    e.target.textContent = "本当に初期化？（再クリック）";
    setTimeout(() => {
      resetArmed = false;
      e.target.textContent = "学習履歴リセット";
    }, 3500);
    return;
  }
  state.answers = {};
  state.flags = {};  // 登録した正答とメモは残します
  saveState();
  resetArmed = false;
  e.target.textContent = "学習履歴リセット";
  showToast("学習履歴と要復習チェックをリセットしました");
  renderAll();
});

// 正答の一括登録
function setupBulkPanel() {
  const sel = document.getElementById("bulkYear");
  const years = [];
  QUESTIONS.forEach(q => {
    if (q.image && !years.find(y => y.code === q.year)) years.push({ code: q.year, label: q.yearLabel });
  });
  sel.innerHTML = years.map(y => `<option value="${y.code}">${y.label}</option>`).join("");
  const showCurrent = () => {
    const qs = QUESTIONS.filter(q => q.year === sel.value).sort((a, b) => a.num - b.num);
    const locked = qs.filter(q => answerSource(q) === "official").length;
    document.getElementById("bulkInput").value = qs.map(q => answerSource(q) === "custom" ? answerList(q).join("/") : "").join(",").replace(/^,+$/, "");
    document.getElementById("bulkStatus").textContent = locked === qs.length
      ? "この年度は国交省の公表正答が登録済みです（変更できません）。"
      : `自分で登録した正答：${qs.filter(q => answerSource(q) === "custom").length} / ${qs.length}問（未登録の問題はClaudeの解答で採点）${locked ? `／公表正答 ${locked}問は変更できません` : ""}`;
  };
  sel.addEventListener("change", showCurrent);
  document.getElementById("bulkToggleBtn").addEventListener("click", () => {
    togglePanel("bulkPanel");
    if (document.getElementById("bulkPanel").style.display === "block") showCurrent();
  });
  document.getElementById("bulkSaveBtn").addEventListener("click", () => {
    const parts = document.getElementById("bulkInput").value.replace(/[０-９]/g, d => String.fromCharCode(d.charCodeAt(0) - 0xFEE0)).split(/[,、，]/).map(t => t.trim());
    const qs = QUESTIONS.filter(q => q.year === sel.value).sort((a, b) => a.num - b.num);
    let count = 0, bad = [];
    parts.forEach((p, i) => {
      const q = qs[i];
      if (!q || p.trim() === "") return;
      const nums = p.split(/[\/・]/).map(Number);
      if (nums.some(n => !(n >= 1 && n <= 5))) { bad.push(i + 1); return; }
      if (answerSource(q) === "official") return;
      state.customAnswers[q.id] = nums;
      count++;
    });
    saveState();
    renderAll();
    showCurrent();
    showToast(bad.length ? `登録：${count}問／読み取れなかった番号：No.${bad.join(", No.")}` : `${count}問の正答を登録しました`);
  });
}

// 初期起動
// 画像データ（後ろの <script>）まで読み込み終わってから初期描画する
function startApp() {
  loadState();
  if (window.innerWidth >= 700) {
    document.getElementById("filterDetails").open = true;
    document.getElementById("navDetails").open = true;
  }
  setupBulkPanel();
  setupTools();
  renderYearChips();
  syncChips();
  renderAll();
  window.__appReady = true;
}
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", startApp);
} else {
  startApp();
}
