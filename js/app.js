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
  currentId: "R7-01",
  mode: "q",          // "q"＝問題演習 / "ox"＝肢別○×
  oxAnswers: {},      // 肢別○×の結果 { "R7-01#3": 1(正解) / 0(不正解) }
  oxCurrent: null,
  oxFilter: "ALL"
};

// 確度：高（国交省公表・自己登録の正答も含む）
function isHighConf(q) {
  const src = answerSource(q);
  return src === "official" || src === "custom" || (src === "claude" && q.confidence === "高");
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        state = { ...state, ...parsed };
        if (!state.customAnswers || typeof state.customAnswers !== "object") state.customAnswers = {};
        if (!state.oxAnswers || typeof state.oxAnswers !== "object") state.oxAnswers = {};
        if (state.mode !== "ox") state.mode = "q";
        state.searchQuery = "";  // 検索語は起動時に引き継がない
        // 廃止した絞り込み（要確認・Claude解答・確度低）を保存していた場合の読み替え
        if (state.filterStatus === "LOWCONF") state.filterStatus = "MIDLOWCONF";
        if (state.filterStatus === "VERIFY" || state.filterStatus === "CLAUDE") state.filterStatus = "ALL";
        // 旧版の○×専用の絞り込み（oxFilter）は「状態」の絞り込みに統合
        if (state.mode === "ox" && state.filterStatus === "ALL" && (state.oxFilter === "NEW" || state.oxFilter === "WRONG")) state.filterStatus = state.oxFilter === "NEW" ? "UNANSWERED" : "WRONG";
        state.oxFilter = "ALL";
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

// 「▶ 詳しく」：肢ごとの詳しい解説（q.details）。「■ 見出し：」の行は見出しとして太字にする
function detailHtml(q, idx) {
  const d = q.details && q.details[idx];
  if (!d) return "";
  const body = escapeHtml(d).split("\n").map(line => {
    const m = line.match(/^■\s*([^：]+)：(.*)$/);
    return m ? `<div class="dl"><span class="dl-h">${m[1]}</span>${m[2]}</div>` : `<div class="dl">${line}</div>`;
  }).join("");
  return `<details class="exp-more"><summary>詳しく</summary><div class="exp-more-body">${body}</div></details>`;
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
// AIへの質問プロンプト（生成・クリップボードにコピー）
// コピーしたプロンプトは、Gemini・ChatGPT・Claude など好きなAIアプリに貼り付けて質問する
// ============================================================================
// 聴き方：「検証＋詳細説明」「検証＋類題」。「AIに聴く」は解答後だけ表示する
const ASK_ROLE = "あなたは最新の改正を反映した現行の建築基準法・同施行令・同施行規則および関係法令（消防法、建築物省エネ法、バリアフリー法など）に精通した建築基準適合判定資格者検定の専門講師です。";
// 詳細説明の頼み方（アプリの「▶ 詳しく」に書いた内容は繰り返さず、その先を説明してもらう）
const ASK_DETAIL = "アプリの解説（「▶ 詳しく」の内容を含む）だけでは説明しきれない点を、初めて学ぶ人にも分かるように、分かりやすく、かつ詳しく説明してください。解説に書いてあることの繰り返しは最小限にし、例えば次の点を補ってください：規定の趣旨・なぜそう決められているのか、条文中の用語の意味、原則と例外・ただし書の関係、関連する条文や似た規定との違い、具体的な建物の例や数値の例。";
const ASK_FREE = "\n\n【聴きたいこと】\n（ほかに聴きたいことがあれば、ここに書いてください）";
// 解答済みで、結果を見てよい状態か（模擬試験の採点前は未解答として扱う）
function askAnswered(q, oxItem) {
  if (oxItem) return state.oxAnswers[oxItem.id] !== undefined;
  return currentUserAns(q) !== undefined && !examHidden();
}
function askWrong(q, oxItem) {
  if (oxItem) return state.oxAnswers[oxItem.id] === 0;
  const a = currentUserAns(q);
  return askAnswered(q) && hasAnswer(q) && !isCorrect(q, a);
}
function askPurposes(q, oxItem) {
  const list = [];
  // 詳細説明：「▶ 詳しく」では説明しきれない内容を、分かりやすく詳しく説明してもらう
  list.push(["detail", "✅ 検証＋📖 詳細説明"], ["similar", "✅ 検証＋📝 類題"]);
  return list;
}
function expPlain(q, idx, compact) {
  const e = q.explanations[idx] || "";
  const d = !compact && q.details && q.details[idx] ? "\n" + q.details[idx].replace(/^■\s*/gm, "　・") : "";
  return e + d;
}
// compact: 詳しい解説（details）を省いた短い版（ClaudeのURLに入れるとき用）
function buildAskPrompt(q, oxItem, purpose, compact) {
  const answered = askAnswered(q, oxItem);
  purpose = purpose === "similar" ? "similar" : "detail";
  const userMemo = (state.memos[q.id] || "").trim();
  const memoBlock = userMemo ? `\n\n【自分の法令集メモ・疑問点】\n${userMemo}` : "";
  const notOfficial = answerSource(q) !== "official";
  const srcNote = notOfficial ? "※このアプリの正答・解説はAI（Claude）が2026年時点の法令で推定したもので、国交省の公式正答ではありません。" : "※正答は国交省の公表正答です（解説はAI（Claude）が作成）。";
  const head = `【出題年度・問題番号】${q.original ? "オリジナル練習問題（過去問ではない）" : q.yearLabel + " 考査A"} 【No.${q.num}】${oxItem ? `の肢${oxItem.n}` : ""}（分野: ${q.category}）`;
  const imgNote = q.image && !oxItem ? "※問題文は原本PDFから書き起こしたものです。図・表がある場合や文字に疑問がある場合は、添付した問題画像の内容を正として読んでください。\n" : "";

  if (oxItem) {
    const it = oxItem, labels = OX_LABELS[it.type];
    const r = state.oxAnswers[it.id];
    const appLabel = labels[it.o ? 0 : 1];
    const userLabel = r === undefined ? null : labels[(r ? it.o : !it.o) ? 0 : 1];
    const body = `${head}\n\n【問題文（前提条件）】\n${q.question}\n\n【この肢（肢${it.n}）】\n${q.choices[it.n - 1]}`;
    const appBlock = `\n\n【アプリの判定】「${appLabel}」\n【アプリの解説】\n${expPlain(q, it.n - 1, compact)}\n${srcNote}`;
    const tasks = {
      detail: `この肢について、${ASK_DETAIL}${r === 0 ? `私は「${userLabel}」と答えて間違えたので、なぜその判断が誤りなのかにも触れてください。` : ""}`,
      similar: `この肢と同じ論点で、本試験に出そうな○×問題を5問作ってください。問題を先に全部示し、答え（${labels[0]}／${labels[1]}）と根拠となる条文番号は最後にまとめて示してください。`,
    };
    const verify = "以下の肢について、次の2つをお願いします。\n1. このアプリの判定と解説の正当性（現行の法令に照らして正しいか）を検証してください。誤りや法改正の影響があれば、根拠となる条文番号を挙げて指摘してください。\n2. " + (tasks[purpose] || tasks.detail);
    const status = `\n【自分の解答】「${userLabel}」（${r ? "正解" : "不正解"}）`;
    return `${ASK_ROLE}\n${verify}\n\n${body}${status}${appBlock}${memoBlock}${ASK_FREE}`;
  }

  const userAns = currentUserAns(q);
  const choices = q.choices.map((c, i) => `${i + 1}. ${c}`).join("\n");
  const body = `${head}\n\n${imgNote}【問題文】\n${q.question}\n\n【選択肢】\n${choices}`;
  const appBlock = hasAnswer(q)
    ? `\n\n【アプリの正答】${answerText(q)}\n【アプリの解説】\n${q.choices.map((c, i) => `肢${i + 1}：${expPlain(q, i, compact)}`).join("\n\n")}\n${srcNote}`
    : "";
  const status = answered ? `\n【自分の選択】肢${userAns}${hasAnswer(q) ? `（${isCorrect(q, userAns) ? "正解" : "不正解"}）` : ""}` : "";
  const tasks = {
    detail: `この問題の各肢について、${ASK_DETAIL}${askWrong(q) ? `私は肢${userAns}を選んで間違えたので、肢${userAns}がなぜ正答にならないのかにも触れてください。` : ""}`,
    similar: "この問題と同じ論点で、本試験に出そうな○×問題を5問作ってください。問題を先に全部示し、答え（正しい／誤り）と根拠となる条文番号は最後にまとめて示してください。"
  };
  const verify = `以下の問題について、次の2つをお願いします。\n1. このアプリの${hasAnswer(q) ? "正答と解説" : "解説"}の正当性（現行の法令に照らして正しいか）を検証してください。誤りや法改正の影響があれば、根拠となる条文番号を挙げて指摘してください。\n2. ` + (tasks[purpose] || tasks.detail);
  return `${ASK_ROLE}\n${verify}\n\n${body}${status}${appBlock}${memoBlock}${ASK_FREE}`;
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


// 「🤖 AIに聴く」メニュー：Gemini／Claude を開く、またはコピーだけ
const AI_TARGETS = {
  gemini: { url: () => "https://gemini.google.com/app", toast: "✨ 質問文をコピーしました。Geminiの入力欄を長押しして貼り付け、送信してください" },
  // Claude は ?q= で質問文を入力済みにできる（アプリで開いた場合などは貼り付けが必要）
  claude: { url: claudeUrl, toast: "🟠 Claudeを開きます。質問文が入っていない場合は、コピー済みなので貼り付けて送信してください" },
};
// 質問文が長すぎるとURLに入らないので、詳しい解説を省いた短い版を入れる。それでも長ければ開くだけにする（全文はコピー済み）
function claudeUrl(full, q, oxItem, purpose) {
  for (const text of [full, buildAskPrompt(q, oxItem, purpose, true)]) {
    const u = "https://claude.ai/new?q=" + encodeURIComponent(text);
    if (u.length <= CLAUDE_URL_MAX) return u;
  }
  return "https://claude.ai/new";
}
const CLAUDE_URL_MAX = 14000;
function askAI(target, q, oxItem, purpose) {
  const prompt = buildAskPrompt(q, oxItem, purpose);
  const copied = copyTextToClipboard(prompt);
  if (target === "copy") {
    showToast(copied ? "📋 質問プロンプトをコピーしました。使いたいAIアプリに貼り付けて質問してください" : "コピーに失敗しました");
    return;
  }
  const t = AI_TARGETS[target];
  // iPhoneのSafariでポップアップとして止められないよう、タップの処理の中ですぐ開く
  window.open(t.url(prompt, q, oxItem, purpose), "_blank", "noopener,noreferrer");
  showToast(copied ? t.toast : "コピーに失敗しました。開いた画面で質問してください");
}
function closeAskMenu() {
  const m = document.getElementById("askMenu");
  if (m) m.remove();
  document.querySelectorAll('[aria-haspopup="menu"][aria-expanded="true"]').forEach(b => b.setAttribute("aria-expanded", "false"));
}
function openAskMenu(btn, q, oxItem) {
  const wasOpen = btn.getAttribute("aria-expanded") === "true";
  closeAskMenu();
  if (wasOpen) return;
  const m = document.createElement("div");
  m.id = "askMenu";
  m.className = "ask-menu";
  m.setAttribute("role", "menu");
  const purposes = askPurposes(q, oxItem);
  let purpose = purposes[0][0];
  m.innerHTML = `
    <div class="ask-label">何を聴く？</div>
    <div class="ask-help">検証：アプリの正答・解説が正しいか／詳細説明：「▶ 詳しく」では説明しきれない内容を詳しく／類題：○×問題5問</div>
    <div class="ask-purposes">${purposes.map(([v, l], i) => `<button class="ask-purpose${i === 0 ? " active" : ""}" data-purpose="${v}" aria-pressed="${i === 0}">${l}</button>`).join("")}</div>
    <div class="ask-label">どこで聴く？</div>
    <button class="ask-item gemini" role="menuitem" data-ai="gemini">✨ Geminiで聴く</button>
    <button class="ask-item claude" role="menuitem" data-ai="claude">🟠 Claudeで聴く</button>
    <button class="ask-item copy" role="menuitem" data-ai="copy">📋 コピー<small>ほかのAIアプリに貼り付け</small></button>`;
  document.body.appendChild(m);
  const r = btn.getBoundingClientRect();
  const w = m.offsetWidth, h = m.offsetHeight;
  const left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
  // 下に入ればボタンの下、だめなら上、どちらにも入らなければヘッダーの下に出す（画面下のボタンとヘッダーを避ける）
  const topLimit = 64, bottomLimit = window.innerHeight - 80;
  let top;
  if (r.bottom + 6 + h <= bottomLimit) top = r.bottom + 6;
  else if (r.top - 6 - h >= topLimit) top = r.top - 6 - h;
  else top = topLimit;
  m.style.left = (left + window.scrollX) + "px";
  m.style.top = (top + window.scrollY) + "px";
  btn.setAttribute("aria-expanded", "true");
  m.addEventListener("click", (e) => {
    const pb = e.target.closest(".ask-purpose");
    if (pb) {
      purpose = pb.dataset.purpose;
      m.querySelectorAll(".ask-purpose").forEach(x => { x.classList.toggle("active", x === pb); x.setAttribute("aria-pressed", x === pb); });
      return;
    }
    const b = e.target.closest(".ask-item");
    if (!b) return;
    closeAskMenu();
    askAI(b.dataset.ai, q, oxItem, purpose);
  });
}
document.addEventListener("click", (e) => {
  if (!document.getElementById("askMenu")) return;
  if (e.target.closest("#askMenu") || e.target.closest('[aria-haspopup="menu"]')) return;
  closeAskMenu();
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeAskMenu(); });

// ============================================================================
// フィルタリング＆描画ロジック
// ============================================================================
function examActive() { return !!state.exam; }
function examHidden() { return !!(state.exam && !state.exam.submitted); }
function currentUserAns(q) {
  if (state.exam) return state.exam.answers[q.id];
  return state.answers[q.id];
}
function oxMode() { return state.mode === "ox" && !state.exam; }
function getFilteredQuestions() {
  if (state.exam) return state.exam.ids.map(id => QUESTIONS.find(q => q.id === id)).filter(Boolean);
  const ox = oxMode();
  return QUESTIONS.filter(q => {
    if (state.filterYear !== "ALL" && q.year !== state.filterYear) return false;
    if (state.filterCat !== "ALL" && q.category !== state.filterCat) return false;
    const userAns = state.answers[q.id];
    if (!ox && state.filterStatus === "UNANSWERED" && userAns !== undefined && q.id !== state.currentId) return false;
    if (!ox && state.filterStatus === "WRONG" && q.id !== state.currentId && (userAns === undefined || !hasAnswer(q) || isCorrect(q, userAns))) return false;
    if (state.filterStatus === "FLAGGED" && !state.flags[q.id]) return false;
    if (state.filterStatus === "REVISED" && !q.revised) return false;
    if (state.filterStatus === "HIGHCONF" && !isHighConf(q)) return false;
    if (state.filterStatus === "MIDLOWCONF" && !(answerSource(q) === "claude" && (q.confidence === "中" || q.confidence === "低"))) return false;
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
  let answered = 0, correct = 0, wrong = 0, flagged = 0;
  QUESTIONS.forEach(q => {
    if (state.flags[q.id]) flagged++;
    const ans = state.answers[q.id];
    if (ans !== undefined) {
      answered++;
      if (hasAnswer(q)) { if (isCorrect(q, ans)) correct++; else wrong++; }
    }
  });
  const el = document.getElementById("summaryStats");
  const fill = document.getElementById("progressFill");
  if (oxMode()) {
    const st = oxStats(oxItemsAll());
    if (el) el.textContent = `○× ${st.done}/${st.total}肢・${st.rate === null ? "－" : Math.round(st.rate * 100) + "%"}`;
    if (fill) fill.style.width = `${st.total ? Math.round(st.done / st.total * 100) : 0}%`;
    return;
  }
  const scored = correct + wrong;
  if (el) el.textContent = `${answered}/${total}問・正答率${scored ? Math.round(correct / scored * 100) + "%" : "－"}・★${flagged}`;
  if (fill) fill.style.width = `${total ? Math.round(answered / total * 100) : 0}%`;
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
  // 原本画像：図のある問題は問題文の下に表示し、それ以外は「原本を見る」で開けるようにする
  const imgTag = q.image ? `<img src="${getImage(q.id)}" alt="${q.yearLabel} 考査A No.${q.num} の問題（原本）" loading="lazy" onerror="this.closest('.q-image').outerHTML='<div class=&quot;verify-alert&quot;>原本画像（images/${q.id}.png）を読み込めませんでした。</div>'">` : "";
  const imageHtml = !q.image ? "" : q.figure
    ? `<div class="diagram-box q-image">${imgTag}</div><div class="zoom-hint">図は原本画像です。タップで拡大・縮小／長押しで写真に保存（AIに添付する場合）</div>`
    : `<details class="orig-image"><summary>原本の問題画像を見る</summary><div class="diagram-box q-image">${imgTag}</div><div class="zoom-hint">タップで拡大・縮小／長押しで写真に保存（AIに添付する場合）</div></details>`;

  const showResult = isAnswered && !hideResult;
  const choicesHtml = q.choices.map((c, idx) => {
    const num = idx + 1;
    let cls = "choice-btn";
    const exp = showResult ? (q.explanations[idx] || "") : "";
    const isKey = hasAnswer(q) && answerList(q).includes(num);
    const expHtmlItem = exp ? `<div class="choice-exp-item inline${isKey ? " is-key" : ""}${num === userAns && hasAnswer(q) && !isKey ? " is-user-ng" : ""}">${escapeHtml(exp)}${detailHtml(q, idx)}</div>` : "";
    if (isAnswered) {
      const isAns = answerList(q).includes(num);
      if (hideResult || !hasAnswer(q)) { if (num === userAns) cls += " selected-pending"; }
      else if (num === userAns && isAns) cls += " selected-correct";
      else if (num === userAns && !isAns) cls += " selected-wrong";
      else if (isAns) cls += " reveal-correct";
    }
    return `
      <button class="${cls}" data-choice="${num}">
        <span class="choice-num">${num}</span>
        <span class="choice-text">${escapeHtml(c) || "（原本を参照）"}</span>
      </button>${expHtmlItem}`;
  }).map(h => `<div class="choice-block">${h}</div>`).join("");

  let resultHeadHtml = "";
  let expHtml = "";
  if (showResult) {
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
    resultHeadHtml = `
      <div class="result-head" id="resultHead">
        ${banner}
        ${q.explanations.length ? `<div class="exp-note">各選択肢の下に解説を表示しています（Claude作成・2026年時点の法令で判断）${q.details ? "。「▶ 詳しく」で条文の内容や覚え方を開けます" : ""}</div>` : ""}
        <div class="result-actions">
          <button class="btn btn-sm" id="copyPromptExpBtn" aria-haspopup="menu">🤖 AIに聴く</button>
        </div>
      </div>`;
    const claudeHtml = q.claude && src === "claude" ? `
          <div class="law-revision-alert">
            <div class="law-revision-title">🤖 Claudeの解答メモ（確度：${q.confidence}／2026年時点の法令で判断）</div>
            <div style="font-size:0.78rem;color:var(--text-secondary);margin-bottom:4px;">AIによる推定です。正確性は保証されません。</div>
            <div>正答：${answerText(q)}。${escapeHtml(q.claudeNote)}</div>
            <div style="margin-top:6px;font-size:0.8rem;color:var(--text-secondary);">国交省の公式正答ではありません。公式正答を確認したら下のボタンで上書きできます。</div>
            <div style="margin-top:6px;display:flex;flex-wrap:wrap;align-items:center;gap:6px;font-size:0.8rem;">公式正答で上書き：${regButtons}</div>
          </div>` : "";
    const verifyHtml = q.verify ? `<div class="verify-alert"><strong>📝 正答の修正：</strong>${q.verify}</div>` : "";
    const revHtml = q.revisionNote ? `
          <div class="law-revision-alert">
            <div class="law-revision-title">⚖️ 法改正の注意点</div>
            <div style="white-space:pre-line;">${q.revisionNote}</div>
          </div>` : "";
    const noExp = q.explanations.length === 0 && !q.claude ? `<p style="font-size:0.86rem;color:var(--text-secondary);">この問題の解説は未収録です。問題画像を長押しして保存し、「🤖 AIに聴く」からAIアプリに質問文を貼り付け、画像を添付して質問できます。</p>` : "";
    const inner = registerHtml + claudeHtml + verifyHtml + revHtml + noExp;
    expHtml = inner.trim() ? `<div class="explanation-box">${inner}</div>` : "";
  }

  card.innerHTML = `
    ${examBarHtml()}
    <div class="q-meta">
      <div class="q-badges">
        <span class="badge ${q.original ? "badge-org" : "badge-year"}">${q.original ? "オリジナル練習問題" : q.yearLabel + " 考査A"} 【No.${q.num}】</span>
        <span class="badge badge-cat">${q.category}</span>
        ${q.revised ? `<span class="badge badge-rev">法改正あり</span>` : ""}
        ${answerSource(q) === "official" ? `<span class="badge badge-official">国交省公表の正答</span>` : answerSource(q) === "custom" ? `<span class="badge badge-official">正答：自己登録</span>` : answerSource(q) === "claude" ? `<span class="badge badge-noans">Claude解答・確度${q.confidence}</span>` : answerSource(q) === "none" ? `<span class="badge badge-noans">正答未登録</span>` : ""}
        <span style="font-size:0.82rem;color:var(--text-muted);">(${currentIndex + 1} / ${filtered.length}問目)</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm" id="flagBtn">${isFlagged ? "★ 要復習解除" : "☆ 要復習に追加"}</button>
        ${askAnswered(q) ? `<button class="btn btn-sm" id="copyPromptTopBtn" aria-haspopup="menu">🤖 AIに聴く</button>` : ""}
        ${isAnswered && !examActive() ? `<button class="btn btn-sm" id="clearAnsBtn">解答クリア</button>` : ""}
      </div>
    </div>

    <div class="q-text">${escapeHtml(q.question)}</div>
    ${svgHtml}
    ${tableHtml}
    ${q.figure ? imageHtml : ""}

    ${resultHeadHtml}
    <div class="choices" id="choicesContainer">${choicesHtml}</div>
    ${q.figure ? "" : imageHtml}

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
      scrollToResult("resultHead");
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

  // 質問プロンプトのコピー
  const copyTop = document.getElementById("copyPromptTopBtn");
  if (copyTop) copyTop.addEventListener("click", (e) => openAskMenu(e.currentTarget, q));

  const copyExp = document.getElementById("copyPromptExpBtn");
  if (copyExp) copyExp.addEventListener("click", (e) => openAskMenu(e.currentTarget, q));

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
// 肢別○×モード
// 各肢の○×は解説の先頭の判定（【正しい】【誤り】【建築可】【許可が必要】【適合】【不適合】など）から作る。
// 計算問題（【正答：…】）は○×にできないので除外する。
// ============================================================================
const OX_LABELS = {
  tf: ["正しい", "誤り"],
  fit: ["適合する", "適合しない"],
  permit: ["建築可", "許可が必要"],
  duty: ["適合義務あり", "不要"]
};
function oxKeyOf(exp) {
  const m = String(exp || "").match(/^【([^】]*)】/);
  if (!m) return null;
  const t = m[1];
  const rules = [
    ["正答", null], ["誤った組合せ", ["tf", false]], ["正しい", ["tf", true]], ["誤り", ["tf", false]],
    ["不適合", ["fit", false]], ["適合義務あり", ["duty", true]], ["適合", ["fit", true]],
    ["建築可", ["permit", true]], ["許可が必要", ["permit", false]], ["不要", ["duty", false]]
  ];
  for (const [head, r] of rules) if (t.startsWith(head)) return r ? { type: r[0], o: r[1] } : null;
  return null;
}
let OX_ITEMS = null;
function oxItemsAll() {
  if (OX_ITEMS) return OX_ITEMS;
  OX_ITEMS = [];
  QUESTIONS.forEach(q => {
    if (!q.explanations || q.explanations.length !== 5 || q.choices.length !== 5) return;
    const keys = q.explanations.map(oxKeyOf);
    if (keys.some(k => !k)) return;
    keys.forEach((k, i) => OX_ITEMS.push({ id: `${q.id}#${i + 1}`, q, n: i + 1, o: k.o, type: k.type }));
  });
  return OX_ITEMS;
}
function oxStats(items) {
  let done = 0, ok = 0;
  items.forEach(it => { const r = state.oxAnswers[it.id]; if (r !== undefined) { done++; if (r) ok++; } });
  return { total: items.length, done, ok, rate: done ? ok / done : null };
}
function getOxItems() {
  const qids = new Set(getFilteredQuestions().map(q => q.id));
  return oxItemsAll().filter(it => {
    if (!qids.has(it.q.id)) return false;
    if (it.id === state.oxCurrent) return true;
    const r = state.oxAnswers[it.id];
    if (state.filterStatus === "UNANSWERED" && r !== undefined) return false;
    if (state.filterStatus === "WRONG" && r !== 0) return false;
    return true;
  });
}
function oxBarHtml(items) {
  const st = oxStats(items);
  // 「絞り込み」の状態（未解答のみ・不正解のみ）と同じ設定を切り替える近道
  const chip = (v, label) => `<button class="chip${state.filterStatus === v ? " active" : ""}" data-oxf="${v}">${label}</button>`;
  return `<div class="ox-bar">
    <div>⭕ 肢別○×　解答 ${st.done}/${st.total}肢・正答率 ${st.rate === null ? "－" : Math.round(st.rate * 100) + "%"}</div>
    <div class="chip-group">${chip("ALL", "すべて")}${chip("UNANSWERED", "未解答")}${chip("WRONG", "間違えた肢")}</div>
  </div>`;
}
function bindOxBar() {
  document.querySelectorAll("[data-oxf]").forEach(b => b.addEventListener("click", () => {
    state.filterStatus = b.dataset.oxf;
    state.oxCurrent = null;
    saveState(); syncChips(); renderAll();
  }));
}
function renderOxCard() {
  const card = document.getElementById("questionCard");
  if (!card) return;
  const items = getOxItems();
  if (!items.length) {
    const msg = state.filterStatus === "WRONG" ? "間違えた肢はありません。" : state.filterStatus === "UNANSWERED" ? "この条件の肢はすべて解答済みです。" : "条件に一致する肢がありません。";
    card.innerHTML = `${oxBarHtml(items)}<p style="text-align:center;padding:24px 10px 12px;color:var(--text-muted);">${msg}</p>
      <p style="text-align:center;padding-bottom:20px;"><button class="btn btn-primary" id="clearFiltersBtn">絞り込みを解除してすべての肢</button></p>`;
    bindOxBar();
    document.getElementById("clearFiltersBtn").addEventListener("click", () => {
      state.filterYear = "ALL"; state.filterCat = "ALL"; state.filterStatus = "ALL"; state.searchQuery = "";
      saveState(); syncChips(); renderAll();
    });
    return;
  }
  let idx = items.findIndex(it => it.id === state.oxCurrent);
  if (idx < 0) { idx = 0; state.oxCurrent = items[0].id; }
  const it = items[idx];
  const q = it.q;
  const labels = OX_LABELS[it.type];
  const r = state.oxAnswers[it.id];
  const answered = r !== undefined;
  const userO = answered ? (r ? it.o : !it.o) : null;
  const btn = (isO) => {
    let cls = `ox-btn ${isO ? "o" : "x"}`;
    if (answered) {
      if (userO === isO) cls += r ? " chosen-ok" : " chosen-ng";
      else if (it.o === isO) cls += " key";
    }
    return `<button class="${cls}" data-ox="${isO ? "o" : "x"}"><span class="mark">${isO ? "○" : "×"}</span>${labels[isO ? 0 : 1]}</button>`;
  };
  const resultHtml = !answered ? "" : `
    <div class="ox-result" id="oxResult">
      <div class="result-banner ${r ? "ok" : "ng"}" style="margin-bottom:8px;">${r ? "✅ 正解" : "❌ 不正解"}：この肢は「${labels[it.o ? 0 : 1]}」</div>
      <div class="choice-exp-item">${escapeHtml(q.explanations[it.n - 1])}${detailHtml(q, it.n - 1)}</div>
      ${q.verify ? `<div class="verify-alert"><strong>📝 正答の修正：</strong>${q.verify}</div>` : ""}
      ${q.revisionNote ? `<div class="law-revision-alert"><div class="law-revision-title">⚖️ 改正の注意</div><div style="white-space:pre-line;">${q.revisionNote}</div></div>` : ""}
      <div class="exp-note">解説はClaude作成（2026年時点の法令で判断）。正確性は保証されません。</div>
      <div class="result-actions"><button class="btn btn-sm" id="copyPromptExpBtn" aria-haspopup="menu">🤖 AIに聴く</button><button class="btn btn-sm" id="oxOpenQBtn">この問題を5肢で解く</button></div>
    </div>`;
  const isFlagged = !!state.flags[q.id];
  card.innerHTML = `
    ${oxBarHtml(items)}
    <div class="q-meta">
      <div class="q-badges">
        <span class="badge badge-year">${q.yearLabel} 考査A 【No.${q.num}・肢${it.n}】</span>
        <span class="badge badge-cat">${q.category}</span>
        ${q.revised ? `<span class="badge badge-rev">法改正あり</span>` : ""}
        ${answerSource(q) === "official" ? `<span class="badge badge-official">国交省公表の正答</span>` : q.claude ? `<span class="badge badge-noans">Claude解答・確度${q.confidence}</span>` : ""}
        <span class="ox-progress">(${idx + 1} / ${items.length}肢目)</span>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-sm" id="flagBtn">${isFlagged ? "★ 要復習解除" : "☆ 要復習に追加"}</button>
        ${askAnswered(q, it) ? `<button class="btn btn-sm" id="copyPromptTopBtn" aria-haspopup="menu">🤖 AIに聴く</button>` : ""}
      </div>
    </div>
    <details class="ox-stem"><summary>問題文（前提条件）を見る</summary><div class="q-text">${escapeHtml(q.question)}</div></details>
    <div class="ox-statement">${escapeHtml(q.choices[it.n - 1])}</div>
    <div class="ox-buttons" id="oxButtons">${btn(true)}${btn(false)}</div>
    ${resultHtml}
    <div class="nav-footer">
      <button class="btn" id="prevBtn" ${idx === 0 ? "disabled" : ""}>← 前へ</button>
      <button class="btn" id="nextUnansweredBtn">次の未解答へ</button>
      <button class="btn btn-primary" id="nextBtn" ${idx === items.length - 1 ? "disabled" : ""}>次へ →</button>
    </div>`;
  bindOxBar();
  card.querySelectorAll(".ox-btn").forEach(b => b.addEventListener("click", () => {
    const saidO = b.dataset.ox === "o";
    state.oxAnswers[it.id] = saidO === it.o ? 1 : 0;
    saveState();
    renderAll();
    scrollToResult("oxResult");
  }));
  document.getElementById("flagBtn").addEventListener("click", () => {
    state.flags[q.id] = !state.flags[q.id];
    saveState(); renderAll();
  });
  const copyTop = document.getElementById("copyPromptTopBtn");
  if (copyTop) copyTop.addEventListener("click", (e) => openAskMenu(e.currentTarget, q, it));
  const copyOxExp = document.getElementById("copyPromptExpBtn");
  if (copyOxExp) copyOxExp.addEventListener("click", (e) => openAskMenu(e.currentTarget, q, it));
  const openQ = document.getElementById("oxOpenQBtn");
  if (openQ) openQ.addEventListener("click", () => {
    state.mode = "q"; state.currentId = q.id;
    state.filterStatus = "ALL";
    saveState(); syncChips(); renderAll(); scrollToCard();
  });
  document.getElementById("prevBtn").addEventListener("click", () => moveQuestion(-1));
  document.getElementById("nextBtn").addEventListener("click", () => moveQuestion(1));
  document.getElementById("nextUnansweredBtn").addEventListener("click", goNextUnanswered);
}
function setMode(mode) {
  if (mode === "ox" && state.exam) { showToast("模擬試験の途中です"); return; }
  state.mode = mode === "ox" ? "ox" : "q";
  saveState(); syncChips(); renderAll(); scrollToCard();
}

// ============================================================================
// ナビゲーション（ボタン・スワイプ・キーボード共通）
// ============================================================================
// 解答後、結果の位置まで自動でスクロールする
function scrollToResult(id) {
  const el = document.getElementById(id);
  if (!el) return;
  const header = document.querySelector("header");
  const offset = (header ? header.offsetHeight : 0) + 8;
  window.scrollTo({ top: Math.max(0, el.getBoundingClientRect().top + window.scrollY - offset), behavior: "smooth" });
}
function scrollToCard() {
  const card = document.getElementById("questionCard");
  if (card) window.scrollTo({ top: Math.max(0, card.getBoundingClientRect().top + window.scrollY - 70), behavior: "smooth" });
}
function moveQuestion(delta) {
  if (oxMode()) {
    const items = getOxItems();
    const i = items.findIndex(it => it.id === state.oxCurrent);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= items.length) return;
    state.oxCurrent = items[j].id;
    saveState(); renderAll(); scrollToCard();
    return;
  }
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
  if (oxMode()) {
    const items = getOxItems();
    const i = Math.max(0, items.findIndex(it => it.id === state.oxCurrent));
    for (let k = 1; k <= items.length; k++) {
      const it = items[(i + k) % items.length];
      if (state.oxAnswers[it.id] === undefined) {
        state.oxCurrent = it.id; saveState(); renderAll(); scrollToCard(); return;
      }
    }
    showToast("この一覧の肢はすべて解答済みです");
    return;
  }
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
    else if (oxMode()) {
      const k = e.key.toLowerCase();
      const v = (k === "1" || k === "o") ? "o" : (k === "2" || k === "x") ? "x" : null;
      const b = v && document.querySelector(`#oxButtons .ox-btn[data-ox="${v}"]`);
      if (b) b.click();
    }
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
  state.mode = "q";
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
  const weak = weakestCategory();
  const oxRows = CATEGORIES.map(c => {
    const st = oxStats(oxItemsAll().filter(it => it.q.category === c));
    return statsRow(c, { total: st.total, answered: st.done, rate: st.rate });
  }).join("");
  const oxAll = oxStats(oxItemsAll());
  body.innerHTML = `${weak && weak.rate < 1 ? `<div class="panel-help"><strong>苦手：${weak.c}（${Math.round(weak.rate * 100)}%）</strong></div>` : ""}
    <table class="stats-table"><thead>${head.replace("<th></th>", "<th>分野</th>")}</thead><tbody>${cats}</tbody></table>
    <table class="stats-table"><thead>${head.replace("<th></th>", "<th>年度</th>")}</thead><tbody>${ys}</tbody></table>
    <div class="panel-help">分野名をタップすると、その分野の問題に絞り込みます。</div>
    <div class="panel-title" style="margin-top:10px;">⭕ 肢別○×（${oxAll.done}/${oxAll.total}肢・正答率 ${oxAll.rate === null ? "－" : Math.round(oxAll.rate * 100) + "%"}）</div>
    <table class="stats-table"><thead>${head.replace("<th></th>", "<th>分野</th>")}</thead><tbody>${oxRows}</tbody></table>`;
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
  return JSON.stringify({ app: "kousaA", v: 1, exportedAt: new Date().toISOString(), answers: state.answers, flags: state.flags, memos: state.memos, customAnswers: state.customAnswers, oxAnswers: state.oxAnswers });
}
function setupBackup() {
  const ta = document.getElementById("backupText");
  const status = document.getElementById("backupStatus");
  const mode = document.getElementById("storageMode");
  if (mode) mode.textContent = isStandalone()
    ? "✅ 今はホーム画面のアプリとして開いています（保存データは消えにくい状態です）。"
    : "ℹ️ 今はブラウザで開いています。ホーム画面に追加したアイコンから開くと、保存データが消えにくくなります。";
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
    ["answers", "flags", "memos", "customAnswers", "oxAnswers"].forEach(k => { if (data[k] && typeof data[k] === "object") state[k] = data[k]; });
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
  setMenuOpen(false);
}
function setMenuOpen(open) {
  const m = document.getElementById("menuPanel");
  const b = document.getElementById("menuBtn");
  if (!m) return;
  m.style.display = open ? "block" : "none";
  if (b) b.setAttribute("aria-expanded", open ? "true" : "false");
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
  document.getElementById("menuBtn").addEventListener("click", () => {
    setMenuOpen(document.getElementById("menuPanel").style.display === "none");
  });
  document.getElementById("oxToggleBtn").addEventListener("click", () => { setMenuOpen(false); setMode("ox"); });
  document.querySelectorAll("#modeSwitch .mode-btn").forEach(b => b.addEventListener("click", () => setMode(b.dataset.mode)));
  document.getElementById("retryWrongBtn").addEventListener("click", () => {
    if (state.exam) { showToast("模擬試験の途中です"); return; }
    setMenuOpen(false);
    if (oxMode()) {
      state.filterStatus = "WRONG"; state.oxCurrent = null; saveState(); syncChips(); renderAll(); scrollToCard();
      showToast("間違えた肢を出題します");
      return;
    }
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
  const nd = document.getElementById("navDetails");
  if (nd) nd.style.display = oxMode() ? "none" : "";
  const yl = state.filterYear === "ALL" ? "全年度" : ((QUESTIONS.find(q => q.year === state.filterYear) || {}).yearLabel || "");
  const cl = state.filterCat === "ALL" ? "全分野" : state.filterCat;
  const chip = document.querySelector(`#statusFilterGroup .chip[data-status="${state.filterStatus}"]`);
  const sl = state.filterStatus === "ALL" ? "" : `・${chip ? chip.textContent : ""}`;
  const kw = state.searchQuery.trim() ? `・「${state.searchQuery.trim()}」` : "";
  if (fs) fs.textContent = `🔍 絞り込み：${yl}・${cl}${sl}${kw}（${oxMode() ? getOxItems().length + "肢" : filtered.length + "問"}）`;
  if (ns) ns.textContent = `📋 問題一覧（${filtered.length}問）`;
}

function renderAll() {
  closeAskMenu();
  const filtered = getFilteredQuestions();
  updateDashboard();
  updateFoldSummaries(filtered);
  const ox = oxMode();
  document.body.classList.toggle("ox-mode", ox);
  document.querySelectorAll("#modeSwitch .mode-btn").forEach(b => b.classList.toggle("active", b.dataset.mode === (ox ? "ox" : "q")));
  const ms = document.getElementById("modeSwitch");
  if (ms) ms.style.display = state.exam ? "none" : "";
  if (ox) renderOxCard();
  else { renderNavGrid(filtered); renderQuestionCard(filtered); }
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
    if (oxMode()) state.oxCurrent = null;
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
  setMenuOpen(false);
  if (oxMode()) {
    const items = getOxItems();
    if (!items.length) { showToast("条件に一致する肢がありません"); return; }
    const it = items[Math.floor(Math.random() * items.length)];
    state.oxCurrent = it.id; saveState(); renderAll(); scrollToCard();
    showToast(`🎲 ${it.q.yearLabel} No.${it.q.num} 肢${it.n} をランダム出題しました`);
    return;
  }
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
  state.oxAnswers = {};
  saveState();
  resetArmed = false;
  e.target.textContent = "学習履歴リセット";
  showToast("学習履歴（○×を含む）と要復習チェックをリセットしました");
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

// ホーム画面のアプリとして開いているか
function isStandalone() {
  return window.navigator.standalone === true || (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
}
// 保存データを端末が自動で消さないよう、ブラウザに永続化を頼む（対応していない環境では何もしない）
function requestPersistentStorage() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persisted().then(p => { if (!p) return navigator.storage.persist(); }).catch(() => {});
    }
  } catch (e) { /* 何もしない */ }
}

// 初期起動
// 画像データ（後ろの <script>）まで読み込み終わってから初期描画する
function startApp() {
  loadState();
  requestPersistentStorage();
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
