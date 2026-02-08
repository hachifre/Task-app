'use strict';

/**
 * 今回追加：
 * - 自動保存：詳細フォームは保存ボタンなし（入力/blurで反映）
 * - タスクカード：ドラッグで並び替え
 * - サブタスク：サブタスク名（タイトル）をドラッグで並び替え
 */

const $ = (sel, root = document) => root.querySelector(sel);

const taskForm = $('#taskForm');
const taskText = $('#taskText');
const taskGrid = $('#taskGrid');

/**
 * subtask: { id, title, completed, detail, detailOpen }
 */
let tasks = [
  {
    id: uid(),
    title: '買い物に行く',
    completed: false,
    subtasks: [
      { id: uid(), title: '野菜を買う', completed: false, detail: '', detailOpen: false },
      { id: uid(), title: '牛乳を買う', completed: true, detail: '特売コーナーも確認する', detailOpen: true },
    ],
  },
  { id: uid(), title: 'レポートを書く', completed: true, subtasks: [] },
  { id: uid(), title: 'ジムに行く', completed: false, subtasks: [] },
  { id: uid(), title: '夕食を作る', completed: false, subtasks: [] },
];

/** ドラッグ状態 */
const dragState = {
  active: false,
  type: null,        // 'task' | 'subtask'
  taskId: null,      // for task drag
  fromTaskId: null,  // for subtask drag
  subtaskId: null,
  justDraggedUntil: 0, // クリック編集の誤発火防止
};

/** 詳細の自動保存（入力中にrenderしないため、debounceでデータだけ更新） */
const detailSaveTimers = new Map(); // key: taskId|subId -> timerId

init();

function init() {
  render();

  // 親タスク追加
  taskForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const value = taskText.value.trim();
    if (!value) return;

    tasks.unshift({
      id: uid(),
      title: value,
      completed: false,
      subtasks: [],
    });

    taskText.value = '';
    render();
    taskText.focus();
  });

  // クリック系（削除/追加/詳細トグル/編集）
  taskGrid.addEventListener('click', (e) => {
    const target = e.target;

    // ドラッグ直後のクリックは無視（クリック編集誤爆防止）
    if (Date.now() < dragState.justDraggedUntil) return;

    // 親タスク削除
    const delTaskBtn = target.closest('[data-action="delete-task"]');
    if (delTaskBtn) {
      const taskId = delTaskBtn.getAttribute('data-task-id');
      const t = findTask(taskId);
      if (!t) return;

      if (!confirm(`このタスクを削除しますか？\n\n${t.title}`)) return;
      tasks = tasks.filter(x => x.id !== taskId);
      render();
      return;
    }

    // サブタスク追加
    const addBtn = target.closest('[data-action="add-subtask"]');
    if (addBtn) {
      const taskId = addBtn.getAttribute('data-task-id');
      const title = prompt('サブタスク名を入力してください');
      if (title === null) return;

      const trimmed = title.trim();
      if (!trimmed) return;

      const t = findTask(taskId);
      if (!t) return;

      t.subtasks.push({
        id: uid(),
        title: trimmed,
        completed: false,
        detail: '',
        detailOpen: false,
      });
      render();
      return;
    }

    // サブタスク名クリック＝名前編集
    const editTitleBtn = target.closest('[data-action="edit-subtask-title"]');
    if (editTitleBtn) {
      const taskId = editTitleBtn.getAttribute('data-task-id');
      const subId = editTitleBtn.getAttribute('data-subtask-id');
      const sub = findSubtask(taskId, subId);
      if (!sub) return;

      const next = prompt('サブタスク名を編集してください', sub.title);
      if (next === null) return;
      const trimmed = next.trim();
      if (!trimmed) return;

      sub.title = trimmed;
      render();
      return;
    }

    // chevron：詳細開閉
    const toggleBtn = target.closest('[data-action="toggle-detail"]');
    if (toggleBtn) {
      const taskId = toggleBtn.getAttribute('data-task-id');
      const subId = toggleBtn.getAttribute('data-subtask-id');
      const sub = findSubtask(taskId, subId);
      if (!sub) return;

      sub.detailOpen = !sub.detailOpen;
      render();
      return;
    }

    // 編集アイコン：詳細だけ編集（追加/更新）
    const editDetailBtn = target.closest('[data-action="edit-subtask-detail"]');
    if (editDetailBtn) {
      const taskId = editDetailBtn.getAttribute('data-task-id');
      const subId = editDetailBtn.getAttribute('data-subtask-id');
      const sub = findSubtask(taskId, subId);
      if (!sub) return;

      const next = prompt('サブタスクの詳細（空でもOK）', sub.detail || '');
      if (next === null) return;

      sub.detail = next.trim();
      if (!sub.detail) sub.detailOpen = false;

      // 詳細が入ったら見れるように（開閉はユーザー任意）
      render();
      return;
    }

    // サブタスク削除
    const delSubBtn = target.closest('[data-action="delete-subtask"]');
    if (delSubBtn) {
      const taskId = delSubBtn.getAttribute('data-task-id');
      const subId = delSubBtn.getAttribute('data-subtask-id');

      const t = findTask(taskId);
      if (!t) return;

      const sub = t.subtasks.find(x => x.id === subId);
      if (!sub) return;

      if (!confirm(`このサブタスクを削除しますか？\n\n${sub.title}`)) return;
      t.subtasks = t.subtasks.filter(x => x.id !== subId);
      render();
      return;
    }
  });

  // checkboxはchangeで拾う（チェックボックスの四角だけが対象）
  taskGrid.addEventListener('change', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement)) return;
    if (el.type !== 'checkbox') return;

    // 親タスク
    if (el.dataset.role === 'task') {
      const taskId = el.dataset.taskId;
      const t = findTask(taskId);
      if (!t) return;

      t.completed = el.checked;

      // 親完了 → サブも全完了
      if (t.completed) {
        t.subtasks.forEach(st => { st.completed = true; });
      }

      render();
      return;
    }

    // サブタスク（チェックボックスのみで切替）
    if (el.dataset.role === 'subtask') {
      const taskId = el.dataset.taskId;
      const subId = el.dataset.subtaskId;
      const sub = findSubtask(taskId, subId);
      if (!sub) return;

      sub.completed = el.checked;
      render();
      return;
    }
  });

  // 詳細フォーム：入力で自動保存（debounce）
  taskGrid.addEventListener('input', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLTextAreaElement)) return;
    if (el.dataset.action !== 'detail-input') return;

    const taskId = el.dataset.taskId;
    const subId = el.dataset.subtaskId;

    debounceDetailSave(taskId, subId, el.value);
  });

  // 詳細フォーム：blurで即保存
  taskGrid.addEventListener('blur', (e) => {
    const el = e.target;
    if (!(el instanceof HTMLTextAreaElement)) return;
    if (el.dataset.action !== 'detail-input') return;

    const taskId = el.dataset.taskId;
    const subId = el.dataset.subtaskId;

    commitDetail(taskId, subId, el.value);
  }, true);

  // =========================
  // Drag & Drop（HTML5 DnD）
  // =========================

  taskGrid.addEventListener('dragstart', (e) => {
    const target = e.target;

    // サブタスク（タイトルボタンをドラッグ）
    const subTitle = target.closest?.('[data-draggable="subtask"]');
    if (subTitle) {
      const taskId = subTitle.getAttribute('data-task-id');
      const subId = subTitle.getAttribute('data-subtask-id');

      dragState.active = true;
      dragState.type = 'subtask';
      dragState.fromTaskId = taskId;
      dragState.subtaskId = subId;

      const item = subTitle.closest('.subtask-item');
      item?.classList.add('is-dragging');

      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `subtask:${taskId}:${subId}`);
      return;
    }

    // タスクカード（カード自体をドラッグ）
    const card = target.closest?.('.task-card[draggable="true"]');
    if (card) {
      // 入力系からのドラッグ開始は無視（誤操作防止）
      if (target.closest('button,input,textarea,label')) {
        e.preventDefault();
        return;
      }

      const taskId = card.getAttribute('data-task-id');

      dragState.active = true;
      dragState.type = 'task';
      dragState.taskId = taskId;

      card.classList.add('is-dragging');

      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', `task:${taskId}`);
      return;
    }
  });

  taskGrid.addEventListener('dragover', (e) => {
    if (!dragState.active) return;

    // dropを許可するため必須
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    clearDropTargets();

    if (dragState.type === 'task') {
      const card = e.target.closest('.task-card[draggable="true"]');
      if (!card) return;

      const overId = card.getAttribute('data-task-id');
      if (overId && overId !== dragState.taskId) {
        card.classList.add('is-drop-target');
      }
      return;
    }

    if (dragState.type === 'subtask') {
      const item = e.target.closest('.subtask-item');
      if (!item) return;

      const overTaskId = item.getAttribute('data-task-id');
      const overSubId = item.getAttribute('data-subtask-id');

      // サブタスクは「同じカード内」だけ並び替え（仕様として安全）
      if (overTaskId !== dragState.fromTaskId) return;

      if (overSubId && overSubId !== dragState.subtaskId) {
        item.classList.add('is-drop-target');
      }
      return;
    }
  });

  taskGrid.addEventListener('drop', (e) => {
    if (!dragState.active) return;
    e.preventDefault();

    if (dragState.type === 'task') {
      const card = e.target.closest('.task-card[draggable="true"]');
      if (!card) return;

      const toId = card.getAttribute('data-task-id');
      if (!toId || toId === dragState.taskId) return;

      reorderTasks(dragState.taskId, toId);
      render();
      return;
    }

    if (dragState.type === 'subtask') {
      const item = e.target.closest('.subtask-item');
      if (!item) return;

      const toTaskId = item.getAttribute('data-task-id');
      const toSubId = item.getAttribute('data-subtask-id');

      if (toTaskId !== dragState.fromTaskId) return;
      if (!toSubId || toSubId === dragState.subtaskId) return;

      reorderSubtasks(toTaskId, dragState.subtaskId, toSubId);
      render();
      return;
    }
  });

  taskGrid.addEventListener('dragend', () => {
    dragState.active = false;

    // 直後のクリック編集誤爆を防ぐ（ドラッグ後にclickが出ることがある）
    dragState.justDraggedUntil = Date.now() + 250;

    dragState.type = null;
    dragState.taskId = null;
    dragState.fromTaskId = null;
    dragState.subtaskId = null;

    clearDragStyles();
  });
}

/* =========================
   Render
========================= */
function render() {
  taskGrid.innerHTML = tasks.map(renderTaskCard).join('');
}

function renderTaskCard(task) {
  const cardClass = `task-card${task.completed ? ' is-completed' : ''}`;

  const subtasksHtml = task.subtasks.length
    ? `
      <div class="subtasks" role="list" aria-label="サブタスク">
        ${task.subtasks.map(st => renderSubtaskItem(task.id, st)).join('')}
      </div>
    `
    : `
      <div class="subtasks" role="list" aria-label="サブタスク"></div>
    `;

  return `
    <article class="${cardClass}" draggable="true" data-task-id="${escapeAttr(task.id)}">
      <div class="task-card__header">
        <div class="task-check">
          <input
            class="task-check__input"
            id="task-${task.id}"
            type="checkbox"
            data-role="task"
            data-task-id="${escapeAttr(task.id)}"
            ${task.completed ? 'checked' : ''}
            aria-label="${escapeAttr(task.title)}を完了"
          />
          <label class="task-check__label" for="task-${task.id}">
            <span class="sr-only">完了</span>
          </label>
        </div>

        <div class="task-card__headRight">
          <div class="task-card__titleRow">
            <h3 class="task-card__title">${escapeHtml(task.title)}</h3>
          </div>

          <div class="task-card__actions">
            <button
              class="icon-btn"
              type="button"
              data-action="delete-task"
              data-task-id="${escapeAttr(task.id)}"
              aria-label="タスクを削除"
              title="削除"
            >
              ${iconTrash()}
            </button>
          </div>
        </div>
      </div>

      ${subtasksHtml}

      <button
        class="add-subtask"
        type="button"
        data-action="add-subtask"
        data-task-id="${escapeAttr(task.id)}"
      >
        <span class="add-subtask__plus" aria-hidden="true">＋</span>
        <span>サブタスクを追加</span>
      </button>
    </article>
  `;
}

function renderSubtaskItem(taskId, subtask) {
  const itemClass = `subtask-item${subtask.completed ? ' is-completed' : ''}`;
  const inputId = `subtask-${taskId}-${subtask.id}`;

  const hasDetail = Boolean(subtask.detail && subtask.detail.trim());
  const isOpen = Boolean(subtask.detailOpen);

  // chevron：編集アイコンの左横（gapはactionsで統一）
  const chevronBtn = hasDetail ? `
    <button
      class="icon-btn"
      type="button"
      data-action="toggle-detail"
      data-task-id="${escapeAttr(taskId)}"
      data-subtask-id="${escapeAttr(subtask.id)}"
      aria-expanded="${isOpen ? 'true' : 'false'}"
      aria-controls="detail-${escapeAttr(taskId)}-${escapeAttr(subtask.id)}"
      title="詳細を${isOpen ? '閉じる' : '開く'}"
    >
      ${iconChevronDown(isOpen)}
    </button>
  ` : '';

  const detailPanelHtml = (hasDetail && isOpen) ? `
    <div
      class="subtask-detailPanel"
      id="detail-${escapeAttr(taskId)}-${escapeAttr(subtask.id)}"
      role="region"
      aria-label="サブタスク詳細"
    >
      <div class="detail-editor__label">詳細（自動保存）</div>
      <textarea
        class="detail-editor__textarea"
        data-action="detail-input"
        data-task-id="${escapeAttr(taskId)}"
        data-subtask-id="${escapeAttr(subtask.id)}"
      >${escapeHtml(subtask.detail)}</textarea>
    </div>
  ` : '';

  return `
    <div class="${itemClass}" role="listitem" data-task-id="${escapeAttr(taskId)}" data-subtask-id="${escapeAttr(subtask.id)}">
      <div class="subtask-row">
        <div class="subtask-left">
          <div class="task-check">
            <input
              class="task-check__input"
              id="${escapeAttr(inputId)}"
              type="checkbox"
              data-role="subtask"
              data-task-id="${escapeAttr(taskId)}"
              data-subtask-id="${escapeAttr(subtask.id)}"
              ${subtask.completed ? 'checked' : ''}
              aria-label="${escapeAttr(subtask.title)}を完了"
            />
            <label class="task-check__label" for="${escapeAttr(inputId)}">
              <span class="sr-only">完了</span>
            </label>
          </div>

          <button
            class="subtask-titleBtn"
            type="button"
            data-action="edit-subtask-title"
            data-task-id="${escapeAttr(taskId)}"
            data-subtask-id="${escapeAttr(subtask.id)}"
            aria-label="サブタスク名を編集（ドラッグで並び替え）"
            title="クリックで名前編集 / ドラッグで並び替え"
            draggable="true"
            data-draggable="subtask"
          >${escapeHtml(subtask.title)}</button>
        </div>

        <div class="subtask-actions" aria-label="サブタスク操作">
          ${chevronBtn}

          <button
            class="icon-btn"
            type="button"
            data-action="edit-subtask-detail"
            data-task-id="${escapeAttr(taskId)}"
            data-subtask-id="${escapeAttr(subtask.id)}"
            aria-label="詳細を追加・編集"
            title="詳細を追加・編集"
          >
            ${iconPencil()}
          </button>

          <button
            class="icon-btn"
            type="button"
            data-action="delete-subtask"
            data-task-id="${escapeAttr(taskId)}"
            data-subtask-id="${escapeAttr(subtask.id)}"
            aria-label="サブタスクを削除"
            title="削除"
          >
            ${iconTrash()}
          </button>
        </div>
      </div>

      ${detailPanelHtml}
    </div>
  `;
}

/* =========================
   Auto-save detail
========================= */
function debounceDetailSave(taskId, subId, value) {
  const key = `${taskId}|${subId}`;
  if (detailSaveTimers.has(key)) {
    clearTimeout(detailSaveTimers.get(key));
  }
  const t = setTimeout(() => {
    commitDetail(taskId, subId, value);
    detailSaveTimers.delete(key);
  }, 350);
  detailSaveTimers.set(key, t);
}

function commitDetail(taskId, subId, value) {
  const sub = findSubtask(taskId, subId);
  if (!sub) return;

  sub.detail = String(value).trim();
  if (!sub.detail) sub.detailOpen = false;
}

/* =========================
   Drag reorder logic
========================= */
function reorderTasks(fromId, toId) {
  const fromIndex = tasks.findIndex(t => t.id === fromId);
  const toIndex = tasks.findIndex(t => t.id === toId);
  if (fromIndex < 0 || toIndex < 0) return;

  const [moved] = tasks.splice(fromIndex, 1);
  const insertIndex = (fromIndex < toIndex) ? toIndex : toIndex;
  tasks.splice(insertIndex, 0, moved);
}

function reorderSubtasks(taskId, fromSubId, toSubId) {
  const t = findTask(taskId);
  if (!t) return;

  const fromIndex = t.subtasks.findIndex(s => s.id === fromSubId);
  const toIndex = t.subtasks.findIndex(s => s.id === toSubId);
  if (fromIndex < 0 || toIndex < 0) return;

  const [moved] = t.subtasks.splice(fromIndex, 1);
  const insertIndex = (fromIndex < toIndex) ? toIndex : toIndex;
  t.subtasks.splice(insertIndex, 0, moved);
}

function clearDropTargets() {
  taskGrid.querySelectorAll('.is-drop-target').forEach(el => el.classList.remove('is-drop-target'));
}

function clearDragStyles() {
  taskGrid.querySelectorAll('.is-dragging').forEach(el => el.classList.remove('is-dragging'));
  clearDropTargets();
}

/* =========================
   Find helpers
========================= */
function findTask(taskId) {
  return tasks.find(x => x.id === taskId) || null;
}

function findSubtask(taskId, subId) {
  const t = findTask(taskId);
  if (!t) return null;
  return t.subtasks.find(x => x.id === subId) || null;
}

/* =========================
   Icons
========================= */
function iconPencil() {
  return `
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 20h9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4 11.5-11.5z"
        stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
    </svg>
  `;
}

function iconTrash() {
  return `
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M3 6h18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
      <path d="M8 6V4h8v2" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
      <path d="M6 6l1 16h10l1-16" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
      <path d="M10 11v6M14 11v6" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    </svg>
  `;
}

function iconChevronDown(isOpen) {
  const rotate = isOpen ? "rotate(180 12 12)" : "";
  return `
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <g transform="${rotate}">
        <path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      </g>
    </svg>
  `;
}

/* =========================
   Utils
========================= */
function uid() {
  return Math.random().toString(16).slice(2) + Date.now().toString(16);
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function escapeAttr(str) {
  return escapeHtml(str).replaceAll('`', '&#96;');
}
