// 每个触发器只保留数据，整个面板只在展开时渲染一份选项列表。
const clonerSelect = (function () {
  "use strict";
  const choices = new WeakMap();
  const popup = document.createElement("div");
  popup.id = "cloner-listbox";
  popup.className = "rc-select-popover";
  popup.setAttribute("role", "listbox");
  let trigger = null;
  let cursor = -1;
  let prefix = "";
  let typedAt = 0;

  function close() {
    if (!trigger) return;
    trigger.setAttribute("aria-expanded", "false");
    trigger.removeAttribute("aria-controls");
    trigger.removeAttribute("aria-activedescendant");
    trigger = null;
    cursor = -1;
    prefix = "";
    popup.remove();
    popup.replaceChildren();
  }

  // 人数单列展示，长群名截断时仍能看到规模。
  function renderLabel(element, item) {
    const text = document.createElement("span");
    text.textContent = item.label;
    element.replaceChildren(text);
    if (item.meta) {
      const meta = document.createElement("small");
      meta.textContent = item.meta;
      element.appendChild(meta);
    }
    element.title = item.label + (item.meta || "");
  }

  function setValue(button, value) {
    const items = choices.get(button);
    const selected = items.find((item) => item.value === value);
    button.value = selected ? selected.value : "";
    renderLabel(button, selected || { label: button.dataset.placeholder });
    // 预检可能原地调整推理档位，保留已打开的浮层和键盘游标。
    if (trigger === button) {
      items.forEach((item, i) => popup.children[i].setAttribute("aria-selected", String(item === selected)));
    }
  }

  function configure(button, label, items, value, placeholder) {
    if (trigger === button) close();
    label.id = label.id || button.id + "-label";
    label.htmlFor = button.id;
    button.type = "button";
    button.className = "rc-select";
    button.setAttribute("role", "combobox");
    button.setAttribute("aria-haspopup", "listbox");
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-labelledby", label.id);
    button.disabled = !items.some((item) => !item.disabled);
    button.setAttribute("aria-disabled", String(button.disabled));
    button.dataset.placeholder = placeholder || "";
    choices.set(button, items);
    setValue(button, value);
  }

  function highlight(index, reveal) {
    const row = popup.children[index];
    if (!row || index === cursor) return;
    if (cursor >= 0) popup.children[cursor].classList.remove("is-active");
    cursor = index;
    row.classList.add("is-active");
    trigger.setAttribute("aria-activedescendant", row.id);
    // 只滚列表，防止 scrollIntoView 连带滚动外部页面。
    if (reveal) {
      const top = row.offsetTop - 4;
      const bottom = row.offsetTop + row.offsetHeight + 4;
      if (top < popup.scrollTop) popup.scrollTop = top;
      else if (bottom > popup.scrollTop + popup.clientHeight) popup.scrollTop = bottom - popup.clientHeight;
    }
  }

  function move(start, step) {
    const items = choices.get(trigger);
    for (let i = start; i >= 0 && i < items.length; i += step) {
      if (!items[i].disabled) return highlight(i, true);
    }
  }

  function open(button, fromEnd) {
    close();
    if (button.disabled) return;
    trigger = button;
    const items = choices.get(button);
    const rect = button.getBoundingClientRect();
    const below = window.innerHeight - rect.bottom - 6;
    const above = rect.top - 6;
    const up = below < 180 && above > below;
    const width = Math.min(Math.max(rect.width, 160), window.innerWidth - 24);
    Object.assign(popup.style, {
      width: width + "px",
      left: Math.max(12, Math.min(rect.left, window.innerWidth - width - 12)) + "px",
      maxHeight: Math.max(0, Math.min(280, (up ? above : below) - 12)) + "px",
      top: up ? "auto" : rect.bottom + 6 + "px",
      bottom: up ? window.innerHeight - rect.top + 6 + "px" : "auto",
    });
    popup.setAttribute("aria-labelledby", button.getAttribute("aria-labelledby"));
    items.forEach((item, index) => {
      const row = document.createElement("div");
      row.id = popup.id + "-" + index;
      row.className = "rc-select-option";
      row.setAttribute("role", "option");
      row.setAttribute("aria-selected", String(item.value === button.value));
      if (item.disabled) row.setAttribute("aria-disabled", "true");
      row.dataset.index = String(index);
      renderLabel(row, item);
      popup.appendChild(row);
    });
    document.body.appendChild(popup);
    button.setAttribute("aria-controls", popup.id);
    button.setAttribute("aria-expanded", "true");
    const selected = items.findIndex((item) => !item.disabled && item.value === button.value);
    if (selected >= 0) highlight(selected, true);
    else move(fromEnd ? items.length - 1 : 0, fromEnd ? -1 : 1);
  }

  function choose(index) {
    const button = trigger;
    const item = choices.get(button)[index];
    if (!item || item.disabled) return;
    const changed = item.value !== button.value;
    close();
    button.focus({ preventScroll: true });
    if (!changed) return;
    setValue(button, item.value);
    button.dispatchEvent(new Event("change", { bubbles: true }));
    // 模型源或模型改变会重绘整张成员卡片，恢复同一字段的焦点。
    if (!button.isConnected) document.getElementById(button.id)?.focus({ preventScroll: true });
  }

  document.addEventListener("keydown", (event) => {
    const button = event.target;
    if (!choices.has(button) || button.disabled || event.isComposing) return;
    const key = event.key;
    if (key === "Tab") return close();
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const printable = key.length === 1 && key !== " ";
    const confirm = key === "Enter" || key === " ";
    if (!printable && !confirm && !["ArrowDown", "ArrowUp", "Home", "End", "Escape"].includes(key)) return;
    if (key === "Escape" && !trigger) return;
    event.preventDefault();
    if (key === "Escape") {
      event.stopPropagation();
      return close();
    }
    if (confirm && event.repeat) return;
    if (trigger !== button) {
      open(button, key === "ArrowUp");
      if (confirm || key === "ArrowDown" || key === "ArrowUp") return;
    }
    const items = choices.get(button);
    if (confirm) return choose(cursor);
    if (key === "ArrowDown") return move(cursor + 1, 1);
    if (key === "ArrowUp") return move(cursor - 1, -1);
    if (key === "Home") return move(0, 1);
    if (key === "End") return move(items.length - 1, -1);
    const now = performance.now();
    prefix = (now - typedAt < 500 ? prefix : "") + key.toLowerCase();
    typedAt = now;
    const match = items.findIndex((item) => !item.disabled && item.label.toLowerCase().startsWith(prefix));
    if (match >= 0) highlight(match, true);
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest(".rc-select");
    if (!choices.has(button) || button.disabled) return;
    button.focus({ preventScroll: true });
    if (trigger === button) close();
    else open(button, false);
  });
  popup.addEventListener("mousedown", (event) => event.preventDefault());
  popup.addEventListener("pointermove", (event) => {
    if (event.pointerType !== "mouse") return;
    const row = event.target.closest('[role="option"]:not([aria-disabled])');
    if (row) highlight(Number(row.dataset.index), false);
  });
  popup.addEventListener("click", (event) => {
    const row = event.target.closest('[role="option"]');
    if (trigger && row) choose(Number(row.dataset.index));
  });
  document.addEventListener("pointerdown", (event) => {
    if (trigger && !trigger.contains(event.target) && !popup.contains(event.target)) close();
  }, true);
  document.addEventListener("focusin", (event) => {
    if (trigger && event.target !== trigger) close();
  });
  window.addEventListener("resize", close);
  window.addEventListener("scroll", (event) => {
    if (trigger && event.target !== popup) close();
  }, true);
  return { configure, setValue, close };
})();
