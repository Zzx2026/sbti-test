(function () {
  'use strict';

  const D = window.STRENGTHS_DATA;
  if (!D) {
    console.error('STRENGTHS_DATA missing');
    return;
  }

  const LS_ANSWERS = 'strengths_assessment_answers_v1';
  const LS_PAID_TOKEN = 'strengths_assessment_paid_token_v1';
  /** 嵌入密钥仅作基础防篡改；完整安全需服务端 */
  const PAY_SECRET = 'strengths-pay-v1|local|9.99|quiz-hash-bind';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function simpleHashHex(str) {
    let a = 2166136261 >>> 0;
    let b = 5381 >>> 0;
    for (let i = 0; i < str.length; i++) {
      const c = str.charCodeAt(i);
      a = Math.imul(a ^ c, 16777619) >>> 0;
      b = ((b << 5) + b + c) >>> 0;
    }
    return [a, b, str.length, str.charCodeAt(0) || 0, str.charCodeAt(str.length - 1) || 0]
      .map((n) => n.toString(16).padStart(8, '0'))
      .join('');
  }

  async function sha256Hex(str) {
    if (window.crypto && window.crypto.subtle) {
      try {
        const buf = new TextEncoder().encode(str);
        const hash = await crypto.subtle.digest('SHA-256', buf);
        return Array.from(new Uint8Array(hash))
          .map((x) => x.toString(16).padStart(2, '0'))
          .join('');
      } catch {
        /* file:// 等环境可能失败 */
      }
    }
    return simpleHashHex(str);
  }

  function getAnswers() {
    try {
      const raw = localStorage.getItem(LS_ANSWERS);
      if (!raw) return null;
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr) || arr.length !== D.QUESTIONS.length) return null;
      const ok = arr.every((x) => x === null || (typeof x === 'number' && x >= 0 && x <= 3));
      return ok ? arr : null;
    } catch {
      return null;
    }
  }

  function saveAnswers(arr) {
    localStorage.setItem(LS_ANSWERS, JSON.stringify(arr));
  }

  function clearProgress() {
    localStorage.removeItem(LS_ANSWERS);
    localStorage.removeItem(LS_PAID_TOKEN);
  }

  async function quizHashFromAnswers(answers) {
    const joined = answers.map((a) => (a == null ? 'x' : String(a))).join(',');
    return sha256Hex(joined + '|' + D.QUESTIONS.length);
  }

  async function createPaidToken(answers) {
    const qh = await quizHashFromAnswers(answers);
    const payload = JSON.stringify({
      v: 1,
      paid: true,
      quizHash: qh,
      t: Date.now(),
    });
    const sig = await sha256Hex(payload + '|' + PAY_SECRET);
    return btoa(
      JSON.stringify({
        p: payload,
        s: sig,
      })
    );
  }

  async function verifyPaidToken(token, answers) {
    if (!token || !answers) return false;
    try {
      const obj = JSON.parse(atob(token));
      const payload = obj.p;
      const sig = obj.s;
      if (!payload || !sig) return false;
      const expect = await sha256Hex(payload + '|' + PAY_SECRET);
      if (expect !== sig) return false;
      const data = JSON.parse(payload);
      if (!data.paid || data.v !== 1) return false;
      const qh = await quizHashFromAnswers(answers);
      return data.quizHash === qh;
    } catch {
      return false;
    }
  }

  async function isPaid() {
    const answers = getAnswers();
    if (!answers) return false;
    if (D.TEST_MODE) return answers.every((x) => x != null);
    const token = localStorage.getItem(LS_PAID_TOKEN);
    return verifyPaidToken(token, answers);
  }

  /** 是否可看完整报告：测试版答完即可；正式版需有效付费令牌 */
  async function hasFullReportAccess() {
    const answers = getAnswers();
    if (!answers || !answers.every((x) => x != null)) return false;
    if (D.TEST_MODE) return true;
    return verifyPaidToken(localStorage.getItem(LS_PAID_TOKEN), answers);
  }

  function applyTestModeTexts() {
    const ps = $('#preview-subtitle');
    const rs = $('#report-subtitle');
    if (D.TEST_MODE) {
      if (ps) {
        ps.textContent =
          '以下为简略摘要；测试版已开放完整报告，可直接点击下方按钮查看详细解读。';
      }
      if (rs) {
        rs.textContent =
          '测试版：完整解读含职场与生活、盲点与综合建议（参考盖洛普报告思路，通俗改写）。正式上线后将与付费版一致。';
      }
    } else {
      if (ps) ps.textContent = '以下为免费简略版：名称、维度与一句话摘要。';
      if (rs) {
        rs.textContent =
          '付费解锁：优势表现、职场发挥、生活与关系、容易踩的坑、工作与生活综合建议（题库与计分仍以 data.js 为准）。';
      }
    }
  }

  function computeScores(answers) {
    const map = {};
    D.TALENTS.forEach((t) => {
      map[t.id] = 0;
    });
    D.QUESTIONS.forEach((q, i) => {
      const a = answers[i];
      if (a == null) return;
      const pts = D.SCORE_MAP[a];
      map[q.talentId] = (map[q.talentId] || 0) + pts;
    });
    const list = D.TALENTS.map((t) => ({
      ...t,
      score: map[t.id] || 0,
      max: D.QUESTIONS.filter((x) => x.talentId === t.id).length * 4,
    }));
    list.sort((a, b) => b.score - a.score);
    return list;
  }

  function talentById(id) {
    return D.TALENTS.find((t) => t.id === id);
  }

  function showSection(id) {
    $$('[data-section]').forEach((el) => {
      el.hidden = el.getAttribute('data-section') !== id;
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function setHash(hash) {
    if (location.hash !== hash) location.hash = hash;
    else handleRoute();
  }

  /** 合并 data.js 与 report-detail.js（若存在），不修改原始题库数据 */
  function getReportDetail(t) {
    const R = window.STRENGTHS_REPORT_DETAIL;
    const ex = R && R[t.id];
    const b = t.detail;
    if (!ex) {
      return {
        summary: b.summary,
        manifest: b.manifest,
        work: [b.scenarios, b.career].filter(Boolean).join(' '),
        life: '你可把这项才干理解成一种稳定的「做事习惯」。生活上多留意自己何时最有能量、何时容易累，用作息、运动和与亲友的沟通来平衡节奏。',
        blindspot: '才干用过头也可能带来误解；若常觉得不被理解，可结合下方「发展建议」，并邀请信任的人给你真实反馈。',
        advice: b.advice,
      };
    }
    return {
      summary: ex.summary || b.summary,
      manifest: ex.manifest || b.manifest,
      work: ex.work || [b.scenarios, b.career].filter(Boolean).join(' '),
      life: ex.life || '',
      blindspot: ex.blindspot || '',
      advice: ex.advice || b.advice,
    };
  }

  /** 简略一行：免费版 */
  function briefLine(t) {
    return getReportDetail(t).summary;
  }

  function renderTop10Brief(container, top10) {
    container.innerHTML = top10
      .map(
        (t, i) => `
      <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div class="flex items-start justify-between gap-2">
          <div>
            <span class="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white">${i + 1}</span>
            <span class="ml-2 text-lg font-semibold text-slate-900">${t.name}</span>
            <span class="ml-2 text-xs text-slate-500">${D.DOMAIN[t.domain].label}</span>
          </div>
          <div class="text-right">
            <div class="text-sm font-bold text-indigo-600">${t.score}<span class="text-slate-400 font-normal">/${t.max}</span></div>
          </div>
        </div>
        <p class="mt-3 text-sm leading-relaxed text-slate-600">${briefLine(t)}</p>
      </div>
    `
      )
      .join('');
  }

  function renderTop10Full(container, top10) {
    container.innerHTML = top10
      .map((t, i) => {
        const d = getReportDetail(t);
        return `
      <article class="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <header class="flex flex-wrap items-baseline justify-between gap-2 border-b border-slate-100 pb-3">
          <h3 class="text-lg font-bold text-slate-900"><span class="text-indigo-600">${i + 1}.</span> ${t.name}</h3>
          <span class="text-sm text-slate-500">${D.DOMAIN[t.domain].label} · ${t.score}/${t.max} 分</span>
        </header>
        <p class="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-700">${d.summary}</p>
        <dl class="mt-4 space-y-3 text-sm text-slate-700">
          <div>
            <dt class="font-semibold text-slate-900">优势表现</dt>
            <dd class="mt-1 leading-relaxed">${d.manifest}</dd>
          </div>
          <div>
            <dt class="font-semibold text-slate-900">职场怎么发挥</dt>
            <dd class="mt-1 leading-relaxed">${d.work}</dd>
          </div>
          <div>
            <dt class="font-semibold text-slate-900">生活与关系</dt>
            <dd class="mt-1 leading-relaxed">${d.life}</dd>
          </div>
          <div>
            <dt class="font-semibold text-slate-900">容易踩的坑</dt>
            <dd class="mt-1 leading-relaxed">${d.blindspot}</dd>
          </div>
          <div>
            <dt class="font-semibold text-slate-900">发展建议（工作 + 生活）</dt>
            <dd class="mt-1 leading-relaxed">${d.advice}</dd>
          </div>
        </dl>
      </article>
    `;
      })
      .join('');
  }

  let quizIndex = 0;

  function updateHomeButtons() {
    const a = getAnswers();
    const has = !!a;
    const done = has && a.every((x) => x != null);
    const cont = $('#btn-continue');
    const status = $('#home-status');
    if (cont) cont.hidden = !has;
    if (status) {
      status.textContent = !has
        ? '尚未开始测评'
        : done
          ? '已完成测评，可查看结果或重新测评'
          : '测评进行中，可继续答题';
    }
  }

  function renderQuiz() {
    const answers = getAnswers() || Array(D.QUESTIONS.length).fill(null);
    const total = D.QUESTIONS.length;
    const q = D.QUESTIONS[quizIndex];
    $('#quiz-progress-text').textContent = `第 ${quizIndex + 1} / ${total} 题`;
    $('#quiz-bar').style.width = `${((quizIndex + 1) / total) * 100}%`;
    $('#quiz-text').textContent = q.text;
    const domain = talentById(q.talentId).domain;
    $('#quiz-domain-badge').textContent = D.DOMAIN[domain].label;

    $$('#quiz-options [data-opt]').forEach((btn) => {
      const idx = Number(btn.getAttribute('data-opt'));
      const sel = answers[quizIndex] === idx;
      btn.classList.toggle('ring-2', sel);
      btn.classList.toggle('ring-indigo-500', sel);
      btn.classList.toggle('bg-indigo-50', sel);
    });
  }

  function bindQuiz() {
    const answers = getAnswers() || Array(D.QUESTIONS.length).fill(null);
    if (!localStorage.getItem(LS_ANSWERS)) saveAnswers(answers);

    const firstEmpty = answers.findIndex((x) => x == null);
    quizIndex = firstEmpty === -1 ? D.QUESTIONS.length - 1 : firstEmpty;

    $('#btn-prev').onclick = () => {
      if (quizIndex > 0) {
        quizIndex--;
        renderQuiz();
      }
    };
    $('#btn-next').onclick = () => {
      const a = getAnswers();
      if (a[quizIndex] == null) {
        alert('请先选择一个选项');
        return;
      }
      if (quizIndex < D.QUESTIONS.length - 1) {
        quizIndex++;
        renderQuiz();
      } else {
        setHash('#preview');
      }
    };

    $$('#quiz-options [data-opt]').forEach((btn) => {
      btn.onclick = () => {
        const idx = Number(btn.getAttribute('data-opt'));
        const a = getAnswers();
        a[quizIndex] = idx;
        saveAnswers(a);
        renderQuiz();
      };
    });

    $('#quiz-jump').onchange = (e) => {
      const v = Number(e.target.value);
      if (!Number.isNaN(v)) {
        quizIndex = v - 1;
        renderQuiz();
      }
    };

    const jump = $('#quiz-jump');
    jump.innerHTML = D.QUESTIONS.map(
      (_, i) => `<option value="${i + 1}">第 ${i + 1} 题</option>`
    ).join('');
    jump.value = String(quizIndex + 1);

    renderQuiz();
  }

  async function handleRoute() {
    const hash = (location.hash || '#home').slice(1).split('?')[0] || 'home';
    const answers = getAnswers();

    if (hash === 'report') {
      const complete = answers && answers.every((x) => x != null);
      if (!complete) {
        setHash('#quiz');
        return;
      }
      if (!(await hasFullReportAccess())) {
        setHash('#preview');
        return;
      }
      showSection('report');
      const list = computeScores(answers);
      const top10 = list.slice(0, 10);
      renderTop10Full($('#report-full'), top10);
      applyTestModeTexts();
      return;
    }

    if (hash === 'preview') {
      if (!answers || !answers.every((x) => x != null)) {
        setHash('#quiz');
        return;
      }
      showSection('preview');
      const list = computeScores(answers);
      const top10 = list.slice(0, 10);
      renderTop10Brief($('#preview-brief'), top10);
      const paid = await isPaid();
      $('#preview-paid-tip').hidden = paid;
      $('#btn-go-pay').hidden = paid;
      $('#btn-go-report').hidden = !paid;
      applyTestModeTexts();
      return;
    }

    if (hash === 'pay') {
      if (!answers || !answers.every((x) => x != null)) {
        setHash('#quiz');
        return;
      }
      if (D.TEST_MODE) {
        setHash('#report');
        return;
      }
      showSection('pay');
      return;
    }

    if (hash === 'quiz') {
      showSection('quiz');
      bindQuiz();
      return;
    }

    showSection('home');
    updateHomeButtons();
  }

  function init() {
    $('#year').textContent = String(new Date().getFullYear());
    const banner = $('#test-banner');
    if (banner) banner.hidden = !D.TEST_MODE;
    applyTestModeTexts();

    $('#btn-start').onclick = () => {
      if (!getAnswers()) {
        saveAnswers(Array(D.QUESTIONS.length).fill(null));
        quizIndex = 0;
      }
      setHash('#quiz');
    };

    $('#btn-continue').onclick = () => {
      const a = getAnswers();
      if (!a) {
        saveAnswers(Array(D.QUESTIONS.length).fill(null));
        quizIndex = 0;
      } else {
        const firstEmpty = a.findIndex((x) => x == null);
        quizIndex = firstEmpty === -1 ? D.QUESTIONS.length - 1 : firstEmpty;
      }
      setHash('#quiz');
    };

    $('#btn-reset').onclick = () => {
      if (confirm('确定清空进度并重新开始？付费解锁状态也会被清除。')) {
        clearProgress();
        quizIndex = 0;
        updateHomeButtons();
      }
    };

    $('#link-preview-from-quiz').onclick = (e) => {
      e.preventDefault();
      const a = getAnswers();
      if (!a || !a.every((x) => x != null)) {
        alert('请先答完 100 题再查看结果');
        return;
      }
      setHash('#preview');
    };

    $('#btn-go-pay').onclick = () => setHash('#pay');
    $('#btn-go-report').onclick = () => setHash('#report');

    $('#btn-paid').onclick = async () => {
      const answers = getAnswers();
      if (!answers || !answers.every((x) => x != null)) {
        alert('请先完成测评');
        setHash('#quiz');
        return;
      }
      const token = await createPaidToken(answers);
      localStorage.setItem(LS_PAID_TOKEN, token);
      alert('已记录解锁状态（本地演示）。完整报告已开放。');
      setHash('#report');
    };

    $('#link-back-preview').onclick = (e) => {
      e.preventDefault();
      setHash('#preview');
    };

    $('#link-back-home').onclick = (e) => {
      e.preventDefault();
      setHash('#preview');
    };

    window.addEventListener('hashchange', handleRoute);

    updateHomeButtons();
    handleRoute();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
